'use strict';

// Central selection and dispatch for system media sessions. Adapters expose only sessions that
// the operating system reports; browser tabs are never inspected through private page APIs.
const path = require('node:path');
const cp = require('node:child_process');
const { browserKey, mediaCloseCapability } = require('./browser-tabs');

const ACTIONS = new Set(['status', 'current', 'play', 'pause', 'toggle', 'next', 'previous', 'volume', 'volup', 'voldown', 'seek', 'repeat']);
// Deezer's desktop application is an Electron build without a scripting dictionary: macOS runs
// the generic identity event (so Automation shows as granted) but has no `player state` term to
// compile. Forwarding osascript's syntax error would hide that, so it is named here.
const NO_SCRIPTING_DICTIONARY = /(-2741|-1708|Expected (end of line|expression)|syntax error|ne comprend pas)/i;
const SCRIPT = path.join(__dirname, 'media-control.ps1').replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);

function execFileAsync(execFile, file, args, options = {}) {
  return new Promise((resolve, reject) => execFile(file, args, { timeout: 6000, maxBuffer: 3 * 1024 * 1024, ...options }, (err, stdout, stderr) => {
    if (err) { err.stderr = String(stderr || ''); reject(err); }
    else resolve(String(stdout || '').trim());
  }));
}

function deezerUnreadable(error) {
  const raw = String(error?.stderr || error?.message || '').trim();
  if (!raw || NO_SCRIPTING_DICTIONARY.test(raw)) {
    return 'L’application Deezer ne fournit aucune interface de lecture à macOS (aucun dictionnaire AppleScript) : Capri ne peut pas lire la piste en cours, même avec l’autorisation Automatisation accordée.';
  }
  return `La piste Deezer n’a pas pu être lue : ${raw.slice(0, 160)}`;
}

function serviceName(value) {
  const s = String(value || '').toLowerCase();
  if (/spotify/.test(s)) return 'spotify';
  if (/deezer/.test(s)) return 'deezer';
  if (/youtube music|music\.youtube\.com|youtube-music|^youtube$/.test(s)) return 'youtube';
  if (/soundcloud/.test(s)) return 'soundcloud';
  if (/tidal/.test(s)) return 'tidal';
  // Apple Music's macOS application is named "Music"; the service tag is "apple" so the
  // renderer and the capability checks can tell it apart from a browser session.
  if (/^apple$|apple ?music|\bitunes\b|^music$|\.music\.|music-native/.test(s)) return 'apple';
  return 'unknown';
}

function optionalText(value) {
  const text = String(value ?? '').trim();
  return text || null;
}

function optionalNumber(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : null;
}

// A track's own numbers, decided once and purely: a position past the end is a stale page, an
// artwork that is not an image address is no artwork, and an unreadable time is nothing at all.
const MAX_MEDIA_SECONDS = 24 * 60 * 60;

function mediaSeconds(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > MAX_MEDIA_SECONDS) return null;
  return number;
}

function mediaMilliseconds(value) {
  if (value == null || value === '') return null;
  const number = Number(value);
  if (!Number.isFinite(number) || number < 0 || number > MAX_MEDIA_SECONDS * 1000) return null;
  return number;
}

// https and data URLs, plus `file:` for a desktop reader whose artwork is a local file (MPRIS
// points at the file on this PC). A web reader's probe is stricter than this, in browser-media.
function imageSource(value) {
  const artwork = optionalText(value);
  return artwork && /^(https?:\/\/|file:|data:image\/)/i.test(artwork) ? artwork : null;
}

// The parse step the player and the tests share, so every adapter — native, MPRIS or a browser
// tab — reaches the card with the same fields and the same guarantees.
function parseSessionMetadata(raw = {}) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const duration = mediaSeconds(source.duration);
  const reported = mediaSeconds(source.position);
  const position = reported == null
    ? null
    : (duration != null && duration > 0 ? Math.min(reported, duration) : reported);
  const album = optionalText(source.album);
  const playlist = optionalText(source.playlist) || optionalText(source.collection) || album;
  return {
    title: optionalText(source.title),
    artist: optionalText(source.artist),
    album,
    playlist,
    collection: optionalText(source.collection) || playlist,
    artwork: imageSource(source.artwork || source.artUrl),
    artworkSize: String(source.artworkSize || '').trim().slice(0, 20) || '',
    duration,
    position,
    durationMs: mediaMilliseconds(source.durationMs),
    positionMs: mediaMilliseconds(source.positionMs),
    // When the adapter read the position (ms since epoch), so a cached reader still advances it.
    positionAt: optionalNumber(source.positionAt),
    readerKind: ['tab', 'element', 'native'].includes(String(source.readerKind || ''))
      ? String(source.readerKind)
      : null,
  };
}

function normalizeSession(raw, adapter, platform = process.platform) {
  const service = raw.service || serviceName(`${raw.id || ''} ${raw.app || ''} ${raw.url || ''}`);
  const app = String(raw.app || raw.id || adapter);
  const key = browserKey(app) || browserKey(raw.id);
  const mode = raw.mode || (key ? 'web' : 'native');
  const state = String(raw.status || (raw.playing === true ? 'playing' : '')).toLowerCase();
  // A web session can only be closed when the browser is named precisely enough for the media
  // adapter to find (and re-read) that tab: an unreadable session carries the refusal sentence.
  const capability = mode === 'web'
    ? mediaCloseCapability(platform, key || app)
    : { available: false, reason: null, browser: null, mechanism: null };
  const metadata = parseSessionMetadata(raw);
  return {
    id: String(raw.id || ''), adapter, service, app, mode,
    title: metadata.title,
    artist: metadata.artist,
    album: metadata.album,
    playlist: metadata.playlist,
    collection: metadata.collection,
    url: optionalText(raw.url),
    artwork: metadata.artwork,
    artworkSize: metadata.artworkSize,
    readerKind: metadata.readerKind || (mode === 'web' ? 'tab' : 'native'),
    duration: metadata.duration,
    position: metadata.position,
    durationMs: metadata.durationMs,
    positionMs: metadata.positionMs,
    positionAt: metadata.positionAt,
    browser: mode === 'web', browserName: key,
    canNavigate: /^https?:\/\//i.test(String(raw.url || '')),
    canClose: mode === 'web' && Boolean(raw.url) && capability.available,
    closeMechanism: capability.mechanism || null,
    closeCapability: capability,
    // Only the controls the adapter really implements are advertised, so the player never
    // pretends to move a progress bar or repeat a track that the app cannot do.
    canSeek: raw.canSeek === true,
    canRepeat: raw.canRepeat === true,
    // A tab whose page cannot be read is shown, but never pretended to be controllable.
    canControl: raw.canControl !== false,
    note: optionalText(raw.note),
    repeat: ['off', 'track', 'context'].includes(String(raw.repeat || '')) ? String(raw.repeat) : null,
    shuffle: raw.shuffle === true,
    playing: state === 'playing', status: ['playing', 'paused', 'stopped'].includes(state) ? state : 'stopped',
    volume: optionalNumber(raw.volume), canVolume: raw.canVolume === true,
  };
}

function createMusicController({ platform = process.platform, adapters = createPlatformAdapters(platform), now = Date.now } = {}) {
  const lastPlaying = new Map();
  let lastStatus = [];

  async function list() {
    const results = await Promise.all(adapters.map(async (adapter) => {
      try { return (await adapter.list()).map((row) => normalizeSession(row, adapter.name, platform)); }
      catch (error) { return { adapter: adapter.name, error: error.message }; }
    }));
    const sessions = results.flat().filter((s) => s && s.id && !s.error);
    for (const session of sessions) if (session.playing) lastPlaying.set(`${session.adapter}:${session.id}`, now());
    // The Web API is the account the listener explicitly connected: when it has an active track,
    // it is the authoritative Spotify session, and the system's duplicate is hidden.
    const spotifyWeb = sessions.find((s) => s.adapter === 'spotify-web');
    const visible = spotifyWeb
      ? sessions.filter((s) => s.service !== 'spotify' || s.adapter === 'spotify-web')
      : sessions;
    lastStatus = visible;
    return { ok: true, platform, sessions: visible.map((s) => ({ ...s })), errors: results.flat().filter((s) => s?.error) };
  }

  async function command({ action = 'status', service = null, adapter = null, volume = null, position = null } = {}) {
    action = String(action).toLowerCase();
    service = service ? serviceName(service) : null;
    adapter = adapter ? String(adapter).slice(0, 40) : null;
    if (!ACTIONS.has(action)) return { ok: false, status: 'unsupported', error: `Action musicale inconnue : ${action}` };
    if (action === 'volume' && (!Number.isFinite(Number(volume)) || Number(volume) < 0 || Number(volume) > 100)) {
      return { ok: false, status: 'invalid_value', error: 'Le volume doit être compris entre 0 et 100.' };
    }
    const seekTarget = action === 'seek' ? Number(position) : null;
    if (action === 'seek' && (!Number.isFinite(seekTarget) || seekTarget < 0)) {
      return { ok: false, status: 'invalid_value', error: 'La position de lecture est invalide.' };
    }
    const repeatOn = action === 'repeat' ? Boolean(position) : null;

    const snapshot = await list();
    let candidates = snapshot.sessions;
    if (service) candidates = candidates.filter((s) => s.service === service);
    if (adapter) candidates = candidates.filter((s) => s.adapter === adapter);
    if (!candidates.length) {
      const unclassifiedWeb = service ? snapshot.sessions.filter((s) => s.mode === 'web' && s.service === 'unknown') : [];
      if (unclassifiedWeb.length) return { ok: false, status: 'service_unknown', service, sessions: unclassifiedWeb,
        error: `Le lecteur du navigateur est actif, mais le système ne révèle pas si l’onglet lit ${service === 'spotify' ? 'Spotify' : service === 'deezer' ? 'Deezer' : 'Apple Music'}. Capri ne peut pas le cibler sûrement.` };
      const reason = snapshot.errors.length ? 'unavailable' : 'not_found';
      return { ok: false, status: reason, service, sessions: [], errors: snapshot.errors,
        error: reason === 'unavailable' ? snapshot.errors.map((e) => e.error).join('; ') : `Aucun lecteur${service ? ` ${service}` : ''} compatible n’est actif.` };
    }

    let target;
    const playing = candidates.filter((s) => s.playing);
    if (playing.length === 1) target = playing[0];
    else if (playing.length > 1) return { ok: false, status: 'ambiguous', sessions: playing };
    else {
      candidates.sort((a, b) => (lastPlaying.get(`${b.adapter}:${b.id}`) || 0) - (lastPlaying.get(`${a.adapter}:${a.id}`) || 0));
      if (candidates.length > 1 && (lastPlaying.get(`${candidates[0].adapter}:${candidates[0].id}`) || 0) === (lastPlaying.get(`${candidates[1].adapter}:${candidates[1].id}`) || 0)) {
        return { ok: false, status: 'ambiguous', sessions: candidates };
      }
      target = candidates[0];
    }
    if (action === 'status' || action === 'current') return { ok: true, status: target.status, session: target };
    if (action === 'toggle') action = target.playing ? 'pause' : 'play';
    if (['volume', 'volup', 'voldown'].includes(action) && !target.canVolume) return { ok: false, status: 'unsupported', session: target, error: `Le réglage du volume n’est pas disponible via ${target.app}.` };
    if (action === 'seek' && !target.canSeek) return { ok: false, status: 'unsupported', session: target, error: `${target.app} ne permet pas de déplacer la lecture depuis Capri.` };
    if (action === 'repeat' && !target.canRepeat) return { ok: false, status: 'unsupported', session: target, error: `${target.app} ne permet pas de régler la lecture en boucle depuis Capri.` };
    const reader = adapters.find((item) => item.name === target.adapter);
    try {
      const value = action === 'volume' ? Number(volume) : action === 'seek' ? seekTarget : action === 'repeat' ? repeatOn : undefined;
      const result = await reader.control(target, action, value);
      if (result?.ok === false) return { ...result, session: target };
      if (action === 'play') target.playing = true;
      if (action === 'pause') target.playing = false;
      if (action === 'seek') target.position = seekTarget;
      return {
        ok: true,
        status: action === 'play' ? 'playing' : action === 'pause' ? 'paused' : action === 'seek' ? 'sought' : action === 'repeat' ? 'repeat' : 'controlled',
        action, session: target,
        ...(action === 'seek' ? { position: seekTarget } : {}),
        ...(action === 'repeat' ? { repeat: repeatOn } : {}),
      };
    } catch (error) {
      const permission = /(-1743|not authorized|not permitted|permission|access denied)/i.test(`${error.message} ${error.stderr || ''}`);
      const appName = target.app || (target.service === 'deezer' ? 'Deezer' : target.service === 'apple' ? 'Music' : 'Spotify');
      return { ok: false, status: permission ? 'permission_required' : 'error', session: target, error: permission ? `macOS doit autoriser Capri à contrôler ${appName} dans Réglages Système > Confidentialité et sécurité > Automatisation.` : error.message };
    }
  }

  return { list, command, getLastStatus: () => lastStatus.map((s) => ({ ...s })) };
}

function createPlatformAdapters(platform, { execFile = cp.execFile } = {}) {
  if (platform === 'win32') {
    const invoke = async (action, target = '', volume = '') => {
      const args = ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Action', action];
      if (target) args.push('-Target', target);
      if (volume !== '') args.push('-Value', String(volume));
      const output = await execFileAsync(execFile, 'powershell.exe', args, { windowsHide: true });
      const result = JSON.parse(output || '{}');
      if (!result.ok) throw new Error(result.error || 'Le contrôle multimédia Windows a échoué.');
      return result;
    };
    return [{
      name: 'windows-media',
      list: async () => (await invoke('list')).sessions || [],
      // Windows' GSMTC shell helper has no seek or repeat setters: those buttons stay
      // disabled there instead of issuing a command that would do nothing.
      control: (s, a, v) => invoke(a, s.id, v),
    }];
  }

  if (platform === 'darwin') {
    const spotify = {
      name: 'spotify-macos',
      async list() {
        try { await execFileAsync(execFile, 'pgrep', ['-x', 'Spotify']); }
        catch (error) {
          if (error.code === 1) return [];
          throw new Error(`Impossible de vérifier si Spotify est ouvert : ${error.message}`);
        }
        const script = 'tell application "Spotify" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track) & "¦" & (sound volume as text) & "¦" & (duration of current track) & "¦" & (player position as text)';
        let metadata;
        try {
          metadata = await execFileAsync(execFile, 'osascript', ['-e', script]);
          if (!metadata) throw new Error('Spotify metadata unavailable');
        } catch {
          const fallback = 'tell application "Spotify" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track) & "¦" & (sound volume as text)';
          metadata = await execFileAsync(execFile, 'osascript', ['-e', fallback]);
        }
        const [state, title, artist, album, volume, duration, position] = metadata.split('¦');
        if (!/^(playing|paused)$/i.test(state)) return [];
        // Artwork is a separate read-only query; a dictionary that does not expose it
        // simply leaves the player's default art in place.
        let artwork = null;
        try {
          artwork = optionalText(await execFileAsync(execFile, 'osascript', ['-e', 'tell application "Spotify" to get artwork url of current track']));
        } catch { artwork = null; }
        const durationMs = optionalNumber(duration);
        const positionSeconds = optionalNumber(position);
        return [{
          id: 'spotify-native', service: 'spotify', app: 'Spotify', mode: 'native', status: state,
          title, artist, album, artwork, volume: optionalNumber(volume),
          duration: durationMs === null ? null : durationMs / 1000,
          position: positionSeconds,
          durationMs,
          positionMs: positionSeconds === null ? null : Math.round(positionSeconds * 1000),
          positionAt: Date.now(),
          canVolume: true, canSeek: true, canRepeat: true,
        }];
      },
      async control(_session, action, value) {
        const verbs = { play: 'play', pause: 'pause', next: 'next track', previous: 'previous track', volume: `set sound volume to ${Math.round(value)}` };
        if (action === 'toggle') action = 'playpause';
        if (action === 'seek') {
          await execFileAsync(execFile, 'osascript', ['-e', `tell application "Spotify" to set player position to ${Math.max(0, Math.round(value))}`]);
          return { ok: true };
        }
        if (action === 'repeat') {
          await execFileAsync(execFile, 'osascript', ['-e', `tell application "Spotify" to set repeating to ${value ? 'true' : 'false'}`]);
          return { ok: true };
        }
        if (action === 'volup' || action === 'voldown') {
          const current = await spotify.list();
          const amount = action === 'volup' ? 5 : -5;
          action = 'volume';
          value = Math.max(0, Math.min(100, Number(current[0]?.volume || 0) + amount));
        }
        const verb = action === 'playpause' ? 'playpause' : verbs[action];
        if (!verb) throw new Error(`Action indisponible : ${action}`);
        await execFileAsync(execFile, 'osascript', ['-e', `tell application "Spotify" to ${verb}`]);
        return { ok: true };
      },
    };
    const deezer = {
      name: 'deezer-macos',
      async list() {
        try { await execFileAsync(execFile, 'pgrep', ['-x', 'Deezer']); }
        catch (error) {
          if (error.code === 1) return [];
          throw new Error(`Impossible de vérifier si Deezer est ouvert : ${error.message}`);
        }
        const script = 'tell application "Deezer" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track) & "¦" & (playlist of current track) & "¦" & (duration of current track) & "¦" & (player position as text)';
        const fallback = 'tell application "Deezer" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track)';
        const read = (source) => execFileAsync(execFile, 'osascript', ['-e', source]);
        let metadata;
        try {
          metadata = await read(script);
        } catch (error) {
          try {
            metadata = await read(fallback);
          } catch (fallbackError) {
            throw new Error(deezerUnreadable(fallbackError || error));
          }
        }
        const [state, title, artist, album, playlist = '', duration, position] = metadata.split('¦');
        if (!/^(playing|paused)$/i.test(state)) return [];
        let artwork = null;
        try {
          artwork = optionalText(await execFileAsync(execFile, 'osascript', ['-e', 'tell application "Deezer" to get artwork url of current track']));
        } catch { artwork = null; }
        return [{
          id: 'deezer-native', service: 'deezer', app: 'Deezer', mode: 'native', status: state,
          title, artist, album, playlist, artwork,
          duration: optionalNumber(duration), position: optionalNumber(position),
          canSeek: true, canRepeat: false,
        }];
      },
      async control(_session, action, value) {
        if (action === 'seek') {
          await execFileAsync(execFile, 'osascript', ['-e', `tell application "Deezer" to set player position to ${Math.max(0, Math.round(value))}`]);
          return { ok: true };
        }
        if (action === 'repeat') throw new Error('Deezer ne permet pas de régler la lecture en boucle depuis Capri.');
        const verbs = { play: 'play', pause: 'pause', next: 'next track', previous: 'previous track' };
        if (action === 'toggle') action = 'playpause';
        const verb = action === 'playpause' ? 'playpause' : verbs[action];
        if (!verb) throw new Error(`Action indisponible : ${action}`);
        await execFileAsync(execFile, 'osascript', ['-e', `tell application "Deezer" to ${verb}`]);
        return { ok: true };
      },
    };
    const appleMusic = {
      name: 'music-macos',
      async list() {
        // Apple Music's process is "Music"; only an already running app is addressed, so
        // nothing is launched by a status check.
        try { await execFileAsync(execFile, 'pgrep', ['-x', 'Music']); }
        catch (error) {
          if (error.code === 1) return [];
          throw new Error(`Impossible de vérifier si Apple Music est ouvert : ${error.message}`);
        }
        const script = 'tell application "Music" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track) & "¦" & (duration of current track) & "¦" & (player position as text)';
        let metadata;
        try {
          metadata = await execFileAsync(execFile, 'osascript', ['-e', script]);
        } catch {
          metadata = await execFileAsync(execFile, 'osascript', ['-e', 'tell application "Music" to (player state as text) & "¦" & (name of current track) & "¦" & (artist of current track) & "¦" & (album of current track)']);
        }
        const [state, title, artist, album, seconds, position] = metadata.split('¦');
        if (!/^(playing|paused)$/i.test(state)) return [];
        const duration = optionalNumber(seconds);
        return [{
          id: 'music-native', service: 'apple', app: 'Music', mode: 'native', status: state,
          title, artist, album,
          // Music reports its duration in seconds, unlike Spotify's milliseconds.
          duration: duration === null ? null : Number(duration),
          position: optionalNumber(position),
          canSeek: true, canRepeat: true,
        }];
      },
      async control(_session, action, value) {
        if (action === 'seek') {
          await execFileAsync(execFile, 'osascript', ['-e', `tell application "Music" to set player position to ${Math.max(0, Math.round(value))}`]);
          return { ok: true };
        }
        if (action === 'repeat') {
          await execFileAsync(execFile, 'osascript', ['-e', `tell application "Music" to set song repeat to ${value ? 'one' : 'off'}`]);
          return { ok: true };
        }
        const verbs = { play: 'play', pause: 'pause', next: 'next track', previous: 'previous track' };
        if (action === 'toggle') action = 'playpause';
        const verb = action === 'playpause' ? 'playpause' : verbs[action];
        if (!verb) throw new Error(`Action indisponible : ${action}`);
        await execFileAsync(execFile, 'osascript', ['-e', `tell application "Music" to ${verb}`]);
        return { ok: true };
      },
    };
    return [spotify, deezer, appleMusic];
  }

  if (platform === 'linux') {
    const call = async (args) => execFileAsync(execFile, 'playerctl', args);
    return [{
      name: 'mpris',
      async list() {
        let names;
        try { names = (await call(['--list-all'])).split(/\r?\n/).filter(Boolean); }
        catch (error) { if (error.code === 'ENOENT') throw new Error('playerctl est requis pour lire les sessions multimédias MPRIS sous Linux.'); throw error; }
        const rows = await Promise.all(names.map(async (id) => {
          const raw = await call([`--player=${id}`, 'metadata', '--format', '{{status}}|{{xesam:title}}|{{xesam:artist}}|{{xesam:album}}|{{xesam:url}}|{{mpris:length}}|{{mpris:artUrl}}|{{mpris:trackid}}|{{volume}}|{{position}}']).catch(() => '');
          const [status, title, artist, album, url, duration, artwork, _trackId, volume, position] = raw.split('|');
          const service = serviceName(`${id} ${url}`);
          const durationValue = optionalNumber(duration);
          const positionValue = optionalNumber(position);
          const volumeValue = optionalNumber(volume);
          return {
            id, app: id.split('.')[0], service,
            mode: /browser|chrome|chromium|firefox|edge/i.test(id) ? 'web' : 'native',
            status, title, artist, album, url, playlist: '',
            duration: durationValue === null ? null : Math.round(durationValue / 1000000),
            position: positionValue === null ? null : Math.round(positionValue / 1000000),
            artwork, volume: volumeValue === null ? null : Math.round(volumeValue * 100),
            canVolume: volumeValue !== null,
            // MPRIS exposes Seek and LoopStatus; the web session check above still applies
            // because a browser tab's player may refuse both.
            canSeek: !/browser|chrome|chromium|firefox|edge/i.test(id),
            canRepeat: !/browser|chrome|chromium|firefox|edge/i.test(id),
          };
        }));
        return rows.filter((row) => row.title && /^(playing|paused)$/i.test(row.status || ''));
      },
      async control(session, action, value) {
        if (action === 'seek') {
          await call([`--player=${session.id}`, 'position', String(Math.max(0, Number(value))) ]);
          return { ok: true };
        }
        if (action === 'repeat') {
          await call([`--player=${session.id}`, 'loop', value ? 'Track' : 'None']);
          return { ok: true };
        }
        const command = { play: 'play', pause: 'pause', next: 'next', previous: 'previous', volume: 'volume', volup: 'volume', voldown: 'volume' }[action];
        if (!command) throw new Error(`Action indisponible : ${action}`);
        const relative = action === 'volup' ? '0.05+' : action === 'voldown' ? '0.05-' : null;
        await call([`--player=${session.id}`, command, ...(action === 'volume' ? [`${Number(value) / 100}`] : relative ? [relative] : [])]);
        return { ok: true };
      },
    }];
  }
  return [];
}

module.exports = {
  ACTIONS,
  createMusicController,
  createPlatformAdapters,
  normalizeSession,
  parseSessionMetadata,
  mediaSeconds,
  imageSource,
  serviceName,
};
