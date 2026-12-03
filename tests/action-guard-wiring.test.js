'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createActionGuard } = require('../src/main/action-guard');
const { createComputerControl } = require('../src/main/computer-control');

const bounds = { x: 0, y: 0, width: 1000, height: 500 };

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-guard-wiring-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function harness(t, { guard = null, performClick = async () => ({ ok: true }) } = {}) {
  const handlers = new Map();
  const frame = {};
  const shots = [];
  class FakeWindow {
    constructor(options = {}) {
      this.options = options;
      this.webContents = { mainFrame: frame, once() {}, send() {} };
      FakeWindow.instances.push(this);
    }
    loadURL() {}
    once() {}
    on() {}
    isDestroyed() { return false; }
    show() {}
    showInactive() {}
    hide() {}
    close() {}
    setSize() {}
    setPosition() {}
    setIgnoreMouseEvents() {}
  }
  FakeWindow.instances = [];
  const service = createComputerControl({
    BrowserWindow: FakeWindow,
    ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
    desktopCapturer: {
      getSources: async () => {
        shots.push(1);
        return [{ display_id: '1', thumbnail: { isEmpty: () => false, toJPEG: () => Buffer.from('image'), toDataURL: () => 'data:image/png;base64,c2NyZWVu' } }];
      },
    },
    screen: { getPrimaryDisplay: () => ({ id: 1, size: { width: 1000, height: 500 }, bounds, workArea: bounds }) },
    systemPreferences: {},
    config: { load: () => ({ computerControl: true, provider: 'openai' }) },
    llm: { see: async () => '{"x":500,"y":300,"confidence":0.9,"target":"Enregistrer"}' },
    performClick,
    guard,
    platform: 'win32',
    preload: 'control-preload.js',
    confirmPreload: 'confirm-preload.js',
  });
  service.show();
  const control = FakeWindow.instances[0];
  const event = { sender: control.webContents, senderFrame: frame };
  t.after(() => service.close?.());
  return { handlers, event, shots, service, FakeWindow };
}

test('a stopped guard refuses a proposal before any screen capture or provider call', async (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  guard.stop();
  const { handlers, event, shots } = harness(t, { guard });
  const result = await handlers.get('computer-control:propose-click')(event, 'le bouton Enregistrer');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'stopped');
  assert.match(result.error, /reprenez-les depuis le menu actions/i);
  assert.equal(shots.length, 0, 'a refused action never captures the screen');
  assert.equal(guard.entries()[0].outcome, 'refused');
});

test('a click located in an excluded zone is refused without a confirmation window', async (t) => {
  const guard = createActionGuard({
    userData: fixture(t),
    exclusions: [{ x: 450, y: 100, width: 200, height: 200 }], // covers the model's point, 500x150
  });
  const clicked = [];
  const { handlers, event, FakeWindow } = harness(t, { guard, performClick: async (point) => { clicked.push(point); return { ok: true }; } });

  const result = await handlers.get('computer-control:propose-click')(event, 'le bouton Enregistrer');
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'excluded');
  assert.match(result.error, /zone exclue/i);
  assert.equal(clicked.length, 0);
  assert.equal(FakeWindow.instances.some((w) => w.options.title === 'Capri // Autorisation requise'), false);
  const [entry] = guard.entries();
  assert.equal(entry.outcome, 'refused');
  assert.equal(entry.reason, 'excluded');
});

test('a locked profile refuses the proposal, and an allowed click is journaled once', async (t) => {
  const dir = fixture(t);
  const guard = createActionGuard({ userData: dir });
  guard.setProfile('locked');
  const refusedHarness = harness(t, { guard });
  const refused = await refusedHarness.handlers.get('computer-control:propose-click')(refusedHarness.event, 'le bouton Enregistrer');
  assert.equal(refused.reason, 'locked');
  assert.equal(refusedHarness.shots.length, 0);

  guard.resume();
  guard.setProfile('cautious');
  const clicked = [];
  const { handlers, event } = harness(t, { guard, performClick: async (point) => { clicked.push(point); return { ok: true }; } });
  const proposal = await handlers.get('computer-control:propose-click')(event, 'le bouton Enregistrer');
  assert.equal(proposal.ok, true);
  const notice = Array.from(handlers.keys()).includes('computer-control:confirm-click');
  assert.ok(notice);
  const done = await handlers.get('computer-control:confirm-click')(event, proposal.plan.id);
  assert.deepEqual(done, { ok: true });
  assert.deepEqual(clicked, [{ x: 500, y: 150 }]);
  const executed = guard.entries().filter((entry) => entry.outcome === 'executed');
  assert.equal(executed.length, 1);
  assert.equal(executed[0].target, 'Enregistrer');
  assert.equal(executed[0].origin, 'confirmation');
  assert.equal(guard.status().usedLastHour, 1);
});

test('the global stop cancels a pending plan and blocks the confirmation handler', async (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  const clicked = [];
  const { handlers, event } = harness(t, { guard, performClick: async (point) => { clicked.push(point); return { ok: true }; } });
  const proposal = await handlers.get('computer-control:propose-click')(event, 'le bouton Enregistrer');
  assert.equal(proposal.ok, true);
  const stopped = await handlers.get('computer-control:stop')(event);
  assert.deepEqual(stopped, { ok: true, stopped: true });
  assert.equal(guard.stopped(), true);
  const late = await handlers.get('computer-control:confirm-click')(event, proposal.plan.id);
  assert.equal(late.ok, false);
  assert.equal(clicked.length, 0, 'nothing is clicked after the stop');
  assert.equal(guard.entries().some((entry) => entry.outcome === 'cancelled'), true);
});

test('refusal by the user is journaled and never reaches the platform adapter', async (t) => {
  const guard = createActionGuard({ userData: fixture(t) });
  const clicked = [];
  const { handlers, event, FakeWindow } = harness(t, { guard, performClick: async (point) => { clicked.push(point); return { ok: true }; } });
  const proposal = await handlers.get('computer-control:propose-click')(event, 'le bouton Enregistrer');
  const notice = FakeWindow.instances.find((item) => item.options.title === 'Capri // Autorisation requise');
  const noticeEvent = { sender: notice.webContents, senderFrame: event.senderFrame };
  assert.deepEqual(await handlers.get('computer-control:reject-click')(noticeEvent, proposal.plan.id), { ok: true });
  assert.equal(clicked.length, 0);
  assert.equal(guard.entries()[0].outcome, 'refused');
  assert.equal(guard.entries()[0].reason, 'user');
});
