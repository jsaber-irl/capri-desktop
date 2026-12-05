'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createBridge } = require('../src/main/bridge');
const { configure, EVENTS } = require('../scripts/install-codex-hooks');

function invoke(script, input, port, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'hooks', script)], {
      env: { ...process.env, CAPRI_PORT: String(port), ...env }, windowsHide: true,
    });
    let output = '';
    child.stdout.on('data', (s) => { output += s; });
    child.stderr.on('data', (s) => { output += s; });
    child.on('error', reject);
    child.on('close', (code) => {
      try { assert.equal(code, 0); assert.equal(output, ''); resolve(); } catch (err) { reject(err); }
    });
    child.stdin.end(input);
  });
}

// Load the unchanged browser module tree through file URLs so every relative import,
// including side-effect and transitive imports, resolves using Node's native loader.
// A temporary package scope enables ESM only for this copied test tree; the project
// package type and source modules (including the CommonJS-compatible music catalog)
// remain untouched.
const rendererRoot = path.resolve(__dirname, '../src/renderer');
const testModuleRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-hooks-modules-'));
const testRendererRoot = path.join(testModuleRoot, 'renderer');
fs.cpSync(rendererRoot, testRendererRoot, { recursive: true });
fs.writeFileSync(path.join(testModuleRoot, 'package.json'), JSON.stringify({ type: 'module' }));
test.after(() => fs.rmSync(testModuleRoot, { recursive: true, force: true }));

function moduleUrl(file) {
  const relative = path.relative(rendererRoot, file);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`Test module is outside src/renderer: ${file}`);
  }
  return pathToFileURL(path.join(testRendererRoot, relative)).href;
}

test('Codex activity, approval, completion travel through the real bridge and Brain; Claude still works', async (t) => {
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  const { Brain } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/brain.js')));
  const messages = [];
  const noop = () => {};
  const capri = new Proxy({ windows: { fg: null, wins: [] }, mode: 'idle',
    setMode(mode) { this.mode = mode; }, celebrate({ onSpeak }) { onSpeak(); } },
  { get: (obj, key) => key in obj ? obj[key] : noop });
  const panel = new Proxy({ say(msg) { messages.push(msg); }, setTicker(value) { this.ticker = value; } },
    { get: (obj, key) => key in obj ? obj[key] : noop });
  const brain = new Brain({ capri, panel, bond: {}, voice: { play: noop }, host: { cursor: async () => null }, lang: 'en', assistant: 'codex' });
  t.after(() => clearInterval(brain.thinkTimer));
  const events = [];
  const pending = [];
  const server = createBridge({ port: 0, onEvent(evt) { events.push(evt); pending.push(brain.handle(evt)); } });
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  async function send(name, extra = {}, script = 'capri-codex-hook.js') {
    await invoke(script, JSON.stringify({ hook_event_name: name, session_id: 'shared', cwd: '/project', ...extra }), port);
    await Promise.all(pending);
  }
  await send('UserPromptSubmit', { prompt: 'Run tests' });
  await send('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'npm test' } });
  const session = brain.sessions.get('codex:shared');
  assert.equal(session.working, true);
  assert.equal(session.count, 1);
  assert.equal(panel.ticker.target, 'npm test');
  await send('PermissionRequest', { tool_name: 'Bash', tool_input: { description: 'Allow tests?' } });
  assert.equal(session.waiting, true);
  assert.equal(capri.mode, 'alert');
  assert.equal(messages.at(-1).quote, 'Allow tests?');
  await send('PostToolUse', { tool_name: 'Bash' });
  assert.equal(session.waiting, false);
  assert.equal(capri.mode, 'work');
  await send('Stop', { last_assistant_message: 'Tests passed.' });
  assert.equal(session.working, false);
  assert.equal(capri.mode, 'idle');
  assert.equal(panel.ticker, null);
  assert.equal(messages.at(-1).kind, 'done');
  assert.equal(messages.at(-1).quote, 'Tests passed.');
  await send('PreToolUse', { tool_name: 'apply_patch', tool_input: { command: '*** Update File: a.js\n*** Add File: b.js' } });
  assert.deepEqual([...session.files], ['a.js', 'b.js']);
  await send('PreCompact');
  assert.equal(messages.at(-1).kind, 'info');
  await send('SubagentStart', { agent_type: 'explorer' });
  assert.match(panel.ticker.target, /explorer/);
  await send('SubagentStop', { agent_type: 'explorer' });
  await send('Interrupt');
  assert.equal(session.working, false);
  assert.equal(capri.mode, 'idle');
  assert.equal(messages.at(-1).kind, 'info');
  await send('SessionEnd');
  assert.equal(brain.sessions.has('codex:shared'), false);
  await send('PreToolUse', { tool_name: 'Read' }, 'capri-hook.js');
  assert.equal(brain.sessions.has('shared'), false);
  brain.assistant = 'claude';
  brain.assistants = ['claude'];
  await send('PreToolUse', { tool_name: 'Read', tool_input: { file_path: '/a.js' } }, 'capri-hook.js');
  assert.equal(brain.sessions.get('shared').count, 1);
  assert.equal(events.at(-1).session_id, 'shared');
  const count = events.length;
  for (const raw of ['invalid', 'null', '[]']) await invoke('capri-codex-hook.js', raw, port);
  assert.equal(events.length, count);
});

test('hook exits silently when Capri is unavailable', async () => {
  const server = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve) => server.close(resolve));
  await invoke('capri-codex-hook.js', JSON.stringify({ hook_event_name: 'Stop' }), port);
});

test('Codex onboarding, guide, and chat use Codex in every language; Claude text is preserved', async (t) => {
  globalThis.matchMedia = () => ({ matches: false, addEventListener() {} });
  t.after(() => { delete globalThis.matchMedia; });
  const { LINES, linesFor } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/lines.js')));
  const { Guide } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/guide.js')));
  const { Chat } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/chat.js')));
  const strings = (value) => (typeof value === 'string' ? [value] : value && typeof value === 'object' ? Object.values(value).flatMap(strings) : []);
  for (const lang of Object.keys(LINES)) {
    const text = linesFor(lang, 'codex');
    assert.doesNotMatch(strings(text).join('\n'), /Claude|settings\.json|\.claude/);
    assert.match(text.welcome.about, /Codex/);
    assert.match(text.guide.folder.what, /hooks\.json/);
    assert.equal(linesFor(lang, 'claude'), LINES[lang]);
    assert.match(LINES[lang].welcome.about, /Claude/);
  }
  let installed = 0;
  const shown = [];
  const guide = new Guide({
    capri: { perform() {}, windows: { wins: [] } }, panel: {}, voice: { play() {} },
    host: { installHooks: async () => { installed++; return { ok: true }; } },
    brain: { assistant: 'codex', t: linesFor('en', 'codex'), sessions: new Map() },
  });
  guide.ask = async (msg) => { shown.push(msg); return shown.length === 1 ? 'connect' : 'ok'; };
  await guide.connect();
  assert.equal(installed, 1);
  assert.match(shown[0].quote, /Codex/);
  assert.match(shown[1].quote, /trust/);
  assert.doesNotMatch(JSON.stringify(shown), /Claude/);
  const chat = Object.create(Chat.prototype);
  chat.brain = { assistant: 'codex', lang: 'en', watching: true, context: () => 'Running tests' };
  chat.powers = () => [];
  assert.match(chat.persona(), /keep an eye on Codex/);
  assert.doesNotMatch(chat.persona(), /Claude/);
});

test('installer preserves other hooks, is idempotent, backs up, and uninstalls only Capri', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-hooks-'));
  // `auto` picks Codex only when no other assistant already has her hooks: keep every other home
  // empty, so this does not depend on what is installed on the machine running the tests.
  const others = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-hooks-others-'));
  const keys = ['CODEX_HOME', 'FREEBUFF_AGENTS_HOME', 'OPENCODE_CONFIG_DIR', 'AGY_CONFIG_DIR', 'CLAUDE_CONFIG_DIR'];
  const old = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  process.env.CODEX_HOME = dir;
  for (const [index, key] of keys.slice(1).entries()) process.env[key] = path.join(others, String(index));
  try {
    const file = path.join(dir, 'hooks.json');
    const original = { other: true, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo existing' }] }] } };
    fs.writeFileSync(file, JSON.stringify(original));
    configure();
    const codex = require('../scripts/install-codex-hooks');
    const { assistant } = require('../src/main/assistants');
    assert.equal(codex.status().installed, true);
    assert.equal(assistant('auto').id, 'codex');
    assert.equal(assistant('codex').hooks, codex);
    assert.match(assistant('codex').help, /hooks/);
    assert.equal(assistant('claude').hooks, require('../scripts/install-hooks'));
    const installed = fs.readFileSync(file, 'utf8');
    const parsed = JSON.parse(installed);
    for (const event of EVENTS) assert.ok(parsed.hooks[event].some((g) => g.hooks.some((h) => h.command.includes('capri-codex-hook.js'))));
    assert.equal(parsed.hooks.Stop[0].hooks[0].command, 'echo existing');
    const backupCount = fs.readdirSync(dir).length;
    assert.equal(backupCount, 2);
    configure();
    assert.equal(fs.readFileSync(file, 'utf8'), installed);
    assert.equal(fs.readdirSync(dir).length, backupCount);
    configure(true);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), original);
    fs.writeFileSync(file, '{broken');
    assert.throws(() => configure());
    assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
  } finally {
    for (const key of keys) {
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    }
    // Only the exact temporary directories created above are removed.
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(others, { recursive: true, force: true });
  }
});

test('Antigravity: its events reach her as its own sessions, and its hook never decides for it', async (t) => {
  const events = [];
  const server = createBridge({ port: 0, onEvent(evt) { events.push(evt); } });
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const run = (type, payload) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(__dirname, '..', 'hooks', 'capri-agy-hook.js'), type], {
      env: { ...process.env, CAPRI_PORT: String(port) }, windowsHide: true,
    });
    let out = '';
    child.stdout.on('data', (s) => { out += s; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(JSON.parse(out)) : reject(new Error(`exit ${code}`))));
    child.stdin.end(JSON.stringify(payload));
  });
  const base = { conversationId: 'c1', workspacePaths: ['/project'] };
  // "allow" only means it doesn't block: Antigravity's own approval still applies (never "auto_approve")
  assert.deepEqual(await run('PreToolUse', { ...base, toolCall: { name: 'run_command', args: { CommandLine: 'npm test' } } }), { decision: 'allow' });
  assert.deepEqual(await run('Stop', base), { decision: 'stop' });
  assert.ok(events.length >= 3);
  assert.ok(events.every((e) => e.session_id === 'agy:c1'));
  assert.equal(events[0].tool_input.command, 'npm test');
  assert.equal(events[1].notification_type, 'permission_prompt');

  // she follows it only while it's the assistant she watches
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  const { Brain } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/brain.js')));
  const noop = () => {};
  const stub = (obj) => new Proxy(obj, { get: (o, key) => (key in o ? o[key] : noop) });
  const brain = new Brain({
    capri: stub({ windows: { fg: null, wins: [] }, mode: 'idle', setMode(mode) { this.mode = mode; } }),
    panel: stub({ say() {}, setTicker() {} }), voice: { play: noop }, host: { cursor: async () => null }, lang: 'en', assistant: 'agy',
  });
  t.after(() => clearInterval(brain.thinkTimer));
  await brain.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'agy:c1', cwd: '/project', prompt: 'go' });
  await brain.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'claude-session', cwd: '/other', prompt: 'go' });
  assert.ok(brain.sessions.has('agy:c1'));
  assert.equal(brain.sessions.has('claude-session'), false);
  assert.match(brain.t.guide.claude.there, /Antigravity/);
  const texts = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : []);
  assert.doesNotMatch(texts(brain.t).join('\n'), /Claude|settings\.json/); // what she says, not the keys
});

test('Freebuff: its events reach her as its own sessions, and its hook never decides for it', async (t) => {
  const events = [];
  const server = createBridge({ port: 0, onEvent(evt) { events.push(evt); } });
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const port = server.address().port;
  const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-freebuff-log-'));
  t.after(() => fs.rmSync(logDir, { recursive: true, force: true }));
  const send = (evt) => invoke('capri-freebuff-hook.js', JSON.stringify(evt), port, { TMPDIR: logDir });

  await send({ hook_event_name: 'PreToolUse', session_id: 's1', cwd: '/project', tool_name: 'run_terminal_command', tool_input: { command: 'npm test' } });
  await send({ hook_event_name: 'PostToolUse', session_id: 's1', cwd: '/project', tool_name: 'read_files', tool_input: { file_path: '/project/a.js' } });
  await send({ hook_event_name: 'PostToolUse', session_id: 's1', cwd: '/project', tool_name: 'write_file', tool_input: { file_path: '/project/b.js' }, error: 'disk full' });

  // observe only: no output, exit 0, and Freebuff's own tool names told to Capri once
  assert.deepEqual(events.map((e) => [e.session_id, e.hook_event_name, e.tool_name]), [
    ['freebuff:s1', 'PreToolUse', 'Bash'],
    ['freebuff:s1', 'PostToolUse', 'Read'],
    ['freebuff:s1', 'PostToolUseFailure', 'Write'],
  ]);
  assert.equal(events[0].tool_input.command, 'npm test');
  assert.equal(events[1].tool_input.file_path, '/project/a.js');
  assert.equal(events[2].tool_input.file_path, '/project/b.js');
  assert.equal(events[2].error, 'disk full');

  // the hook's own side of the story: names and delivery only, never the command, path or output
  const hookLog = fs.readFileSync(path.join(logDir, 'capri-freebuff-hook.log'), 'utf8');
  assert.match(hookLog, /freebuff-hook adapt/);
  assert.match(hookLog, /freebuff-hook response .*"status":200/);
  assert.doesNotMatch(hookLog, /npm test|\/project|disk full/);

  // a payload it cannot read is dropped in silence rather than holding Freebuff up
  const count = events.length;
  for (const raw of ['invalid', 'null', '[]', '{"hook_event_name":5}']) await invoke('capri-freebuff-hook.js', raw, port);
  assert.equal(events.length, count);

  // she follows it only while it's the assistant she watches
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  const { Brain } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/brain.js')));
  const noop = () => {};
  const stub = (obj) => new Proxy(obj, { get: (o, key) => (key in o ? o[key] : noop) });
  const brain = new Brain({
    capri: stub({ windows: { fg: null, wins: [] }, mode: 'idle', setMode(mode) { this.mode = mode; } }),
    panel: stub({ say() {}, setTicker() {} }), voice: { play: noop }, host: { cursor: async () => null }, lang: 'en', assistant: 'freebuff',
  });
  t.after(() => clearInterval(brain.thinkTimer));
  await brain.handle(events[0]);
  await brain.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'claude-session', cwd: '/other', prompt: 'go' });
  assert.ok(brain.sessions.has('freebuff:s1'));
  assert.equal(brain.sessions.has('claude-session'), false);

  // what she says about it is Freebuff's, in her three languages
  const { linesFor } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/lines.js')));
  const texts = (v) => (typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(texts) : []);
  for (const lang of ['fr', 'en', 'ru']) {
    const text = linesFor(lang, 'freebuff');
    assert.match(text.welcome.about, /Freebuff/);
    assert.match(text.guide.folder.what, /hooks\.json/);
    assert.doesNotMatch(texts(text).join('\n'), /Claude|settings\.json|\.claude/);
  }
  assert.match(brain.t.guide.claude.there, /Freebuff/);
  assert.doesNotMatch(texts(brain.t).join('\n'), /Claude|settings\.json/);

  // without Capri listening, the hook still leaves Freebuff alone
  const closed = require('node:net').createServer().listen(0, '127.0.0.1');
  await once(closed, 'listening');
  const deadPort = closed.address().port;
  await new Promise((resolve) => closed.close(resolve));
  await invoke('capri-freebuff-hook.js', JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'read_files' }), deadPort);
});

test('Freebuff: a cut-short celebration cannot swallow the done line', async (t) => {
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  const { Brain } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/brain.js')));
  const noop = () => {};
  const stub = (obj) => new Proxy(obj, { get: (o, key) => (key in o ? o[key] : noop) });
  const said = [];
  const brain = new Brain({
    capri: stub({
      windows: { fg: null, wins: [] }, mode: 'idle', setMode(mode) { this.mode = mode; },
      celebrate() { /* the victory act is cut before it reaches its speak cue */ },
    }),
    panel: stub({ say: (msg) => said.push(msg), setTicker() {} }),
    // The real Bond has no add(): a completion must never depend on one.
    bond: {},
    voice: { play: noop }, host: { cursor: async () => null }, lang: 'en', assistant: 'freebuff',
  });
  t.after(() => clearInterval(brain.thinkTimer));
  t.mock.timers.enable({ apis: ['setTimeout'] });

  await brain.handle({ hook_event_name: 'PreToolUse', session_id: 'freebuff:cut', cwd: '/p', tool_name: 'Read' });
  const session = brain.sessions.get('freebuff:cut');
  session.count = 3; // a big job goes through the victory act
  brain.finishQuiet(session);
  assert.equal(brain.capri.mode, 'idle', 'a completion always returns her to idle');
  assert.notEqual(said.at(-1)?.kind, 'done', 'the panel waits for the celebration');

  t.mock.timers.tick(6000);
  assert.equal(said.at(-1)?.kind, 'done', 'the done line still comes when the act is cut');
  assert.equal(session.working, false);
});

test('Freebuff installer preserves other hooks, is idempotent, backs up, and uninstalls only Capri', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-freebuff-hooks-'));
  const old = process.env.FREEBUFF_AGENTS_HOME;
  process.env.FREEBUFF_AGENTS_HOME = dir;
  try {
    const freebuff = require('../scripts/install-freebuff-hooks');
    const file = path.join(dir, 'hooks.json');
    const original = {
      hooks: {
        PreToolUse: [{ hooks: [{ type: 'command', command: 'echo existing' }] }],
        Stop: [{ hooks: [{ type: 'command', command: 'echo stop' }] }],
      },
    };
    fs.writeFileSync(file, JSON.stringify(original));
    freebuff.install();
    const installed = JSON.parse(fs.readFileSync(file, 'utf8'));
    // only the two events Freebuff runs today are written, beside the file's own hook
    assert.deepEqual(Object.keys(installed.hooks).sort(), ['PostToolUse', 'PreToolUse', 'Stop']);
    for (const event of freebuff.EVENTS) {
      assert.ok(installed.hooks[event].some((g) => g.hooks.some((h) =>
        h.type === 'command' && h.command.includes('capri-freebuff-hook.js') && h.timeout === 3)));
    }
    assert.equal(installed.hooks.PreToolUse[0].hooks[0].command, 'echo existing');
    assert.deepEqual(installed.hooks.Stop, original.hooks.Stop);
    // Freebuff only runs a hook whose command it can show whole: plain ASCII, one line
    for (const hook of [...installed.hooks.PreToolUse, ...installed.hooks.PostToolUse].flatMap((g) => g.hooks)) {
      assert.match(hook.command, /^[\x20-\x7e]+$/);
    }
    assert.equal(freebuff.status().installed, true);
    assert.deepEqual(freebuff.status().events.sort(), ['PostToolUse', 'PreToolUse']);

    const before = fs.readFileSync(file, 'utf8');
    const files = fs.readdirSync(dir).length;
    freebuff.install();
    assert.equal(fs.readFileSync(file, 'utf8'), before); // already installed: no second entry, no backup spam
    assert.equal(fs.readdirSync(dir).length, files);

    freebuff.uninstall();
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), original);
    assert.equal(freebuff.status().installed, false);

    // a file it cannot understand, or a shape it must not rewrite, is left exactly as it was
    for (const bad of ['{broken', JSON.stringify({ hooks: [] })]) {
      fs.writeFileSync(file, bad);
      assert.throws(() => freebuff.install());
      assert.equal(fs.readFileSync(file, 'utf8'), bad);
    }
  } finally {
    if (old === undefined) delete process.env.FREEBUFF_AGENTS_HOME; else process.env.FREEBUFF_AGENTS_HOME = old;
    // Only the exact temporary directory created above is removed.
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Freebuff is an assistant she can watch, and auto picks the one whose hooks are in', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capri-freebuff-assistant-'));
  const keys = ['FREEBUFF_AGENTS_HOME', 'CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'OPENCODE_CONFIG_DIR', 'AGY_CONFIG_DIR'];
  const old = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  keys.forEach((key, index) => { process.env[key] = path.join(dir, `${index}-${key}`); });
  try {
    const freebuff = require('../scripts/install-freebuff-hooks');
    const { assistant, resolveAssistant, ASSISTANTS } = require('../src/main/assistants');
    const { ASSISTANT_NAMES } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/lines.js')));

    assert.deepEqual(Object.keys(ASSISTANTS).sort(), ['agy', 'claude', 'codex', 'freebuff', 'opencode']);
    assert.equal(assistant('freebuff').name, 'Freebuff');
    assert.equal(assistant('freebuff').hooks, freebuff);
    assert.match(assistant('freebuff').help, /freebuff/i);
    assert.equal(ASSISTANT_NAMES.freebuff, 'Freebuff');

    // nothing installed anywhere: her fallback is one of the two she started with
    assert.notEqual(resolveAssistant('auto'), 'freebuff');
    freebuff.install();
    assert.equal(resolveAssistant('freebuff'), 'freebuff');
    assert.equal(resolveAssistant('auto'), 'freebuff');
    assert.equal(assistant('auto').id, 'freebuff');
    freebuff.uninstall();
    assert.notEqual(resolveAssistant('auto'), 'freebuff');
  } finally {
    for (const key of keys) {
      if (old[key] === undefined) delete process.env[key]; else process.env[key] = old[key];
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('once a hook is installed, she says how to accept it in that very app', async () => {
  const { linesFor } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/lines.js')));
  assert.match(linesFor('en', 'claude').hooksOk, /\/hooks/, 'Claude Code: the review menu');
  assert.match(linesFor('en', 'codex').hooksOk, /\/hooks/, 'Codex: the trust review');
  assert.match(linesFor('en', 'agy').hooksOk, /new conversation/i, 'Antigravity: a new conversation');
  assert.match(linesFor('en', 'opencode').hooksOk, /restart OpenCode/i, 'OpenCode: a restart');
  assert.match(linesFor('en', 'freebuff').hooksOk, /Settings → Hooks/, 'Freebuff: its own switch');
  assert.doesNotMatch(linesFor('en', 'freebuff').hooksOk, /Claude/);
  for (const lang of ['fr', 'ru']) {
    for (const id of ['claude', 'codex', 'agy', 'opencode', 'freebuff']) {
      assert.ok(linesFor(lang, id).hooksOk.length > 20, `${lang}: ${id} has its own steps`);
    }
  }
});

test('Freebuff sends no end of turn: a task opens at its first tool and closes when the tools go quiet', async (t) => {
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  const { Brain } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/brain.js')));
  const { Mission } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/mission.js')));
  const noop = () => {};
  const stub = (obj) => new Proxy(obj, { get: (o, key) => (key in o ? o[key] : noop) });
  const said = [];
  const tickers = [];
  const panel = stub({ say: (msg) => said.push(msg), setTicker: (action) => tickers.push(action) });
  const brain = new Brain({
    capri: stub({ windows: { fg: null, wins: [] }, mode: 'idle', setMode(mode) { this.mode = mode; } }),
    panel, voice: { play: noop }, host: { cursor: async () => null }, mission: new Mission(), lang: 'en', assistant: 'freebuff',
  });
  t.after(() => clearInterval(brain.thinkTimer));

  await brain.handle({ hook_event_name: 'PreToolUse', session_id: 'freebuff:turn', cwd: '/rps', tool_name: 'Bash', tool_input: { command: 'npm test' } });
  const session = brain.sessions.get('freebuff:turn');
  assert.equal(brain.mission.day.prompts, 1, 'a task opened by a tool still counts a prompt');
  assert.equal(brain.mission.day.actions, 1);
  assert.ok(session.taskStart, 'the task started');
  assert.equal(brain.mission.day.missions, 0);
  assert.equal(tickers.at(-1).path, '/rps', 'the ticker knows the project a click should open');
  assert.ok(session.doneTimer, 'a tool that never completes still arms a fallback');

  const shownBefore = tickers.length;
  await brain.handle({ hook_event_name: 'PostToolUse', session_id: 'freebuff:turn', tool_name: 'Bash', tool_input: { command: 'npm test' } });
  assert.ok(session.doneTimer, 'a quiet timer waits for the end of the turn');
  assert.equal(tickers.length, shownBefore, 'a finished tool does not announce the whole action as done');
  assert.notEqual(tickers.at(-1).verb, 'DONE');
  assert.equal(tickers.at(-1).path, '/rps');
  assert.equal(tickers.at(-1).assistant, 'freebuff', 'the ticker knows the application a click brings forward');

  // Freebuff silence is not "thinking": the turn end is what silence means
  session.seen = Date.now() - 30000;
  const before = tickers.length;
  brain.thinkTick();
  assert.equal(tickers.length, before, 'no thinking countdown replaces a finished action');

  brain.finishQuiet(session); // the deadline, without waiting 20 seconds for it
  assert.equal(brain.mission.day.missions, 1, 'the mission is counted');
  assert.equal(session.working, false);
  assert.equal(session.doneTimer, 0);
  assert.equal(said.at(-1).kind, 'done');

  // a parallel tool finishing just after the turn closed is that turn's tail: no second "done"
  const promptsAfter = brain.mission.day.prompts;
  await brain.handle({ hook_event_name: 'PostToolUse', session_id: 'freebuff:turn', tool_name: 'Read', tool_input: { file_path: '/rps/a.js' } });
  assert.equal(session.working, false, 'a late completion does not reopen the turn');
  assert.equal(brain.mission.day.prompts, promptsAfter);
  assert.equal(brain.mission.day.missions, 1);
  assert.ok(!session.doneTimer, 'and it does not arm another announcement');

  // the report card is no longer empty, and says what happened
  brain.report();
  const card = said.at(-1);
  assert.equal(card.kind, 'report');
  assert.equal(card.report.hero.value, 1);
  assert.match(card.report.foot, /1 prompt/);

  // the next tool opens a new task, counted on its own
  await brain.handle({ hook_event_name: 'PreToolUse', session_id: 'freebuff:turn', cwd: '/rps', tool_name: 'Read', tool_input: { file_path: '/rps/a.js' } });
  assert.equal(brain.mission.day.prompts, 2);
  assert.equal(brain.sessions.get('freebuff:turn').count, 1);
  // a completion from the previous turn must not stretch this one's fallback to ten minutes
  assert.equal(session.doneTimer._idleTimeout, 90000);

  // a completed tool with no prompt event before it (she started watching mid-turn) opens the task
  await brain.handle({ hook_event_name: 'PostToolUse', session_id: 'freebuff:mid', cwd: '/api', tool_name: 'Bash', tool_input: { command: 'ls' } });
  assert.equal(brain.mission.day.prompts, 3);
  assert.ok(brain.sessions.get('freebuff:mid').doneTimer);
});

// An end-of-turn hook is never second-guessed by the quiet timer.
test('with an assistant that has a Stop hook, only Stop ends the task', async (t) => {
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  const { Brain } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/brain.js')));
  const { Mission } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/mission.js')));
  const noop = () => {};
  const stub = (obj) => new Proxy(obj, { get: (o, key) => (key in o ? o[key] : noop) });
  const brain = new Brain({
    capri: stub({ windows: { fg: null, wins: [] }, mode: 'idle', setMode(mode) { this.mode = mode; } }),
    panel: stub({ say: noop, setTicker: noop }), voice: { play: noop }, host: { cursor: async () => null },
    mission: new Mission(), lang: 'en', assistant: 'codex',
  });
  t.after(() => clearInterval(brain.thinkTimer));
  await brain.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'codex:t', cwd: '/api', prompt: 'go' });
  const session = brain.sessions.get('codex:t');
  await brain.handle({ hook_event_name: 'PostToolUse', session_id: 'codex:t', tool_name: 'Bash', tool_input: { command: 'npm test' } });
  assert.ok(!session.doneTimer, 'no quiet timer for an assistant that says when it is done');
  await brain.handle({ hook_event_name: 'Stop', session_id: 'codex:t' });
  assert.equal(brain.mission.day.missions, 1);
  assert.equal(brain.mission.day.prompts, 1, 'the prompt is counted once, by its own event');
  assert.ok(!session.doneTimer);
});

test('several assistants can be watched at once; unknown names are dropped', () => {
  const { watching } = require('../src/main/assistants');
  assert.deepEqual(watching('claude', ['codex', 'freebuff']), ['codex', 'freebuff']);
  assert.deepEqual(watching('claude', ['freebuff', 'freebuff', 'nope', 'agy']), ['freebuff', 'agy'], 'deduped, unknown id dropped');
  // nothing ticked (or nothing valid): the one picked in her menu, as before
  assert.deepEqual(watching('agy', []), ['agy']);
  assert.deepEqual(watching('agy', null), ['agy']);
  assert.deepEqual(watching('codex', ['nope']), ['codex']);
  assert.deepEqual(watching('claude', ['claude', 'codex']), ['claude', 'codex'], 'the first ticked is the one she talks about');
});

test('Capri follows every assistant ticked in her menu, and only those', async (t) => {
  globalThis.matchMedia = () => ({ matches: false });
  t.after(() => { delete globalThis.matchMedia; });
  const { Brain } = await import(moduleUrl(path.join(__dirname, '../src/renderer/js/brain.js')));
  const noop = () => {};
  const stub = (obj) => new Proxy(obj, { get: (o, key) => (key in o ? o[key] : noop) });
  const rivals = [];
  const brain = new Brain({
    capri: stub({ windows: { fg: null, wins: [] }, mode: 'idle', setMode(mode) { this.mode = mode; } }),
    panel: stub({ say() {}, setTicker() {} }), voice: { play: noop }, host: { cursor: async () => null }, lang: 'en', assistant: 'claude',
  });
  brain.assistants = ['claude', 'freebuff'];
  brain.onRival = (id) => rivals.push(id);
  t.after(() => clearInterval(brain.thinkTimer));

  await brain.handle({ hook_event_name: 'UserPromptSubmit', session_id: 'freebuff:s1', cwd: '/rps', prompt: 'go' });
  await brain.handle({ hook_event_name: 'PreToolUse', session_id: 'plain', cwd: '/desk', tool_name: 'Read', tool_input: { file_path: '/desk/a.js' } });
  await brain.handle({ hook_event_name: 'PreToolUse', session_id: 'codex:c1', cwd: '/api', tool_name: 'Bash', tool_input: { command: 'npm test' } });
  await brain.handle({ hook_event_name: 'PreToolUse', session_id: 'agy:a1', cwd: '/ui', tool_name: 'Read', tool_input: {} });

  // the two ticked ones are hers, the others are rivals (and not sessions)
  assert.deepEqual([...brain.sessions.keys()].sort(), ['freebuff:s1', 'plain']);
  assert.deepEqual(rivals, ['codex', 'gemini'], 'agy is still reported as Gemini, as before');
  assert.equal(brain.sessions.get('freebuff:s1').assistant, 'freebuff');
  assert.equal(brain.sessions.get('plain').assistant, 'claude');
  // what she says about the work names the assistant it comes from
  assert.match(brain.context(), /Freebuff is working on rps/);
  assert.match(brain.context(), /Claude is working on desk/);
  assert.equal(brain.name, 'Claude', 'the first ticked is the one she talks about');
});
