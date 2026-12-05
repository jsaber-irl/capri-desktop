'use strict';

const { DEV, devLog } = require('./logger');
const { randomUUID } = require('node:crypto');
const tracks = require('../renderer/music-library.js');
const { musicTarget } = require('./browser-media');

// The card has exactly one readable layout, and the window never resizes: the renderer lays it
// out inside these bounds and Capri sits above it, so her legs stay in front of the card.
const WINDOW_SIZE = Object.freeze({ width: 600, height: 400 });
const DOCK_MARGIN = 24;

function createMusicPlayer({
  BrowserWindow,
  ipcMain,
  preload,
  protocolUrl,
  lang = () => 'fr',
  playTrack,
  media,
  listMedia,
  getLibrary = () => [],
  tabAction = async () => ({ ok: false, error: 'Action indisponible.' }),
  // Closing the tab that owns the music: the adapter itself re-reads the tab list before it
  // answers, so a success here means the tab is really gone.
  closeMediaTab = async () => ({ ok: false, status: 'unsupported', reason: 'Fermeture non vérifiable sur ce système.' }),
  // The account is connected on the service's official page, in the user's browser: Capri never
  // asks for a password and stores no token. It only reads the player that page then exposes.
  openAccount = async () => ({ ok: false, error: 'Connexion indisponible.' }),
  // The Spotify Web API account: connected through PKCE, stored encrypted, and exposed as a media
  // adapter by main.js. The card only needs its status and the two account actions here.
  spotify = null,
  screen = null,
  getPreferences = () => ({ loop: false, liked: [] }),
  setPreferences = () => {},
  onOpen = () => {},
  onClose = () => {},
  onMinimize = () => {},
  onRestore = () => {},
}) {
  let win = null;
  const pendingLocal = new Map();
  let rendererReady = false;
  const catalog = () => [...tracks, ...(getLibrary() || [])];
  const owns = (event) => Boolean(
    win && !win.isDestroyed()
      && event.sender === win.webContents
      && (!event.senderFrame || event.senderFrame === win.webContents.mainFrame)
  );
  // Only the identity of the reader travels: a bounded adapter name and service, never a device ID
  // or anything the renderer could use to reach another window.
  const mediaContext = (context = {}) => ({
    ...(typeof context?.adapter === 'string' ? { adapter: context.adapter.slice(0, 40) } : {}),
    ...(typeof context?.service === 'string' ? { service: context.service.slice(0, 24) } : {}),
  });

  // Bottom of the screen, inside the work area: the Dock, the taskbar and the menu bar are
  // never covered, and the whole window stays visible.
  const dockToBottom = () => {
    if (!win || win.isDestroyed()) return { ok: false, error: 'La fenêtre du lecteur est indisponible.' };
    if (!screen) return { ok: false, error: 'Les écrans de ce système ne sont pas accessibles.' };
    try {
      const bounds = win.getBounds();
      const centre = { x: Math.round(bounds.x + bounds.width / 2), y: Math.round(bounds.y + bounds.height / 2) };
      const display = screen.getDisplayNearestPoint(centre) || screen.getPrimaryDisplay();
      const area = display.workArea;
      const width = Math.min(bounds.width, area.width);
      const height = Math.min(bounds.height, area.height);
      const x = Math.round(area.x + Math.max(0, (area.width - width) / 2));
      const y = Math.round(area.y + Math.max(0, area.height - height - DOCK_MARGIN));
      win.setBounds({ x, y, width, height });
      return { ok: true, bounds: win.getBounds() };
    } catch (error) {
      return { ok: false, error: error?.message || 'Le positionnement a échoué.' };
    }
  };

  const show = () => {
    if (win && !win.isDestroyed()) { win.show(); win.focus(); return win; }
    win = new BrowserWindow({
      ...WINDOW_SIZE,
      frame: false,
      // One size, for good: the card is laid out for exactly these bounds, and a transparent
      // window is not resized by macOS anyway.
      resizable: false,
      maximizable: false,
      minimizable: true,
      fullscreenable: false,
      transparent: true,
      backgroundColor: '#00000000',
      hasShadow: false,
      roundedCorners: false,
      show: false,
      title: 'Capri // Music',
      autoHideMenuBar: true,
      webPreferences: { preload, contextIsolation: true, nodeIntegration: false, sandbox: true },
    });
    rendererReady = false;
    devLog(`[music-player:close] main: fenêtre créée id=${win.id}`);
    win.removeMenu?.();
    // The autonomous Capri steps aside: the player carries her own listening animation.
    try { onOpen(); } catch (error) { console.error('[music-player] open hook failed:', error?.message || error); }
    win.once('ready-to-show', () => {
      devLog('[music-player:close] main: fenêtre prête à afficher');
      // The card belongs at the bottom of the screen: it places itself there on opening.
      dockToBottom();
      win?.show();
    });
    // Tucked into the Dock, she comes back on the desktop; brought forward, she steps aside.
    win.on('minimize', () => {
      try { onMinimize(); } catch (error) { console.error('[music-player] minimize hook failed:', error?.message || error); }
    });
    win.on('restore', () => {
      try { onRestore(); } catch (error) { console.error('[music-player] restore hook failed:', error?.message || error); }
    });
    win.on('closed', () => {
      devLog('[music-player:close] main: événement closed reçu');
      win = null;
      rendererReady = false;
      for (const requestId of pendingLocal.keys()) finishLocal(requestId, { ok: false, error: 'Le mini-lecteur s’est fermé avant la lecture.' });
      // Coming back is tied to the window really closing: losing focus never calls this.
      try { onClose(); } catch (error) { console.error('[music-player] close hook failed:', error?.message || error); }
    });
    win.on('close', (event) => {
      devLog('[music-player:close] main: événement close reçu', {
        defaultPrevented: event.defaultPrevented,
      });
    });
    // Electron 44 passes one details event here. Reading the deprecated positional
    // arguments both emitted a warning and caused renderer diagnostics to be dropped.
    if (DEV) win.webContents.on('console-message', (details) => {
      const message = details?.message;
      if (typeof message === 'string' && message.includes('[music-player:close]')) devLog(message);
    });
    win.webContents.on('did-fail-load', (_event, code, description, url) => {
      console.error('[music-player:close] main: chargement du lecteur échoué', { code, description, url });
    });
    win.webContents.once('did-finish-load', () => {
      devLog('[music-player:close] main: page du lecteur chargée');
      if (rendererReady) {
        for (const [requestId, request] of pendingLocal) dispatchLocal(requestId, request.id);
      }
    });
    win.loadURL(protocolUrl);
    return win;
  };
  const finishLocal = (requestId, result) => {
    const pending = pendingLocal.get(requestId);
    if (!pending) return false;
    clearTimeout(pending.timer);
    pendingLocal.delete(requestId);
    pending.resolve(result);
    return true;
  };
  const dispatchLocal = (requestId, id) => {
    if (!rendererReady || !win || win.isDestroyed()) {
      devLog('[music-player:local] dispatch différé', { rendererReady, open: Boolean(win && !win.isDestroyed()) });
      return false;
    }
    const pending = pendingLocal.get(requestId);
    if (!pending || pending.dispatched) return false;
    pending.dispatched = true;
    const detail = JSON.stringify({ requestId, id });
    // Audio playback is subject to Chromium's user-activation policy. Electron's
    // documented userGesture flag is applied only to this fixed event dispatch;
    // the payload contains a Main-validated catalog ID and an internally made UUID.
    devLog('[music-player:local] dispatch vers le lecteur', { id, requestId });
    win.webContents.executeJavaScript(
      `window.dispatchEvent(new CustomEvent('capri:music-local-play', { detail: ${detail} }));`,
      true,
    ).then(() => devLog('[music-player:local] événement reçu par le document', { id, requestId }))
      .catch((error) => {
        devLog('[music-player:local] exécution refusée', String(error?.message || error));
        finishLocal(requestId, { ok: false, error: `Le lecteur n’a pas pu lancer le morceau : ${String(error?.message || error).slice(0, 140)}` });
      });
    return true;
  };
  const playLocal = (rawId) => {
    const id = String(rawId || '');
    const track = catalog().find((item) => item.id === id);
    if (!track) return Promise.resolve({ ok: false, error: 'Morceau Capri introuvable.' });
    devLog('[music-player:local] requête de lecture validée', { id, title: track.title });
    show();
    const requestId = randomUUID();
    return new Promise((resolve) => {
      const timer = setTimeout(() => finishLocal(requestId, { ok: false, error: 'Le mini-lecteur n’a pas confirmé la lecture.' }), 12000);
      pendingLocal.set(requestId, { id, timer, resolve, dispatched: false });
      dispatchLocal(requestId, id);
    });
  };
  ipcMain.handle('music-player:library', (event) => {
    const owned = owns(event);
    const items = catalog();
    devLog('[music-player:catalog] demande du lecteur', { owned, count: items.length });
    return owned
      ? { ok: true, tracks: items.map(({ id, title, file, src, artist, album, artwork, mode }) => ({ id, title, file, src, artist, album, artwork, mode })) }
      : { ok: false, error: 'Accès refusé.' };
  });
  ipcMain.handle('music-player:ready', (event, result = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    if (result.ok !== true) {
      const error = String(result.error || 'La bibliothèque musicale est indisponible.').slice(0, 180);
      for (const requestId of pendingLocal.keys()) finishLocal(requestId, { ok: false, error });
      return { ok: false, error };
    }
    rendererReady = true;
    devLog('[music-player:catalog] lecteur prêt', { count: catalog().length, waiting: pendingLocal.size });
    for (const [requestId, request] of pendingLocal) dispatchLocal(requestId, request.id);
    return { ok: true };
  });
  ipcMain.handle('music-player:play-local-result', (event, result = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const requestId = String(result.requestId || '');
    const pending = pendingLocal.get(requestId);
    if (!pending || pending.id !== String(result.id || '')) return { ok: false, error: 'Demande de lecture inconnue.' };
    const title = catalog().find((track) => track.id === pending.id)?.title || 'Morceau';
    finishLocal(requestId, result.ok === true
      ? { ok: true, title }
      : { ok: false, error: String(result.error || 'La lecture du morceau a échoué.').slice(0, 200) });
    return { ok: true };
  });
  ipcMain.handle('music-player:play', (event, request) => owns(event) ? playTrack(request) : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('music-player:media', (event, action, context = {}) => owns(event) ? media({ action, ...mediaContext(context) }) : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('music-player:sessions', (event) => owns(event) ? listMedia() : { ok: false, error: 'Accès refusé.' });
  ipcMain.handle('music-player:spotify-status', (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    try { return spotify?.status?.() || { ok: true, connected: false, accountName: '', error: '' }; }
    catch (error) { return { ok: false, error: error?.message || 'Spotify est indisponible.' }; }
  });
  ipcMain.handle('music-player:spotify-connect', (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    if (!spotify?.connect) return { ok: false, error: 'Spotify est indisponible.' };
    return spotify.connect();
  });
  ipcMain.handle('music-player:spotify-disconnect', (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    try { return spotify?.disconnect?.() || { ok: true }; }
    catch (error) { return { ok: false, error: error?.message || 'La déconnexion Spotify a échoué.' }; }
  });
  ipcMain.handle('music-player:account', async (event, service) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const id = String(service || '');
    if (id !== 'spotify' && id !== 'deezer') return { ok: false, error: 'Service inconnu.' };
    try {
      const result = await openAccount(id);
      return result?.ok === true
        ? { ok: true, service: id }
        : { ok: false, error: result?.error || 'La page de connexion n’a pas pu être ouverte.' };
    } catch (error) {
      return { ok: false, error: error?.message || 'La page de connexion n’a pas pu être ouverte.' };
    }
  });
  ipcMain.handle('music-player:tab', (event, request) => owns(event) ? tabAction(request) : { ok: false, error: 'Accès refusé.' });
  // Only the music tab the card is showing can be closed, and only its HTTP(S) address on an
  // allowlisted music host travels: the renderer never names a window, a tab index or a browser
  // action of its own.
  ipcMain.handle('music-player:close-tab', async (event, request = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const url = typeof request?.url === 'string' ? request.url : '';
    if (!musicTarget(url)) return { ok: false, status: 'invalid_target', error: 'Cet onglet n’est pas un site musical connu.' };
    const browser = typeof request?.browser === 'string' ? request.browser.slice(0, 40) : '';
    const app = typeof request?.app === 'string' ? request.app.slice(0, 40) : '';
    try {
      const result = await closeMediaTab({ browser, app, url });
      if (result?.ok) return { ok: true, status: 'closed', browser: result.browser || browser, url };
      return {
        ok: false,
        status: result?.status || 'not_closed',
        error: result?.reason || result?.error || 'La fermeture de l’onglet n’a pas pu être vérifiée.',
      };
    } catch (error) {
      return { ok: false, status: 'error', error: error?.message || 'La fermeture de l’onglet a échoué.' };
    }
  });
  // Loop and favourites belong to the user, so they live in the persisted configuration
  // rather than in the player document (which is recreated with the window).
  ipcMain.handle('music-player:prefs', (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    try {
      const prefs = getPreferences() || {};
      return {
        ok: true,
        loop: prefs.loop === true,
        liked: Array.isArray(prefs.liked) ? prefs.liked.filter((key) => typeof key === 'string').slice(0, 500) : [],
      };
    } catch (error) {
      return { ok: false, error: error?.message || 'Préférences indisponibles.' };
    }
  });
  ipcMain.handle('music-player:setPref', (event, patch = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const next = {};
    if (typeof patch.loop === 'boolean') next.loop = patch.loop;
    if (Array.isArray(patch.liked)) {
      next.liked = patch.liked
        .filter((key) => typeof key === 'string' && key.length > 0 && key.length <= 200)
        .slice(0, 500);
    }
    if (!Object.keys(next).length) return { ok: false, error: 'Préférence inconnue.' };
    try {
      setPreferences(next);
      const prefs = getPreferences() || {};
      return {
        ok: true,
        loop: prefs.loop === true,
        liked: Array.isArray(prefs.liked) ? prefs.liked.filter((key) => typeof key === 'string') : [],
      };
    } catch (error) {
      return { ok: false, error: error?.message || 'La préférence n’a pas pu être enregistrée.' };
    }
  });
  ipcMain.handle('music-player:seek', (event, request = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    const position = Number(request?.position);
    if (!Number.isFinite(position) || position < 0) return { ok: false, status: 'invalid_value', error: 'Position de lecture invalide.' };
    const service = typeof request?.service === 'string' ? request.service : null;
    const adapter = typeof request?.adapter === 'string' ? request.adapter.slice(0, 40) : null;
    return media({ action: 'seek', position, service, adapter });
  });
  ipcMain.handle('music-player:repeat', (event, on, context = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    return media({ action: 'repeat', position: on === true, ...mediaContext(context) });
  });
  ipcMain.handle('music-player:minimize', (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    if (!win || win.isDestroyed()) return { ok: false, error: 'La fenêtre du lecteur est indisponible.' };
    try {
      win.minimize();
      return { ok: true };
    } catch (error) {
      return { ok: false, error: error?.message || 'Le lecteur n’a pas pu être réduit dans le Dock.' };
    }
  });
  ipcMain.handle('music-player:move', (event, request = {}) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    if (!win || win.isDestroyed()) return { ok: false, error: 'La fenêtre du lecteur est indisponible.' };
    const x = Math.round(Number(request?.x));
    const y = Math.round(Number(request?.y));
    if (!Number.isFinite(x) || !Number.isFinite(y)) return { ok: false, error: 'Position invalide.' };
    try {
      const bounds = win.getBounds();
      const area = screen
        ? (screen.getDisplayNearestPoint({ x, y }) || screen.getPrimaryDisplay())?.workArea || null
        : null;
      // A grabbed card always keeps a visible part on the screen, like any other window.
      const nextX = area ? Math.min(Math.max(area.x - bounds.width + 140, x), area.x + area.width - 140) : x;
      const nextY = area ? Math.min(Math.max(area.y, y), area.y + area.height - 48) : y;
      win.setBounds({ x: nextX, y: nextY, width: bounds.width, height: bounds.height });
      return { ok: true, bounds: win.getBounds() };
    } catch (error) {
      return { ok: false, error: error?.message || 'Le déplacement a échoué.' };
    }
  });
  ipcMain.handle('music-player:dock', (event) => {
    if (!owns(event)) return { ok: false, error: 'Accès refusé.' };
    return dockToBottom();
  });
  ipcMain.on('music-player:close-debug', (event, marker) => {
    if (win && !win.isDestroyed() && event.sender === win.webContents) {
      devLog(`[music-player:close] main: diagnostic reçu ${String(marker).slice(0, 80)}`);
    }
  });
  ipcMain.handle('music-player:close', (event) => {
    // The mini-player is frameless and its trusted preload is the only close caller.
    // Check its WebContents identity, without depending on Electron's frame wrapper identity.
    const owned = Boolean(win && !win.isDestroyed() && event.sender === win.webContents);
    devLog('[music-player:close] main: IPC reçu', {
      senderId: event.sender?.id,
      playerId: win?.id,
      senderUrl: event.senderFrame?.url,
      owned,
      destroyed: win?.isDestroyed(),
    });
    if (!owned) return { ok: false, error: 'Accès refusé.' };
    win.close();
    devLog('[music-player:close] main: win.close() appelé');
    return { ok: true };
  });
  const refreshLibrary = () => {
    if (win && !win.isDestroyed()) win.webContents.send('music-player:library-changed');
  };
  return {
    show,
    playLocal,
    refreshLibrary,
    dock: dockToBottom,
    windowSize: { ...WINDOW_SIZE },
    close: () => win?.close(),
    isOpen: () => Boolean(win && !win.isDestroyed()),
  };
}

module.exports = { createMusicPlayer, WINDOW_SIZE, DOCK_MARGIN };
