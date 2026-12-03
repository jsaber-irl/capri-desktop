'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createActionGuard, PROFILES, DEFAULT_PROFILE, DEFAULT_SESSION_MINUTES, refusalMessage } = require('../src/main/action-guard');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-action-guard-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('a fresh guard is cautious, allows a click and refuses a locked profile', (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  assert.equal(DEFAULT_PROFILE, 'cautious');
  const status = guard.status();
  assert.equal(status.profile, 'cautious');
  assert.deepEqual(status.limits, PROFILES.cautious);
  assert.equal(status.stopped, false);
  assert.equal(status.stoppedAt, 0);
  assert.equal(status.usedLastHour, 0);
  assert.equal(status.undoable, 0);
  assert.equal(status.exclusions, 0);
  // an enabled guard always has a live maximum-duration stretch
  assert.equal(status.session.minutes, DEFAULT_SESSION_MINUTES);
  assert.equal(status.session.expiresAt, status.session.startedAt + DEFAULT_SESSION_MINUTES * 60 * 1000);
  assert.equal(status.session.remainingMs > 0, true);
  assert.deepEqual(guard.authorize(), { ok: true, reason: '', limits: PROFILES.cautious, used: 0 });
  guard.setProfile('locked');
  assert.equal(guard.authorize().reason, 'locked');
  assert.throws(() => guard.setProfile('godmode'), /unknown action profile/i);
});

test('the unlimited profile never rate-limits, though the journal still counts', (t) => {
  const guard = createActionGuard({ userData: fixture(t), profile: 'unlimited' });
  for (let i = 0; i < 500; i++) {
    guard.record({ kind: 'click', origin: 'desktop-control', target: 'bouton', outcome: 'executed' });
  }
  assert.equal(guard.authorize().ok, true);
  assert.equal(guard.authorize().limits.actionsPerHour, Infinity);
  assert.equal(guard.status().profile, 'unlimited');
  assert.equal(guard.status().usedLastHour > PROFILES.autonomous.actionsPerHour, true);
  guard.stop();
  assert.equal(guard.authorize().reason, 'stopped'); // the global stop still wins
});

test('the hourly limit counts executed clicks only and names a rate limit', (t) => {
  let now = 1_000_000;
  // this test is about the hourly window alone, so its session maximum is turned off
  const guard = createActionGuard({ userData: fixture(t), clock: () => now, sessionMinutes: 0 });
  for (let i = 0; i < PROFILES.cautious.actionsPerHour; i++) {
    guard.record({ kind: 'click', origin: 'desktop-control', target: 'bouton', outcome: 'executed' });
  }
  assert.equal(guard.authorize().reason, 'rate-limited');
  guard.record({ kind: 'click', origin: 'desktop-control', target: 'bouton', outcome: 'refused', reason: 'user' });
  assert.equal(guard.authorize().reason, 'rate-limited');
  now += 60 * 60 * 1000 + 1;
  assert.equal(guard.authorize().ok, true);
  assert.equal(guard.status().usedLastHour, 0);
});

test('a click inside an excluded screen rectangle is refused, edges included', (t) => {
  const guard = createActionGuard({
    userData: fixture(t),
    exclusions: [{ x: 100, y: 100, width: 50, height: 40 }, { x: 'bad', width: 5 }],
  });
  assert.equal(guard.status().exclusions, 1); // the malformed rectangle is ignored
  assert.equal(guard.authorize().ok, true); // without a point the old behaviour is unchanged
  assert.equal(guard.authorize({ point: { x: 100, y: 100 } }).reason, 'excluded');
  assert.equal(guard.authorize({ point: { x: 149, y: 139 } }).reason, 'excluded');
  assert.equal(guard.authorize({ point: { x: 150, y: 139 } }).ok, true);
  guard.configure({ exclusions: [{ x: 0, y: 0, width: 10, height: 10 }] });
  assert.equal(guard.authorize({ point: { x: 5, y: 5 } }).reason, 'excluded');
  guard.configure({ exclusions: [] });
  assert.equal(guard.authorize({ point: { x: 5, y: 5 } }).ok, true);
});

test('stop blocks every click until the user resumes, and notifies once', (t) => {
  let stopped = 0;
  const guard = createActionGuard({ userData: fixture(t), onStop: () => { stopped++; } });
  const status = guard.stop();
  assert.equal(status.stopped, true);
  assert.equal(stopped, 1);
  assert.equal(guard.authorize().reason, 'stopped');
  assert.equal(guard.resume().stopped, false);
  assert.equal(guard.authorize().ok, true);
});

test('the journal is bounded, persistent, newest first and free of control characters', (t) => {
  const dir = fixture(t);
  const guard = createActionGuard({ userData: dir });
  for (let i = 0; i < 510; i++) {
    guard.record({ kind: 'click', origin: 'desktop-control', target: `cible ${i}\n\u0007`, outcome: 'executed' });
  }
  const kept = guard.entries({ limit: 600 });
  assert.equal(kept.length, 500);
  assert.equal(kept[0].target, 'cible 509');
  assert.doesNotMatch(kept[0].target, /[\n\u0007]/);
  assert.equal(guard.entries()[0].target, 'cible 509');
  const again = createActionGuard({ userData: dir });
  assert.equal(again.entries({ limit: 1 })[0].target, 'cible 509');
  again.clearJournal();
  assert.deepEqual(again.entries(), []);
  assert.deepEqual(createActionGuard({ userData: dir }).entries(), []);
});

test('an unknown action kind is recorded as unknown rather than trusted verbatim', (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  const entry = guard.record({ kind: 'sudo rm', target: 'x', outcome: 'executed' });
  assert.equal(entry.kind, 'unknown');
  assert.equal(entry.origin, '');
  assert.equal(entry.at > 0, true);
});

test('a corrupt journal never blocks the guard', (t) => {
  const dir = fixture(t);
  fs.writeFileSync(path.join(dir, 'action-journal.json'), '{not json');
  const guard = createActionGuard({ userData: dir });
  assert.equal(guard.authorize().ok, true);
  assert.deepEqual(guard.entries(), []);
  guard.record({ kind: 'click', outcome: 'executed' });
  assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'action-journal.json'), 'utf8')).length, 1);
});

test('undo runs the last inverse first, journals it and does not spend the hourly budget', async (t) => {
  const now = 2_000_000;
  const guard = createActionGuard({ userData: fixture(t), clock: () => now });
  const done = [];
  guard.rememberUndo({ label: 'volume 10 %', undo: () => { done.push('volume'); return { level: 10 }; } });
  guard.rememberUndo({ label: 'fenêtre', undo: () => { done.push('window'); } });
  assert.equal(guard.status().undoable, 2);
  assert.deepEqual(guard.undoable().map((entry) => entry.label), ['volume 10 %', 'fenêtre']);
  assert.deepEqual(await guard.undoLast(), { ok: true, label: 'fenêtre' });
  assert.deepEqual(done, ['window']);
  assert.equal(guard.status().undoable, 1);
  assert.equal(guard.status().usedLastHour, 0);
  const [last] = guard.entries({ limit: 1 });
  assert.equal(last.kind, 'undo');
  assert.equal(last.outcome, 'executed');
  assert.equal(last.target, 'fenêtre');
});

test('undo stays available while actions are stopped and in the locked profile', async (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  let undone = 0;
  guard.rememberUndo({ label: 'volume 40 %', undo: () => { undone++; return true; } });
  guard.setProfile('locked');
  guard.stop();
  assert.equal(guard.authorize().reason, 'stopped');
  assert.deepEqual(await guard.undoLast(), { ok: true, label: 'volume 40 %' });
  assert.equal(undone, 1);
});

test('an undo older than five minutes is dropped, and a failed inverse is reported', async (t) => {
  let now = 3_000_000;
  const guard = createActionGuard({ userData: fixture(t), clock: () => now });
  guard.rememberUndo({ label: 'volume 5 %', undo: () => true });
  now += 5 * 60 * 1000 + 1;
  assert.deepEqual(guard.undoable(), []);
  assert.deepEqual(await guard.undoLast(), { ok: false, reason: 'nothing-to-undo' });

  guard.rememberUndo({ label: 'volume 5 %', undo: () => false });
  assert.deepEqual(await guard.undoLast(), { ok: false, label: 'volume 5 %', reason: 'undo-failed' });
  assert.equal(guard.entries({ limit: 1 })[0].outcome, 'failed');
});

test('each refusal names its own rule instead of blaming a stop', () => {
  assert.match(refusalMessage('stopped'), /arrêtées/i);
  assert.match(refusalMessage('locked'), /Verrouillé/);
  assert.match(refusalMessage('rate-limited'), /limite horaire/i);
  assert.match(refusalMessage('excluded'), /zone/i);
  assert.match(refusalMessage('session-expired'), /durée maximale/i);
  const messages = new Set(['stopped', 'locked', 'rate-limited', 'excluded', 'session-expired'].map(refusalMessage));
  assert.equal(messages.size, 5);
  assert.match(refusalMessage('something-else'), /garde-fou/i);
});

test('a session expires after its maximum duration and resumes only on an explicit resume', (t) => {
  let now = 5_000_000;
  const guard = createActionGuard({ userData: fixture(t), clock: () => now, sessionMinutes: 15 });
  assert.equal(guard.status().session.minutes, 15);
  assert.equal(guard.status().session.expiresAt, now + 15 * 60 * 1000);
  assert.equal(guard.authorize().ok, true);
  now += 15 * 60 * 1000 - 1;
  assert.equal(guard.authorize().ok, true);
  now += 1;
  assert.equal(guard.authorize().reason, 'session-expired');
  assert.equal(guard.status().session.remainingMs, 0);
  // the guard does not restart itself: only the user does, and that resets the stretch
  assert.equal(guard.authorize().reason, 'session-expired');
  now += 1000;
  assert.equal(guard.resume().session.startedAt, now);
  assert.equal(guard.authorize().ok, true);
  // choosing a profile is the user's explicit "go ahead" as well
  now += 16 * 60 * 1000;
  assert.equal(guard.authorize().reason, 'session-expired');
  guard.setProfile('normal');
  assert.equal(guard.authorize().ok, true);
  // 0 removes the maximum without touching the hourly limit
  guard.configure({ sessionMinutes: 0 });
  now += 48 * 60 * 60 * 1000;
  assert.equal(guard.authorize().ok, true);
  assert.equal(guard.status().session.minutes, 0);
  assert.equal(guard.status().session.remainingMs, null);
  // re-arming one starts a fresh stretch, and a negative value is read as "no maximum"
  guard.configure({ sessionMinutes: 1 });
  assert.equal(guard.authorize().ok, true);
  now += 60 * 1000;
  assert.equal(guard.authorize().reason, 'session-expired');
  guard.configure({ sessionMinutes: -5 });
  assert.equal(guard.status().session.minutes, 0);
  assert.equal(guard.authorize().ok, true);
});

test('a change of exclusion zones leaves the session timer alone', (t) => {
  let now = 6_000_000;
  const guard = createActionGuard({ userData: fixture(t), clock: () => now, sessionMinutes: 10 });
  now += 9 * 60 * 1000;
  guard.configure({ exclusions: [{ x: 0, y: 0, width: 10, height: 10 }] });
  assert.equal(guard.status().session.startedAt, 6_000_000, 'drawing a zone does not hand out a new stretch');
  now += 60 * 1000;
  assert.equal(guard.authorize().reason, 'session-expired');
});

test('the undo stack keeps the last twenty actions and never holds an inverse twice over', async (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  for (let i = 1; i <= 25; i++) guard.rememberUndo({ label: `action ${i}`, undo: () => true });
  assert.equal(guard.status().undoable, 20);
  assert.equal(guard.undoable()[0].label, 'action 6');
  assert.equal(guard.undoable().at(-1).label, 'action 25');
  for (let i = 0; i < 20; i++) assert.equal((await guard.undoLast()).ok, true);
  assert.deepEqual(await guard.undoLast(), { ok: false, reason: 'nothing-to-undo' });
  assert.equal(guard.rememberUndo({ label: 'sans inverse' }), null);
});
