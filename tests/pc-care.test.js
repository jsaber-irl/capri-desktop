'use strict';

// Partie A / A2 — the actions of Capri stay interruptible and say why:
//   - the global stop (Ctrl+Alt+X) ends a PC-care job between two steps, and the answer is the shared
//     `stopped` sentence, never a success (job-cancel.js, system.js, unkeep.js, cleanup.js);
//   - the PC-care adapters (unkeep, devices, setups) refuse by name through refusals.js instead of a
//     bare `false`, and the chat shows that sentence;
//   - the system actions that can be put back hand an inverse to the action guard (devices, setups,
//     system), and the tray's undo still journals itself.
//   node --test tests/pc-care.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createCancelToken, createJobRegistry } = require('../src/main/job-cancel');
const { refusal } = require('../src/main/refusals');
const { createActionGuard } = require('../src/main/action-guard');
const unkeep = require('../src/main/unkeep');
const devices = require('../src/main/devices');
const system = require('../src/main/system');

const fixture = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-pc-care-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

// A PowerShell that answers from a script, and remembers what it was asked.
function fakeShell(answer) {
  const calls = [];
  return {
    calls,
    powershell: async (script) => {
      calls.push(String(script));
      return typeof answer === 'function' ? answer(String(script)) : answer;
    },
  };
}

test('a cancellation token cancels once, tells every listener, and stays cancelled', () => {
  const token = createCancelToken();
  assert.equal(token.shouldContinue(), true);
  const heard = [];
  token.onCancel((why) => heard.push(why));
  assert.equal(token.cancel('stopped'), true);
  assert.equal(token.cancel('stopped'), false, 'the second cancel is a no-op that reports it');
  assert.equal(token.cancelled, true);
  assert.equal(token.shouldContinue(), false);
  assert.deepEqual(heard, ['stopped']);
  // a runner that subscribes late still learns there is nothing to do
  let late = 0;
  token.onCancel(() => { late += 1; });
  assert.equal(late, 1);
});

test('the job registry cancels every running job once and forgets the ones that ended', () => {
  const registry = createJobRegistry();
  const a = registry.begin();
  const b = registry.begin();
  assert.equal(registry.size, 2);
  registry.end(b);
  assert.equal(registry.size, 1);
  assert.equal(registry.cancelAll(), 1, 'only the one still running is stopped');
  assert.equal(a.cancelled, true);
  assert.equal(b.cancelled, false, 'a job that already ended is not cancelled after the fact');
  assert.equal(registry.cancelAll(), 0);
});

test('a stopped user stops the PC care: the change is refused with the shared sentence and journaled', async (t) => {
  const entries = [];
  const journal = (entry) => entries.push(entry);

  const mic = await system.act({ action: 'mic', mute: true }, { stopped: true, journal, lang: 'fr' });
  assert.deepEqual(mic, { ok: false, code: 'stopped', message: refusal('stopped') });

  const clean = await system.act({ action: 'clean' }, { stopped: true, journal, lang: 'en' });
  assert.deepEqual(clean, { ok: false, code: 'stopped', message: refusal('stopped', 'en') });

  // one short label per action, never a path or a file name from the disk
  assert.deepEqual(entries, [
    { kind: 'system', origin: 'care', target: 'micro', outcome: 'refused', reason: 'stopped' },
    { kind: 'system', origin: 'care', target: 'nettoyage', outcome: 'refused', reason: 'stopped' },
  ]);
  assert.ok(entries.every((entry) => typeof entry.target === 'string' && entry.target.length <= 40));
});

test('reading the PC still answers while the actions are stopped', async () => {
  const ram = await system.act({ action: 'info', what: 'ram' }, { stopped: true });
  assert.ok(ram.total > 0);
  assert.equal(ram.code, undefined);
});

test('the global stop ends a running job between two steps, and it never reads as done', async (t) => {
  const original = unkeep.clean;
  // the runner asks the token between steps: here the stop arrives during the first one
  unkeep.clean = async ({ token }) => {
    await new Promise((resolve) => token.onCancel(resolve));
    return { freed: 0, cancelled: true };
  };
  t.after(() => { unkeep.clean = original; });

  const entries = [];
  const pending = system.act({ action: 'clean' }, { journal: (entry) => entries.push(entry) });
  await Promise.resolve(); // the job is registered before its first step
  assert.equal(system.cancelJobs(), 1, 'the stop found the job running');
  const result = await pending;

  assert.equal(result.ok, false);
  assert.equal(result.code, 'stopped');
  assert.equal(result.message, refusal('stopped'));
  assert.deepEqual(entries, [
    { kind: 'system', origin: 'care', target: 'nettoyage', outcome: 'cancelled', reason: 'stopped' },
  ]);
  assert.equal(system.cancelJobs(), 0, 'a finished job is not cancelled a second time');
});

test('a device that changes something hands back the way to put it back: brightness', async () => {
  let level = 40;
  const shell = fakeShell((script) => {
    const target = /Brightness = \[byte\]\$to/.test(script) ? Number(/\$to = [\s\S]*?Min\(100, ([^)]*)\)/.exec(script)[1]) : null;
    if (Number.isFinite(target)) {
      const was = level;
      level = target;
      return `${was}\r\n${level}`;
    }
    return String(level);
  });
  const result = await devices.brightness({ level: 70 }, { powershell: shell.powershell });
  assert.equal(result.level, 70);
  assert.equal(typeof result.undo, 'function');
  assert.equal(result.undoLabel, 'luminosité 40 %');
  assert.equal(await result.undo(), true);
  assert.equal(level, 40, 'the level it had came back');
  assert.match(shell.calls.at(-1), /WmiSetBrightness/);
  assert.match(shell.calls.at(-1), /Brightness = \[byte\]\$to/);
});

test('brightness without a dimmable screen is refused by name, with its sentence', async () => {
  const shell = fakeShell('none');
  const result = await devices.brightness({ by: 20 }, { lang: 'en', powershell: shell.powershell });
  assert.deepEqual(result, { ok: false, code: 'not-found', message: refusal('not-found', 'en'), none: true });
});

test('muting the microphone can be undone, and an unchanged one has nothing to undo', async () => {
  let muted = 1; // 0: on, 1: muted
  const shell = fakeShell((script) => {
    const set = /\[CapriSound\]::Mic\((-?\d)\)/.exec(script);
    if (set && Number(set[1]) !== -1) muted = Number(set[1]);
    return String(muted);
  });
  const on = await devices.mic(false, { powershell: shell.powershell });
  assert.equal(on.muted, false);
  assert.equal(typeof on.undo, 'function');
  assert.equal(on.undoLabel, 'micro coupé', 'the microphone was muted a moment ago');
  assert.equal(await on.undo(), true);
  assert.equal(muted, 1, 'the microphone is muted again');

  // it is already in the state asked for: nothing changes, so there is nothing to put back
  const unchanged = await devices.mic(true, { powershell: shell.powershell });
  assert.equal(unchanged.muted, true);
  assert.equal(unchanged.undo, undefined);
});

test('the sound out of another device: refused when she does not list it, undoable when it changes', async () => {
  const listing = 'A\tSpeakers (Realtek)\t1\nB\tHeadset (Yeti)\t0\n';
  const shell = fakeShell((script) => (/::Use\(/.test(script) ? 'ok' : listing));
  const missing = await devices.useOutput('C', { lang: 'ru', powershell: shell.powershell });
  assert.deepEqual(missing, { ok: false, code: 'not-found', message: refusal('not-found', 'ru') });

  const moved = await devices.useOutput('B', { powershell: shell.powershell });
  assert.equal(moved.ok, true);
  assert.equal(moved.name, 'Headset (Yeti)');
  assert.equal(moved.undoLabel, 'sortie Speakers (Realtek)');
  assert.equal(typeof moved.undo, 'function');
});

test('a startup app switched off hands back the way to switch it back on', async () => {
  const items = JSON.stringify([{ name: 'Spotify', where: 'user', on: true }]);
  const shell = fakeShell((script) => (/ConvertTo-Json/.test(script) ? items : 'ok'));
  const off = await unkeep.setStartup('Spotify', false, { powershell: shell.powershell, run: () => {} });
  assert.equal(off.ok, true);
  assert.equal(off.undoLabel, 'démarrage Spotify');
  assert.equal(await off.undo(), true);
  // the same helper set it back to the value it had
  const writes = shell.calls.filter((script) => /Set-ItemProperty/.test(script));
  assert.equal(writes.length, 2);
  assert.match(writes[0], /\[byte\[\]\]\(@\(3,0,0,0\)/); // off
  assert.match(writes[1], /\[byte\[\]\]\(2,0,0,0/); // on again
});

test('an app Windows keeps for every account is refused by name, for the admin to allow', async () => {
  const items = JSON.stringify([{ name: 'Teams', where: 'machine', on: true }]);
  const shell = fakeShell(items);
  const opened = [];
  const result = await unkeep.setStartup('Teams', false, {
    lang: 'en', powershell: shell.powershell, run: (cmd, args) => opened.push([cmd, ...args]),
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'permission');
  assert.equal(result.admin, true);
  assert.equal(result.message, refusal('permission', 'en'));
  assert.deepEqual(opened, [['taskmgr.exe', '/0', '/startup']], 'the Task Manager is opened for it');
});

test('an unknown startup app is a named refusal, not a silent false', async () => {
  const shell = fakeShell('[]');
  const result = await unkeep.setStartup('Nope', true, { powershell: shell.powershell, run: () => {} });
  assert.deepEqual(result, { ok: false, code: 'not-found', message: refusal('not-found') });
});

test('windows minimized can be restored again, and restored windows minimized', async () => {
  const shell = fakeShell('');
  const down = await system.tidy(false, { win: true, powershell: shell.powershell });
  assert.deepEqual([down.ok, down.undoLabel], [true, 'fenêtres restaurées']);
  assert.equal(await down.undo(), true);
  assert.match(shell.calls[0], /MinimizeAll/);
  assert.match(shell.calls[1], /UndoMinimizeALL/);
  const unsupported = await system.tidy(false, { win: false, powershell: shell.powershell });
  assert.equal(unsupported.code, 'unsupported-platform');
});

test('the dark theme read before the switch is put back with one undo', async () => {
  const shell = fakeShell((script) => (/Get-ItemProperty/.test(script) ? '1' : ''));
  const dark = await system.theme(true, { win: true, powershell: shell.powershell });
  assert.deepEqual([dark.ok, dark.dark, dark.undoLabel], [true, true, 'thème clair']);
  assert.equal(await dark.undo(), true);
  assert.match(shell.calls.at(-1), /AppsUseLightTheme -Value 1/, 'the light theme it had comes back');
});

test('the tray undo still runs the newest inverse and journals it as an undo', async (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  const shell = fakeShell('');
  const tidy = await system.tidy(false, { win: true, powershell: shell.powershell });
  guard.rememberUndo({ label: tidy.undoLabel, undo: tidy.undo });
  assert.equal(guard.undoable().length, 1);
  assert.equal(guard.status().undoable, 1);

  const undone = await guard.undoLast();
  assert.deepEqual(undone, { ok: true, label: 'fenêtres restaurées' });
  const [entry] = guard.entries();
  assert.equal(entry.kind, 'undo');
  assert.equal(entry.outcome, 'executed');
  assert.equal(entry.target, 'fenêtres restaurées');
  assert.equal(guard.undoable().length, 0);
});

test('every PC-care action the stop covers is listed once, and reads are not in it', () => {
  for (const action of ['clean', 'trash', 'updateAll', 'useOutput', 'mic', 'radio', 'brightness', 'launchSetup', 'gameMode', 'power']) {
    assert.equal(system.CHANGES.has(action), true, `${action} changes the PC`);
  }
  for (const action of ['heavy', 'space', 'updates', 'duplicates', 'startup', 'internet', 'info', 'outputs', 'usb']) {
    assert.equal(system.CHANGES.has(action), false, `${action} only reads`);
  }
  assert.ok([...system.CHANGES].every((action) => typeof system.LABELS[action] === 'string' || action === 'volume'));
});
