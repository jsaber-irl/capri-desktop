'use strict';

const { contextBridge, ipcRenderer } = require('electron');
const DEV = process.env.CAPRI_DEV_MODE === '1';
const devLog = (...args) => { if (DEV) console.log(...args); };

// Route mouse close directly through the trusted preload: renderer drag-region handling can
// suppress the subsequent click on a frameless window. Keep keyboard activation in the renderer.
if (process.isMainFrame && window.location.pathname.endsWith('/music-player.html')) {
  let closePending = false;
  window.addEventListener('DOMContentLoaded', () => {
    document.addEventListener('pointerdown', (event) => {
      if (!event.target?.closest?.('#close')) return;
      devLog('[music-player:close] preload: pointerdown sur #close');
      ipcRenderer.send('music-player:close-debug', 'preload:pointerdown');
      if (event.button !== 0 || closePending) return;
      event.preventDefault();
      event.stopPropagation();
      closePending = true;
      devLog('[music-player:close] preload: envoi direct de la fermeture');
      ipcRenderer.invoke('music-player:close').then((result) => {
        devLog('[music-player:close] preload: résultat fermeture directe', result);
        if (!result?.ok) closePending = false;
      }).catch((error) => {
        closePending = false;
        if (DEV) console.error('[music-player:close] preload: échec fermeture directe', error);
      });
    }, true);
  }, { once: true });
}

const on = (channel) => (fn) => {
  const listener = (_e, payload) => fn(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
};

contextBridge.exposeInMainWorld('host', {
  isDev: DEV,
  onClaudeEvent: on('claude:event'),
  onCommand: on('capri:command'),
  farewellDone: () => ipcRenderer.send('farewell:done'),
  farewellStart: () => ipcRenderer.invoke('farewell:start'),
  quit: () => ipcRenderer.invoke('app:quit'),
  restart: () => ipcRenderer.invoke('app:restart'),
  onConfig: on('capri:config'),
  onResize: on('overlay:resize'),
  onScreenTransition: on('overlay:screen-transition'),
  onWindows: on('windows:update'),
  onGameReaction: on('games:reaction'),
  setInteractive: (on) => ipcRenderer.send('overlay:interactive', Boolean(on)),
  rearm: () => ipcRenderer.send('overlay:rearm'),
  cursor: () => ipcRenderer.invoke('overlay:cursor'),
  screens: () => ipcRenderer.invoke('screens:list'),
  moveScreen: (id) => ipcRenderer.invoke('overlay:move-screen', id),
  getConfig: () => ipcRenderer.invoke('config:get'),
  appVersion: () => ipcRenderer.invoke('app:version'),
  setConfig: (patch) => ipcRenderer.invoke('config:set', patch),
  reminderNotification: (notification) => ipcRenderer.invoke('reminder:notify', notification),
  listSounds: () => ipcRenderer.invoke('sounds:list'),
  hooksStatus: () => ipcRenderer.invoke('hooks:status'),
  modsList: () => ipcRenderer.invoke('mods:list'),
  modsGet: (id) => ipcRenderer.invoke('mods:get', String(id || '')),
  modsCreatePalette: (name, colors) => ipcRenderer.invoke('mods:create-palette', String(name || '').slice(0, 80), colors || {}),
  modsChooseAccessory: () => ipcRenderer.invoke('mods:choose-accessory'),
  modsCreateAccessory: (token, name, layout) => ipcRenderer.invoke('mods:create-accessory', String(token || ''), String(name || '').slice(0, 80), layout || {}),
  modsCreateAccessoryUrl: (url, name, layout) => ipcRenderer.invoke('mods:create-accessory-url', String(url || '').slice(0, 2048), String(name || '').slice(0, 80), layout || {}),
  modsChooseMusicFolder: () => ipcRenderer.invoke('mods:choose-music-folder'),
  modsChooseMusicFile: () => ipcRenderer.invoke('mods:choose-music-file'),
  modsCreateMusic: (token, name) => ipcRenderer.invoke('mods:create-music', String(token || ''), String(name || '').slice(0, 80)),
  modsCreateMusicUrl: (request) => ipcRenderer.invoke('mods:create-music-url', request || {}),
  modsImport: () => ipcRenderer.invoke('mods:import'),
  modsImportMusicFolder: () => ipcRenderer.invoke('mods:music-import-folder'),
  modsImportConfirm: (token) => ipcRenderer.invoke('mods:import-confirm', String(token || '')),
  modsImportCancel: (token) => ipcRenderer.invoke('mods:import-cancel', String(token || '')),
  modsSetEnabled: (id, enabled) => ipcRenderer.invoke('mods:setEnabled', String(id || ''), Boolean(enabled)),
  modsUpdate: (id, changes) => ipcRenderer.invoke('mods:update', String(id || ''), changes),
  modsHistory: (id) => ipcRenderer.invoke('mods:history', String(id || '')),
  modsRestore: (id, version) => ipcRenderer.invoke('mods:restore', String(id || ''), String(version || '')),
  modsUninstall: (id) => ipcRenderer.invoke('mods:uninstall', String(id || '')),
  modsExport: (id) => ipcRenderer.invoke('mods:export', String(id || '')),
  modsBundled: () => ipcRenderer.invoke('mods:bundled'),
  modsInstallBundled: (id) => ipcRenderer.invoke('mods:install-bundled', String(id || '')),
  modsDirectoryOpen: () => ipcRenderer.invoke('mods:directory-open'),
  skinsActive: () => ipcRenderer.invoke('skins:active'),
  skinsList: () => ipcRenderer.invoke('skins:list'),
  skinsImport: () => ipcRenderer.invoke('skins:import'),
  skinsSetEnabled: (id, enabled) => ipcRenderer.invoke('skins:setEnabled', String(id || ''), Boolean(enabled)),
  skinsUninstall: (id) => ipcRenderer.invoke('skins:uninstall', String(id || '')),
  skinsLayers: (id) => ipcRenderer.invoke('skins:layers', String(id || '')),
  onModsChanged: on('mods:changed'),
  demoWindow: (open) => ipcRenderer.invoke('demo:window', Boolean(open)),
  openMenu: () => ipcRenderer.send('menu:open'),
  terminalDemoLog: (message) => ipcRenderer.send('terminal:demoLog', String(message || '').slice(0, 400)),
  animationLog: (name) => ipcRenderer.send('capri:animation', String(name || '').slice(0, 100)),
  callAccept: () => ipcRenderer.invoke('call:accept'),
  callRefuse: () => ipcRenderer.invoke('call:refuse'),
  callEnd: () => ipcRenderer.invoke('call:end'),
  callUiState: (state, message = '') => ipcRenderer.send('call:state', { state, message }),
  onCallUiState: on('call:uiState'),
  callTranscript: (speaker, text, final = true) => ipcRenderer.send('call:transcript', { speaker, text: String(text || '').slice(0, 2000), final }),
  onCallTranscript: on('call:transcript'),
  chessStart: () => ipcRenderer.invoke('chess:command', { action: 'start' }),
  chessCommand: (request) => ipcRenderer.invoke('chess:command', request || {}),
  chessGetState: () => ipcRenderer.invoke('chess:getState'),
  openDataTools: () => ipcRenderer.invoke('tools:data-open'),
  openDrawing: () => ipcRenderer.invoke('tools:drawing-open'),
  openEditor: (target) => ipcRenderer.invoke('tools:editor-open', String(target || '').slice(0, 1024)),
  focusAssistant: (request) => ipcRenderer.invoke('assistant:focus', {
    assistant: String(request?.assistant || ''),
    project: String(request?.project || '').slice(0, 60),
  }),
  computerControlOpen: (instruction) => ipcRenderer.invoke('computer-control:open-from-chat', String(instruction || '').slice(0, 240)),
  actionGuardStatus: () => ipcRenderer.invoke('action-guard:status'),
  actionGuardJournal: (limit) => ipcRenderer.invoke('action-guard:journal', Number(limit) || 20),
  actionGuardClear: () => ipcRenderer.invoke('action-guard:clear'),
  actionGuardStop: () => ipcRenderer.invoke('action-guard:stop'),
  actionGuardResume: () => ipcRenderer.invoke('action-guard:resume'),
  actionGuardSetProfile: (profile) => ipcRenderer.invoke('action-guard:set-profile', String(profile || '')),
  actionGuardUndo: () => ipcRenderer.invoke('action-guard:undo'),
  openLocalGame: (id) => ipcRenderer.invoke('tools:game-open', String(id || '')),
  connect4Move: (column) => ipcRenderer.invoke('games:move-connect4', Number(column)),
  ticTacToeMove: (cell) => ipcRenderer.invoke('games:move-tictactoe', Number(cell)),
  localGameCommand: (game, action) => ipcRenderer.invoke('games:local-command', { game: String(game || ''), action: String(action || '') }),
  gameCommandsShow: () => ipcRenderer.invoke('tools:game-commands-open'),
  connect4Open: () => ipcRenderer.invoke('games:connect4-open'),
  onChessState: on('chess:state'),
  installHooks: () => ipcRenderer.invoke('hooks:install'),
  claudeFound: () => ipcRenderer.invoke('claude:found'),
  openClaudeHelp: () => ipcRenderer.send('claude:help'),
  openMacPermissions: () => ipcRenderer.invoke('system:macPermissions'),
  windowsNow: () => ipcRenderer.invoke('windows:get'),
  closePage: (id, key, confirmed = false) => ipcRenderer.invoke('windows:closePage', { id, key, confirmed }),
  handstandState: (active) => ipcRenderer.send('handstand:state', Boolean(active)),
  windowGrab: (id) => ipcRenderer.invoke('window:grab', id),
  windowMove: (id, x, y) => ipcRenderer.send('window:move', { id, x, y }),
  windowRelease: (id, restore = true) => ipcRenderer.send('window:release', { id, restore }),
  onWindowLost: on('window:lost'),
  trayPlace: () => ipcRenderer.invoke('guide:tray'),
  openClaudeFolder: () => ipcRenderer.invoke('guide:claudeFolder'),
  copyImage: (rect) => ipcRenderer.invoke('panel:copy', rect),
  chatStatus: () => ipcRenderer.invoke('chat:status'),
  chatReady: () => ipcRenderer.invoke('chat:ready'),
  chatSend: (request) => ipcRenderer.invoke('chat:send', request),
  chatStop: (id) => ipcRenderer.send('chat:stop', id),
  chatModels: () => ipcRenderer.invoke('chat:models'),
  chatMemory: () => ipcRenderer.invoke('chat:memory'),
  chatRemember: (history) => ipcRenderer.send('chat:remember', history),
  structuredMemoryList: (category) => ipcRenderer.invoke('structured-memory:list', category || ''),
  structuredMemoryAdd: (request) => ipcRenderer.invoke('structured-memory:add', request || {}),
  structuredMemoryRemove: (id) => ipcRenderer.invoke('structured-memory:remove', id),
  structuredMemoryExport: () => ipcRenderer.invoke('structured-memory:export'),
  structuredMemoryImport: () => ipcRenderer.invoke('structured-memory:import'),
  onChatDelta: on('chat:delta'),
  lookSnap: () => ipcRenderer.invoke('look:snap'),
  lookSay: (request) => ipcRenderer.invoke('look:say', request),
  lookWhere: () => ipcRenderer.invoke('look:where'),
  cpu: () => ipcRenderer.invoke('pc:cpu'),
  pcDo: (req) => ipcRenderer.invoke('pc:do', req),
  onPcProgress: on('pc:progress'),
  pcIdle: () => ipcRenderer.invoke('pc:idle'),
  openOllama: () => ipcRenderer.send('chat:ollama'),
  setupInfo: () => ipcRenderer.invoke('setup:info'),
  ollamaState: () => ipcRenderer.invoke('setup:ollama'),
  installOllama: () => ipcRenderer.invoke('setup:install'),
  startOllama: () => ipcRenderer.invoke('setup:start'),
  pullModel: (name) => ipcRenderer.invoke('setup:pull', name),
  cancelSetup: () => ipcRenderer.send('setup:cancel'),
  useProvider: (choice) => ipcRenderer.invoke('setup:use', choice),
  keyPage: (provider) => ipcRenderer.send('setup:keyPage', provider),
  launchThroughOllama: (integration) => ipcRenderer.invoke('setup:launch', integration),
  onSetupProgress: on('setup:progress'),
  openApps: () => ipcRenderer.invoke('apps:list'),
  findApp: (wanted) => ipcRenderer.invoke('apps:find', wanted),
  closeApp: (name, force) => ipcRenderer.invoke('apps:close', { name, force: Boolean(force) }),
  resolveLaunch: (text) => ipcRenderer.invoke('apps:resolveLaunch', text),
  findLaunch: (text) => ipcRenderer.invoke('apps:resolveLaunch', text).then((result) => result?.status === 'found' ? result.item : null),
  launch: (item) => ipcRenderer.invoke('apps:launch', item),
  launchRoblox: (query) => { return ipcRenderer.invoke('launch:roblox', query); },
  media: (action) => ipcRenderer.invoke('apps:media', action),
  musicControl: (request) => ipcRenderer.invoke('music:command', request),
  musicPlayerPlay: (request) => ipcRenderer.invoke('music-player:play', request || {}),
  musicPlayerPlayLocal: (id) => ipcRenderer.invoke('apps:musicLocal', String(id || '')),
  musicPlayerLibrary: () => ipcRenderer.invoke('music-player:library'),
  musicPlayerPrefs: () => ipcRenderer.invoke('music-player:prefs'),
  musicPlayerSetPref: (patch) => ipcRenderer.invoke('music-player:setPref', patch || {}),
  musicPlayerSeek: (request) => ipcRenderer.invoke('music-player:seek', request || {}),
  musicPlayerRepeat: (on, context) => ipcRenderer.invoke('music-player:repeat', on === true, context || {}),
  musicPlayerDock: () => ipcRenderer.invoke('music-player:dock'),
  musicPlayerMinimize: () => ipcRenderer.invoke('music-player:minimize'),
  musicPlayerMove: (position) => ipcRenderer.invoke('music-player:move', position || {}),
  onMusicLibraryChanged: on('music-player:library-changed'),
  musicPlayerReady: (result) => ipcRenderer.invoke('music-player:ready', result || {}),
  musicPlayerMedia: (action, context) => ipcRenderer.invoke('music-player:media', String(action || 'toggle'), context || {}),
  musicPlayerSessions: () => ipcRenderer.invoke('music-player:sessions'),
  musicPlayerLyrics: (request) => ipcRenderer.invoke('music-player:lyrics', request || {}),
  musicPlayerTab: (request) => ipcRenderer.invoke('music-player:tab', request || {}),
  musicPlayerCloseTab: (request) => ipcRenderer.invoke('music-player:close-tab', request || {}),
  musicPlayerOpen: () => ipcRenderer.invoke('music-player:open'),
  musicPlayerClose: async () => {
    devLog('[music-player:close] preload: IPC invoke envoyé');
    try {
      const result = await ipcRenderer.invoke('music-player:close');
      devLog('[music-player:close] preload: réponse IPC', result);
      return result;
    } catch (error) {
      if (DEV) console.error('[music-player:close] preload: IPC rejeté', error);
      throw error;
    }
  },
  musicPlayerLocalResult: (result) => ipcRenderer.invoke('music-player:play-local-result', result || {}),
  translationSettings: () => ipcRenderer.invoke('translation:settings'),
  translationOpen: (source) => ipcRenderer.invoke('translation:open', source || null),
  translationSetSettings: (settings) => ipcRenderer.invoke('translation:setSettings', settings || {}),
  translationChooseFile: () => ipcRenderer.invoke('translation:chooseFile'),
  translationTranslate: (request) => ipcRenderer.invoke('translation:translate', request || {}),
  translationClose: () => ipcRenderer.send('translation:close-window'),
  translationActivePage: () => ipcRenderer.invoke('translation:activePage'),
  translationOpenPermissions: (targetId) => ipcRenderer.invoke('translation:openPermissions', targetId),
  translationSave: (request) => ipcRenderer.invoke('translation:save', request || {}),
  translationOpenResult: () => ipcRenderer.invoke('translation:openResult'),
  onTranslationSource: (listener) => ipcRenderer.on('translation:source', (_event, source) => listener(source)),
  onTranslationProgress: on('translation:progress'),
  createTextDocument: (request) => ipcRenderer.invoke('documents:createText', request || {}),
  music: (query) => ipcRenderer.invoke('apps:music', query),
  youtube: (query) => ipcRenderer.invoke('apps:youtube', query),
  roblox: (query) => ipcRenderer.invoke('apps:roblox', query),
  searchFiles: (query) => ipcRenderer.invoke('files:search', query),
  openFile: (file, reveal) => ipcRenderer.invoke('files:open', { file, reveal }),
  screenshot: () => ipcRenderer.invoke('files:screenshot'),
  webSearch: (query) => ipcRenderer.invoke('web:search', query),
  openSite: (address, browser = '') => ipcRenderer.invoke('apps:site', { address, browser }),
  openPath: (target) => ipcRenderer.invoke('apps:openPath', String(target || '')),
  openKnown: (id) => ipcRenderer.invoke('apps:openKnown', String(id || '')),
  videoSearch: (request) => ipcRenderer.invoke('apps:videoSearch', request || {}),
  webSearch: (request) => ipcRenderer.invoke('apps:webSearch', request || {}),
  webAnswer: (request) => ipcRenderer.invoke('apps:webAnswer', request || {}),
  focusOverlay: (on) => ipcRenderer.send('overlay:focus', Boolean(on)),
  // her character: her voice, what's playing, whether you're there, how she feels
  ttsSpeak: (request) => ipcRenderer.invoke('tts:speak', request),
  ttsSetup: (choice) => ipcRenderer.invoke('tts:setup', choice),
  ttsKeyPage: (engine) => ipcRenderer.send('tts:keyPage', engine),
  chatterboxStatus: () => ipcRenderer.invoke('chatterbox:status'),
  chatterboxChoose: () => ipcRenderer.invoke('chatterbox:choose'),
  chatterboxRestart: () => ipcRenderer.invoke('chatterbox:restart'),
  voiceSample: () => ipcRenderer.invoke('voice:sample'),
  voiceSampleChoose: () => ipcRenderer.invoke('voice:sampleChoose'),
  voiceSampleRemove: () => ipcRenderer.invoke('voice:sampleRemove'),
  piperVoices: () => ipcRenderer.invoke('piper:voices'),
  onChatterbox: on('chatterbox:status'),
  piperStatus: () => ipcRenderer.invoke('piper:status'),
  onPiper: on('piper:status'),
  ollamaStatus: () => ipcRenderer.invoke('ollama:status'),
  onOllama: on('ollama:status'),
  provisionStatus: () => ipcRenderer.invoke('provision:status'),
  onProvision: on('provision:status'),
  prepareShow: () => ipcRenderer.send('prepare:show'),
  hubShow: (section) => ipcRenderer.send('hub:show', section),
  onMedia: on('media:now'),
  onPresence: on('presence'),
  moodState: (state) => ipcRenderer.send('mood:state', state),
  // her senses and her hands (vision, voice-in, window and messenger control)
  see: (request) => ipcRenderer.invoke('eyes:see', request),
  transcribe: (request) => ipcRenderer.invoke('stt:transcribe', request),
  earsModels: () => ipcRenderer.invoke('ears:models'), // her local models: installed, catalog, picked
  earsChooseDir: () => ipcRenderer.invoke('ears:chooseDir'),
  sttSetup: (choice) => ipcRenderer.invoke('stt:setup', choice),
  sttKeyPage: (engine) => ipcRenderer.send('stt:keyPage', engine),
  platform: process.platform, // her ring menu greys out features unavailable on this platform
  hands: true, // the control bridge exists in main; hands.js checks the setting
  windowOp: (op, name) => ipcRenderer.invoke('hands:window', { op, name }),
  showDesktop: () => ipcRenderer.invoke('hands:desktop'),
  typeInto: (text, into) => ipcRenderer.invoke('hands:type', { text, into }),
  prepareMessage: (request) => ipcRenderer.invoke('hands:prepare', request),
  sendMessage: (prepared) => ipcRenderer.invoke('hands:send', prepared),
  senseState: (state) => ipcRenderer.send('sense:state', state),
  // how deeply she rests (awake | sleep | deep): main stops its watchers while she's tucked away
  restLevel: (level) => ipcRenderer.send('rest:level', level),
  // what she's learned about you (bond.js): kept in bond.json, written by your own chat model
  bondLoad: () => ipcRenderer.invoke('bond:load'),
  bondSave: (data) => ipcRenderer.send('bond:save', data),
  bondReflect: (request) => ipcRenderer.invoke('bond:reflect', request),
});
