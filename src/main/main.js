'use strict';

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');
const { spawn: spawnProgram, execFile } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const {
  app, BrowserWindow, Tray, Menu, ipcMain, screen, protocol, net, shell, globalShortcut, nativeImage, Notification,
  desktopCapturer, session, systemPreferences,
  clipboard, ClipboardItem, dialog, powerMonitor,
} = require('electron');
const packageInfo = require('../../package.json');
const { checkboxState, platformAvailable, platformCheckbox } = require('./menu-state');
const { trayTemplate, platformNote } = require('./tray-sections');
const { devLog } = require('./logger');

const config = require('./config');
const { TRAY, LANGS } = require('./labels');
const { createBridge } = require('./bridge');
const { startWindowWatch } = require('./windows');
const { findRivalTitle, parseLinuxWindows } = require('./ai-title');
const { createMover } = require('./mover');
const llm = require('./llm');
const setup = require('./setup');
const localEars = require('./ears-local'); // her ears on this PC (sherpa-onnx): the model folder and the local tool
const sizes = require('./sizes'); // her five sizes, Tiny to Giant
const apps = require('./apps');
const system = require('./system');
const launch = require('./launch');
const tts = require('./tts');
const { Chatterbox } = require('./chatterbox');
const { Piper } = require('./piper');
const hardware = require('./hardware');
const { needsRaise } = require('./stacking');
const { OllamaHost } = require('./ollama-host');
const ollama = require('./ollama');
const tuner = require('./tune');
const { createSample } = require('./voice-sample');
const { Provision } = require('./provision');
const { createInstalled } = require('./installed');
const { Cleanup } = require('./cleanup');
const nodeCheck = require('./node-check');
const { createPrepare } = require('./prepare');
const { createHub } = require('./hub');
const personalityLib = require('./personality');
const { AUTOMATION_TARGETS, createMacPermissionsWindow, macPermissionsMenuItem, listMacWindows } = require('./mac-permissions');
const { createIncomingCall } = require('./incoming-call');
const { createChessWindow } = require('./chess-window');
const { createGamesWindow } = require('./games-window');
const { createGameCommandsWindow } = require('./game-commands-window');
const { createDrawWindow } = require('./draw-window');
const { createComputerControl } = require('./computer-control');
const { createZonePicker } = require('./zone-picker');
const { createVoiceDiagnostics } = require('./voice-diagnostics');
const { createActionGuard, DEFAULT_PROFILE: DEFAULT_ACTION_PROFILE, refusalMessage } = require('./action-guard');
const { actionMenuItems } = require('./action-menu');
const { moverRefusal } = require('./refusals');
const { createDataWindow } = require('./data-window');
const { createEditorWindow } = require('./editor-window');
const assistantApps = require('./assistant-apps');
const { createActionJournalWindow } = require('./action-journal-window');
const { createPrivacyTools } = require('./privacy-tools');
const { createMusicPlayer } = require('./music-player');
const { createTranslationWindow } = require('./translation-window');
const { createDataMods } = require('./data-mods');
const { readCatalog, createRatings, fetchModBytes } = require('./mods-catalog');
const { createModsWindow } = require('./mods-window');
const { createSkins } = require('./skins');
const { createVersionWindow } = require('./version-window');
const { createUpdateManager } = require('./update-manager');
const { runUpdateHelper, recordFailure } = require('./update-helper');
const { createStructuredMemory } = require('./structured-memory');
const { createScreenMemory } = require('./screen-memory');
const { translatePage } = require('./translation-page');
const { translateDocument } = require('./translation-document');
const { readActivePage } = require('./active-page');
const { createTextDocument } = require('./documents');
const { search: searchFiles, open: openFile, screenshot: takeScreenshot } = require('./files');

let remindersClass = null;
async function remindersCtor() {
  if (!remindersClass) {
    const mod = await import('../renderer/js/reminders.mjs');
    remindersClass = mod.Reminders;
  }
  return remindersClass;
}
const { openVideoSearch } = require('./video-search');
const { openWebSearch, quickWebAnswer } = require('./web-search');
const { installNavigationGuards } = require('./electron-security');
const { createFarewell } = require('./farewell');
const { showDesktopNotification } = require('./desktop-notification');
const stt = require('./stt');
const vision = require('./screen');
const control = require('./control');
const { startMediaWatch } = require('./media');
const { createMusicController, createPlatformAdapters } = require('./music-control');
const { createLyrics } = require('./lyrics');
const { createBrowserMedia } = require('./browser-media');
const { createBrowserTabCloser } = require('./browser-tabs');
const { createTerminal, safeOpenFile, safeOpenPath } = require('./terminal');
const { ASSISTANTS, assistant, watching } = require('./assistants');
const { startDiscordPresence, stopDiscordPresence } = require('./discord-presence');
// Every assistant she follows at once (her menu's ticks); the first is the one she talks about.
const activeAssistantIds = () => watching(config.load().assistant, config.load().assistants);
const activeAssistant = () => assistant(activeAssistantIds()[0]); // Claude Code, Codex, Antigravity, OpenCode or Freebuff
const activeHooks = (id = activeAssistant().id) => assistant(id).hooks;
const demoSteps = require('../../scripts/demo-sequence');

const ROOT = path.resolve(__dirname, '..', '..');
const DEV = process.argv.includes('--dev');
const PORT = Number(process.env.CAPRI_PORT) || 47823;
const SOUND_EXT = /\.(mp3|wav|ogg|m4a)$/i;
let cpuSample = null;

const OLLAMA_SITE = 'https://ollama.com';
function cpuLoad() {
  const cpus = os.cpus();
  const total = cpus.reduce((sum, cpu) => sum + Object.values(cpu.times).reduce((a, b) => a + b, 0), 0);
  const idle = cpus.reduce((sum, cpu) => sum + cpu.times.idle, 0);
  const previous = cpuSample;
  cpuSample = { total, idle };
  if (!previous) return 0;
  const totalDelta = total - previous.total;
  return totalDelta > 0 ? Math.round((1 - (idle - previous.idle) / totalDelta) * 100) : 0;
}
/** Crée un texte neuf dans Documents puis demande à Launch Services d’ouvrir TextEdit. */
function createUserTextDocument(filename, content) {
  return createTextDocument({
    filename, content, directory: app.getPath('documents'), platform: process.platform,
    openTextEdit: (file) => new Promise((resolve) => execFile('open', ['-a', 'TextEdit', '--', file], { timeout: 15000 }, (err) => resolve(err ? { ok: false, error: err.message } : { ok: true }))),
  });
}
/** Ouvre une recherche YouTube triée par date dans le navigateur demandé ou par défaut. */
function performVideoSearch(request = {}) {
  return openVideoSearch({
    creator: request.creator,
    browser: request.browser,
    platform: process.platform,
    openExternal: (url) => shell.openExternal(url),
    openInBrowser: (browser, url) => new Promise((resolve, reject) => {
      execFile('open', ['-a', browser, url], { timeout: 15000 }, (error) => error ? reject(error) : resolve());
    }),
  });
}
// her colours (renderer themes.js), in the order of her menu
const THEMES = ['classic', 'netrunner', 'toxic', 'violet', 'gold', 'sakura', 'ghost', 'mood'];
const WINDOW_THEMES = ['classic', 'nightcity'];
// which saved key each voice engine uses (OpenAI's is the same one as her chat's)
const TTS_KEYS = { openai: 'openai', elevenlabs: 'elevenlabs', fish: 'fish', custom: 'tts' };
// her voice (Chatterbox) and her mind (Ollama), models on this PC: she finds their folders next to her, starts
// them, keeps them, and gets them ready when something is missing (provision.js, shown by prepare.js)
const placesNextToHer = () => {
  // next to her first (her folder, the one she was started from), then the places a folder gets put
  const place = (name) => { try { return app.getPath(name); } catch { return ''; } };
  return [path.dirname(process.execPath), ROOT, path.resolve(ROOT, '..'), process.env.PORTABLE_EXECUTABLE_DIR, process.cwd(), place('desktop'), place('downloads'), place('documents'), place('home')]
    .filter(Boolean).filter((p, i, all) => all.indexOf(p) === i);
};
let overlay = null; // her window
let screenTransitionTarget = null;
let terminalWin = null;
let terminalBounds = null;
let terminalExpandedBounds = null;
let terminalIsCompact = false;
let macPermissions = null;
let dataMods = null;
const pendingModImports = new Map();
const pendingAccessorySelections = new Map();
const pendingMusicSelections = new Map();
const MOD_IMPORT_CONFIRMATION_TTL = 5 * 60 * 1000;
const ACCESSORY_SELECTION_TTL = 5 * 60 * 1000;
function dataModsNow() {
  return dataMods ||= createDataMods({
    userData: app.getPath('userData'),
    platform: process.platform,
    projectModsDir: app.isPackaged ? null : path.join(app.getAppPath(), 'mods'),
    // The starter modes that ship with her: beside the sources, or in the packaged resources.
    // Read only, and never the folder her installed modes are written to.
    bundledDir: path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'mods', 'bundled'),
  });
}
// Her appearance skins: PNG layers over the mascot, one active at a time (skins.js, data only).
let skins = null;
function skinsNow() {
  return skins ||= createSkins({ userData: app.getPath('userData') });
}
// A skin change reaches the overlay twice: the Mods tab refreshes its list, and the mascot repaints
// with (or without) the active skin's layers.
function skinsChanged() {
  const next = rendererConfig();
  toOverlay('mods:changed', next);
  if (overlay && !overlay.isDestroyed()) overlay.webContents.send('capri:config', next);
}
function stageDataModImport(file) {
  const manager = dataModsNow();
  const duplicate = manager.findDuplicate(file);
  if (!duplicate) return { ok: true, mod: modSummary(manager.import(file)) };
  const now = Date.now();
  for (const [token, pending] of pendingModImports) {
    if (pending.expiresAt <= now) pendingModImports.delete(token);
  }
  while (pendingModImports.size >= 16) pendingModImports.delete(pendingModImports.keys().next().value);
  const confirmationToken = randomUUID();
  pendingModImports.set(confirmationToken, { file, expiresAt: now + MOD_IMPORT_CONFIRMATION_TTL });
  const { name, version, copyName } = duplicate;
  return { ok: false, needsConfirmation: true, confirmationToken, duplicate: { name, version, copyName } };
}
function confirmDataModImport(token) {
  if (typeof token !== 'string' || !/^[0-9a-f-]{36}$/i.test(token)) {
    return { ok: false, error: 'The duplicate import confirmation is invalid.' };
  }
  const pending = pendingModImports.get(token);
  pendingModImports.delete(token);
  if (!pending || pending.expiresAt <= Date.now()) {
    return { ok: false, error: 'The duplicate import confirmation has expired.' };
  }
  try {
    const mod = dataModsNow().import(pending.file, { allowDuplicate: true });
    rebuildTray();
    toOverlay('mods:changed', rendererConfig());
    return { ok: true, mod: modSummary(mod) };
  } catch (error) {
    return { ok: false, error: error?.message || String(error) };
  }
}
function cancelDataModImport(token) {
  if (typeof token === 'string') pendingModImports.delete(token);
  return { ok: true };
}
function modSummary(mod, includeDetails = false) {
  if (!mod) return null;
  const { palette: _palette, appearance, music: _music, source: _source, ...summary } = mod;
  const result = {
    ...summary,
    remoteImageHost: appearance?.src?.startsWith('https://') ? new URL(appearance.src).host : '',
  };
  if (includeDetails) {
    if (mod.palette) result.palette = mod.palette;
    if (appearance) result.appearance = appearance;
  }
  return result;
}
const farewell = createFarewell({
  sendCommand,
  quit: () => app.quit(),
  getUserName: () => config.load().userName,
});
// (a message to the overlay once its window is gone, while she is quitting, would throw)
const toOverlay = (channel, payload) => { if (overlay && !overlay.isDestroyed()) overlay.webContents.send(channel, payload); };
// Who may speak for her overlay, for the modules created before the IPC block below.
const isOverlaySender = (event) => Boolean(overlay && !overlay.isDestroyed() && event.sender === overlay.webContents && event.senderFrame === overlay.webContents.mainFrame);
const incomingCall = createIncomingCall({
  BrowserWindow, ipcMain, preload: path.join(__dirname, '..', 'preload.js'),
  protocolUrl: 'capri://app/src/renderer/call.html', sendCommand, screen,
  getOverlayWebContents: () => overlay?.webContents,
});
const chessWindow = createChessWindow({
  BrowserWindow,
  ipcMain,
  preload: path.join(__dirname, '..', 'preload.js'),
  screen,
  lang: () => resolveLang(config.load().lang),
  getCommandWebContents: () => overlay?.webContents,
  onReaction: (event) => toOverlay('games:reaction', event),
  reactionsEnabled: () => config.load().gameReactions !== false,
});
const gamesWindow = createGamesWindow({ BrowserWindow, ipcMain, screen, lang: () => resolveLang(config.load().lang), preload: path.join(__dirname, '..', 'games-preload.js'), onReaction: (event) => toOverlay('games:reaction', event), reactionsEnabled: () => config.load().gameReactions !== false });
// What each local game answers to, and her reaction switch: one small window, one config value.
const gameCommandsWindow = createGameCommandsWindow({
  BrowserWindow, ipcMain, preload: path.join(__dirname, '..', 'game-commands-preload.js'), config,
  lang: () => resolveLang(config.load().lang), isOverlay: isOverlaySender,
});
// The curated mods: what the directory window lists, the stars you gave, and the one place that
// installs a catalog entry (a shipped file, or an HTTPS file validated before it touches the disk).
const modsRatings = createRatings({ userData: app.getPath('userData') });
const modsCatalogFile = () => path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'mods', 'catalog.json');
function modsDirectoryEntries() {
  const installedIds = new Set(dataModsNow().list().filter((item) => !item.problem).map((item) => item.id));
  const ratings = modsRatings.read();
  const entries = [];
  let error = '';
  try {
    for (const entry of readCatalog({ catalogFile: modsCatalogFile() }).entries) {
      entries.push({
        id: entry.id,
        name: entry.name,
        version: entry.version,
        author: entry.author,
        description: entry.description,
        kind: entry.kind,
        source: entry.file ? 'local' : 'remote',
        preview: entry.preview,
        installed: installedIds.has(entry.id),
        rating: ratings[entry.id] || 0,
      });
    }
  } catch (problem) {
    error = String(problem?.message || problem).slice(0, 240);
  }
  return { entries, error };
}
async function installCatalogMod(id) {
  const modId = String(id || '');
  if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(modId)) throw new Error('Invalid mod id.');
  const entry = readCatalog({ catalogFile: modsCatalogFile() }).entries.find((item) => item.id === modId);
  if (!entry) throw new Error('That mod is not in the directory.');
  let installed;
  if (entry.file) {
    // A file that travels with her: the import validates it like any other.
    installed = dataModsNow().import(entry.file);
  } else {
    // A file she may fetch: HTTPS, size-limited, written to a private temporary file, validated by
    // the same import, and removed whatever happens.
    const bytes = await fetchModBytes(entry.url);
    const temp = path.join(app.getPath('temp'), `capri-mod-${Date.now()}-${process.pid}.capri-mod`);
    fs.writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    try { installed = dataModsNow().import(temp); }
    finally { fs.rmSync(temp, { force: true }); }
  }
  const mod = dataModsNow().setEnabled(installed.id, true);
  const active = dataModsNow().active();
  updateConfig({
    activeDataMod: active?.paletteId || '',
    activeAppearanceMod: active?.appearanceId || '',
  });
  musicPlayer.refreshLibrary();
  toOverlay('mods:changed', rendererConfig());
  rebuildTray();
  return mod;
}
const modsWindow = createModsWindow({
  BrowserWindow,
  ipcMain,
  preload: path.join(__dirname, '..', 'mods-preload.js'),
  lang: () => resolveLang(config.load().lang),
  isOverlay: isOverlaySender,
  list: modsDirectoryEntries,
  install: installCatalogMod,
  rate: (id, stars) => modsRatings.rate(id, stars),
});
const drawWindow = createDrawWindow({ BrowserWindow, ipcMain, dialog, preload: path.join(__dirname, '..', 'draw-preload.js'), userData: app.getPath('userData'), llm, config: { load: () => { const cfg = config.load(); return { ...llmConfig(cfg), lang: resolveLang(cfg.lang) }; } }, nativeImage, onStarted: () => {
  if (!overlay || overlay.isDestroyed()) return false;
  sendCommand('drawingStarted');
  return true;
}, onRecognized: ({ answer }) => {
  if (!overlay || overlay.isDestroyed()) return false;
  sendCommand('drawingAnswer', { description: answer });
  return true;
}, onFailed: ({ message, code }) => {
  if (!overlay || overlay.isDestroyed()) return false;
  sendCommand('drawingFailure', { message, code });
  return true;
} });
const editorWindow = createEditorWindow({ BrowserWindow, ipcMain, dialog, shell, app, preload: path.join(__dirname, '..', 'editor-preload.js') });
const actionGuard = createActionGuard({
  userData: app.getPath('userData'),
  profile: config.load().actionProfile || DEFAULT_ACTION_PROFILE,
  exclusions: config.load().actionExclusions,
  // No stretch of allowed actions lasts forever: after this many minutes the user resumes.
  sessionMinutes: config.load().actionMaxMinutes,
  // The same stop ends the PC-care jobs running now (cleaning, updates, a setup, game mode): they
  // are interrupted between two steps and never pick themselves back up.
  onStop: () => { try { system.cancelJobs(); } catch {} },
});
const actionJournalWindow = createActionJournalWindow({
  BrowserWindow,
  ipcMain,
  dialog,
  preload: path.join(__dirname, '..', 'action-journal-preload.js'),
  entries: () => actionGuard.entries({ limit: 500 }),
  documentsPath: () => app.getPath('documents'),
});
// Draw one rectangle over the primary display, then save it as an excluded zone.
const zonePicker = createZonePicker({
  BrowserWindow,
  ipcMain,
  screen,
  preload: path.join(__dirname, '..', 'zone-picker-preload.js'),
  onPick: (rect) => {
    const zones = config.load().actionExclusions;
    updateConfig({ actionExclusions: [...(Array.isArray(zones) ? zones : []), rect].slice(0, 32) });
    rebuildTray();
  },
});
const computerControlWindow = createComputerControl({
  BrowserWindow,
  ipcMain,
  desktopCapturer,
  screen,
  systemPreferences,
  config: { load: () => llmConfig(config.load()) },
  llm,
  guard: actionGuard,
  macAutomationGranted: () => macPermissions?.computerControlGranted() === true,
  preload: path.join(__dirname, '..', 'computer-control-preload.js'),
  confirmPreload: path.join(__dirname, '..', 'computer-control-confirm-preload.js'),
  onPreviewClosed: () => updateConfig({ computerControlPreview: false }),
});
let dataWindow = null;
// the recording she was given as her voice, if any (voice-sample.js): in her own data folder
const voiceSample = createSample({ dir: () => path.join(app.getPath('userData'), 'voices') });
const chatterbox = new Chatterbox({ roots: placesNextToHer, voices: () => [voiceSample.dir()] });
chatterbox.on('change', (status) => toOverlay('chatterbox:status', status));
const ollamaHost = new OllamaHost({ roots: placesNextToHer });
ollamaHost.on('change', (status) => toOverlay('ollama:status', status));
const piper = new Piper({
  roots: placesNextToHer,
  defaultDir: () => path.join(app.getPath('userData'), 'piper'),
  is64: hardware.systemIs64(),
});
piper.on('change', (status) => toOverlay('piper:status', status));
// How her voice is doing, kept between runs (voice-diagnostics.js): the line of the report she copies,
// the panel of her voice settings, and the fallback that panel offers. Local, bounded, codes only.
const voiceDiagnostics = createVoiceDiagnostics({ userData: app.getPath('userData') });
piper.setDiagnostics(voiceDiagnostics);
chatterbox.setDiagnostics(voiceDiagnostics);
// Everything her voice panel and her reports show about the voice. The cache it measures is only the
// two folders she made under her own data directory.
function voiceReport() {
  const cfg = config.load();
  const data = app.getPath('userData');
  return voiceDiagnostics.report({
    cfg,
    keys: cfg.apiKeys || {},
    piper: piper.status(),
    chatterbox: chatterbox.status(),
    cacheDirs: [path.join(data, 'piper'), path.join(data, 'chatterbox')],
  });
}
// The voice offered when the picked engine cannot speak: a configuration change, and nothing else.
function applyVoiceFallback(engine) {
  if (!['piper', 'system', 'chatterbox'].includes(engine)) return { ok: false, error: 'invalid' };
  const cfg = config.load();
  const patch = { ttsEngine: engine };
  if (!cfg.voiceMode || cfg.voiceMode === 'off') patch.voiceMode = 'chat';
  updateConfig(patch);
  return { ok: true, engine };
}
// A look at this PC (hardware.js). It is kept for two weeks (PowerShell takes a second or two, and this PC does
// not change), unless she is asked to look again; the free space of the disk is measured every time.
const LOOK_KEEPS = 14 * 24 * 3600 * 1000;
async function lookAtPc({ force = false } = {}) {
  const dir = app.getPath('userData');
  const fingerprint = `v1|${os.totalmem()}|${process.arch}|${os.release()}`; // (v: the shape of what is kept)
  const kept = config.load().hardwareCache;
  if (!force && kept && kept.key === fingerprint && Date.now() - kept.at < LOOK_KEEPS && kept.hw?.os) return { ...kept.hw, disk: hardware.diskOf(dir) };
  const hw = await hardware.scan({ dir });
  config.save({ hardwareCache: { at: Date.now(), key: fingerprint, hw: { ...hw, disk: undefined } } });
  return hw;
}
// what she put on this PC, written down as she does it, so that she can take exactly that off again (cleanup.js)
const installed = createInstalled({ file: () => path.join(app.getPath('userData'), 'installed.json') });
const provision = new Provision({
  record: (kind, value) => installed.record(kind, value),
  cfg: () => config.load(),
  systemPreferences,
  save: (patch) => updateConfig(patch),
  lang: () => resolveLang(config.load().lang),
  ollamaHost,
  chatterbox,
  piper,
  ollamaApi: { models: () => ollama.models(), pull: (name, onProgress, signal) => ollama.pull(name, onProgress, signal) },
  installOllama: process.platform === 'win32' ? setup.installOllama : null,
  downloadOllama: process.platform === 'win32' ? setup.downloadOllama : null,
  downloadOllamaZip: process.platform === 'win32' ? (onLine, signal) => setup.downloadOllamaZip(path.join(app.getPath('userData'), 'ollama'), onLine, signal) : null,
  installPython: process.platform === 'win32' ? (onLine) => setup.installPython(onLine, placesNextToHer()) : null,
  roots: placesNextToHer,
  defaultDir: () => path.join(app.getPath('userData'), 'chatterbox'),
  nodeDir: () => path.join(app.getPath('userData'), 'node'),
  hardware: lookAtPc,
  // what the profile of this PC says about how she asks Ollama, and how Ollama is started
  tune: (tuning, profileId) => setProfileTuning(tuning, profileId),
  onModelsChanged: () => refreshModels(),
});
// Taking off what she put on this PC (cleanup.js), made once the app is ready
let cleanupTool = null;
const theCleanup = () => (cleanupTool ||= new Cleanup({
  userData: app.getPath('userData'),
  home: app.getPath('home'),
  cfg: () => config.load(),
  save: (patch) => updateConfig(patch),
  installed,
  // which sentence a refusal is said in (refusals.js): the same one the rest of Capri uses
  lang: () => resolveLang(config.load().lang),
  ollamaApi: { list: () => ollama.list(), remove: (name) => ollama.remove(name) },
  ollamaHost,
  chatterbox,
  piper,
  nodeTools: nodeCheck,
  provision,
  onModelsChanged: () => refreshModels(),
}));
let prepare = null; // her preparation window (prepare.js), made once the app is ready
let hub = null; // her main menu (hub.js), the same
provision.on('change', (snapshot) => toOverlay('provision:status', snapshot));
provision.on('finish', async ({ ok, plan, attention, profile }) => {
  await refreshModels();
  rebuildTray();
  if (ok) tuneSoon(); // the set-up is done: how the model really does here is measured, once
  // a PC that cannot carry a local mind: the first time, she opens the tab where a cloud one is picked
  if (ok && plan.adopt && profile === 'cloud' && (config.load().provider || 'ollama') === 'ollama') sendCommand('ring', { tab: 'ai' });
  // she says so, the first time and after anything long: a line in her own voice is the proof it all works
  if (ok && (attention || plan.adopt)) sendCommand('testVoice');
});
const STT_KEYS = { groq: 'groq', openai: 'openai', custom: 'stt' };

// Where her local models live: a folder you picked, or ears-models beside her settings.
const earsModelsDir = () => String(config.load().earsModelsDir || '').trim() || localEars.modelsDir(app.getPath('userData'));

protocol.registerSchemesAsPrivileged([
  { scheme: 'capri', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
]);

let tray = null;
let trayMenu = null; // also what she opens when you right-click her
let demoTimer = null;
let windowWatch = null;
let titleWindowTimer = null;
let titleWindowRefreshRunning = false;
let linuxWindowWatchError = '';
let followTimer = null;
let handstandActive = false;
let windowDetection = { ok: true, windows: [] };
let mover = null; // moves the window she has taken over (mover.js)
// One stop for every desktop action: the pending click, the moving cursor, the
// guard, a window she is holding (mover.stop puts it back where it was) and the
// PC-care jobs running now (system.cancelJobs, through the guard's onStop).
function stopDesktopActions() {
  try { mover?.stop(); } catch {}
  computerControlWindow.stop();
  rebuildTray();
}
// the watcher only speaks when something changes: the overlay asks for this when it (re)loads
let lastWindows = null;
let chatModels = null; // the provider's models, as last seen (null: not reached)
let chatError = null;  // why not, when the provider said
let chatErrorCode = null; // 'nokey' or 'nourl': what her setup should ask for
const chats = new Map(); // id -> AbortController of an answer being streamed
let moodState = null;   // how she feels (the overlay says), for her menu's top line
let mediaWatch = null;  // what's playing (media.js), while she's allowed to know

// macOS gives no passive Automation status. Every successful read/control is
// therefore also recorded here, so the permissions window does not show
// "INCONNU" for an app Capri has already been allowed to drive.
function rememberMacAutomation(targetId, granted) {
  if (!Object.hasOwn(AUTOMATION_TARGETS, targetId)) return;
  const current = { ...(config.load().macAutomationGranted || {}) };
  if (granted) current[targetId] = true;
  else delete current[targetId];
  updateConfig({ macAutomationGranted: current });
}

// The music already playing in the user's own browsers is read (and controlled) from a tab of
// Safari, Chrome, Edge, Brave or Vivaldi, so no extra Capri window is needed.
const browserMedia = createBrowserMedia({ platform: process.platform });
const musicControl = createMusicController({ adapters: [...createPlatformAdapters(process.platform), browserMedia] });
const runMusicCommand = musicControl.command.bind(musicControl);
musicControl.command = async (request) => {
  const result = await runMusicCommand(request);
  const session = result?.session;
  if (session?.mode === 'native' && ['spotify', 'deezer'].includes(session.service)) {
    if (result.status === 'permission_required') rememberMacAutomation(session.service, false);
    else if (result.ok) rememberMacAutomation(session.service, true);
  }
  return result;
};
const browserTabCloser = createBrowserTabCloser();
async function confirmMediaAction(action, session = {}) {
  const label = session.title || session.url || 'cet onglet média';
  const detail = action === 'close'
    ? `Fermer l’onglet média « ${label} » ?`
    : `Ouvrir la navigation de « ${label} » dans votre navigateur ?`;
  const result = await dialog.showMessageBox({
    type: 'question',
    buttons: ['Annuler', action === 'close' ? 'Fermer' : 'Naviguer'],
    defaultId: 0,
    cancelId: 0,
    title: 'Capri // Onglet média',
    message: detail,
    detail: 'Cette action peut interrompre votre lecture ou modifier l’onglet actif.',
  });
  return result.response === 1;
}

async function playMusicTrack({ title, service = 'auto' } = {}) {
  const query = String(title || '').trim();
  if (!query) return { ok: false, error: 'Morceau introuvable.' };
  const requested = String(service || 'auto').toLowerCase();
  if (requested === 'youtube') {
    if (!(await confirmMediaAction('navigate', { title: query, url: 'https://www.youtube.com' }))) return { ok: false, status: 'cancelled' };
    await shell.openExternal(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`);
    return { ok: true, service: 'youtube' };
  }
  const services = requested === 'auto' ? ['spotify', 'deezer'] : [requested];
  for (const candidate of services) {
    const status = await musicControl.command({ action: 'status', service: candidate });
    if (status.ok) {
      if (!(await confirmMediaAction('navigate', { title: query, url: candidate }))) return { ok: false, status: 'cancelled' };
      await launch.music(query, candidate);
      return { ok: true, service: candidate };
    }
  }
  if (!(await confirmMediaAction('navigate', { title: query, url: 'https://www.youtube.com' }))) return { ok: false, status: 'cancelled' };
  await shell.openExternal(`https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`);
  return { ok: true, service: 'youtube', fallback: true };
}
async function mediaTabAction({ action, session } = {}) {
  const target = session && typeof session === 'object' ? session : {};
  const verb = String(action || '').toLowerCase();
  if (!['navigate', 'close'].includes(verb)) return { ok: false, error: 'Action d’onglet inconnue.' };
  if (!target.browser) return { ok: false, error: 'Cette session n’est pas un onglet navigateur.' };
  if (verb === 'close' && target.canClose !== true) return { ok: false, status: 'unsupported', error: 'Le système n’autorise pas la fermeture sûre de cet onglet.' };
  if (verb === 'navigate' && target.canNavigate !== true) return { ok: false, status: 'unsupported', error: 'Le système ne fournit pas d’adresse de navigation pour cet onglet.' };
  if (verb === 'navigate') {
    try {
      const url = new URL(String(target.url || ''));
      if (!['http:', 'https:'].includes(url.protocol)) return { ok: false, error: 'Adresse de navigation refusée.' };
    } catch (error) {
      return { ok: false, error: error.message || 'Adresse de navigation invalide.' };
    }
  }
  if (!(await confirmMediaAction(verb, target))) return { ok: false, status: 'cancelled' };
  if (verb === 'navigate') {
    try {
      const url = new URL(String(target.url || ''));
      if (!['http:', 'https:'].includes(url.protocol)) return { ok: false, error: 'Adresse de navigation refusée.' };
      await shell.openExternal(url.toString());
      return { ok: true, action: verb };
    } catch (error) {
      return { ok: false, error: error.message || 'Adresse de navigation invalide.' };
    }
  }
  const result = await browserTabCloser.close({ browser: target.browserName || target.app, url: target.url });
  return result.ok ? result : { ...result, error: result.reason };
}
// The music mini-player owns her listening pose: while it is open the autonomous overlay steps
// aside, and it only comes back when the window really closes (never on a focus loss).
let capriHiddenForMusicPlayer = false;

function hideCapriForMusicPlayer() {
  if (!overlay || overlay.isDestroyed()) return;
  if (config.load().visible === false) return;
  if (!overlay.isVisible()) return;
  capriHiddenForMusicPlayer = true;
  overlay.hide();
}

function restoreCapriAfterMusicPlayer() {
  if (!capriHiddenForMusicPlayer) return;
  capriHiddenForMusicPlayer = false;
  if (!overlay || overlay.isDestroyed()) return;
  if (config.load().visible === false) return;
  fitOverlay();
  overlay.showInactive();
  overlay.setIgnoreMouseEvents(true, { forward: true });
}

// "Open the music mini-player automatically": when a track is already playing at start-up, and
// when one really starts playing. Starting Capri never opens the card by itself: the player is
// only shown once a playing session is confirmed. Closing it while that same track plays does
// not reopen it, and the check stops while the window is already open, so the music apps are
// not interrogated for nothing.
let musicAutoTimer = null;
let musicAutoKey = '';

function watchMusicAutoOpen() {
  clearInterval(musicAutoTimer);
  musicAutoTimer = null;
  if (config.load().musicPlayerAutoOpen !== true) {
    musicAutoKey = '';
    return;
  }
  const tick = async () => {
    if (musicPlayer.isOpen()) return;
    const snapshot = await musicControl.list().catch(() => null);
    const playingSession = snapshot?.sessions?.find((session) => session.playing && session.title);
    if (!playingSession) { musicAutoKey = ''; return; }
    const key = `${playingSession.adapter}:${playingSession.id}:${playingSession.title}`;
    if (key === musicAutoKey) return;
    musicAutoKey = key;
    musicPlayer.show();
  };
  musicAutoTimer = setInterval(() => { tick().catch(() => {}); }, 12000);
  setTimeout(() => { tick().catch(() => {}); }, 3000);
}

const lyrics = createLyrics();
const musicPlayer = createMusicPlayer({
  BrowserWindow,
  ipcMain,
  screen,
  preload: path.join(__dirname, '..', 'preload.js'),
  protocolUrl: 'capri://app/src/renderer/music-player.html',
  lang: () => resolveLang(config.load().lang),
  playTrack: playMusicTrack,
  media: (request) => musicControl.command(request),
  listMedia: () => musicControl.list(),
  getLibrary: () => dataModsNow().musicLibrary(),
  tabAction: mediaTabAction,
  // The card asks for one close: the verified media-tab adapter answers, and never another tab.
  closeMediaTab: (request) => browserTabCloser.closeMedia(request),
  lyrics,
  getPreferences: () => {
    const cfg = config.load();
    return {
      loop: cfg.musicPlayerLoop === true,
      liked: Array.isArray(cfg.musicPlayerLiked) ? cfg.musicPlayerLiked : [],
    };
  },
  setPreferences: (patch = {}) => updateConfig({
    ...(typeof patch.loop === 'boolean' ? { musicPlayerLoop: patch.loop } : {}),
    ...(Array.isArray(patch.liked) ? { musicPlayerLiked: patch.liked } : {}),
  }),
  onOpen: () => hideCapriForMusicPlayer(),
  onClose: () => restoreCapriAfterMusicPlayer(),
  // In the Dock the card is out of the way, so she takes her place back on the desktop.
  onMinimize: () => restoreCapriAfterMusicPlayer(),
  onRestore: () => hideCapriForMusicPlayer(),
});
const translationWindow = createTranslationWindow({
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  app,
  preload: path.join(__dirname, '..', 'preload.js'),
  protocolUrl: 'capri://app/src/renderer/translation.html',
  translatePage,
  translateDocument,
  readActivePage: async (options) => {
    const result = await readActivePage(options);
    if (result?.browser) {
      if (result.ok) rememberMacAutomation(result.browser, true);
      else if (result.code === 'permission') rememberMacAutomation(result.browser, false);
    }
    return result;
  },
  openMacPermissions: (options) => {
    if (process.platform !== 'darwin' || !macPermissions) return false;
    const target = AUTOMATION_TARGETS[options?.targetId];
    if (!target?.browser) return false;
    macPermissions.show({ targetId: target.id, request: true });
    return true;
  },
  getSettings: () => {
    const cfg = config.load();
    return { provider: cfg.translationProvider || 'mymemory', apiUrl: cfg.translationApiUrl || '', hasKey: Boolean(cfg.translationApiKey), lang: resolveLang(cfg.lang) };
  },
  getTranslationOptions: () => {
    const cfg = config.load();
    const [apiKey] = Object.values(setup.openKeys({ translation: cfg.translationApiKey || '' }));
    return { provider: cfg.translationProvider || 'mymemory', apiKey: apiKey || '', apiUrl: cfg.translationApiUrl || '' };
  },
  onTranslationActivity: (update = {}) => {
    if (!update.phase) return;
    const on = ['reading', 'scanning', 'translating'].includes(update.phase);
    if (on || update.phase === 'done' || update.phase === 'error') {
      sendCommand('translationScan', { on, phase: update.phase, requestId: update.requestId || '' });
    }
  },
  setSettings: (settings = {}) => {
    try {
      const provider = ['mymemory', 'deepl', 'google', 'libretranslate', 'custom'].includes(String(settings.provider)) ? String(settings.provider) : 'mymemory';
      const patch = { translationProvider: provider, translationApiUrl: String(settings.apiUrl || '').trim().slice(0, 500) };
      if (String(settings.apiKey || '').trim()) patch.translationApiKey = setup.sealKey(String(settings.apiKey).trim().slice(0, 500));
      updateConfig(patch);
      return { ok: true, provider, apiUrl: patch.translationApiUrl, hasKey: Boolean(config.load().translationApiKey) };
    } catch (error) {
      return { ok: false, error: error.message };
    }
  },
});
const updateManager = createUpdateManager({ app, config, packageInfo });
const versionWindow = createVersionWindow({
  BrowserWindow,
  ipcMain,
  shell,
  dialog,
  preload: path.join(__dirname, '..', 'version-preload.js'),
  protocolUrl: 'capri://app/src/renderer/version.html',
  packageInfo,
  updateManager,
  config,
});
let presenceTimer = null;
let senseState = {};    // which senses are live right now (the overlay says): { eyes, ears, listening }
let pttKey = null;      // the push-to-talk shortcut currently registered
let restLevel = 'awake'; // how deeply she rests (rest()): 'awake', 'sleep' or 'deep'

const userSoundsDir = () => path.join(app.getPath('userData'), 'sounds');
const structuredMemory = createStructuredMemory({ file: path.join(app.getPath('userData'), 'structured-memory.json') });
// Her explicit screen memory: a screenshot you asked to keep, from the data window. Nothing writes
// here on a timer or from the periodic vision flow.
const screenMemory = createScreenMemory({ userData: app.getPath('userData') });

// Her memory of your chats, across restarts: { history: [{ role, content }], claude: Claude Code's session }
const memoryFile = () => path.join(app.getPath('userData'), 'memory.json');
function readMemory() {
  try {
    return JSON.parse(fs.readFileSync(memoryFile(), 'utf8'));
  } catch {
    return {};
  }
}
function saveMemory(patch) {
  try {
    fs.writeFileSync(memoryFile(), JSON.stringify({ ...readMemory(), ...patch }));
  } catch (err) {
    console.error('[capri] could not save her memory:', err.message);
  }
}
// What she's learned about you (bond.js): kept on this PC only, next to her memory.
const bondFile = () => path.join(app.getPath('userData'), 'bond.json');
function readBond() {
  try {
    return JSON.parse(fs.readFileSync(bondFile(), 'utf8'));
  } catch {
    return null;
  }
}
function saveBond(data) {
  try {
    const tmp = `${bondFile()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data)); // whole or not at all: a crash mid-write never leaves half a file
    fs.renameSync(tmp, bondFile());
  } catch (err) {
    console.error('[capri] could not save what she learned:', err.message);
  }
}

function forgetChats() {
  llm.resetClaude();
  saveMemory({ history: [], claude: null });
  sendCommand('forget');
}
const privacyTools = createPrivacyTools({
  userData: app.getPath('userData'), structuredMemory, screenMemory, config, readMemory, readBond,
  // One frame from her existing capture service, with her own window out of the shot. The macOS
  // screen-recording permission check lives in screen.js, the same gate the vision flow uses.
  captureScreen: () => vision.grab({ displayId: config.load().follow !== false ? targetDisplay().id : config.load().displayId, hideOverlay: hideOverlayForShot }),
  writeMemory: saveMemory,
  clearConversations: forgetChats,
  clearBond: () => { saveBond(null); sendCommand('reloadBond'); },
  saveBond,
  onConversationsChanged: () => sendCommand('reloadConversations'),
  onBondChanged: () => sendCommand('reloadBond'),
});
dataWindow = createDataWindow({ BrowserWindow, ipcMain, dialog, preload: path.join(__dirname, '..', 'data-preload.js'), tools: privacyTools, app });
privacyTools.applyRetention();

// Sert uniquement les fichiers locaux du dépôt ou le dossier de sons utilisateur.
// capri://app/...        -> files of this repo
// capri://usersounds/... -> the user's own sound overrides
function serveProtocol() {
  protocol.handle('capri', async (request) => {
    const url = new URL(request.url);
    if (url.host === 'music') {
      let id = '';
      try { id = decodeURIComponent(url.pathname.slice(1)); } catch {}
      const target = dataModsNow().musicSourceForId(id);
      if (!target) return new Response('not found', { status: 404 });
      try { return await net.fetch(pathToFileURL(target).toString()); }
      catch { return new Response('not found', { status: 404 }); }
    }
    const base = url.host === 'usersounds' ? userSoundsDir() : ROOT;
    let target = path.resolve(base, '.' + decodeURIComponent(url.pathname));
    if (target !== base && !target.startsWith(base + path.sep)) {
      return new Response('forbidden', { status: 403 });
    }
    if (!fs.existsSync(target)) {
      const srcAssets = path.join(ROOT, 'src', 'assets');
      if (target.startsWith(srcAssets)) {
        const remapped = path.join(ROOT, 'assets', target.slice(srcAssets.length));
        if (fs.existsSync(remapped)) target = remapped;
      }
    }
    if (!fs.existsSync(target)) {
      return new Response('not found', { status: 404 });
    }
    try {
      return await net.fetch(pathToFileURL(target).toString());
    } catch {
      return new Response('not found', { status: 404 });
    }
  });
}

// In development, one monitor can be split into two virtual displays to exercise
// screen transitions without needing a second monitor.
function displays() {
  const real = screen.getAllDisplays();
  if (!DEV || process.env.CAPRI_SCREENS !== '2' || real.length > 1) return real;
  const display = screen.getPrimaryDisplay();
  const half = (rect, index) => ({
    x: rect.x + Math.floor(rect.width / 2) * index,
    y: rect.y,
    width: Math.floor(rect.width / 2),
    height: rect.height,
  });
  return [0, 1].map((index) => ({
    ...display,
    id: display.id * 10 + index + 1,
    bounds: half(display.bounds, index),
    workArea: half(display.workArea, index),
    size: { width: Math.floor(display.size.width / 2), height: display.size.height },
  }));
}

function displayAt(point) {
  const all = displays();
  const inside = all.find(({ bounds }) =>
    point.x >= bounds.x && point.y >= bounds.y &&
    point.x < bounds.x + bounds.width && point.y < bounds.y + bounds.height);
  if (inside) return inside;
  const nearest = screen.getDisplayNearestPoint(point);
  return all.find((display) => display.id === nearest.id) || all[0];
}

function targetDisplay() {
  const cfg = config.load();
  const all = displays();
  if (cfg.follow !== false && all.length > 1) {
    return displayAt(screen.getCursorScreenPoint());
  }
  const { displayId } = cfg;
  return all.find((display) => display.id === displayId) || all[0];
}

// Her window: the work area, or the whole screen while she rests on the taskbar (her legs hang
// over it), less its top row of pixels: a window on top covering the whole screen is a fullscreen
// app to Windows (animated wallpapers pause, notifications wait). `gap`: how much of her window is
// below the top of the taskbar (0, or its height).
function overlayArea() {
  const { workArea, bounds } = targetDisplay();
  const area = config.load().rest === 'taskbar' ? { ...bounds, y: bounds.y + 1, height: bounds.height - 1 } : workArea;
  return { area, gap: area.y + area.height - (workArea.y + workArea.height) };
}

function fitOverlay() {
  if (!overlay) return;
  const { area, gap } = overlayArea();
  overlay.setBounds(area);
  overlay.webContents.send('overlay:resize', { width: area.width, height: area.height, gap });
}

function followPointer() {
  if (!overlay || overlay.isDestroyed() || config.load().follow === false) return;
  const all = displays();
  if (all.length < 2) return;
  const target = targetDisplay();
  const bounds = overlay.getBounds();
  const current = displayAt({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  if (target.id === current.id) return;
  if (screenTransitionTarget === target.id) return;
  screenTransitionTarget = target.id;
  const side = target.bounds.x >= current.bounds.x + current.bounds.width ? 1 : -1;
  overlay.webContents.send('overlay:screen-transition', { id: target.id, side });
}

function moveOverlayToDisplay(id) {
  const target = displays().find((display) => display.id === Number(id));
  if (!target || !overlay || overlay.isDestroyed()) return null;
  const { area, gap } = (() => {
    const { workArea, bounds } = target;
    const area = config.load().rest === 'taskbar' ? { ...bounds, y: bounds.y + 1, height: bounds.height - 1 } : workArea;
    return { area, gap: area.y + area.height - (workArea.y + workArea.height) };
  })();
  overlay.setBounds(area);
  overlay.webContents.send('overlay:resize', { width: area.width, height: area.height, gap });
  screenTransitionTarget = null;
  const point = screen.getCursorScreenPoint();
  return {
    x: point.x - area.x,
    y: point.y - area.y,
    inside: point.x >= area.x && point.y >= area.y && point.x < area.x + area.width && point.y < area.y + area.height,
    display: target.id,
  };
}

function startFollowingPointer() {
  clearInterval(followTimer);
  followTimer = setInterval(followPointer, 100);
  followTimer.unref?.();
}

// The pointer reaches her click-through window through a mouse hook, and Windows drops a hook that
// doesn't answer in time without a word (waking from sleep, a locked screen, a stall): she can't be
// clicked anymore. Off then on puts in a new one; her place on top and her size are set again too.
function rearmOverlay() {
  if (!overlay || overlay.isDestroyed()) return;
  overlay.setIgnoreMouseEvents(false);
  overlay.setIgnoreMouseEvents(true, { forward: true });
  // Re-arming must never make her clickable while click-through is on.
  if (config.load().clickThrough === true) overlay.setIgnoreMouseEvents(true, { forward: true });
  overlay.setAlwaysOnTop(true, 'screen-saver');
  fitOverlay();
  sendCommand('rearmed'); // click-through again: she waits for the pointer to be on her
  devLog('[capri] mouse hook set up again');
}

// Back on top of everything, the taskbar included (it comes up over her when it's clicked, and when a window
// opens or is switched to: stacking.js). Twice: the taskbar can come up again a moment later, as its menus
// and previews open. `hard`: lowered and raised again, which puts her on top for certain.
let lastRaise = 0;
function raiseOverlay({ hard = false } = {}) {
  if (Date.now() - lastRaise < 60) return; // (the watcher looks every 40 ms: once is enough)
  lastRaise = Date.now();
  for (const wait of [0, 400]) {
    setTimeout(() => {
      if (!overlay || overlay.isDestroyed()) return;
      if (hard && wait === 0) overlay.setAlwaysOnTop(false);
      overlay.setAlwaysOnTop(true, 'screen-saver');
      overlay.moveTop();
    }, wait);
  }
}

// Her window over a full-screen game (config.onTop). The screen-saver level already keeps her above
// most windows; a game that takes the whole screen also needs a space that follows you into full
// screen on macOS, which visibleOnAllWorkspaces gives her. Elsewhere the level is the whole story.
function applyOnTop() {
  if (!overlay || overlay.isDestroyed()) return;
  const onTop = config.load().onTop === true;
  try {
    overlay.setVisibleOnAllWorkspaces(onTop, { visibleOnFullScreen: onTop, skipTransformProcessType: true });
  } catch {
    // (not supported here: the screen-saver level still keeps her above normal windows)
  }
  if (onTop) raiseOverlay({ hard: true });
}

function createOverlay() {
  overlay = new BrowserWindow({
    ...overlayArea().area,
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    alwaysOnTop: true,
    type: process.platform === 'win32' ? 'toolbar' : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
      autoplayPolicy: 'no-user-gesture-required',
    },
  });

  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setIgnoreMouseEvents(true, { forward: true });
  applyOnTop();
  // A click-through setting survives a restart: it is put back before she can be clicked at all.
  if (config.load().clickThrough === true) applyClickThrough();
  overlay.loadURL('capri://app/src/renderer/index.html');
  // always shown: put away, she's still there as her biochip in the corner. Sized again first:
  // Windows keeps a new window inside the work area, and resting on the taskbar it covers it too.
  overlay.once('ready-to-show', () => {
    fitOverlay();
    overlay.showInactive();
  });
  overlay.webContents.on('render-process-gone', (_e, details) => {
    console.error('[capri] renderer gone:', details.reason);
  });
  if (DEV) {
    overlay.webContents.on('console-message', (e) => {
      const { level, message, lineNumber, sourceId } = e;
      devLog(`[renderer:${level}] ${message} (${String(sourceId).split('/').pop()}:${lineNumber})`);
    });
    if (process.env.CAPRI_DEVTOOLS) overlay.webContents.openDevTools({ mode: 'detach' });
  }
}

function sendCommand(name, payload = {}) {
  overlay?.webContents.send('capri:command', { name, ...payload });
}

// Ctrl+Alt+C: she folds herself away into her biochip in the corner, or comes back out of it.
function toggleVisible(force) {
  const visible = typeof force === 'boolean' ? force : !config.load().visible;
  config.save({ visible });
  sendCommand('stow', { on: !visible });
  rebuildTray();
}

// Her menu's "Hologramme": a recording of her, asleep (awake -> sleep), and back to normal when turned
// off. It is a setting, so she is still a hologram after a restart; turned on, she is brought back first.
function setHologram(on) {
  const hologram = Boolean(on);
  if (hologram && !config.load().visible) toggleVisible(true);
  updateConfig({ hologram });
}

// Click-through: every click goes to the window under her, so she can be watched while the page
// beneath keeps working. This is not Hologram — a hologram is asleep and silent, whereas here she
// keeps living, only the mouse passes through. Because her own window cannot be clicked while it
// is on, the tray and Ctrl+Alt+T always offer the way back; disabling restores her ordinary
// click-through window (clicks on her heard again, the overlay re-arming its hover as before).
function setClickThrough(on) {
  const clickThrough = Boolean(on);
  updateConfig({ clickThrough });
  applyClickThrough();
  rebuildTray();
}

function applyClickThrough() {
  if (!overlay || overlay.isDestroyed()) return;
  if (config.load().clickThrough === true) {
    overlay.setIgnoreMouseEvents(true, { forward: true });
    return;
  }
  overlay.setIgnoreMouseEvents(false);
  overlay.setIgnoreMouseEvents(true, { forward: true });
  sendCommand('rearmed'); // her window listens to the pointer again
}

function playDemo() {
  clearTimeout(demoTimer);
  const steps = demoSteps(resolveLang(config.load().lang)); // in her language
  let i = 0;
  const next = () => {
    if (i >= steps.length) return;
    const [delay, evt] = steps[i++];
    demoTimer = setTimeout(() => {
      overlay?.webContents.send('claude:event', evt);
      next();
    }, delay);
  };
  next();
}

// During the demo, a little fake terminal for her to sit on and take over (window tracking is
// Windows only, so only there). Opened without stealing focus; closing it drops her off it.
let demoWin = null;
const DEMO_TERMINAL = `<body style="margin:0;background:#14101c;color:#8f8aa3;font:13px/1.7 Consolas,monospace;padding:14px 18px">
<div style="color:#36ff7a">PS C:\\night-city-api&gt; npm test -- gigs</div>
<div>&nbsp;&nbsp;GET /gigs</div><div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ returns 20 items per page</div>
<div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ paginates with a cursor</div><div style="color:#36ff7a">&nbsp;&nbsp;&nbsp;&nbsp;✓ rejects a bad cursor</div>
<div>&nbsp;&nbsp;6 passing (212ms)</div><div style="color:#36ff7a">PS C:\\night-city-api&gt; _</div></body>`;

function demoWindow(open) {
  demoWin?.destroy();
  demoWin = null;
  if (!open || process.platform !== 'win32') return false;
  const b = overlay.getBounds();
  demoWin = new BrowserWindow({
    x: Math.round(b.x + b.width * 0.5 - 310), y: Math.round(b.y + b.height * 0.42), width: 620, height: 300,
    show: false, alwaysOnTop: true, title: 'night-city-api — npm test', backgroundColor: '#14101c', autoHideMenuBar: true,
  });
  demoWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(DEMO_TERMINAL)}`);
  demoWin.once('ready-to-show', () => demoWin?.showInactive());
  demoWin.on('closed', () => { demoWin = null; });
  return true;
}

function toggleTerminalCompact(targetCompact) {
  if (!terminalWin || terminalWin.isDestroyed()) return false;
  const current = terminalWin.getBounds();
  const nextCompact = typeof targetCompact === 'boolean' ? targetCompact : !terminalIsCompact;

  if (nextCompact) {
    terminalIsCompact = true;
    if (current.height >= 140) {
      terminalExpandedBounds = { ...current };
    }
    terminalBounds = { x: current.x, y: current.y, width: current.width, height: 48 };
    terminalWin.setMinimumSize(420, 48);
    terminalWin.setMaximumSize(1400, 48);
    terminalWin.setResizable(false);
    terminalWin.setBounds(terminalBounds);
    terminalWin.webContents.send('terminal:state', { compact: true });
    return true;
  } else {
    terminalIsCompact = false;
    let targetWidth = terminalExpandedBounds ? terminalExpandedBounds.width : 720;
    let targetHeight = terminalExpandedBounds ? terminalExpandedBounds.height : 460;
    targetHeight = Math.max(180, Math.min(1000, targetHeight));
    targetWidth = Math.max(420, Math.min(1400, targetWidth));

    const disp = screen.getDisplayMatching({ x: current.x, y: current.y, width: targetWidth, height: targetHeight });
    const work = disp.workArea;
    let x = Math.max(work.x, Math.min(current.x, work.x + work.width - targetWidth));
    let y = Math.max(work.y, Math.min(current.y, work.y + work.height - targetHeight));
    terminalBounds = { x, y, width: targetWidth, height: targetHeight };

    terminalWin.setMaximumSize(1400, 1000);
    terminalWin.setMinimumSize(420, 180);
    terminalWin.setResizable(true);
    terminalWin.setBounds(terminalBounds);
    terminalWin.webContents.send('terminal:state', { compact: false });
    return false;
  }
}

function openTerminal() {
  if (terminalWin && !terminalWin.isDestroyed()) {
    if (terminalWin.isMinimized()) terminalWin.restore();
    terminalWin.show();
    terminalWin.focus();
    return terminalWin;
  }
  const defaultBounds = { width: 720, height: 460 };
  const bounds = terminalBounds || defaultBounds;
  terminalExpandedBounds ||= { ...bounds, height: Math.max(180, bounds.height || 460) };
  terminalWin = new BrowserWindow({
    ...bounds,
    width: Math.max(420, Math.min(1400, bounds.width)),
    height: Math.max(terminalIsCompact ? 48 : 180, Math.min(1000, bounds.height)),
    minWidth: 420,
    minHeight: terminalIsCompact ? 48 : 180,
    maxWidth: 1400,
    maxHeight: terminalIsCompact ? 48 : 1000,
    show: false,
    frame: false,
    title: 'Capri // Terminal',
    backgroundColor: '#090b12',
    resizable: !terminalIsCompact,
    movable: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, '..', 'terminal-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  terminalWin.removeMenu?.();
  terminalWin.loadURL('capri://app/src/renderer/terminal.html');
  terminalWin.once('ready-to-show', () => {
    terminalWin?.show();
    if (terminalIsCompact) {
      terminalWin?.webContents.send('terminal:state', { compact: true });
    }
  });
  terminalWin.on('move', () => {
    if (!terminalWin || terminalWin.isDestroyed()) return;
    const b = terminalWin.getBounds();
    terminalBounds = { ...b };
    if (!terminalIsCompact && b.height >= 180) {
      terminalExpandedBounds = { ...b };
    }
  });
  terminalWin.on('resize', () => {
    if (!terminalWin || terminalWin.isDestroyed()) return;
    const b = terminalWin.getBounds();
    terminalBounds = { ...b };
    if (!terminalIsCompact && b.height >= 180) {
      terminalExpandedBounds = { ...b };
    }
  });
  terminalWin.on('closed', () => {
    terminalWin = null;
  });
  return terminalWin;
}

function terminalStatus() {
  const cfg = config.load();
  return {
    visible: Boolean(cfg.visible),
    watching: Boolean(cfg.claude),
    assistant: activeAssistant().name,
    platform: process.platform,
    terminal: true,
  };
}

async function downloadTerminalFile(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const length = Number(response.headers.get('content-length') || 0);
  if (length > 50 * 1024 * 1024) throw new Error('file exceeds 50 MiB limit');
  const body = Buffer.from(await response.arrayBuffer());
  if (body.length > 50 * 1024 * 1024) throw new Error('file exceeds 50 MiB limit');
  const base = path.basename(decodeURIComponent(url.pathname)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'download';
  const dir = app.getPath('downloads');
  let target = path.join(dir, base);
  for (let i = 1; fs.existsSync(target); i += 1) target = path.join(dir, `${path.parse(base).name}-${i}${path.parse(base).ext}`);
  await fs.promises.writeFile(target, body, { flag: 'wx' });
  return target;
}

const terminal = (async () => {
  const Reminders = await remindersCtor();
  const host = {
    setConfig: (patch) => {
      if (patch && typeof patch === 'object' && 'reminders' in patch) updateConfig({ reminders: patch.reminders });
    },
    getConfig: () => ({ reminders: config.load().reminders }),
  };
  return createTerminal({
    version: packageInfo.version,
    lang: () => resolveLang(config.load().lang),
    status: terminalStatus,
    openApp: async (name) => {
      const result = await launch.resolve(name);
      if (result.status !== 'found') return result;
      await launch.launch(result.item);
      return { ok: true, name: result.item.name };
    },
    openFile: (file) => safeOpenPath(file, shell),
    download: downloadTerminalFile,
    musicControl: (request) => musicControl.command(request),
    openMusicPlayer: () => musicPlayer.show(),
    chess: (request) => chessWindow.command(request),
    createTextDocument: createUserTextDocument,
    videoSearch: (request) => performVideoSearch(request),
    webSearch: (request) => openWebSearch({ ...request, openExternal: (url) => shell.openExternal(url) }),
    reminders: new Reminders({ host, list: config.load().reminders }),
    pcReact: async () => config.load().pcReact !== false,
    setPcReact: async (value) => updateConfig({ pcReact: value }),
    lookAtPc,
    mascot: (action, payload) => {
      if (action === 'teleport') sendCommand('teleport');
      else if (action === 'satellite') sendCommand('satellite');
      else if (action === 'demo') playDemo();
      else if (action === 'chat') sendCommand('chat');
      else if (action === 'stow') toggleVisible();
      else sendCommand(action, payload);
    },
  });
})();

// 'auto' -> the first system language Capri speaks, English otherwise.
/** Résout le réglage « auto » à partir des langues préférées du système. */
function resolveLang(setting) {
  if (LANGS.includes(setting)) return setting;
  const preferred = [...app.getPreferredSystemLanguages(), app.getSystemLocale(), app.getLocale()];
  for (const tag of preferred) {
    const base = String(tag || '').toLowerCase().split(/[-_]/)[0];
    if (LANGS.includes(base)) return base;
  }
  return 'en';
}

// One short line in her three languages, for what Main writes itself (a dialog title, a menu line
// built outside the tray): the same order as the renderer's text3 and the terminal's tr. Defined
// here, at module level, so an IPC handler outside buildTray can use it too.
function text3(fr, en, ru) {
  const lang = resolveLang(config.load().lang);
  return lang === 'en' ? en : lang === 'ru' ? ru : fr;
}

// Her personality file, read once and kept until the settings window writes it (personality.js).
// `personality` in the overlay's config is the prompt: her text, then the safety rules fixed in code.
let personalityCache = null;
function personalityNow() {
  if (!personalityCache) personalityCache = personalityLib.read(app.getPath('userData'));
  return personalityCache;
}

// What the overlay gets: `lang` is the resolved one, `langSetting` what the user picked.
/** Produit la configuration Renderer sans transmettre les valeurs des clés API. */
function rendererConfig() {
  const { apiKeys, ...cfg } = config.load(); // the keys stay here: the overlay only learns which ones are set
  const active = dataModsNow().active();
  return {
    ...cfg,
    dataMod: active?.palette ? { id: active.paletteId || active.id, palette: active.palette } : null,
    appearanceMod: active?.appearance ? { id: active.appearanceId || active.id, appearance: active.appearance } : null,
    appearanceMods: active?.appearances || [],
    activeSkin: skinsNow().summary(), // { id, name, layers }: the layer images come on demand
    keys: Object.keys(apiKeys || {}),
    personality: personalityNow().composed, // what she is told she is, in her own file's words + the fixed rules
    assistant: activeAssistant().id,
    assistants: activeAssistantIds(),
    lang: resolveLang(cfg.lang),
    langSetting: LANGS.includes(cfg.lang) ? cfg.lang : 'auto',
    floorGap: overlayArea().gap,
  };
}

// A setting changed (her menus, her ring, her setup). Only what really changed is acted on: the same
// value again costs nothing (no file, no message to the overlay, no menu to build).
/** Applique les changements puis notifie les services et l’overlay. */
function updateConfig(patch) {
  const changed = config.save(patch);
  if (!changed.length) return rendererConfig();
  const did = (...keys) => keys.some((k) => changed.includes(k));
  if (did('jealous')) syncTitleWindowTracking();
  if (did('displayId', 'follow')) fitOverlay();
  if (did('onTop')) applyOnTop();
  if (did('rest')) {
    fitOverlay(); // the taskbar in her window or not
    if (config.load().rest === 'taskbar') raiseOverlay(); // and her legs over it
  }
  if (did('musicAware')) watchMedia();
  if (did('musicPlayerAutoOpen')) watchMusicAutoOpen();
  if (did('ears', 'pushToTalk')) registerPushToTalk();
  if (did('actionProfile')) actionGuard.setProfile(config.load().actionProfile || DEFAULT_ACTION_PROFILE);
  if (did('actionExclusions')) actionGuard.configure({ exclusions: config.load().actionExclusions });
  if (did('actionMaxMinutes')) actionGuard.configure({ sessionMinutes: config.load().actionMaxMinutes });
  if (did('ttsEngine', 'chatterboxDir', 'chatterboxUrl', 'chatterboxAuto', 'chatterboxDevice', 'hfEndpoint')) chatterbox.sync(config.load()).catch(() => {});
  if (did('chatModel', 'provider')) { applyTuning(); tuneSoon(); } // (another model: another measurement)
  if (did('ollamaDir')) ollamaHost.stop(false);
  if (did('piperDir')) piper.stop(false);
  if (did('discordPresence')) {
    if (config.load().discordPresence !== false) {
      startDiscordPresence({
        details: process.argv.includes('--dev') ? 'Improving Capri' : 'Playing with Capri',
        state: 'Your personal AI assistant',
      });
    } else {
      stopDiscordPresence();
    }
  }
  // picking Ollama, Chatterbox or Piper (here, in her menu or in her ring), or a language that needs another Piper voice,
  // gets what they need ready, by herself
  const voice = config.load().ttsEngine;
  if (config.load().autoSetup !== false && ((did('provider') && config.load().provider === 'ollama') || (did('ttsEngine') && ['chatterbox', 'piper'].includes(voice)) || (did('lang') && voice === 'piper'))) provision.run();
  const cfg = rendererConfig();
  overlay?.webContents.send('capri:config', cfg);
  rebuildTray();
  return cfg;
}

// Who answers her chat, with its key or address if it needs one: saved, tried, and undone if it fails (the
// wizard in her overlay and her main menu both connect a service this way).
/** Essaie le fournisseur choisi et restaure l’ancien choix si sa connexion échoue. */
async function useProvider({ provider, key, url } = {}) {
  if (!llm.PROVIDERS[provider]) return { ok: false, error: 'unknown provider' };
  const before = config.load();
  const patch = { provider };
  if (provider === 'ollama') patch.autoMind = true; // (choosing it again here: it is looked after at start-up again)
  if (key) {
    try { patch.apiKeys = { ...before.apiKeys, [provider]: setup.sealKey(String(key).trim()) }; }
    catch (err) { return { ok: false, error: err.message }; }
  }
  if (url) patch.customUrl = String(url).trim();
  updateConfig(patch);
  const models = await refreshModels();
  if (models?.length) return { ok: true, model: pickModel() };
  const error = models ? 'no model' : chatError || 'offline';
  updateConfig({ provider: before.provider, apiKeys: before.apiKeys, customUrl: before.customUrl });
  await refreshModels();
  return { ok: false, error };
}

// A voice service's key (or address, or voice) pasted in her panel or her main menu: the key kept encrypted.
/** Met à jour la voix et conserve toute nouvelle clé dans le stockage sécurisé. */
function ttsSetup({ engine, key, url, voice } = {}) {
  const before = config.load();
  const patch = {};
  if (engine && tts.ENGINES[engine]) patch.ttsEngine = engine;
  const slot = TTS_KEYS[patch.ttsEngine || before.ttsEngine];
  if (key && slot) {
    try { patch.apiKeys = { ...before.apiKeys, [slot]: setup.sealKey(String(key).trim()) }; }
    catch (err) { return { ok: false, error: err.message }; }
  }
  if (typeof url === 'string' && url.trim()) patch.ttsUrl = url.trim();
  if (typeof voice === 'string' && voice.trim()) patch.ttsVoice = voice.trim().slice(0, 80);
  return updateConfig(patch);
}

// The tray menu is rebuilt from scratch (a hundred items), so asks for it are gathered: a slider
// dragged in her ring is dozens of changes a second, the menu follows once, a moment after.
let trayTimer = 0;
function rebuildTray() {
  if (!tray || trayTimer) return;
  trayTimer = setTimeout(() => {
    trayTimer = 0;
    buildTray();
  }, 120);
}

// Whether her hooks are in (a read of the assistant's settings file): looked at again after a few
// seconds, or right away after she installed or removed them herself.
const hookCache = new Map(); // assistant id -> { at, value }: each one's file read on its own
function hooksNow(id = activeAssistant().id, fresh = false) {
  const hit = hookCache.get(id);
  if (!fresh && hit && Date.now() - hit.at <= 5000) return hit.value;
  const value = activeHooks(id).status();
  hookCache.set(id, { at: Date.now(), value });
  return value;
}

function formatTrayDuration(ms, lang) {
  if (typeof ms !== 'number' || ms <= 0) {
    return lang === 'fr' ? '< 1 min' : (lang === 'ru' ? '< 1 мин' : '< 1 min');
  }
  if (ms < 60000) {
    const s = Math.max(1, Math.floor(ms / 1000));
    return lang === 'fr' ? `${s} s` : (lang === 'ru' ? `${s} с` : `${s}s`);
  }
  if (ms < 3600000) {
    const m = Math.floor(ms / 60000);
    return lang === 'fr' ? `${m} min` : (lang === 'ru' ? `${m} мин` : `${m} min`);
  }
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return lang === 'fr' ? `${h} h ${m} min` : (lang === 'ru' ? `${h} ч ${m} мин` : `${h}h ${m}m`);
}

function formatTrayOrigin(originKey, lang) {
  const map = {
    chat: { fr: 'Chat (message)', ru: 'Чат (сообщение)', en: 'Chat (message)' },
    touch: { fr: 'Contact physique', ru: 'Физический контакт', en: 'Physical touch' },
    poke: { fr: 'Interactions (clics répétés)', ru: 'Клики подряд', en: 'Interactions (repeated clicks)' },
    drag: { fr: 'Déplacement brusque (secouée)', ru: 'Резкое перемещение', en: 'Rough movement (shaken)' },
    life: { fr: 'Activités autonomes', ru: 'Свои занятия', en: 'Autonomous activities' },
    assistant: { fr: 'Assistant de programmation', ru: 'Ассистент', en: 'Coding assistant' },
    inactivity: { fr: 'Inactivité', ru: 'Бездействие', en: 'Inactivity' },
    jealousy: { fr: 'Rivalité (autre IA)', ru: 'Ревность к другому ИИ', en: 'Rivalry (other AI)' },
    ai: { fr: 'Réponse du modèle IA', ru: 'Ответ модели ИИ', en: 'AI model answer' },
    system: { fr: 'Événement système', ru: 'Системное событие', en: 'System event' },
    calm: { fr: 'Ambiance générale', ru: 'Общее спокойствие', en: 'General peacefulness' },
    page: { fr: 'Navigateur (onglet web)', ru: 'Браузер (вкладка)', en: 'Browser (web tab)' },
    app: { fr: 'Application bureau', ru: 'Окно приложения', en: 'Desktop application' },
    download: { fr: 'Page de téléchargement', ru: 'Страница скачивания', en: 'Download page' },
    window: { fr: 'Fenêtre d’application', ru: 'Окно приложения', en: 'Application window' },
    watcher: { fr: 'Surveillance des fenêtres', ru: 'Мониторинг окон', en: 'Window watcher' },
  };
  return map[originKey]?.[lang] || map[originKey]?.en || originKey || '—';
}

function formatTrayReason(tag, detail, lang) {
  const map = {
    insult: { fr: 'Insulte reçue', ru: 'Оскорбление', en: 'Insult received' },
    threat: { fr: 'Menace de suppression', ru: 'Угроза удаления', en: 'Threat received' },
    justBot: { fr: 'Traitée de simple programme', ru: 'Названа просто ботом', en: 'Called just a program' },
    wrongName: { fr: 'Mauvais prénom utilisé', ru: 'Чужое имя', en: 'Called by wrong name' },
    poke: { fr: 'Clics répétés insistants', ru: 'Слишком много кликов', en: 'Poked repeatedly' },
    drag: { fr: 'Secouée à plusieurs reprises', ru: 'Слишком много тряски', en: 'Dragged around' },
    jealousy: { fr: 'Utilisation d’une autre IA', ru: 'Внимание другому ИИ', en: 'Time spent with another AI' },
    spam: { fr: 'Messages répétés ou cadence rapide', ru: 'Флуд или повторы', en: 'Repeated messages' },
    corpo: { fr: 'Évocation des corporations', ru: 'Упоминание корпов', en: 'Brought up corporations' },
    yell: { fr: 'Message crié en majuscules', ru: 'Крик капсом', en: 'Yelled at in capitals' },
    apology: { fr: 'Excuses reçues', ru: 'Извинения', en: 'Apology received' },
    compliment: { fr: 'Compliment reçu', ru: 'Комплимент', en: 'Compliment received' },
    love: { fr: 'Déclaration affectueuse', ru: 'Признание в любви', en: 'Expression of love' },
    flirt: { fr: 'Flirt ou message tendre', ru: 'Флирт', en: 'Flirting or sweet talk' },
    thanks: { fr: 'Remerciement', ru: 'Благодарность', en: 'Thanks received' },
    userSad: { fr: 'Tristesse partagée', ru: 'Грусть пользователя', en: 'User sadness' },
    userBored: { fr: 'Ennui partagé', ru: 'Скука', en: 'Shared boredom' },
    gameWon: { fr: 'Victoire en jeu', ru: 'Победа в игре', en: 'Won a game' },
    gameLost: { fr: 'Défaite en jeu', ru: 'Проигрыш в игре', en: 'Lost a game' },
    hackWon: { fr: 'Piratage réussi', ru: 'Успешный взлом', en: 'Hack succeeded' },
    hackLost: { fr: 'Piratage échoué', ru: 'Неудачный взлом', en: 'Hack failed' },
    claudeDone: { fr: 'Mission accomplie', ru: 'Задача выполнена', en: 'Task completed' },
    claudeError: { fr: 'Erreur de l’assistant', ru: 'Ошибка ассистента', en: 'Assistant error' },
    tickled: { fr: 'Chatouillée', ru: 'Щекотка', en: 'Tickled' },
    petted: { fr: 'Caresse reçue', ru: 'Поглаживание', en: 'Head pat received' },
    lateNight: { fr: 'Heure tardive', ru: 'Поздний час', en: 'Late night' },
    userBack: { fr: 'Retour de l’utilisateur', ru: 'Возвращение пользователя', en: 'User returned' },
    bored: { fr: 'Laissée seule un moment', ru: 'Долгое отсутствие внимания', en: 'Left alone for a while' },
    calm: { fr: 'Aucun événement perturbateur', ru: 'Все спокойно', en: 'Peaceful and calm' },
    happy: { fr: 'Moment agréable partagé', ru: 'Хороший момент', en: 'Enjoyable moment' },
    annoyed: { fr: 'Contrariété passagère', ru: 'Легкое раздражение', en: 'Passing annoyance' },
    angry: { fr: 'Colère persistante', ru: 'Злость', en: 'Lingering anger' },
    sad: { fr: 'Baisse de moral', ru: 'Грусть', en: 'Feeling down' },
    shy: { fr: 'Intimidée ou flattée', ru: 'Смущение', en: 'Flustered or shy' },
  };
  const base = map[tag]?.[lang] || map[tag]?.en;
  if (detail && (tag === 'insult' || tag === 'threat' || tag === 'wrongName')) {
    return `${base || tag} (« ${detail} »)`;
  }
  if (detail && tag === 'jealousy') {
    return `${base || tag} (${detail})`;
  }
  if (base) return base;
  if (detail) return detail;
  return lang === 'fr' ? 'Aucune' : (lang === 'ru' ? 'Нет' : 'None');
}

function buildTray() {
  if (!tray) return;
  const cfg = config.load();
  const watched = activeAssistant();
  const t = Object.fromEntries(Object.entries(TRAY[resolveLang(cfg.lang)]).map(([key, value]) =>
    [key, typeof value === 'string' && watched.id !== 'claude' ? value.replaceAll('Claude Code', watched.name) : value]));

  const lang = resolveLang(cfg.lang);
  // What this system has an adapter for. An item whose platform is missing says so instead of
  // offering a switch that would do nothing (menu-state.js holds the table).
  const can = (feature) => platformAvailable(process.platform, feature);
  const mJournalStartedAt = moodState?.moodStartedAt || Date.now();
  const mMoodName = (moodState && t.moods[moodState.mood]) || moodState?.mood || t.moods.calm;
  const mMoodLevel = moodState?.level ? ` (${Math.round(moodState.level * 100)}%)` : '';
  const mMoodStateLabel = cfg.emotions === false ? `(${t.noActiveMood})` : `${mMoodName}${mMoodLevel}`;
  const mMoodOriginLabel = cfg.emotions === false ? '—' : formatTrayOrigin(moodState?.moodOrigin || 'calm', lang);
  const mMoodDurationLabel = cfg.emotions === false ? '—' : formatTrayDuration(Date.now() - mJournalStartedAt, lang);
  const mMoodReasonLabel = cfg.emotions === false ? '—' : formatTrayReason(moodState?.moodReasonTag, moodState?.moodReasonDetail, lang);

  const jData = moodState?.jealousy || {};
  let jStateLabel = t.noActiveJealousy;
  if (cfg.jealous === false) jStateLabel = lang === 'fr' ? 'Désactivée' : (lang === 'ru' ? 'Выключена' : 'Disabled');
  else if (jData.active) jStateLabel = `${lang === 'fr' ? 'Active envers' : (lang === 'ru' ? 'Активна к' : 'Active toward')} ${jData.rival || 'IA'}`;
  else if (jData.paused) jStateLabel = `${lang === 'fr' ? 'En pause' : (lang === 'ru' ? 'На паузе' : 'Paused')} (${formatTrayDuration(jData.pauseRemainingMs, lang)})`;

  const jOriginLabel = cfg.jealous === false ? '—' : formatTrayOrigin(jData.active || jData.paused ? jData.origin : 'watcher', lang);
  let jDurationLabel = '—';
  if (cfg.jealous !== false) {
    if (jData.active && jData.startedAt) jDurationLabel = formatTrayDuration(Date.now() - jData.startedAt, lang);
    else if (jData.paused) jDurationLabel = formatTrayDuration(jData.pauseRemainingMs, lang);
  }
  let jReasonLabel = '—';
  if (cfg.jealous !== false) {
    jReasonLabel = jData.reason || (lang === 'fr' ? 'Aucune' : (lang === 'ru' ? 'Нет' : 'None'));
  }

  const emotionalLogItems = [
    { label: `${t.moodSection} : ${mMoodStateLabel}`, enabled: false },
    { label: `  ${t.originLabel} : ${mMoodOriginLabel}`, enabled: false },
    { label: `  ${t.durationLabel} : ${mMoodDurationLabel}`, enabled: false },
    { label: `  ${t.reasonLabel} : ${mMoodReasonLabel}`, enabled: false },
    { label: t.cancelMood, enabled: Boolean(moodState?.canCancelMood && cfg.emotions !== false), click: () => sendCommand('calmMood') },
    { label: t.emotionsToggle, type: 'checkbox', checked: cfg.emotions !== false, click: (item) => updateConfig({ emotions: item.checked }) },
    { type: 'separator' },
    { label: `${t.jealousySection} : ${jStateLabel}`, enabled: false },
    { label: `  ${t.originLabel} : ${jOriginLabel}`, enabled: false },
    { label: `  ${t.durationLabel} : ${jDurationLabel}`, enabled: false },
    { label: `  ${t.reasonLabel} : ${jReasonLabel}`, enabled: false },
    { label: t.cancelJealousy, enabled: Boolean(jData.canCancel && cfg.jealous !== false), click: () => sendCommand('clearJealousy') },
    { label: t.jealousyToggle, type: 'checkbox', checked: cfg.jealous !== false, click: (item) => updateConfig({ jealous: item.checked }) },
    { label: t.closePages, type: 'checkbox', ...checkboxState(cfg.jealous !== false && can('tabClosing'), cfg.closePages !== false), click: (item) => updateConfig({ closePages: item.checked }) },
  ];

  const screens = displays();
  const current = targetDisplay().id;
  const reminders = Array.isArray(cfg.reminders) ? [...cfg.reminders].sort((a, b) => a.at - b.at) : [];
  const reminderLang = resolveLang(cfg.lang);
  const reminderItems = reminders.length
    ? [
      ...reminders.map((reminder) => ({
        label: `${reminder.made ? '✓ ' : ''}${new Intl.DateTimeFormat(reminderLang, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(reminder.at))} — ${String(reminder.text || '').slice(0, 100)}`,
        enabled: !reminder.made,
        click: () => updateConfig({ reminders: reminders.filter((item) => item.id !== reminder.id) }),
      })),
      { type: 'separator' },
      { label: t.clearReminders, click: () => updateConfig({ reminders: [] }) },
    ]
    : [{ label: t.noReminders, enabled: false }];
  const macPermissionsItem = macPermissionsMenuItem(process.platform, t.macPermissions, () => macPermissions?.show());
  const detectedWindows = Array.isArray(lastWindows?.wins) ? lastWindows.wins : [];
  const handstandItems = process.platform === 'linux'
    ? [{ label: t.handstandUnsupported, enabled: false }]
    : detectedWindows.length
      ? detectedWindows.map((win, index) => ({
        label: `${win.title || win.app || `Fenêtre ${index + 1}`}${win.app && win.title ? ` — ${win.app}` : ''}`.slice(0, 100),
        click: () => sendCommand('handstand', { win }),
      }))
      : process.platform === 'darwin'
        ? [
          { label: t.handstandExplain, enabled: false },
          { label: t.handstandNone, enabled: false },
          { label: t.handstandPermission, click: () => macPermissions?.show() },
        ]
        : [{ label: process.platform === 'win32' ? t.handstandNone : t.handstandUnsupported, enabled: false }];
  handstandItems.push({ type: 'separator' }, { label: t.stopHandstand, enabled: handstandActive, click: () => sendCommand('stopHandstand') });
  // A window to sit on, chosen here rather than waited for: she only goes where there is room above it.
  const sitItems = detectedWindows.length
    ? detectedWindows.map((win, index) => ({
      label: `${win.title || win.app || `Fenêtre ${index + 1}`}${win.app && win.title ? ` — ${win.app}` : ''}`.slice(0, 100),
      click: () => sendCommand('sit', { id: win.id }),
    }))
    : process.platform === 'darwin'
      ? [
        { label: t.handstandExplain, enabled: false },
        { label: t.handstandNone, enabled: false },
        { label: t.handstandPermission, click: () => macPermissions?.show() },
      ]
      : [{ label: t.handstandNone, enabled: false }];

  const localGames = [
    { label: text3('Échecs','Chess','Шахматы'), click: () => chessWindow.show() },
    { label: text3('Morpion contre Capri','Tic-tac-toe vs Capri','Крестики-нолики с Capri'), click: () => gamesWindow.open('tic-tac-toe') },
    { label: text3('Pong contre Capri','Pong vs Capri','Понг с Capri'), click: () => gamesWindow.open('pong') },
    { label: text3('Puissance 4 contre Capri','Connect Four vs Capri','Четыре в ряд с Capri'), click: () => gamesWindow.open('connect-four') },
    { label: text3('Pierre-feuille-ciseaux contre Capri','Rock paper scissors vs Capri','Камень-ножницы-бумага с Capri'), click: () => gamesWindow.open('rock-paper-scissors') },
    { label: '2048', click: () => gamesWindow.open('2048') },
  ];
  const toolItems = [
    { label: text3('Tableau de dessin…','Drawing board…','Рисование…'), click: () => drawWindow.show() },
    { label: text3('Fichiers…','Files…','Файлы…'), click: () => editorWindow.show() },
    { label: text3('Annuaire des mods…','Mods directory…','Каталог модов…'), click: () => modsWindow.show() },
  ];
  const voiceModes = [['off', t.voiceOff], ['chat', t.voiceChat], ['all', t.voiceAll]];
  const voiceModeItems = voiceModes.map(([voiceMode, label]) => ({
    label, type: 'radio', checked: cfg.voiceMode === voiceMode, click: () => updateConfig({ voiceMode }),
  }));
  const voiceEngineItems = [
    ...Object.keys(tts.ENGINES).map((ttsEngine) => ({
      label: t.engines[ttsEngine], type: 'radio', checked: cfg.ttsEngine === ttsEngine,
      click: () => {
        updateConfig({ ttsEngine });
        const key = TTS_KEYS[ttsEngine];
        const missing = (key && !config.load().apiKeys?.[key] && !(ttsEngine === 'openai' && process.env.OPENAI_API_KEY))
          || (ttsEngine === 'custom' && !config.load().ttsUrl);
        if (missing) sendCommand('setupVoice');
      },
    })),
    { type: 'separator' },
    { label: t.voiceFx, type: 'checkbox', checked: cfg.ttsFx !== false, click: (item) => updateConfig({ ttsFx: item.checked }) },
    { label: text3('Réglages de la voix…','Voice settings…','Настройки голоса…'), click: () => hub?.show('voice') },
    { label: t.voiceSetup, click: () => sendCommand('setupVoice') },
    { label: t.voiceTest, click: () => sendCommand('testVoice') },
  ];
  // Her eyes: the permission, the immediate look, and the two models behind them. Named once and
  // used once, in the AI section.
  const visionItems = [
    { label: text3('L’autoriser à voir mon écran','Allow Capri to see my screen','Разрешить Capri видеть мой экран'), type: 'checkbox', checked: cfg.vision === true, click: (item) => updateConfig({ vision: item.checked }) },
    { label: t.lookNow, enabled: cfg.vision === true, click: () => sendCommand('lookNow') },
    { type: 'separator' },
    { label: text3('Modèle de vision…','Vision model…','Модель зрения…'), click: () => sendCommand('setupVision') },
    { label: text3('Reconnaissance vocale…','Speech recognition…','Распознавание речи…'), click: () => sendCommand('setupEars') },
  ];
  const chatModelItems = [
    { label: t.aiSetup, click: () => sendCommand('setupChat') }, { type: 'separator' },
    ...Object.entries(llm.PROVIDERS).map(([provider, p]) => ({ label: p.label, type: 'radio', checked: cfg.provider === provider, click: () => pickProvider(provider) })),
    { type: 'separator' },
    ...(chatModels?.length ? chatModels.map((name) => ({ label: llm.modelLabel(cfg.provider, name), type: 'radio', checked: name === pickModel(cfg), click: () => updateConfig({ chatModel: name }) })) : [{ label: (chatError || t.noOllama).slice(0, 80), enabled: false }]),
    ...(cfg.provider === 'claude' ? [{ type: 'separator' }, { label: `Claude Code: ${cfg.claudeCwd || app.getPath('home')}`, click: pickClaudeFolder }, { label: 'Claude Code permissions', submenu: llm.CLAUDE_MODES.map((mode) => ({ label: mode, type: 'radio', checked: cfg.claudeMode === mode, click: () => updateConfig({ claudeMode: mode }) })) }] : []),
    { label: t.forget, click: forgetChats }, { label: t.apiKey, click: () => sendCommand('setupKey') },
  ];
  // Several at once: a tick per assistant, and each one's hooks installed (and approved) on their own.
  const watchItems = [
    ...Object.entries(ASSISTANTS).map(([id, { name }]) => ({
      label: name, type: 'checkbox', checked: cfg.claude !== false && activeAssistantIds().includes(id),
      click: (item) => {
        const next = new Set(activeAssistantIds());
        if (item.checked) next.add(id); else next.delete(id);
        const list = [...next];
        // the first ticked is the one she talks about; ticking a second one changes nothing else
        const primary = list.includes(watched.id) ? watched.id : list[0];
        updateConfig({ claude: list.length > 0, assistants: list, assistant: primary || cfg.assistant, linked: false, welcomed: false });
        if (!cfg.claude || primary !== watched.id) sendCommand('assistantChanged');
      },
    })),
    { label: t.watchNone, type: 'radio', checked: !cfg.claude, click: () => updateConfig({ claude: false }) },
  ];
  const hooksItems = cfg.claude ? [{
    label: text3('Hooks…', 'Hooks…', 'Хуки…'),
    submenu: activeAssistantIds().map((id) => {
      const name = ASSISTANTS[id].name;
      const state = hooksNow(id);
      return {
        label: name,
        submenu: [
          state.installed
            ? { label: t.hooksOnFor ? t.hooksOnFor(name) : t.hooksOn, enabled: false }
            : { label: t.hooksOffFor ? t.hooksOffFor(name) : t.hooksOff, click: () => runHooks('install', { id }) },
          ...(state.installed ? [{ label: t.hooksRemoveFor ? t.hooksRemoveFor(name) : t.hooksRemove, click: () => runHooks('uninstall', { id }) }] : []),
        ],
      };
    }),
  }] : [];
  const characterItems = [
    { label: t.emotions, type: 'checkbox', checked: cfg.emotions !== false, click: (item) => updateConfig({ emotions: item.checked }) },
    { label: t.life, type: 'checkbox', checked: cfg.life !== false, click: (item) => updateConfig({ life: item.checked }) },
    { label: t.musicAware, type: 'checkbox', ...platformCheckbox(process.platform, 'musicAwareness', cfg.musicAware !== false), click: (item) => updateConfig({ musicAware: item.checked }) },
    { label: t.dj, type: 'checkbox', ...checkboxState(can('musicAwareness') && cfg.musicAware !== false, cfg.dj !== false), click: (item) => updateConfig({ dj: item.checked }) },
    { label: t.pcReact, type: 'checkbox', checked: cfg.pcReact !== false, click: (item) => updateConfig({ pcReact: item.checked }) },
    { label: t.breaks, type: 'checkbox', checked: cfg.breaks !== false, click: (item) => updateConfig({ breaks: item.checked }) },
    { type: 'separator' },
    { label: t.learn, type: 'checkbox', checked: cfg.learn !== false, click: (item) => updateConfig({ learn: item.checked }) },
    { label: t.bond, click: () => sendCommand('bond') },
  ];
  // Her ears: who turns your voice into words, and — on this PC — which model folder is used. The
  // local path never sends the audio anywhere (stt.js › ears-local.js), so it needs no key.
  const earsModels = localEars.scanModels(earsModelsDir());
  const earsEngine = stt.ENGINES[cfg.sttEngine] ? cfg.sttEngine : 'groq';
  const earsItems = [
    ...Object.entries(stt.ENGINES).map(([id, engine]) => ({ label: engine.label, type: 'radio', checked: earsEngine === id, click: () => updateConfig({ sttEngine: id }) })),
    { type: 'separator' },
    { label: t.earsModel, enabled: false },
    { label: t.earsAuto, type: 'radio', checked: !cfg.earsModel || cfg.earsModel === 'auto', click: () => updateConfig({ earsModel: 'auto' }) },
    ...localEars.MODELS.map((model) => ({
      label: `${model.name} — ${earsModels.some((found) => found.id === model.id) ? t.earsInstalled : t.earsNotInstalled}`,
      type: 'radio', checked: cfg.earsModel === model.id, click: () => updateConfig({ earsModel: model.id }),
    })),
    { type: 'separator' },
    { label: t.earsFolder, click: () => { const dir = earsModelsDir(); fs.mkdirSync(dir, { recursive: true }); shell.openPath(dir); } },
  ];
  const senseItems = [
    { label: t.rhythm, type: 'checkbox', checked: cfg.rhythm === true, click: (item) => updateConfig({ rhythm: item.checked }) },
    { type: 'separator' },
    { label: t.ears, type: 'checkbox', checked: cfg.ears === true, click: (item) => updateConfig({ ears: item.checked }) },
    { label: `${t.earsEngine}: ${stt.ENGINES[earsEngine]?.label || earsEngine}`, submenu: earsItems },
    { label: t.converse, type: 'checkbox', ...checkboxState(cfg.ears === true, cfg.converse === true), click: (item) => updateConfig({ converse: item.checked }) },
    { label: `${t.pushToTalk}: ${prettyKey(cfg.pushToTalk)}`, enabled: false },
  ];
  // Her hands work other applications through the desktop adapters, which exist on Windows only:
  // elsewhere the submenu says so instead of offering a switch that would do nothing.
  const handItems = can('windowHands') ? [
    { label: t.handsOn, type: 'checkbox', ...platformCheckbox(process.platform, 'windowHands', cfg.hands === true), click: (item) => updateConfig({ hands: item.checked }) },
    { label: t.handsType, type: 'checkbox', ...checkboxState(can('typingHands') && cfg.hands === true, cfg.handsType !== false), click: (item) => updateConfig({ handsType: item.checked }) },
  ] : [platformNote(t.windowsOnly)];
  const soundItems = [
    { label: t.mute, type: 'checkbox', checked: cfg.muted === true, click: (item) => updateConfig({ muted: item.checked }) },
    { type: 'separator' },
    { label: t.soundsDir, click: () => { fs.mkdirSync(userSoundsDir(), { recursive: true }); shell.openPath(userSoundsDir()); } },
  ];
  const screenItems = [
    { label: t.screenDescription, enabled: false },
    { label: t.follow, type: 'checkbox', checked: cfg.follow !== false, click: (item) => updateConfig({ follow: item.checked }) },
    { type: 'separator' },
    ...screens.map((display, index) => ({
      label: `${index + 1} — ${display.size.width}×${display.size.height}`,
      type: 'radio', checked: display.id === current,
      click: () => updateConfig({ displayId: display.id, follow: false }),
    })),
  ];
  const sizeItems = sizes.SIZES.map(({ id, scale }) => ({ label: t[id], type: 'radio', checked: sizes.sizeFor(cfg.scale) === id, click: () => updateConfig({ scale }) }));
  const themeItems = WINDOW_THEMES.map((theme) => ({ label: t[`theme${theme === 'nightcity' ? 'NightCity' : 'Classic'}`], type: 'radio', checked: (cfg.theme || 'classic') === theme, click: () => updateConfig({ theme }) }));
  const colourItems = THEMES.map((theme) => ({ label: t.themes[theme], type: 'radio', checked: !cfg.activeDataMod && (cfg.colourTheme || 'classic') === theme, click: () => { if (cfg.activeDataMod) dataModsNow().setEnabled(cfg.activeDataMod, false); updateConfig({ activeDataMod: '', colourTheme: theme }); } }));
  const motionItems = [['auto',t.motionAuto],['full',t.motionFull],['reduced',t.motionReduced]].map(([motion,label]) => ({ label, type: 'radio', checked: cfg.motion === motion, click: () => updateConfig({ motion, motionAsked: true }) }));
  const restItems = [['corner', t.restCorner], ['taskbar', t.restTaskbar]].map(([rest, label]) => ({ label, type: 'radio', checked: cfg.rest === rest, click: () => updateConfig({ rest }) }));
  const displayItems = [['auto',t.displayAuto],['gl',t.displayGl],['software',t.displaySoftware]].map(([render,label]) => ({ label, type: 'radio', checked: cfg.render === render, click: () => { if (cfg.render === render) return; config.save({ render }); config.flush(); app.relaunch(); app.exit(0); } }));
  const languageItems = [[t.auto,'auto'],...LANGS.map((language) => [TRAY[language].name,language])].map(([label, language]) => ({ label, type: 'radio', checked: (LANGS.includes(cfg.lang) ? cfg.lang : 'auto') === language, click: () => updateConfig({ lang: language }) }));
  const modeMods = [
    { label: text3('Modifier les mods…','Edit modes…','Изменить моды…'), click: () => sendCommand('ring', { tab: 'mods' }) },
    { label: text3('Ajouter un dossier de musique…','Add a music folder…','Добавить папку с музыкой…'), click: async () => {
      const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, { title: text3('Ajouter un dossier de musique','Add a music folder','Добавить папку с музыкой'), properties: ['openDirectory'] });
      if (canceled || !filePaths[0]) return;
      try {
        const mod = dataModsNow().importMusicFolder(filePaths[0]);
        musicPlayer.refreshLibrary(); toOverlay('mods:changed', rendererConfig()); rebuildTray(); sendCommand('modsImportDone', { modName: mod.name });
      } catch (error) { sendCommand('modsImportFailed', { error: error?.message || String(error) }); }
    } },
    { type: 'separator' },
    { label: t.importMod, click: () => {
      dialog.showOpenDialog(overlay || undefined, { title: t.importMod, properties: ['openFile'], filters: [{ name: 'Capri data mod', extensions: ['capri-mod'] }] })
        .then(({ canceled, filePaths }) => {
          if (canceled || !filePaths[0]) return;
          try {
            const result = stageDataModImport(filePaths[0]);
            if (result.needsConfirmation) sendCommand('modsDuplicatePrompt', result);
            else { rebuildTray(); toOverlay('mods:changed', rendererConfig()); sendCommand('modsImportDone', { modName: result.mod.name }); }
          } catch (error) { sendCommand('modsImportFailed', { error: error?.message || String(error) }); }
        }).catch((error) => sendCommand('modsImportFailed', { error: error?.message || String(error) }));
    } },
    { type: 'separator' },
    ...dataModsNow().list().flatMap((mod, index) => {
      // one rule between the modes, so each one reads on its own
      const lead = index > 0 ? [{ type: 'separator' }] : [];
      if (mod.problem) return [...lead,
        { label: `${mod.name}: ${mod.problem}`, enabled: false },
        { label: `${t.removeMod}: ${mod.name}`, click: () => { try { dataModsNow().uninstall(mod.fileName || mod.id); rebuildTray(); toOverlay('mods:changed', rendererConfig()); } catch (error) { sendCommand('modsActionFailed', { error: error?.message || String(error) }); } } },
      ];
      return [...lead,
        { label: `${mod.name}${mod.version ? ` (${mod.version})` : ''}${mod.sourceMissing ? ` — ${t.modSourceMissing}` : ''}`, type: 'checkbox', enabled: !mod.sourceMissing, checked: mod.enabled, click: (item) => {
          try {
            const updated = dataModsNow().setEnabled(mod.id, item.checked);
            const activeMods = dataModsNow().active();
            if (updated.kind === 'appearance') updateConfig({ activeAppearanceMod: activeMods?.appearanceId || '' });
            else if (updated.kind === 'palette') updateConfig({ activeDataMod: activeMods?.paletteId || '' });
            musicPlayer.refreshLibrary();
            toOverlay('mods:changed', rendererConfig()); rebuildTray();
          }
          catch (error) { sendCommand('modsActionFailed', { error: error?.message || String(error) }); }
        } },
        { label: text3('Exporter…','Export…','Экспорт…'), click: () => {
          dialog.showSaveDialog(overlay || undefined, {
            title: text3('Exporter un mod','Export a data mod','Экспорт мода'),
            defaultPath: path.join(app.getPath('documents'), `${mod.id}.capri-mod`),
            filters: [{ name: 'Capri data mod', extensions: ['capri-mod'] }],
          }).then(({ canceled, filePath }) => {
            if (canceled || !filePath) return;
            const target = filePath.toLowerCase().endsWith('.capri-mod') ? filePath : `${filePath}.capri-mod`;
            dataModsNow().exportMod(mod.id, target);
          }).catch((error) => sendCommand('modsActionFailed', { error: error?.message || String(error) }));
        } },
        { label: `${t.removeMod}: ${mod.name}`, click: () => { try { dataModsNow().uninstall(mod.id); const activeMods = dataModsNow().active(); if (config.load().activeAppearanceMod === mod.id) updateConfig({ activeAppearanceMod: activeMods?.appearanceId || '' }); if (config.load().activeDataMod === mod.id) updateConfig({ activeDataMod: activeMods?.paletteId || '' }); musicPlayer.refreshLibrary(); toOverlay('mods:changed', rendererConfig()); rebuildTray(); } catch (error) { sendCommand('modsActionFailed', { error: error?.message || String(error) }); } } },
      ];
    }),
  ];
  const actionItems = actionMenuItems({
    cfg,
    status: actionGuard.status(),
    text3,
    actions: {
      setProfile: (profile) => updateConfig({ actionProfile: profile }),
      setMaxMinutes: (minutes) => { updateConfig({ actionMaxMinutes: minutes }); rebuildTray(); },
      openZonePicker: () => zonePicker.open(),
      clearZones: () => { updateConfig({ actionExclusions: [] }); rebuildTray(); },
      undo: async () => { await actionGuard.undoLast(); rebuildTray(); },
      toggleStop: () => {
        if (actionGuard.stopped()) actionGuard.resume();
        else stopDesktopActions();
        rebuildTray();
      },
      openJournal: () => actionJournalWindow.show(),
      clearJournal: () => { actionGuard.clearJournal(); rebuildTray(); },
      undoable: actionGuard.undoable().length,
      entries: actionGuard.entries({ limit: 3 }),
    },
  });

  // ---- Capri AI: what she thinks with, how she speaks, who she watches -------------------------
  const aiItems = [
    { label: t.hub, click: () => hub?.show() },
    { label: t.prepare, click: () => { prepare?.show({ manual: true }); provision.run(); } },
    { type: 'separator' },
    { label: t.chatModel, submenu: chatModelItems },
    { label: t.voice, submenu: voiceModeItems },
    { label: t.voiceEngine, submenu: voiceEngineItems },
    { label: text3('Vision','Vision','Зрение'), submenu: visionItems },
    { type: 'separator' },
    { label: t.watch, submenu: watchItems },
    ...hooksItems,
    ...(cfg.claude ? [{ type: 'separator' }, { label: t.report, click: () => sendCommand('report') }] : []),
  ];

  // ---- Système: her actions, her data, this machine ------------------------------------------
  const systemItems = [
    ...actionItems,
    { type: 'separator' },
    ...(macPermissionsItem ? [macPermissionsItem] : []),
    { label: text3('Données et confidentialité…','Data and privacy…','Данные и конфиденциальность…'), click: () => dataWindow.show() },
    { label: t.updates, click: () => versionWindow.show() },
    { type: 'separator' },
    { label: text3('Curseur virtuel…','Virtual cursor…','Виртуальный курсор…'), click: () => computerControlWindow.show() },
    { label: text3('Autoriser le contrôle du bureau','Allow desktop control','Разрешить управление рабочим столом'), type: 'checkbox', checked: cfg.computerControl === true, click: (item) => { updateConfig({ computerControl: item.checked }); if (item.checked && config.load().computerControlPreview === true) computerControlWindow.show(); else computerControlWindow.setCompactVisible(false); } },
    { label: text3('Afficher l’aperçu compact en haut à droite','Show compact top-right preview','Показывать компактный предпросмотр справа вверху'), type: 'checkbox', enabled: cfg.computerControl === true, checked: cfg.computerControlPreview === true, click: (item) => { updateConfig({ computerControlPreview: item.checked }); if (item.checked && config.load().computerControl === true) computerControlWindow.show(); else computerControlWindow.setCompactVisible(false); } },
    { label: text3('Gaming Mode','Gaming Mode','Игровой режим'), type: 'checkbox', checked: cfg.gamingMode === true, click: (item) => updateConfig({ gamingMode: item.checked }) },
    { type: 'separator' },
    { label: t.screen?.title || t.screen, enabled: screens.length > 1, submenu: screenItems },
    { label: t.display, submenu: displayItems },
    { label: t.lang, submenu: languageItems },
    { label: t.startup, type: 'checkbox', checked: app.getLoginItemSettings(loginItemOptions()).openAtLogin, click: (item) => app.setLoginItemSettings({ ...loginItemOptions(), openAtLogin: item.checked }) },
    { label: text3('Ouvrir automatiquement le mini lecteur de musique', 'Open the music mini-player automatically', 'Автоматически открывать мини-плеер'), type: 'checkbox', checked: cfg.musicPlayerAutoOpen === true, click: (item) => updateConfig({ musicPlayerAutoOpen: item.checked }) },
    { type: 'separator' },
    { label: t.discord, submenu: [{ label: t.discordPresence, type: 'checkbox', checked: cfg.discordPresence !== false, click: (item) => updateConfig({ discordPresence: item.checked }) }] },
  ];

  // ---- Interaction: talking to her and doing things together ---------------------------------
  const interactionItems = [
    { label: t.talk, click: () => sendCommand('chat') },
    { label: t.ring, click: () => sendCommand('ring') },
    { label: t.reminders, submenu: reminderItems },
    { label: t.incomingCall, click: () => incomingCall.show() },
    { type: 'separator' },
    { label: t.senses, submenu: senseItems },
    { label: t.hands, submenu: handItems },
    { label: t.possess, type: 'checkbox', checked: cfg.possess === true, click: (item) => updateConfig({ possess: item.checked }) },
    // Moving a window needs the same adapter as possess itself (windowHands): her ring menu disables
    // this switch on macOS and Linux, so the tray menu does too, off and disabled.
    { label: t.possessMove, type: 'checkbox', ...checkboxState(cfg.possess === true && can('windowHands'), cfg.possessMove !== false), click: (item) => updateConfig({ possessMove: item.checked }) },
    { type: 'separator' },
    { label: t.translator, click: () => translationWindow.show() },
    { label: t.musicPlayer, click: () => musicPlayer.show() },
    { label: t.terminal, click: openTerminal },
    { type: 'separator' },
    { label: text3('Jeux locaux','Local games','Локальные игры'), submenu: localGames },
  ];

  // ---- Apparence: how she looks, where she is, what she does with her body --------------------
  const appearanceItems = [
    { label: cfg.visible ? t.hide : t.show, accelerator: 'Ctrl+Alt+C', click: () => toggleVisible() },
    { label: `${t.hologram} · ${cfg.hologram ? t.hologramOn : t.hologramNormal}`, type: 'checkbox', checked: cfg.hologram === true, click: (item) => setHologram(item.checked) },
    {
      label: text3('Cliquer au travers (Ctrl+Alt+T)', 'Click-through (Ctrl+Alt+T)', 'Клики проходят сквозь неё (Ctrl+Alt+T)'),
      type: 'checkbox',
      checked: cfg.clickThrough === true,
      click: (item) => setClickThrough(item.checked),
    },
    { type: 'separator' },
    { label: t.size, submenu: sizeItems },
    { label: t.colors, submenu: colourItems },
    { label: t.theme, submenu: themeItems },
    { label: t.mods, submenu: modeMods },
    { type: 'separator' },
    { label: t.motion, submenu: motionItems },
    { label: t.rest, submenu: restItems },
    { label: t.cursor, type: 'checkbox', checked: cfg.capriCursor === true, click: (item) => updateConfig({ capriCursor: item.checked }) },
    { type: 'separator' },
    { label: `${t.quiet} (Ctrl+Alt+P)`, type: 'checkbox', checked: cfg.quiet === true, click: (item) => updateConfig({ quiet: item.checked }) },
    { label: t.ride, type: 'checkbox', checked: cfg.ride === true, click: (item) => updateConfig({ ride: item.checked }) },
    { label: t.wanderWindows, type: 'checkbox', checked: cfg.wanderWindows === true, click: (item) => updateConfig({ wanderWindows: item.checked }) },
    { label: t.onTop, type: 'checkbox', checked: cfg.onTop === true, click: (item) => updateConfig({ onTop: item.checked }) },
    { label: t.sleep, click: () => sendCommand('sleep') },
    { type: 'separator' },
    { label: t.teleport, click: () => sendCommand('teleport') },
    { label: t.handstand, submenu: handstandItems },
    { label: t.sitOnWindow, submenu: sitItems },
    { label: t.satellite, click: () => sendCommand('satellite') },
    { label: t.demo, click: playDemo },
  ];

  // ---- Personnalité: how she feels, learns and reacts -----------------------------------------
  const personalityItems = [
    { label: t.custom, click: () => sendCommand('customize') },
    { label: t.character, submenu: characterItems },
    { label: t.emotionalLog, submenu: emotionalLogItems },
    { label: t.wander, type: 'checkbox', checked: cfg.wander === true, click: (item) => updateConfig({ wander: item.checked }) },
    { type: 'separator' },
    { label: t.sound, submenu: soundItems },
  ];

  // ---- Outils: the windows she opens for you -------------------------------------------------
  const toolsItems = [
    ...toolItems,
    { label: text3('Données et coffre Markdown…','Data and Markdown vault…','Данные и Markdown-хранилище…'), click: () => dataWindow.show() },
    { type: 'separator' },
    { label: text3('Journal des actions…','Action journal…','Журнал действий…'), click: () => actionJournalWindow.show() },
  ];

  const headerItems = [
    { label: `${t.version} · ${packageInfo.version}`, enabled: false },
    { label: t.online(PORT), enabled: false },
    ...(moodState && cfg.emotions !== false ? [{ label: t.mood(t.moods[moodState.mood] || moodState.mood), enabled: false }] : []),
  ];
  const footerItems = [
    { label: t.help, click: () => sendCommand('welcome') },
    { label: t.farewell, click: () => { if (!config.load().visible) toggleVisible(true); farewell.start(); } },
    { label: t.restart, click: restartCapri },
    { label: t.quit, click: () => app.quit() },
  ];
  const organizedMenu = Menu.buildFromTemplate(trayTemplate({
    t,
    header: headerItems,
    sections: {
      ai: aiItems,
      system: systemItems,
      interaction: interactionItems,
      appearance: appearanceItems,
      personality: personalityItems,
      tools: toolsItems,
    },
    footer: footerItems,
  }));
  tray.setContextMenu(organizedMenu);
  trayMenu = organizedMenu;
}

// Run from a clone (`npm start`), electron.exe alone would open the default Electron app at login:
// it needs the project folder as argument.
function loginItemOptions() {
  return app.isPackaged ? {} : { path: process.execPath, args: [ROOT] };
}

// From the tray, she says how it went; from her welcome panel (quiet), the panel does.
function runHooks(action, { quiet = false, id = activeAssistant().id } = {}) {
  let outcome;
  try {
    const hooks = activeHooks(id);
    const result = action === 'install' ? hooks.install() : hooks.uninstall();
    outcome = { action, ok: true, file: result.file, assistant: id };
  } catch (err) {
    outcome = { action, ok: false, error: err.message, assistant: id };
  }
  if (!quiet) sendCommand('hooks', outcome);
  hooksNow(id, true); // (she changed them: look again)
  rebuildTray();
  return outcome;
}

// The model she talks with: the one picked in her menu if it's still installed, else the first.
function pickModel(cfg = config.load()) {
  if (!chatModels?.length) return null;
  return chatModels.includes(cfg.chatModel) ? cfg.chatModel : chatModels[0];
}

// The recording that came with her (resources/voice-default, put there by whoever made the installer), taken as her voice
// once when she has none: a note in the config keeps it from coming back after you took it away.
function adoptBundledVoice() {
  if (config.load().voiceBundledTaken) return;
  for (const folder of [process.resourcesPath && path.join(process.resourcesPath, 'voice-default'), path.join(ROOT, 'assets', 'voice-default')]) {
    if (folder && voiceSample.useBundled(folder)) {
      updateConfig({ voiceBundledTaken: true });
      return;
    }
  }
}

// ---- her mind, fitted to this PC (tune.js) ----
// The profile of the PC gives the start (the memory of the talk, how long the model stays loaded); a short run after the
// set-up says how fast the model really is here and whether it sits on the card, and she asks accordingly. Both are kept
// in the config (mindTune), so the next start asks the same way from the first message.
let tuneJob = null; // the measurement under way
let tuneTimer = null;

function setProfileTuning(tuning, profileId) {
  const base = { numCtx: tuning.numCtx, maxCtx: tuning.maxCtx, keepAlive: tuning.keepAlive };
  const old = config.load().mindTune || {};
  // (a measurement made for another kind of PC says nothing about this one)
  updateConfig({ mindTune: { ...(old.profile === profileId ? old : {}), profile: profileId, base } });
  ollamaHost.setEnv(tuning.ollamaEnv);
  applyTuning();
}

function applyTuning() {
  const t = config.load().mindTune;
  if (!t?.base) return;
  ollama.tune(tuner.settle(t.base, tuner.stillGood(t, { model: pickModel(), profile: t.profile }) ? t : null));
}

// Measures the model she talks with (once per model and kind of PC; `force`: again, as asked in her menu).
// Returns the record, or null when it could not be done now (nothing to measure, a chat is going on, it failed).
async function tuneMind({ force = false } = {}) {
  const cfg = config.load();
  const t = cfg.mindTune;
  const model = pickModel(cfg);
  if (cfg.provider !== 'ollama' || !model || !t?.base || tuneJob) return null;
  if (!force && tuner.stillGood(t, { model, profile: t.profile })) return t;
  if (!force && t.failedAt && Date.now() - t.failedAt < 86400000) return null; // (it failed lately: not on every start)
  if (chats.size || !(await ollama.version())) return null;
  const job = { abort: new AbortController() };
  tuneJob = job;
  hub?.tuneChanged();
  try {
    const sample = await ollama.measure(model, AbortSignal.any([job.abort.signal, AbortSignal.timeout(120000)]));
    const verdict = tuner.judge(sample);
    // (her look at the PC may have changed the profile meanwhile: what was measured is then for another kind of PC)
    const now = config.load().mindTune;
    if (now?.profile === t.profile) {
      const keep = { profile: now.profile, base: now.base };
      updateConfig({ mindTune: verdict ? { ...keep, model, ...verdict, at: Date.now() } : { ...keep, failedAt: Date.now() } });
      applyTuning();
    }
  } catch {
    // stopped for a chat that began, or too slow to tell: tried again on another day
    if (!job.abort.signal.aborted) updateConfig({ mindTune: { ...config.load().mindTune, failedAt: Date.now() } });
  } finally {
    if (tuneJob === job) tuneJob = null;
    hub?.tuneChanged();
  }
  return config.load().mindTune;
}

// How her mind stands, for her main menu: the model, what was measured, the memory she asks with, and what she asks for in each task
function tuneStatus() {
  const cfg = config.load();
  const t = cfg.mindTune || {};
  const model = pickModel(cfg);
  const now = ollama.current();
  const measured = Boolean(model) && tuner.stillGood(t, { model, profile: t.profile });
  const asks = (task) => tuner.ask(task, { model: model || '', lang: resolveLang(cfg.lang), answerCap: now.answerCap }).options;
  return {
    provider: cfg.provider, model: model || '', running: Boolean(tuneJob), measured,
    tps: measured ? t.tps : null, speed: measured ? t.speed : '', onCard: measured ? t.onCard ?? null : null, at: measured ? t.at : 0,
    numCtx: now.numCtx, maxCtx: now.maxCtx, keepAlive: now.keepAlive, size: tuner.sizeClass(model),
    chat: asks('chat'), note: asks('note'),
  };
}

// a moment after something changed (the chat or her menus use the model first)
function tuneSoon(ms = 6000) {
  clearTimeout(tuneTimer);
  tuneTimer = setTimeout(() => tuneMind().catch(() => {}), ms);
  tuneTimer.unref?.();
}

// The models of whoever answers her, asked of them. `cached`: a list from the last minute is good
// enough (opening her chat asks every time; for a service on the internet, or Claude Code's version
// check, that's a round trip each). Anything that changes who answers, or their key, asks again.
let modelsSeen = { who: '', at: 0 };
async function refreshModels({ cached = false } = {}) {
  const cfg = config.load();
  const who = `${cfg.provider}|${cfg.customUrl}|${cfg.apiKeys?.[cfg.provider] || ''}`;
  if (cached && chatModels?.length && !llm.isLocal(cfg.provider, cfg) && modelsSeen.who === who && Date.now() - modelsSeen.at < 60000) {
    return chatModels;
  }
  chatError = null;
  chatErrorCode = null;
  chatModels = await llm.models(cfg.provider, llmConfig(cfg)).catch((err) => {
    chatError = err.message;
    chatErrorCode = err.code || null;
    return null;
  });
  modelsSeen = { who: chatModels ? who : '', at: Date.now() };
  applyTuning(); // (the measurement is for a model: which one is picked is known now)
  rebuildTray();
  return chatModels;
}

// Her answer from the model picked, or from the next one when that one can't: too busy twice in a row
// (Gemini's "high demand"), or not served anymore (an older model closed to new keys). The model
// that answered is kept for next time.
async function chatWithFallback(cfg, messages, send, signal, streamed) {
  let model = pickModel(cfg);
  const tried = new Set();
  let busy = 0;
  for (;;) {
    try {
      const text = await llm.chat(cfg.provider, llmConfig(cfg), { model, messages, task: 'chat', lang: resolveLang(cfg.lang) }, send, signal);
      if (model !== pickModel(cfg)) updateConfig({ chatModel: model });
      return text;
    } catch (err) {
      if (signal.aborted || streamed() || !['busy', 'gone'].includes(err.code)) throw err;
      if (err.code === 'busy' && busy++ === 0) {
        await new Promise((r) => setTimeout(r, 1500)); // usually gone a moment later
        continue;
      }
      tried.add(model);
      const next = chatModels?.find((m) => !tried.has(m));
      if (!next || tried.size >= 3) throw err;
      model = next;
      busy = 0;
    }
  }
}

async function pickProvider(provider) {
  updateConfig({ provider });
  await refreshModels();
  if (chatErrorCode) sendCommand('setupKey'); // it needs a key or an address: she asks for it
}

// What llm.js gets: the config with its keys opened (they're kept encrypted, setup.js)
function llmConfig(cfg = config.load()) {
  return { ...cfg, apiKeys: setup.openKeys(cfg.apiKeys) };
}

async function pickClaudeFolder() {
  const { canceled, filePaths } = await dialog.showOpenDialog({ properties: ['openDirectory'], defaultPath: config.load().claudeCwd || app.getPath('home') });
  if (canceled || !filePaths[0]) return;
  llm.resetClaude(); // a new folder, a new Claude Code conversation (hers goes on)
  saveMemory({ claude: null });
  updateConfig({ claudeCwd: filePaths[0] });
}

// What's playing (media.js), while her menu lets her know it.
function watchMedia() {
  const on = config.load().musicAware !== false && restLevel !== 'deep';
  if (on && !mediaWatch) {
    mediaWatch = startMediaWatch({ onUpdate: (now) => overlay?.webContents.send('media:now', now) });
  } else if (!on && mediaWatch) {
    mediaWatch.stop();
    mediaWatch = null;
    overlay?.webContents.send('media:now', {});
  }
}

// An accelerator as a person reads it (Control+Alt+Space -> Ctrl+Alt+Space).
function prettyKey(key) {
  return String(key || 'Control+Alt+Space').replace(/\bControl\b/g, 'Ctrl').replace(/\bCommandOrControl\b/g, 'Ctrl');
}

// Her window out of the shot while she looks at your screen, so she isn't seeing her own reflection.
// Returns a function that brings her back. On a system that won't fade a transparent window cleanly
// it's a no-op, so she might see a faint copy of herself; harmless.
async function hideOverlayForShot() {
  if (!overlay || overlay.isDestroyed()) return () => {};
  try {
    overlay.setOpacity(0);
  } catch {
    return () => {};
  }
  await new Promise((r) => setTimeout(r, 120));
  return () => {
    try {
      overlay?.setOpacity(1);
    } catch {
      // comes back on the next draw regardless
    }
  };
}

// So she can hear the system's sound (rhythm.js) without a screen-share picker: when the overlay
// asks for display media, hand it a screen source with the audio set to loopback.
function allowLoopbackAudio() {
  session.defaultSession.setDisplayMediaRequestHandler((request, callback) => {
    desktopCapturer.getSources({ types: ['screen'] }).then((sources) => {
      callback({ video: sources[0], audio: 'loopback' });
    }).catch(() => callback({}));
  }, { useSystemPicker: false });
}

// Hold-to-talk (her menu, Senses): the shortcut tells the overlay to listen (ears.js).
function registerPushToTalk() {
  if (pttKey) {
    globalShortcut.unregister(pttKey);
    pttKey = null;
  }
  const cfg = config.load();
  if (!cfg.ears) return;
  const key = cfg.pushToTalk || 'Control+Alt+Space';
  try {
    if (globalShortcut.register(key, () => sendCommand('pushToTalk'))) pttKey = key;
  } catch (err) {
    console.error('[capri] could not set push-to-talk:', err.message);
  }
}

// How long since the keyboard or the mouse were last touched: she notices you're away, and back.
function watchPresence() {
  clearInterval(presenceTimer);
  presenceTimer = setInterval(() => {
    if (!overlay || overlay.isDestroyed()) return;
    overlay.webContents.send('presence', { idle: powerMonitor.getSystemIdleTime() });
  }, restLevel === 'deep' ? 15000 : 5000);
}

// Where the other windows are (windows.js), so she can sit on them. Restartable: it stops while
// she rests deeply (rest()).
function watchWindows() {
  if (windowWatch) return;
  windowWatch = startWindowWatch({
    overlay,
    onUpdate: (data) => {
      // the taskbar comes up over her (a click on it, a window opened, a program switched to): sitting on it,
      // her legs would vanish behind it
      const raise = needsRaise(data, lastWindows, config.load().rest);
      if (raise) raiseOverlay({ hard: raise === 'hard' });
      lastWindows = data;
      overlay?.webContents.send('windows:update', data);
    },
  });
}


async function refreshMacWindows() {
  if (process.platform !== 'darwin' || !overlay || overlay.isDestroyed() || titleWindowRefreshRunning) return;
  titleWindowRefreshRunning = true;
  try {
    const result = await listMacWindows();
    if (restLevel === 'deep' || !overlay || overlay.isDestroyed()) return;

    if (result.ok) {
      const bounds = overlay.getBounds();
      const filteredWindows = result.windows.filter((win) => {
        const appName = (win.app || '').trim().toLowerCase();
        return appName !== 'electron' && appName !== 'capri' && appName !== 'capri helper';
      });
      // System Events lists windows application by application, not in stacking order. The front
      // application's windows go first so `covered` does not mistake a visible window for a hidden one.
      const frontApp = String(result.frontApp || '').trim().toLowerCase();
      if (frontApp) {
        filteredWindows.sort((a, b) => Number((a.app || '').trim().toLowerCase() !== frontApp)
          - Number((b.app || '').trim().toLowerCase() !== frontApp));
      }
      const rival = config.load().jealous !== false ? findRivalTitle(filteredWindows) : null;
      const wins = filteredWindows
        .map((win) => ({
          ...win,
          x: win.x - bounds.x,
          y: win.y - bounds.y,
          max: false,
        }))
        .filter((win) => win.x < bounds.width && win.x + win.w > 0 && win.y < bounds.height && win.y + win.h > 0);

      lastWindows = {
        fg: rival?.id ?? null,
        ai: rival ? [rival.key] : [],
        pages: [],
        apps: [],
        dl: false,
        titleOnly: Boolean(rival),
        rivalTitle: rival?.title || '',
        taskbar: false,
        over: false,
        wins,
      };
    } else {
      lastWindows = {
        fg: null,
        ai: [],
        pages: [],
        apps: [],
        dl: false,
        titleOnly: false,
        rivalTitle: '',
        taskbar: false,
        over: false,
        wins: [],
        detectionError: result.error,
        permissionNeeded: result.permissionNeeded,
      };
    }

    overlay.webContents.send('windows:update', lastWindows);
  } finally {
    titleWindowRefreshRunning = false;
  }
}

async function refreshLinuxWindows() {
  if (process.platform !== 'linux' || !overlay || overlay.isDestroyed() || titleWindowRefreshRunning) return;
  titleWindowRefreshRunning = true;
  try {
    const result = await new Promise((resolve) => {
      execFile('wmctrl', ['-lpGx'], { timeout: 3000, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        resolve(err ? { error: err.message } : { windows: parseLinuxWindows(stdout) });
      });
    });
    if (restLevel === 'deep' || !overlay || overlay.isDestroyed()) return;
    if ('error' in result) {
      if (linuxWindowWatchError !== result.error) console.error('[capri] Linux window title watch:', result.error);
      linuxWindowWatchError = result.error;
      lastWindows = { fg: null, ai: [], pages: [], apps: [], dl: false, titleOnly: false, rivalTitle: '', wins: [] };
    } else {
      linuxWindowWatchError = '';
      const windows = result.windows;
      const rival = config.load().jealous !== false ? findRivalTitle(windows) : null;
      const bounds = overlay.getBounds();
      const wins = windows
        .filter((win) => Number.isFinite(win.x) && Number.isFinite(win.y) && win.w > 0 && win.h > 0)
        .map((win) => ({ ...win, x: win.x - bounds.x, y: win.y - bounds.y, max: false }))
        .filter((win) => win.x < bounds.width && win.x + win.w > 0 && win.y < bounds.height && win.y + win.h > 0);
      lastWindows = {
        fg: rival?.id ?? null,
        ai: rival ? [rival.key] : [],
        pages: [],
        apps: [],
        dl: false,
        titleOnly: Boolean(rival),
        rivalTitle: rival?.title || '',
        taskbar: false,
        over: false,
        wins,
      };
    }
    overlay.webContents.send('windows:update', lastWindows);
  } finally {
    titleWindowRefreshRunning = false;
  }
}

function syncTitleWindowTracking() {
  clearInterval(titleWindowTimer);
  titleWindowTimer = null;
  if (!['darwin', 'linux'].includes(process.platform) || restLevel === 'deep') return;
  const refresh = process.platform === 'darwin' ? refreshMacWindows : refreshLinuxWindows;
  const interval = process.platform === 'darwin' && handstandActive ? 1000 : 3000;
  titleWindowTimer = setInterval(() => {
    refresh().catch((err) => console.error('[capri] window refresh:', err.message));
  }, interval);
  refresh().catch((err) => console.error('[capri] window refresh:', err.message));
}

function setHandstandTracking(active) {
  handstandActive = Boolean(active);
  syncTitleWindowTracking();
  rebuildTray();
}

// How deeply she rests (the overlay says, rest:level): 'awake', 'sleep' (dozing, still drawn), or
// 'deep' (down to her mask, or put away in her chip). Resting deeply, the helpers that watch your
// windows and your music stop altogether (two PowerShell processes polling, gone), and she checks
// whether you're there less often. Anything that wakes her (a click, Claude, her menu, the
// shortcut) brings them back a moment later.
function rest(level) {
  if (!['awake', 'sleep', 'deep'].includes(level) || level === restLevel) return;
  const was = restLevel;
  restLevel = level;
  devLog(`[capri] rest: ${was} -> ${level}`);
  if (level === 'deep') {
    windowWatch?.stop();
    windowWatch = null;
    lastWindows = null;
    mediaWatch?.stop();
    mediaWatch = null;
  } else if (was === 'deep') {
    watchWindows();
    watchMedia();
  }
  syncTitleWindowTracking();
  watchPresence();
}

// The tooltip of her icon by the clock: her name, and which senses are live right now.
function trayTip() {
  const live = [senseState.eyes && '◉ screen', senseState.ears && (senseState.listening ? '● mic (open)' : '● mic')].filter(Boolean);
  return live.length ? `Capri · ${live.join(' · ')}` : 'Capri';
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'icons', 'tray.png'));

  tray = new Tray(icon);
  tray.setToolTip(trayTip());

  tray.on('click', () => sendCommand('status'));

  // Détecte les fenêtres dès la création du menu sur macOS.
  if (process.platform === 'darwin') {
    refreshMacWindows()
      .then(() => buildTray())
      .catch((err) => console.error('[CAPRI] Initialisation des fenêtres :', err));
  } else {
    buildTray();
  }
}

/** Relie les API preload aux opérations Main de configuration, conversation et système. */
function registerIpc() {
  const trustedOverlay = (event) => Boolean(overlay && !overlay.isDestroyed() && event.sender === overlay.webContents && event.senderFrame === overlay.webContents.mainFrame);
  ipcMain.handle('tools:data-open', (event) => trustedOverlay(event) ? (dataWindow.show(), { ok: true }) : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('tools:drawing-open', (event) => trustedOverlay(event) ? (drawWindow.show(), { ok: true }) : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('tools:editor-open', (event, target) => trustedOverlay(event) ? (editorWindow.show(typeof target === 'string' ? target : ''), { ok: true }) : { ok: false, error: 'Accès refusé.' });
  // Clicking what an assistant is doing brings its own application forward (no typing, no click).
  ipcMain.handle('assistant:focus', (event, request) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    return assistantApps.focus({
      assistant: String(request?.assistant || ''),
      project: String(request?.project || '').slice(0, 60),
    }).catch(() => ({ ok: false }));
  });
  ipcMain.handle('computer-control:open-from-chat', (event, instruction) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    const access = computerControlWindow.capability();
    if (!access.enabled) return { ok: false, error: access.reason };
    if (typeof instruction !== 'string' || !instruction.trim() || instruction.length > 240) return { ok: false, error: 'Élément à localiser invalide.' };
    computerControlWindow.show(instruction);
    return { ok: true };
  });
  ipcMain.handle('action-guard:status', (event) => trustedOverlay(event)
    ? { ok: true, ...actionGuard.status() }
    : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('action-guard:journal', (event, limit) => trustedOverlay(event)
    ? { ok: true, entries: actionGuard.entries({ limit: Number(limit) || 20 }) }
    : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('action-guard:clear', (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    actionGuard.clearJournal();
    return { ok: true };
  });
  ipcMain.handle('action-guard:stop', (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    stopDesktopActions();
    return { ok: true, stopped: true };
  });
  ipcMain.handle('action-guard:resume', (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    actionGuard.resume();
    rebuildTray();
    return { ok: true, stopped: false };
  });
  ipcMain.handle('action-guard:undo', async (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    const result = await actionGuard.undoLast();
    rebuildTray();
    return result;
  });
  ipcMain.handle('action-guard:set-profile', (event, profile) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    try {
      actionGuard.setProfile(String(profile || '')); // validates before it is saved
      updateConfig({ actionProfile: actionGuard.status().profile });
      return { ok: true, status: actionGuard.status() };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('tools:game-open', (event, id) => trustedOverlay(event) ? gamesWindow.open(String(id || '')) : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('games:connect4-open', (event) => trustedOverlay(event) ? gamesWindow.isOpen('connect-four') : false);
  ipcMain.handle('games:move-connect4', (event, column) => trustedOverlay(event) ? gamesWindow.moveConnect4(column) : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('games:move-tictactoe', (event, cell) => trustedOverlay(event) ? gamesWindow.moveTicTacToe(cell) : { ok: false, error: 'Accès refusé.' });
  // A reset or a stop asked in her chat: chess resigns or starts over, the other games tell their
  // own window (which stays the owner of its board).
  ipcMain.handle('games:local-command', (event, request = {}) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    const game = String(request?.game || '');
    const action = String(request?.action || '');
    if (game === 'chess') {
      // resigning a board that is not open is not a game Capri stopped
      if (action === 'stop' && !chessWindow.isOpen()) return { ok: false, error: 'not-open' };
      return chessWindow.command({ action: action === 'reset' ? 'new' : 'resign' });
    }
    return gamesWindow.commandGame(game, action);
  });
  ipcMain.on('farewell:done', (event) => {
    if (event.sender === overlay?.webContents) farewell.finish();
  });
  ipcMain.handle('farewell:start', () => ({ ok: farewell.start() }));
  ipcMain.handle('app:quit', () => {
    app.quit();
    return { ok: true };
  });
  // Relaunch from the same project folder, after writing what is still pending: the fresh
  // process loads the files on disk instead of the code this process started with.
  ipcMain.handle('app:restart', () => {
    setTimeout(restartCapri, 80);
    return { ok: true };
  });
  ipcMain.on('overlay:interactive', (_e, on) => {
    // Her own hover cannot bring the clicks back while the user asked for click-through.
    if (config.load().clickThrough === true) {
      overlay?.setIgnoreMouseEvents(true, { forward: true });
      return;
    }
    overlay?.setIgnoreMouseEvents(!on, { forward: true });
  });
  ipcMain.on('overlay:rearm', () => rearmOverlay()); // the pointer moved over her and she never heard of it
  ipcMain.handle('overlay:cursor', () => {
    const p = screen.getCursorScreenPoint();
    const b = overlay.getBounds();
    const current = displayAt({ x: b.x + b.width / 2, y: b.y + b.height / 2 });
    const target = displayAt(p);
    return {
      x: p.x - b.x,
      y: p.y - b.y,
      inside: p.x >= b.x && p.y >= b.y && p.x < b.x + b.width && p.y < b.y + b.height,
      display: target.id,
      side: target.bounds.x >= current.bounds.x + current.bounds.width ? 1 : -1,
    };
  });
  ipcMain.handle('overlay:move-screen', (_event, id) => moveOverlayToDisplay(id));
  ipcMain.handle('config:get', () => rendererConfig());
  ipcMain.handle('app:version', () => packageInfo.version);
  // your PC itself, from her chat: settings, what's left, sound, snip, windows, theme, power, and
  // taking care of it (what slows it, space, startup, updates, devices, setups, game mode, internet)
  ipcMain.handle('pc:do', async (_e, req) => {
    const request = req && typeof req === 'object' ? req : {};
    // Volume is the first reversible system action: read the level it had before,
    // so it can be put back once the change succeeded.
    const settingLevel = request.action === 'volume' && Number.isFinite(request.level);
    const before = settingLevel
      ? await Promise.resolve(system.act({ action: 'volume' })).catch(() => null)
      : null;
    const result = await Promise.resolve(system.act(request, {
      display: targetDisplay(),
      progress: (p) => overlay?.webContents.send('pc:progress', p), // what takes a while: in her ticker
      lang: resolveLang(config.load().lang),
      // the global stop refuses a change and interrupts a long job (Ctrl+Alt+X)
      stopped: actionGuard.stopped(),
      // one line per PC-care action in the action journal, as for clicks and typing
      journal: (entry) => actionGuard.record(entry),
    })).catch(() => null);
    // (a refused volume change has nothing to put back)
    if (settingLevel && Number.isFinite(before?.level) && result && result.ok !== false) {
      actionGuard.rememberUndo({
        label: `volume ${before.level} %`,
        undo: () => system.act({ action: 'volume', level: before.level }).catch(() => false),
      });
      rebuildTray();
    }
    // The actions that can be put back (a window's place, the brightness, the microphone, the
    // sound's output, game mode, the theme, a startup app, a saved setup…) hand back an inverse:
    // it stays in the guard, never in the IPC reply, and each one names what it put back.
    if (typeof result?.undo === 'function') {
      const { undo, undoLabel, ...reply } = result;
      actionGuard.rememberUndo({
        label: (undoLabel || `fenêtre ${reply.name || request.name || ''}`).trim(),
        undo,
      });
      rebuildTray();
      return reply;
    }
    return result;
  });
  // how long since you last touched the keyboard or the mouse, in seconds (her health breaks)
  ipcMain.handle('pc:idle', () => powerMonitor.getSystemIdleTime());
  ipcMain.handle('pc:cpu', () => cpuLoad());
  ipcMain.handle('terminal:execute', async (_e, command) => (await terminal).execute(command));
  ipcMain.on('terminal:demoLog', (event, message) => {
    if (event.sender !== overlay?.webContents || !terminalWin || terminalWin.isDestroyed()) return;
    terminalWin.webContents.send('terminal:demoLog', String(message || '').slice(0, 400));
  });
  ipcMain.on('capri:animation', (event, name) => {
    if (!DEV || event.sender !== overlay?.webContents) return;
    devLog(`[capri] animation: ${String(name || '').slice(0, 100)}`);
  });

  // Lancement d'un jeu Roblox
  ipcMain.handle('launch:roblox', (_e, query) =>
    launch.roblox(query).catch((err) => ({
      name: null,
      error: err.message
    }))
  );
  ipcMain.on('terminal:close', () => terminalWin?.close());
  ipcMain.on('terminal:compact', (_e, target) => toggleTerminalCompact(target));
  ipcMain.handle('terminal:toggleCompact', (_e, target) => toggleTerminalCompact(target));
  ipcMain.handle('terminal:isCompact', () => terminalIsCompact);
  ipcMain.on('terminal:bounds', (_e, state) => {
    if (!terminalWin || terminalWin.isDestroyed() || !state || typeof state !== 'object') return;
    if (state.compact === true) terminalWin.setResizable(false);
    else terminalWin.setResizable(true);
  });
  ipcMain.handle('hooks:status', () => activeHooks().status());
  ipcMain.handle('mods:list', () => ({
    ok: true,
    mods: dataModsNow().list().map(modSummary),
  }));
  ipcMain.handle('mods:bundled', (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      return { ok: true, mods: dataModsNow().bundled() };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  // One click on a starter mode: it is copied into her mods folder through the normal import, then
  // enabled like any mode you made yourself (a palette replaces the one in use, as it always does).
  ipcMain.handle('mods:install-bundled', (event, id) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const installed = dataModsNow().installBundled(String(id || ''));
      const mod = dataModsNow().setEnabled(installed.id, true);
      const active = dataModsNow().active();
      updateConfig({
        activeDataMod: active?.paletteId || '',
        activeAppearanceMod: active?.appearanceId || '',
      });
      toOverlay('mods:changed', rendererConfig());
      rebuildTray();
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:get', (event, id) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const modId = String(id || '');
      if (!/^[a-z0-9][a-z0-9-]{0,47}$/.test(modId)) throw new Error('Invalid mod id.');
      const mod = dataModsNow().list().find((item) => item.id === modId);
      if (!mod || mod.problem) throw new Error(mod?.problem || 'The mod is not available for editing.');
      return { ok: true, mod: modSummary(mod, true) };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:create-palette', (event, name, colors) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const safeColors = colors && typeof colors === 'object' && !Array.isArray(colors)
        ? {
          primary: String(colors.primary || '').slice(0, 20),
          secondary: String(colors.secondary || '').slice(0, 20),
          ...Object.fromEntries(['hue', 'mix', 'sat', 'val'].flatMap((key) => (
            Number.isFinite(colors[key]) ? [[key, Number(colors[key])]] : []
          ))),
        }
        : {};
      const mod = dataModsNow().createPaletteMode(String(name || '').slice(0, 80), safeColors);
      updateConfig({ activeDataMod: mod.id });
      toOverlay('mods:changed', rendererConfig());
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, code: err?.code || '', error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:choose-accessory', async (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, {
      title: 'Choose an accessory PNG',
      properties: ['openFile'],
      filters: [{ name: 'PNG image', extensions: ['png'] }],
    });
    if (canceled || !filePaths[0]) return { ok: false, canceled: true };
    const now = Date.now();
    for (const [token, selection] of pendingAccessorySelections) {
      if (selection.expiresAt <= now) pendingAccessorySelections.delete(token);
    }
    const token = randomUUID();
    pendingAccessorySelections.set(token, { file: filePaths[0], expiresAt: now + ACCESSORY_SELECTION_TTL });
    return { ok: true, token, name: path.basename(filePaths[0]) };
  });
  ipcMain.handle('mods:create-accessory', (event, token, name, layout) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const selection = typeof token === 'string' ? pendingAccessorySelections.get(token) : null;
    if (!selection || selection.expiresAt <= Date.now()) {
      if (typeof token === 'string') pendingAccessorySelections.delete(token);
      return { ok: false, error: 'Choose an accessory image again before creating the mode.' };
    }
    try {
      const safeLayout = {};
      if (layout && typeof layout === 'object' && !Array.isArray(layout)) {
        for (const key of ['x', 'y', 'width', 'height']) {
          if (Number.isFinite(layout[key])) safeLayout[key] = layout[key];
        }
      }
      const mod = dataModsNow().createAccessoryMode(selection.file, String(name || '').slice(0, 80), safeLayout);
      pendingAccessorySelections.delete(token);
      updateConfig({ activeAppearanceMod: mod.id });
      toOverlay('mods:changed', rendererConfig());
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, code: err?.code || '', error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:create-accessory-url', (event, imageUrl, name, layout) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const safeLayout = {};
      if (layout && typeof layout === 'object' && !Array.isArray(layout)) {
        for (const key of ['x', 'y', 'width', 'height']) {
          if (Number.isFinite(layout[key])) safeLayout[key] = layout[key];
        }
      }
      const mod = dataModsNow().createAccessoryUrlMode(
        String(imageUrl || '').slice(0, 2048), String(name || '').slice(0, 80), safeLayout,
      );
      updateConfig({ activeAppearanceMod: mod.id });
      toOverlay('mods:changed', rendererConfig());
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, code: err?.code || '', error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:choose-music-folder', async (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, {
      title: 'Choose a music folder for a Capri mode',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths[0]) return { ok: false, canceled: true };
    const now = Date.now();
    for (const [token, selection] of pendingMusicSelections) {
      if (selection.expiresAt <= now) pendingMusicSelections.delete(token);
    }
    const token = randomUUID();
    pendingMusicSelections.set(token, { folder: filePaths[0], expiresAt: now + ACCESSORY_SELECTION_TTL });
    return { ok: true, token, name: path.basename(filePaths[0]) };
  });
  ipcMain.handle('mods:choose-music-file', async (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, {
      title: 'Choose a music file for a Capri mode',
      properties: ['openFile'],
      filters: [{ name: 'Audio', extensions: ['mp3', 'm4a', 'aac', 'ogg', 'oga', 'wav', 'webm'] }],
    });
    if (canceled || !filePaths[0]) return { ok: false, canceled: true };
    const now = Date.now();
    for (const [token, selection] of pendingMusicSelections) {
      if (selection.expiresAt <= now) pendingMusicSelections.delete(token);
    }
    const token = randomUUID();
    pendingMusicSelections.set(token, { file: filePaths[0], expiresAt: now + ACCESSORY_SELECTION_TTL });
    return { ok: true, token, name: path.basename(filePaths[0]) };
  });
  ipcMain.handle('mods:create-music', (event, token, name) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const selection = typeof token === 'string' ? pendingMusicSelections.get(token) : null;
    if (!selection || selection.expiresAt <= Date.now()) {
      if (typeof token === 'string') pendingMusicSelections.delete(token);
      return { ok: false, error: 'Choose a music folder again before creating the mode.' };
    }
    try {
      const mod = selection.file
        ? dataModsNow().importMusicFile(selection.file, String(name || '').slice(0, 80))
        : dataModsNow().importMusicFolder(selection.folder, String(name || '').slice(0, 80));
      pendingMusicSelections.delete(token);
      musicPlayer.refreshLibrary();
      toOverlay('mods:changed', rendererConfig());
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, code: err?.code || '', error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:create-music-url', (event, request) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      if (!request || typeof request !== 'object' || Array.isArray(request)) throw new Error('Invalid music mode details.');
      const mod = dataModsNow().createMusicUrlMode(
        String(request.name || '').slice(0, 80),
        String(request.title || '').slice(0, 160),
        String(request.url || '').slice(0, 2048),
        String(request.artist || '').slice(0, 160),
      );
      musicPlayer.refreshLibrary();
      toOverlay('mods:changed', rendererConfig());
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, code: err?.code || '', error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:music-import-folder', async (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, {
      title: 'Add a music folder to Capri',
      properties: ['openDirectory'],
    });
    if (canceled || !filePaths[0]) return { ok: false, canceled: true };
    try {
      const mod = dataModsNow().importMusicFolder(filePaths[0]);
      musicPlayer.refreshLibrary();
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:import', async (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, {
      title: 'Import Capri data mod',
      properties: ['openFile'],
      filters: [{ name: 'Capri data mod', extensions: ['capri-mod'] }],
    });
    if (canceled || !filePaths[0]) return { ok: false, canceled: true };
    try {
      return stageDataModImport(filePaths[0]);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('mods:import-confirm', (event, token) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    return confirmDataModImport(token);
  });
  ipcMain.handle('mods:import-cancel', (event, token) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    return cancelDataModImport(token);
  });
  ipcMain.handle('mods:setEnabled', (event, id, enabled) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const mod = dataModsNow().setEnabled(String(id || ''), enabled === true);
      const kind = mod?.kind;
      const active = dataModsNow().active();
      updateConfig({
        activeDataMod: active?.paletteId || '',
        activeAppearanceMod: active?.appearanceId || '',
      });
      if (kind === 'music') musicPlayer.refreshLibrary();
      toOverlay('mods:changed', rendererConfig());
      return { ok: true, mod: modSummary(mod) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  ipcMain.handle('mods:update', (event, id, changes) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const mod = dataModsNow().update(String(id || ''), changes);
      toOverlay('mods:changed', rendererConfig());
      if (overlay && !overlay.isDestroyed()) overlay.webContents.send('capri:config', rendererConfig());
      rebuildTray();
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:history', (event, id) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try { return { ok: true, versions: dataModsNow().history(String(id || '')) }; }
    catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:restore', (event, id, versionId) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const mod = dataModsNow().restore(String(id || ''), String(versionId || ''));
      toOverlay('mods:changed', rendererConfig());
      if (overlay && !overlay.isDestroyed()) overlay.webContents.send('capri:config', rendererConfig());
      rebuildTray();
      return { ok: true, mod: modSummary(mod) };
    } catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('mods:export', async (event, id) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const modId = String(id || '');
      const mod = dataModsNow().list().find((item) => item.id === modId);
      if (!mod || mod.problem) throw new Error(mod?.problem || 'The mod is unavailable for export.');
      const { canceled, filePath } = await dialog.showSaveDialog(overlay || undefined, {
        title: text3('Exporter un mod','Export a data mod','Экспорт мода'),
        defaultPath: path.join(app.getPath('documents'), `${modId}.capri-mod`),
        filters: [{ name: 'Capri data mod', extensions: ['capri-mod'] }],
      });
      if (canceled || !filePath) return { ok: false, canceled: true };
      const target = filePath.toLowerCase().endsWith('.capri-mod') ? filePath : `${filePath}.capri-mod`;
      return dataModsNow().exportMod(modId, target);
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('mods:uninstall', (_e, id) => {
    try {
      const result = dataModsNow().uninstall(String(id || ''));
      const removedId = String(id || '');
      if (config.load().activeDataMod === removedId) updateConfig({ activeDataMod: '' });
      if (config.load().activeAppearanceMod === removedId) updateConfig({ activeAppearanceMod: '' });
      musicPlayer.refreshLibrary();
      toOverlay('mods:changed', rendererConfig());
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });
  // Her appearance skins (.capri-skin): data-only PNG layers over the mascot, never code.
  ipcMain.handle('skins:list', () => ({ ok: true, skins: skinsNow().list() }));
  ipcMain.handle('skins:import', async (event) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, {
      title: text3('Importer une apparence .capri-skin', 'Import a .capri-skin appearance', 'Импорт оформления .capri-skin'),
      properties: ['openFile'],
      filters: [{ name: 'Capri skin', extensions: ['capri-skin'] }],
    });
    if (canceled || !filePaths[0]) return { ok: false, canceled: true };
    try {
      const skin = skinsNow().install(filePaths[0]);
      skinsChanged();
      return { ok: true, skin };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('skins:setEnabled', (event, id, enabled) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const skin = skinsNow().setEnabled(String(id || ''), enabled === true);
      skinsChanged();
      return { ok: true, skin };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('skins:uninstall', (event, id) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try {
      const result = skinsNow().uninstall(String(id || ''));
      skinsChanged();
      return { ok: true, ...result };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('skins:active', () => {
    try { return { ok: true, skin: skinsNow().active() }; }
    catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('skins:layers', (event, id) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Access denied.' };
    try { return { ok: true, ...skinsNow().layers(String(id || '')) }; }
    catch (err) { return { ok: false, error: err?.message || String(err) }; }
  });
  ipcMain.handle('config:set', (_e, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return rendererConfig();
    const { apiKeys: _keys, ...safe } = patch; // (her keys only go in through setup:use and the voice and ears setups, sealed)
    if (Object.hasOwn(safe, 'visionProvider') && safe.visionProvider !== '' && !llm.PROVIDERS[safe.visionProvider]) delete safe.visionProvider;
    if (Object.hasOwn(safe, 'visionModel')) {
      if (typeof safe.visionModel !== 'string') delete safe.visionModel;
      else safe.visionModel = safe.visionModel.trim().slice(0, 200);
    }
    return updateConfig(safe);
  });
  ipcMain.handle('reminder:notify', (event, request) => {
    if (event.sender !== overlay?.webContents) return { ok: false, error: 'Untrusted notification request.' };
    if (!request || typeof request !== 'object') return { ok: false, error: 'Invalid notification request.' };
    return showDesktopNotification(Notification, request);
  });
  ipcMain.handle('demo:window', (_e, open) => demoWindow(open));
  // right-clicking her: the same menu as the tray icon (which Windows often hides behind the ^ by the clock)
  ipcMain.on('menu:open', async () => {
    if (process.platform === 'darwin') await refreshMacWindows();
    buildTray();
    trayMenu?.popup({ window: overlay });
  });
  ipcMain.on('handstand:state', (_e, active) => setHandstandTracking(active));
  // her welcome panel's buttons
  ipcMain.handle('hooks:install', () => runHooks('install', { quiet: true }));
  ipcMain.handle('claude:found', () => fs.existsSync(path.dirname(hooksNow().file))); // Claude Code keeps its settings there
  ipcMain.on('claude:help', () => shell.openExternal(activeAssistant().help));
  ipcMain.handle('system:macPermissions', () => {
    if (process.platform !== 'darwin') return { ok: false, reason: 'unsupported' };
    macPermissions?.show();
    return { ok: true };
  });
  ipcMain.handle('windows:get', () => lastWindows);
  ipcMain.handle('windows:closePage', async (event, request = {}) => {
    if (event.sender !== overlay?.webContents || process.platform !== 'win32') return { ok: false, reason: 'unsupported' };
    const { id, key, confirmed } = request && typeof request === 'object' ? request : {};
    const allowed = new Set(['chatgpt', 'claude', 'codex', 'gemini', 'copilot', 'perplexity', 'deepseek', 'grok', 'lechat', 'characterai', 'metaai']);
    const cfg = config.load();
    if (cfg.jealous === false || cfg.closePages === false) return { ok: false, reason: 'disabled' };
    if (confirmed !== true) return { ok: false, reason: 'confirmation-required' };
    if (!Number.isSafeInteger(id) || typeof key !== 'string' || !allowed.has(key)) return { ok: false, reason: 'invalid-target' };
    const isPage = Array.isArray(lastWindows?.pages) && lastWindows.pages.includes(key);
    const isApplication = Array.isArray(lastWindows?.apps) && lastWindows.apps.includes(key);
    const isDownload = lastWindows?.dl === true;
    if (!windowWatch || !lastWindows || lastWindows.fg !== id ||
        !Array.isArray(lastWindows.ai) || !lastWindows.ai.includes(key) ||
        (!isPage && !isApplication && !isDownload)) {
      return { ok: false, reason: 'not-target' };
    }
    if (isPage || isDownload) {
      const result = await browserTabCloser.close({ browser: lastWindows.browser, url: lastWindows.rivalUrl });
      return { ok: result.ok, reason: result.reason || null, status: result.status || null };
    }
    const reason = await windowWatch.close(id, key);
    return { ok: !reason, reason: reason || null };
  });
  // the window she has taken over (possession.js): hold it, move it, let go; it goes back where it was
  ipcMain.handle('window:grab', (_e, id) => {
    // A refused grab says why, in the same words as every other refusal: she never leaves the
    // user with a window that silently did not move.
    const lang = resolveLang(config.load().lang);
    if (actionGuard.stopped()) return { ok: false, why: 'stopped', message: moverRefusal('stopped', lang) };
    const held = Number.isSafeInteger(id) && mover ? mover.grab(id) : { ok: false, why: 'unknown' };
    return held?.ok ? held : { ...held, message: moverRefusal(held?.why, lang) };
  });
  ipcMain.on('window:move', (_e, m) => {
    if (!mover || !Number.isSafeInteger(m?.id)) return;
    if (actionGuard.stopped()) { mover.release(m.id, { restore: true }); return; }
    mover.move(m.id, Number(m.x), Number(m.y));
  });
  ipcMain.on('window:release', (_e, m) => { if (mover && Number.isSafeInteger(m?.id)) mover.release(m.id, { restore: m.restore !== false }); });
  // talking to her (chat.js): is Ollama there, with a model to talk with
  ipcMain.handle('chat:status', async () => {
    const cfg = config.load(true); // keys may have been edited by hand
    const { provider } = cfg;
    // her mind is being got ready (the preparation window): not "Ollama is missing"
    if (provision.running && provider === 'ollama' && provision.step('ollama-model').state !== 'done') return { ok: false, error: 'preparing', code: 'preparing', provider };
    const models = await refreshModels({ cached: true });
    if (!models) return { ok: false, error: chatError || 'offline', code: chatErrorCode, provider };
    if (!models.length) return { ok: false, error: 'nomodel', provider };
    llm.warm(provider, pickModel()); // loading while you type your first message
    return { ok: true, provider, model: pickModel(), agent: provider === 'claude', local: llm.isLocal(provider, cfg), warmup: provider === 'ollama' };
  });
  // Can her chat answer? 'ready', 'none' (nothing to answer with: she says so, with a button to her main menu),
  // or 'busy' (it is being got ready, or her main menu is open: not the time to nag). The look chat:status takes,
  // but without loading the model, so it can be asked now and then.
  ipcMain.handle('chat:ready', async () => {
    const cfg = config.load(true);
    if (hub?.isOpen() || (provision.running && cfg.provider === 'ollama' && provision.step('ollama-model').state !== 'done')) return 'busy';
    const models = await refreshModels({ cached: true });
    return models?.length ? 'ready' : 'none';
  });
  // her answer, streamed to the overlay piece by piece as `chat:delta`
  ipcMain.handle('chat:send', async (_e, { id, messages }) => {
    const abort = new AbortController();
    chats.set(id, abort);
    tuneJob?.abort.abort(); // (the measurement waits: your message is first)
    // the pieces of her answer go over in groups of a frame or two, not one message per token
    let streamed = false;
    let queued = '';
    let timer = 0;
    const drain = () => {
      clearTimeout(timer);
      timer = 0;
      if (queued) overlay?.webContents.send('chat:delta', { id, text: queued });
      queued = '';
    };
    const send = (text) => {
      streamed = true;
      queued += text;
      timer ||= setTimeout(drain, 33);
    };
    try {
      const cfg = config.load();
      const text = await chatWithFallback(cfg, messages, send, abort.signal, () => streamed);
      drain();
      if (cfg.provider === 'claude') saveMemory({ claude: llm.claudeMemory() });
      return { ok: true, text };
    } catch (err) {
      drain();
      // the key was refused (or taken away): the list of models is asked for again next time
      if (['badkey', 'nokey'].includes(err.code)) modelsSeen = { who: '', at: 0 };
      return { ok: false, error: abort.signal.aborted ? 'stopped' : err.message, code: err.code || null };
    } finally {
      clearTimeout(timer);
      chats.delete(id);
    }
  });
  ipcMain.on('chat:stop', (_e, id) => chats.get(id)?.abort());
  // her ring menu › AI: the models of whoever answers her now (as last seen), with their names
  ipcMain.handle('chat:models', () => {
    const cfg = config.load();
    return {
      provider: cfg.provider,
      current: pickModel(cfg),
      error: chatError,
      code: chatErrorCode,
      models: (chatModels || []).map((id) => ({ id, label: llm.modelLabel(cfg.provider, id) })),
    };
  });
  ipcMain.handle('chat:memory', () => readMemory().history || []);
  ipcMain.handle('structured-memory:list', (_e, category) => structuredMemory.list(String(category || '')));
  ipcMain.handle('structured-memory:add', (_e, request) => structuredMemory.add(request || {}));
  ipcMain.handle('structured-memory:remove', (_e, id) => structuredMemory.remove(id));
  ipcMain.handle('structured-memory:export', async () => {
    const result = await dialog.showSaveDialog({ title: 'Exporter la mémoire structurée', defaultPath: 'capri-memory.md', filters: [{ name: 'Markdown', extensions: ['md'] }] });
    return result.canceled || !result.filePath ? { ok: false, canceled: true } : structuredMemory.exportMarkdown(result.filePath);
  });
  ipcMain.handle('structured-memory:import', async () => {
    const result = await dialog.showOpenDialog({ title: 'Importer une mémoire Markdown', properties: ['openFile'], filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }] });
    if (result.canceled || !result.filePaths[0]) return { ok: false, canceled: true };
    try { return structuredMemory.importMarkdown(result.filePaths[0]); } catch (error) { return { ok: false, error: error.message }; }
  });
  // her bond with you (bond.js): load, save, and a line in her notebook from your last chats, written
  // by your chat model in one quiet go (never Claude Code: it would be working in your project)
  ipcMain.handle('bond:load', () => readBond());
  ipcMain.on('bond:save', (_e, data) => data && typeof data === 'object' && saveBond(data));
  ipcMain.handle('bond:reflect', async (_e, { messages } = {}) => {
    const cfg = config.load();
    if (cfg.provider === 'claude') return { ok: false, code: 'agent' };
    if (!Array.isArray(messages) || !messages.length) return { ok: false, code: 'empty' };
    try {
      const text = await llm.chat(cfg.provider, llmConfig(cfg), { model: pickModel(cfg), messages, task: 'note', lang: resolveLang(cfg.lang) }, () => {}, AbortSignal.timeout(90000));
      return { ok: true, text };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code || null };
    }
  });
  ipcMain.on('chat:remember', (_e, history) => Array.isArray(history) && saveMemory({ history }));
  ipcMain.on('chat:ollama', () => shell.openExternal(OLLAMA_SITE));
  // setting her up with buttons (setup.js): Ollama and a model, or a key, or an address
  const progress = (payload) => overlay?.webContents.send('setup:progress', payload);
  let pulling = null; // AbortController of the model being fetched
  ipcMain.handle('setup:info', () => ({ models: setup.MODELS, ram: os.totalmem(), keyed: Object.keys(setup.KEY_PAGES) }));
  ipcMain.handle('setup:ollama', () => setup.ollamaState());
  ipcMain.handle('setup:install', () => setup.installOllama((line) => progress({ kind: 'install', line })));
  ipcMain.handle('setup:start', async () => {
    const res = await setup.startOllama();
    await refreshModels();
    return res;
  });
  ipcMain.handle('setup:pull', async (_e, name) => {
    if (!setup.MODELS.some((m) => m.name === name)) return { ok: false, error: 'unknown model' };
    pulling?.abort();
    const abort = new AbortController();
    pulling = abort;
    try {
      await setup.pullModel(name, (p) => progress({ kind: 'pull', ...p }), abort.signal);
      updateConfig({ provider: 'ollama', autoMind: true });
      await refreshModels();
      const model = chatModels?.find((m) => m === name || m.startsWith(`${name}:`));
      if (model) updateConfig({ chatModel: model });
      return { ok: true, model };
    } catch (err) {
      return { ok: false, error: abort.signal.aborted ? 'stopped' : err.message };
    } finally {
      if (pulling === abort) pulling = null;
    }
  });
  ipcMain.on('setup:cancel', () => pulling?.abort());
  // who answers her chat, with its key or address if it needs one: saved, tried, and undone if it fails
  ipcMain.handle('setup:use', (_e, payload) => useProvider(payload));
  ipcMain.on('setup:keyPage', (_e, provider) => setup.KEY_PAGES[provider] && shell.openExternal(setup.KEY_PAGES[provider]));
  ipcMain.handle('setup:launch', (_e, integration) => setup.launchThroughOllama(integration));
  // closing an app you asked her to close, once you've clicked to confirm (apps.js)
  const appInfo = (app) => app && { name: app.process, label: app.label };
  ipcMain.handle('apps:list', async () => (await apps.list().catch(() => [])).map(appInfo));
  ipcMain.handle('apps:find', async (_e, wanted) => appInfo(await apps.find(wanted).catch(() => null)));
  ipcMain.handle('apps:close', (_e, { name, force }) => apps.close(name, { force }).catch((err) => ({ error: err.message })));
  // opening things you ask her to (launch.js): an app or a game, your music, a website
  ipcMain.handle('apps:resolveLaunch', (_e, text) => launch.resolve(String(text || '')).catch((err) => ({ status: 'error', error: err.message })));
  ipcMain.handle('apps:launch', (_e, item) => launch.launch(item).then(() => ({ ok: true }), (err) => ({ ok: false, error: err.message })));
  ipcMain.handle('apps:media', async (_e, action) => (await musicControl.command({ action })).ok);
  ipcMain.handle('apps:musicLocal', (event, id) => {
    const trusted = trustedOverlay(event);
    devLog('[music-player:local] demande depuis le chat', { id: String(id || ''), trusted });
    return trusted ? musicPlayer.playLocal(String(id || '')) : { ok: false, error: 'Accès refusé.' };
  });
  ipcMain.handle('music:command', (_e, request) => musicControl.command(request || {}));
  ipcMain.handle('translation:open', (_e, source) => {
    // From the chat, "translate this page" has no source attached: ask the
    // window for the active page instead of leaving a previous result on screen.
    translationWindow.show(source && typeof source === 'object' ? source : { kind: 'active-page' });
    return { ok: true };
  });
  ipcMain.handle('music-player:open', () => {
    musicPlayer.show();
    return { ok: true };
  });
  ipcMain.handle('apps:music', (_e, query) => launch.music(query).catch(() => false));
  ipcMain.handle('apps:site', (_e, request) => {
    const value = request && typeof request === 'object' ? request : { address: request };
    return launch.site(value.address, value.browser).catch(() => false);
  });
  // un dossier système par son nom : explorateur, corbeille, bureau, documents…
  ipcMain.handle('apps:openKnown', (_e, id) => launch.openKnown(id).then(() => ({ ok: true }), (err) => ({ ok: false, error: err.message || 'Dossier introuvable.' })));
  ipcMain.handle('apps:openPath', (_e, target) => safeOpenPath(target, shell)
    .then((ok) => ok ? { ok: true } : { ok: false, error: 'Fichier, dossier ou document introuvable.' }));
  ipcMain.handle('apps:roblox', (_e, query) => launch.roblox(query).catch((err) => ({ name: null, error: err.message })));
  ipcMain.handle('apps:videoSearch', (_e, request) => performVideoSearch(request || {}));
  ipcMain.handle('apps:webSearch', (_e, request) => openWebSearch({ ...(request || {}), openExternal: (url) => shell.openExternal(url) }));
  ipcMain.handle('apps:webAnswer', (event, request = {}) => {
    if (!trustedOverlay(event)) return { ok: false, error: 'Accès refusé.' };
    return quickWebAnswer({ query: request?.query, lang: resolveLang(config.load().lang) });
  });
  // une chanson exacte sur YouTube ("mets Bohemian Rhapsody")
  ipcMain.handle('apps:youtube', (_e, query) => {
    const q = String(query || '').trim();
    if (!q) return { ok: false, error: 'Rien à chercher.' };
    return shell.openExternal(`https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`)
      .then(() => ({ ok: true, service: 'youtube', query: q }))
      .catch((err) => ({ ok: false, error: err.message || 'YouTube n’a pas pu s’ouvrir.' }));
  });
  // trouver et ouvrir tes fichiers et dossiers
  ipcMain.handle('files:search', async (_e, query) => {
    try {
      const results = await searchFiles({ query });
      return { ok: true, results };
    } catch (err) {
      return { ok: false, error: err.message || 'Recherche impossible.' };
    }
  });
  ipcMain.handle('files:open', async (_e, { file, reveal }) => {
    try {
      await openFile(file, { reveal: Boolean(reveal) });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: err.message || 'Impossible d’ouvrir ce fichier.' };
    }
  });
  // capture d’écran sans elle dessus
  ipcMain.handle('files:screenshot', async () => {
    try {
      return await takeScreenshot();
    } catch (err) {
      return { ok: false, error: err.message || 'Capture impossible.' };
    }
  });
  // la liste de ses écrans, pour qu’elle puisse y passer d’un clic droit
  ipcMain.handle('screens:list', () => displays().map((d) => ({ id: d.id, bounds: d.bounds, size: d.size, workArea: d.workArea, primary: d.id === targetDisplay().id && config.load().displayId === undefined })));
  ipcMain.on('screens:move', (_e, id) => {
    const d = displays().find((display) => display.id === Number(id));
    if (!d) return;
    updateConfig({ displayId: Number(id), follow: false });
  });
  ipcMain.handle('documents:createText', async (_e, request) => {
    if (!request || typeof request.filename !== 'string' || typeof request.content !== 'string' || request.filename.length > 120 || request.content.length > 100000) {
      return { ok: false, stage: 'validate', error: 'Requête de document invalide.' };
    }
    return createUserTextDocument(request.filename, request.content);
  });
  // typing to her: the overlay takes the keyboard while the chat is open, and gives it back after
  ipcMain.on('overlay:focus', (_e, on) => {
    if (!overlay) return;
    overlay.setFocusable(Boolean(on));
    if (on) overlay.focus();
    else overlay.blur();
  });
  // her report card's copy button: a picture of that part of the overlay, on the clipboard
  ipcMain.handle('panel:copy', async (_e, rect) => {
    const image = await overlay.webContents.capturePage(rect);
    if (image.isEmpty()) return false;
    const png = new Blob([image.toPNG()], { type: 'image/png' });
    await clipboard.write([new ClipboardItem({ 'image/png': png })]);
    return true;
  });
  // her guide: where her tray icon is (it lives in the taskbar, off the overlay, hence overlay
  // coordinates past its edge), and the corner by the clock in case Windows hid it behind the ^
  ipcMain.handle('guide:tray', () => {
    const o = overlay.getBounds();
    const d = targetDisplay().bounds;
    const b = tray?.getBounds();
    const icon = b && b.width > 0 ? { x: b.x - o.x, y: b.y - o.y, w: b.width, h: b.height } : null;
    const corner = { x: d.x + d.width - 150 - o.x, y: d.y + d.height - 44 - o.y, w: 140, h: 40 };
    return { icon, corner };
  });
  // her guide: Claude Code's folder (~/.claude) in Explorer, its settings file selected
  ipcMain.handle('guide:claudeFolder', () => {
    const file = activeHooks().status().file;
    const dir = path.dirname(file);
    if (!fs.existsSync(dir)) return { found: false, dir };
    if (fs.existsSync(file)) shell.showItemInFolder(file);
    else shell.openPath(dir);
    return { found: true, dir, file: fs.existsSync(file), label: fs.existsSync(file) ? path.basename(file) : path.basename(dir) };
  });
  // her voice through a speech service (tts.js): the audio of what she says, back to the overlay
  ipcMain.handle('tts:speak', async (_e, { text, mood, lang }) => {
    const cfg = config.load();
    try {
      const base = cfg.ttsEngine === 'chatterbox' ? await chatterbox.ready(cfg) : '';
      const sample = voiceSample.current();
      const audio = await tts.speak(cfg, setup.openKeys(cfg.apiKeys), {
        text, mood, lang, base, piper, sample, sampleLang: sample ? voiceSample.lang() : '', diagnostics: voiceDiagnostics,
      });
      return { ok: true, audio };
    } catch (err) {
      // the code says what failed, and `fallback` says which voice would speak instead: the overlay
      // says so out loud and her voice panel offers the switch
      const report = voiceDiagnostics.report({
        cfg, keys: cfg.apiKeys || {}, piper: piper.status(), chatterbox: chatterbox.status(), measureCache: false,
      });
      return { ok: false, error: err.message, code: err.code || null, fallback: report.fallback };
    }
  });
  // her voice's key, address or voice, pasted in her panel (the key kept encrypted like her chat's)
  ipcMain.handle('tts:setup', (_e, payload) => ttsSetup(payload));
  ipcMain.on('tts:keyPage', (_e, engine) => tts.KEY_PAGES[engine] && shell.openExternal(tts.KEY_PAGES[engine]));
  // Chatterbox: how it is doing, which folder it is, and starting it again
  ipcMain.handle('chatterbox:status', () => chatterbox.status());
  ipcMain.handle('piper:status', () => piper.status());
  // the Piper voices she has on this PC (her Voice tab picks between them)
  ipcMain.handle('piper:voices', () => {
    const cfg = config.load();
    const lang = resolveLang(cfg.lang);
    return { voices: piper.voices(cfg).map((v) => v.key).filter((key) => key.toLowerCase().startsWith(`${lang}_`)).sort(), current: piper.voiceFor(cfg, lang)?.key || '' };
  });
  ipcMain.handle('ollama:status', async () => ({ ...ollamaHost.status(), model: pickModel(), models: chatModels || [] }));
  ipcMain.handle('provision:status', () => provision.snapshot());
  ipcMain.handle('chatterbox:choose', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({ title: 'Chatterbox', properties: ['openDirectory'], defaultPath: config.load().chatterboxDir || path.dirname(process.execPath) });
    if (canceled || !filePaths[0]) return null;
    updateConfig({ chatterboxDir: filePaths[0], ttsEngine: 'chatterbox' });
    return filePaths[0];
  });
  // the recording she was given as her voice: how it stands, taking one (a file you pick), taking it away
  ipcMain.handle('voice:sample', () => voiceSample.status());
  ipcMain.handle('voice:sampleChoose', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog({
      title: 'Capri', properties: ['openFile'], defaultPath: app.getPath('music'),
      filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'flac', 'ogg'] }],
    });
    if (canceled || !filePaths[0]) return { ok: false, error: 'canceled', ...voiceSample.status() };
    const res = voiceSample.use(filePaths[0]);
    return res.ok ? res : { ...res, ...voiceSample.status() };
  });
  ipcMain.handle('voice:sampleRemove', () => voiceSample.remove());
  ipcMain.handle('chatterbox:restart', async () => {
    await chatterbox.restart(config.load());
    return chatterbox.status();
  });
  // ---- her senses and her hands ----
  // her eyes: a picture of your screen (screen.js), read by the vision model (llm.js)
  ipcMain.handle('eyes:see', async (_e, { prompt }) => {
    const cfg = config.load();
    if (!cfg.vision) return { ok: false, error: 'off', code: 'off' };
    try {
      const image = await vision.grab({ displayId: cfg.follow !== false ? targetDisplay().id : cfg.displayId, hideOverlay: hideOverlayForShot });
      if (!image) return { ok: false, error: 'no picture', code: 'nocapture' };
      const text = await llm.see(cfg.visionProvider || cfg.provider, llmConfig(cfg), { image, prompt, model: cfg.visionModel || null });
      return { ok: true, text };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code || null };
    }
  });
  // her ears: your voice (ears.js) turned into text by the speech service (stt.js)
  ipcMain.handle('stt:transcribe', async (_e, { audio, mime, lang }) => {
    const cfg = config.load();
    try {
      const text = await stt.transcribe(cfg, setup.openKeys(cfg.apiKeys), { audio: Buffer.from(audio), mime, lang });
      return { ok: true, text };
    } catch (err) {
      return { ok: false, error: err.message, code: err.code || null };
    }
  });
  ipcMain.on('stt:keyPage', (_e, engine) => stt.KEY_PAGES[engine] && shell.openExternal(stt.KEY_PAGES[engine]));
  // Her ears on this PC: the folder, the families she knows and the models really installed there
  // (a model needs tokens.txt and its .onnx files), and the one Auto would use for her language.
  ipcMain.handle('ears:models', () => {
    const cfg = config.load();
    const dir = earsModelsDir();
    return {
      dir,
      catalog: localEars.MODELS,
      installed: localEars.scanModels(dir).map(({ id, files }) => ({ id, name: localEars.familyOf(id)?.name || id, files: files.length })),
      picked: localEars.resolveModel({ lang: resolveLang(cfg.lang), model: cfg.earsModel || 'auto', dir }),
      engine: stt.ENGINES[cfg.sttEngine] ? cfg.sttEngine : 'groq',
      hint: localEars.INSTALL_HINT,
    };
  });
  ipcMain.handle('ears:chooseDir', async () => {
    const { canceled, filePaths } = await dialog.showOpenDialog(overlay || undefined, {
      title: 'Capri', properties: ['openDirectory', 'createDirectory'],
    });
    if (canceled || !filePaths?.[0]) return { ok: false, error: 'canceled' };
    updateConfig({ earsModelsDir: filePaths[0] });
    return { ok: true, dir: filePaths[0] };
  });
  // which speech-to-text service, and its key or address (the key kept encrypted, like her chat's)
  ipcMain.handle('stt:setup', (_e, { engine, key, url }) => {
    const before = config.load();
    const patch = {};
    if (engine && stt.ENGINES[engine]) patch.sttEngine = engine;
    const slot = STT_KEYS[patch.sttEngine || before.sttEngine];
    if (key && slot) patch.apiKeys = { ...before.apiKeys, [slot]: setup.sealKey(String(key).trim()) };
    if (typeof url === 'string' && url.trim()) patch.sttUrl = url.trim();
    // 'local': the model folder to use ('auto': the installed one that covers your language)
    if (typeof model === 'string') patch.earsModel = model.trim() || 'auto';
    if (typeof dir === 'string' && dir.trim()) patch.earsModelsDir = dir.trim();
    return updateConfig(patch);
  });
  // her hands (control.js): all gated on the setting here too, so the overlay can't reach past it
  const handsOn = () => config.load().hands === true;
  ipcMain.handle('hands:window', (_e, { op, name }) => (handsOn() ? control.windowOp(op, name).then((n) => n, (err) => ({ error: { message: err.message, code: err.code } })) : { error: { code: 'off' } }));
  ipcMain.handle('hands:desktop', () => (handsOn() ? control.showDesktop().then(() => true, () => false) : false));
  // Typing goes through the same guard as desktop-control clicks: a stopped guard,
  // the locked profile and the hourly limit all refuse it, and the journal learns
  // which window was aimed at, never the text itself.
  // The one place a typed action asks the guard: only once typing is on, and the
  // refusal is recorded with the window aimed at, never the text.
  const typingRefusal = (target) => {
    const gate = actionGuard.authorize();
    if (gate.ok) return null;
    actionGuard.record({ kind: 'type', origin: 'hands', target, outcome: 'refused', reason: gate.reason });
    return gate.reason;
  };
  ipcMain.handle('hands:type', async (_e, { text, into } = {}) => {
    if (!handsOn() || !config.load().handsType) return { error: { code: 'off' } };
    const target = String(into || '').trim().slice(0, 60);
    const refused = typingRefusal(target);
    if (refused) return { error: { code: refused, message: refusalMessage(refused) } };
    try {
      await control.type(text, into);
      actionGuard.record({ kind: 'type', origin: 'hands', target, outcome: 'executed' });
      return true;
    } catch (err) {
      actionGuard.record({ kind: 'type', origin: 'hands', target, outcome: 'failed', reason: err?.code || 'action-failed' });
      return { error: { message: err?.message || String(err), code: err?.code } };
    }
  });
  ipcMain.handle('hands:prepare', async (_e, request) => {
    if (!handsOn() || !config.load().handsType) throw Object.assign(new Error('off'), { code: 'off' });
    const target = String(request?.app || request?.chat || '').trim().slice(0, 60);
    const refused = typingRefusal(target);
    if (refused) throw Object.assign(new Error(refusalMessage(refused)), { code: refused });
    try {
      const prepared = await control.prepareMessage(request);
      actionGuard.record({ kind: 'type', origin: 'hands', target, outcome: 'executed' });
      return prepared;
    } catch (err) {
      actionGuard.record({ kind: 'type', origin: 'hands', target, outcome: 'failed', reason: err?.code || 'action-failed' });
      throw err;
    }
  });
  ipcMain.handle('hands:send', (_e, prepared) => (handsOn() && config.load().handsType
    ? control.sendPrepared(prepared).then(() => true, (err) => ({ error: { message: err.message, code: err.code } }))
    : { error: { code: 'off', message: 'off' } })); // turned off between typing it and your yes: not sent
  // how deeply she rests: the helpers watching your windows and music stop while she's out
  ipcMain.on('rest:level', (_e, level) => rest(String(level)));
  // her senses' indicator by the clock (an eye, a mic, a note): only the tray line cares
  ipcMain.on('sense:state', (_e, state) => {
    senseState = state || {};
    tray?.setToolTip(trayTip()); // a sense is never silently on: the icon by the clock says so too
  });
  // how she feels, for her menu's top line and explicit emotional log
  ipcMain.on('mood:state', (_e, state) => {
    moodState = state;
    rebuildTray();
  });
  ipcMain.handle('sounds:list', () => {
    try {
      return fs.readdirSync(userSoundsDir())
        .filter((f) => SOUND_EXT.test(f))
        .map((f) => ({ name: f.replace(SOUND_EXT, '').toLowerCase(), url: `capri://usersounds/${encodeURIComponent(f)}` }));
    } catch {
      return [];
    }
  });
}

// Only in --dev: lets scripts drive the overlay and grab frames of it (no desktop content, just our window).
const testWins = new Map(); // name -> test window

// Freebuff's hook runs out of process, so one small file tells both sides of the story: the hook
// wrote its event, the app received it, and whether it reached the overlay. Names and delivery
// status only, never a prompt, a path or tool output. Bounded, and safe to delete.
const FREEBUFF_LOG = path.join(os.tmpdir(), 'capri-freebuff-hook.log');
const FREEBUFF_LOG_MAX = 256 * 1024;
function logFreebuff(stage, data = {}) {
  try {
    if (fs.existsSync(FREEBUFF_LOG) && fs.statSync(FREEBUFF_LOG).size > FREEBUFF_LOG_MAX) fs.writeFileSync(FREEBUFF_LOG, '');
    fs.appendFileSync(FREEBUFF_LOG, `${new Date().toISOString()} app ${stage} ${JSON.stringify(data)}\n`, { mode: 0o600 });
  } catch { /* diagnostics never break the app */ }
}

async function debugHandler(route, body) {
  if (!DEV) throw new Error('debug routes need --dev');
  if (route === 'command') {
    sendCommand(body.name, body);
    return { ok: true };
  }
  if (route === 'reload') {
    overlay.webContents.reloadIgnoringCache();
    return { ok: true };
  }
  if (route === 'unhook') {
    // the pointer no longer passed on to her, as when Windows drops the mouse hook
    overlay.setIgnoreMouseEvents(true);
    return { ok: true };
  }
  if (route === 'testwin') {
    // plain windows to sit on, opened without stealing focus, by name (`id`, default "main");
    // each one opened goes in front of the others. { open: false } without an id closes them all.
    const id = body.id ?? 'main';
    if (!body.open && body.id === undefined) {
      for (const win of testWins.values()) win.destroy();
      testWins.clear();
      return { ok: true };
    }
    testWins.get(id)?.destroy();
    testWins.delete(id);
    if (body.open) {
      const b = overlay.getBounds();
      const win = new BrowserWindow({
        x: b.x + (body.x ?? 300), y: b.y + (body.y ?? 380), width: body.w ?? 720, height: body.h ?? 380,
        show: false, alwaysOnTop: true, title: `Capri test window ${id}`, backgroundColor: '#1b1726',
      });
      win.loadURL('data:text/html,<body style="background:%231b1726"></body>');
      win.showInactive();
      testWins.set(id, win);
    }
    return { ok: true };
  }
  if (route === 'movewin' && testWins.has(body.id ?? 'main')) {
    const win = testWins.get(body.id ?? 'main');
    const [x, y] = win.getPosition();
    win.setPosition(x + (body.dx || 0), y + (body.dy || 0));
    return { ok: true };
  }
  if (route === 'mouse') {
    // the pointer moving over the overlay (css px), and clicking if asked, without touching the real one
    const at = { x: Math.round(body.x), y: Math.round(body.y) };
    overlay.webContents.sendInputEvent({ type: 'mouseMove', ...at });
    if (body.click) {
      overlay.webContents.sendInputEvent({ type: 'mouseDown', button: 'left', clickCount: 1, ...at });
      overlay.webContents.sendInputEvent({ type: 'mouseUp', button: 'left', clickCount: 1, ...at });
    }
    return { ok: true };
  }
  if (route === 'type') {
    // typing into the overlay (her chat), and Enter if asked
    if (body.text) await overlay.webContents.insertText(body.text);
    if (body.enter) {
      overlay.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
      overlay.webContents.sendInputEvent({ type: 'char', keyCode: 'Return' });
      overlay.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
    }
    return { ok: true };
  }
  if (route === 'capture') {
    const image = await overlay.webContents.capturePage();
    // installed, the app's own folder is read-only: its data folder instead
    const dir = path.join(app.isPackaged ? app.getPath('userData') : ROOT, 'captures');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${(body.name || 'frame').replace(/[^\w-]/g, '')}.png`);
    fs.writeFileSync(file, image.toPNG());
    return { ok: true, file };
  }
  throw new Error('unknown debug route');
}

// How her window is drawn, set before Electron starts (her menu › Display). On some PCs her see-through
// window shows up black (NVIDIA with FXAA, MFAA or HDR on, for one): drawing it through OpenGL, or
// without the graphics card, often fixes it.
function applyRender() {
  const { render } = config.load();
  if (render === 'gl') app.commandLine.appendSwitch('use-angle', 'gl');
  if (render === 'software') {
    app.disableHardwareAcceleration();
    app.commandLine.appendSwitch('enable-unsafe-swiftshader'); // her drawing still needs WebGL, done on the CPU
  }
  // --dev: what Chromium ended up drawing with
  if (DEV) app.whenReady().then(() => setTimeout(() => devLog('[capri] display:', render, JSON.stringify(app.getGPUFeatureStatus())), 4000));
}

// Quit and come back with the files as they are on disk now. The configuration is written first,
// and the normal quit path stops what she started before the next process takes over.
function restartCapri() {
  try { config.flush(); } catch { /* the file keeps the pending write and retries it */ }
  app.relaunch();
  app.quit();
}

// Her own removal: all of what she put on this PC comes off, then (if she came from the installer) the installer's
// uninstaller is started for herself, her settings and her memory, and she quits. Resolves what the page says.
async function uninstallCapri() {
  const res = await theCleanup().removeAll();
  if (!res.ok) return { ok: false, error: res.error || '', failed: res.failed };
  const dir = path.dirname(process.execPath);
  const uninstaller = path.join(dir, `Uninstall ${app.name}.exe`);
  if (!app.isPackaged || process.platform !== 'win32' || !fs.existsSync(uninstaller)) return { ok: true, manual: true, dir: app.isPackaged ? dir : ROOT, freed: res.freed };
  // (the uninstaller waits for her to quit, then removes the program and, with this flag, her data folder too)
  const child = spawnProgram(uninstaller, ['/S', '--delete-app-data'], { detached: true, stdio: 'ignore', windowsHide: true });
  child.on('error', () => {});
  child.unref();
  setTimeout(() => app.quit(), 600);
  return { ok: true, freed: res.freed };
}

// `Capri.exe --remove-everything`, started by the uninstaller when you say yes to "delete what she downloaded too":
// no window, she takes off all she put on this PC and quits.
function removeEverythingAndQuit() {
  app.whenReady().then(async () => {
    const cap = setTimeout(() => app.exit(0), 5 * 60 * 1000); // (never left hanging)
    try {
      await theCleanup().removeAll();
    } catch (err) {
      console.error('[capri] taking off what she installed:', err.message);
    }
    clearTimeout(cap);
    for (const stop of [() => ollamaHost.stop(false), () => chatterbox.stop(), () => piper.stop(), () => config.flush()]) {
      try { stop(); } catch { /* not running */ }
    }
    app.exit(0);
  });
}

function main() {
  if (process.argv.includes('--capri-update-helper')) {
    runUpdateHelper({ app, args: process.argv }).catch((error) => {
      recordFailure(app);
      app.exit(1);
    });
    return;
  }
  if (process.argv.includes('--remove-everything')) {
    removeEverythingAndQuit();
    return;
  }
  applyRender();
  if (!app.requestSingleInstanceLock()) {
    app.quit();
    return;
  }
  // Empêche qu'une navigation externe conserve le preload privilégié de Capri.
  installNavigationGuards(app);
  app.on('second-instance', () => sendCommand('status'));
  if (process.platform === 'win32') app.setAppUserModelId('capri.desktop');

  app.whenReady().then(() => {
    const isCapri = (contents) => Boolean(contents && contents.getURL().startsWith('capri://app/'));
    // Electron's custom app scheme needs explicit media permission handling. Only Capri's own
    // pages may request audio-only capture; camera and unrelated origins stay denied.
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details = {}) => {
      const audioOnly = Array.isArray(details.mediaTypes) && details.mediaTypes.includes('audio') && !details.mediaTypes.includes('video');
      callback(isCapri(contents) && permission === 'media' && audioOnly);
    });
    session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin, details = {}) => {
      const ownOrigin = String(requestingOrigin || '').startsWith('capri://app');
      const audioOnly = details.mediaType === 'audio' || (Array.isArray(details.mediaTypes) && details.mediaTypes.includes('audio') && !details.mediaTypes.includes('video'));
      return isCapri(contents) && ownOrigin && permission === 'media' && audioOnly;
    });
    if (!Object.hasOwn(ASSISTANTS, config.load().assistant)) config.save({ assistant: activeAssistant().id });
    if (config.load().discordPresence !== false) {
      startDiscordPresence({
        details: process.argv.includes('--dev')
          ? 'Improving Capri'
          : 'Playing with Capri',
        state: 'Your personal AI assistant'
      });
    }
    serveProtocol();
    registerIpc();
    // Keep the last browser in front, even while Capri itself is focused: the
    // translation window and the chat both need it to find "the page I am on".
    translationWindow.startTracking();
    createOverlay();
    startFollowingPointer();
    createTray();
    if (config.load().computerControl === true && config.load().computerControlPreview === true) computerControlWindow.show();
    watchWindows();
    syncTitleWindowTracking();
    mover = createMover({
      screen,
      bounds: () => overlay.getBounds(),
      windows: () => lastWindows,
      enabled: () => { const c = config.load(); return c.possess !== false && c.possessMove !== false; },
      onLost: (id, why) => overlay?.webContents.send('window:lost', { id, why }),
    });
    createBridge({
      port: PORT,
      onEvent: (evt) => {
        const freebuff = String(evt.session_id || '').startsWith('freebuff:');
        if (freebuff) {
          devLog('[freebuff:bridge] received', { name: evt.hook_event_name, tool: evt.tool_name || null, session: evt.session_id });
          logFreebuff('bridge', { name: evt.hook_event_name, tool: evt.tool_name || null, session: evt.session_id });
        }
        // her own Claude Code chat's hooks would cover its answer with theirs
        if (llm.isChatSession(evt.session_id)) {
          if (freebuff) logFreebuff('dropped', { reason: 'capri chat session', session: evt.session_id });
          return;
        }
        if (!overlay || overlay.isDestroyed()) {
          if (freebuff) {
            console.error('[freebuff:bridge] overlay unavailable; event not delivered');
            logFreebuff('overlay-unavailable', { session: evt.session_id });
          }
          return;
        }
        overlay.webContents.send('claude:event', evt);
        if (freebuff) logFreebuff('forwarded', { session: evt.session_id });
      },
      onDebug: DEV ? debugHandler : null,
    });
    globalShortcut.register('Control+Alt+C', () => toggleVisible());
    // Click-through can always be turned off from the keyboard: while it is on, her window
    // receives no click of its own, so the tray and this key are the way back.
    globalShortcut.register('Control+Alt+T', () => {
      setClickThrough(config.load().clickThrough !== true);
    });
    // One key for her Quiet switch: her own small talk stops, what you ask for and what needs you
    // still comes through. The tray offers the same switch.
    globalShortcut.register('Control+Alt+P', () => {
      updateConfig({ quiet: config.load().quiet !== true });
    });
    // One key stops every desktop action, wherever the user is; the tray offers
    // the same stop and the way back.
    globalShortcut.register('Control+Alt+X', () => {
      if (actionGuard.stopped()) actionGuard.resume();
      else stopDesktopActions();
      if (DEV) console.log(`[capri] actions: ${actionGuard.stopped() ? 'stopped' : 'resumed'}`);
      rebuildTray();
    });
    llm.restoreClaude(readMemory().claude);
    watchMedia();
    watchPresence();
    allowLoopbackAudio();
    registerPushToTalk();
    prepare = createPrepare({
      BrowserWindow, ipcMain, dialog, shell, clipboard, provision, config, updateConfig, ollamaHost, chatterbox, piper,
      openAiTab: () => sendCommand('ring', { tab: 'ai' }),
      openVoiceTab: () => hub?.show('voice'),
      voiceReport,
      isHubOpen: () => Boolean(hub?.isOpen()),
      lang: () => resolveLang(config.load().lang),
      protocolUrl: 'capri://app/src/renderer/prepare.html',
    });
    hub = createHub({
      BrowserWindow, ipcMain, shell, clipboard, provision, config, updateConfig,
      lang: () => resolveLang(config.load().lang),
      connect: useProvider,
      saveVoiceKey: ({ engine, key }) => {
        if (!['openai', 'elevenlabs', 'fish'].includes(engine) || !key) return { ok: false, error: 'no key' };
        ttsSetup({ engine, key });
        return { ok: true };
      },
      keyPages: setup.KEY_PAGES,
      voiceKeyPages: tts.KEY_PAGES,
      cleanup: theCleanup(),
      uninstall: uninstallCapri,
      beginJob: system.beginJob,
      endJob: system.endJob,
      mind: { status: tuneStatus, measure: () => tuneMind({ force: true }) },
      voiceStatus: voiceReport,
      applyVoiceFallback,
      // her personality as a file (personality.js): the page edits it, main writes it and tells the
      // overlay at once, so the next answer already comes in her new voice
      personality: {
        status: () => {
          const st = personalityNow();
          return { text: st.text, isDefault: st.isDefault, max: st.max };
        },
        save: (text) => {
          const res = personalityLib.save(app.getPath('userData'), text);
          if (res.ok && overlay && !overlay.isDestroyed()) overlay.webContents.send('capri:config', rendererConfig());
          return res;
        },
        reset: () => {
          const res = personalityLib.reset(app.getPath('userData'));
          if (res.ok && overlay && !overlay.isDestroyed()) overlay.webContents.send('capri:config', rendererConfig());
          return res;
        },
      },
      protocolUrl: 'capri://app/src/renderer/hub.html',
      onClosed: () => rebuildTray(),
    });
    if (process.platform === 'darwin') {
      macPermissions = createMacPermissionsWindow({
        BrowserWindow,
        ipcMain,
        shell,
        systemPreferences,
        screen,
        lang: () => resolveLang(config.load().lang),
        protocolUrl: 'capri://app/src/renderer/mac-permissions.html',
        // macOS has no passive query for Automation. Keep the last verified
        // grants so reopening the window does not ask the user to verify again.
        getAutomationCache: () => config.load().macAutomationGranted || {},
        setAutomationGranted: (targetId, granted) => rememberMacAutomation(targetId, granted),
      });
    }
    // The first time (nothing chosen yet), her main menu opens and nothing is fetched until you press its button.
    // After that, what she lives on is found, started, and made ready if something is missing (a window opens only
    // if that takes long).
    // The option only allows the card to appear with a track; the startup check confirms one
    // is playing before showing it, so Capri never opens the player on its own.
    watchMusicAutoOpen();
    const firstTime = !config.load().hubDone && !config.load().provisioned;
    if (firstTime && config.load().autoSetup !== false && !process.argv.includes('--no-hub')) setTimeout(() => hub.show(), 1500);
    else if (config.load().autoSetup !== false) setTimeout(() => provision.run(), 1200);
    else {
      // (not getting things ready for you, but the ones that are in place are still started)
      chatterbox.sync(config.load()).catch(() => {});
      if ((config.load().provider || 'ollama') === 'ollama') ollamaHost.sync(config.load()).catch(() => {});
    }
    adoptBundledVoice();
    refreshModels(); // for her menu's model list
    setTimeout(() => launch.launchables().catch(() => {}), 20000); // index installed applications before they are requested
    screen.on('display-metrics-changed', fitOverlay);
    screen.on('display-added', () => { fitOverlay(); rebuildTray(); });
    screen.on('display-removed', () => { fitOverlay(); rebuildTray(); });
    // after sleep or a locked screen, once Windows has settled
    powerMonitor.on('resume', () => setTimeout(rearmOverlay, 2000));
    powerMonitor.on('unlock-screen', () => setTimeout(rearmOverlay, 1000));
    updateManager.confirmInstalled();
    updateManager.start();
  });

  app.on('before-quit', () => {
    stopDiscordPresence();
    // Leaving the setting as it is, the window is handed back in its ordinary state rather than
    // disappearing while it ignores the pointer.
    if (config.load().clickThrough === true) {
      try { overlay?.setIgnoreMouseEvents(false); } catch { /* already gone */ }
    }
  });

  app.on('will-quit', () => {
    config.flush(); // the last changes, written now
    clearInterval(titleWindowTimer);
    titleWindowTimer = null;
    clearInterval(followTimer);
    followTimer = null;
    // what she started goes with her (each on its own: one failing must not leave the other running)
    for (const stop of [() => provision.cancel(), () => chatterbox.stop(), () => piper.stop(), () => ollamaHost.stop()]) {
      try { stop(); } catch (err) { console.error('[capri] stopping what she started:', err.message); }
    }
    clearTimeout(trayTimer);
    globalShortcut.unregisterAll();
    windowWatch?.stop();
    translationWindow.stopTracking();
    mover?.stop(); // a window she is holding goes back where it was
    mediaWatch?.stop();
    clearInterval(presenceTimer);
    try {
      session.defaultSession.setDisplayMediaRequestHandler(null);
    } catch {
      // nothing to clear
    }
  });
  app.on('window-all-closed', (e) => e.preventDefault());
}

main();
