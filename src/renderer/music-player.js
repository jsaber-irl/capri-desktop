(function initializeCapriMusicPlayer() {
'use strict';

// A frameless player can be initialized again by Electron during a reload. Keep
// its lexical state scoped and install listeners only once for this document.
if (window.__capriMusicPlayerInitialized) return;
window.__capriMusicPlayerInitialized = true;

const DEFAULT_ART = '../../assets/capri/capri-face.png';
const bundledLibrary = Array.isArray(window.CapriMusicLibrary) ? window.CapriMusicLibrary : [];
const host = window.host;
const devLog = (...args) => { if (host?.isDev) console.log(...args); };

const el = (id) => document.getElementById(id);
const stage = el('stage');
const title = el('title');
const artist = el('artist');
const art = el('art');
const rail = el('progress');
const currentLabel = el('current');
const durationLabel = el('duration');
const notice = el('notice');
const audio = el('library-audio');
const sourcesPanel = el('sources');
const capriSources = el('sources-capri');
const accountsSources = el('sources-accounts');
const externalSources = el('sources-external');
const toggleButton = el('toggle');
const rewindButton = el('rewind');
const forwardButton = el('forward');
const heartButton = el('heart');
const loopButton = el('loop');
const libraryButton = el('library');
const tabButton = el('close-tab');

audio.referrerPolicy = 'no-referrer';

let library = [];
let songs = [];
let index = 0;
let playing = false;
let localPlayback = false;
let localTrackActive = false;
let activeSession = null;
let currentLocal = null;
let progressTimer = 0;
let playbackRequest = 0;
let loop = false;
let liked = new Set();
let dragging = false;
let sourcesOpen = false;
let noticeTimer = 0;
let lastSessions = [];
let spotifyStatus = { connected: false, accountName: '', error: '', loading: true };
let spotifyStatusReady = null;
// The card advances a reported position itself between two reads, so a track opened mid-song shows
// the right second immediately instead of waiting for the next poll.
let positionAnchor = { key: '', seconds: 0, at: 0, playing: false };
let progressTicker = 0;

/* ------------------------------------------------------------------ helpers */

function notify(message, ms = 3400) {
  if (!notice) return;
  notice.textContent = String(message || '');
  notice.classList.toggle('is-visible', Boolean(message));
  clearTimeout(noticeTimer);
  if (message) noticeTimer = setTimeout(() => notice.classList.remove('is-visible'), ms);
}

function time(seconds) {
  if (seconds == null || !Number.isFinite(Number(seconds))) return '--:--';
  const total = Math.max(0, Math.floor(Number(seconds)));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

function sessionIdentity(session) {
  if (!session) return '';
  return [session.adapter, session.id, session.title, session.album, session.durationMs ?? session.duration]
    .filter((value) => value != null && value !== '')
    .join(':');
}

function reportedPosition(session) {
  if (!session) return null;
  if (session.positionMs != null && Number.isFinite(Number(session.positionMs)) && Number(session.positionMs) >= 0) {
    return Number(session.positionMs) / 1000;
  }
  if (session.position != null && Number.isFinite(Number(session.position)) && Number(session.position) >= 0) {
    return Number(session.position);
  }
  return null;
}

// The position read by the adapter belongs to the instant it was read, not to the instant the card
// happened to receive it. Keeping that instant lets the clock include the delay of a cached read.
function anchorPosition(session, seconds, sampledAt = 0) {
  const now = Date.now();
  const sampled = Number(sampledAt);
  const at = Number.isFinite(sampled) && sampled > 0 && sampled <= now + 1000 && now - sampled < 30000
    ? sampled
    : now;
  positionAnchor = {
    key: sessionIdentity(session),
    seconds: Math.max(0, Number(seconds) || 0),
    at,
    playing: Boolean(session && (session.status === 'playing' || session.playing === true)),
  };
}

function setArt(source) {
  const next = source || DEFAULT_ART;
  if (art.getAttribute('src') === next) return;
  art.setAttribute('src', next);
}
art.addEventListener('error', () => {
  if (art.getAttribute('src') !== DEFAULT_ART) art.setAttribute('src', DEFAULT_ART);
});

function validSource(src) {
  return typeof src === 'string' && (
    /^capri:\/\/app\/assets\/songs\/[^/]+\.mp3$/iu.test(src)
    || /^capri:\/\/music\/[a-z0-9-]{1,48}__[a-z0-9-]{1,48}$/iu.test(src)
    || /^https:\/\//iu.test(src)
  );
}

function isLocalPlayback() {
  const source = audio.currentSrc || audio.src;
  return localPlayback || Boolean(source && library.some((song) => song.src === source));
}

function durationSeconds() {
  if (currentLocal && isLocalPlayback() && Number.isFinite(audio.duration) && audio.duration > 0) return audio.duration;
  if (activeSession && activeSession.durationMs != null && Number.isFinite(Number(activeSession.durationMs)) && Number(activeSession.durationMs) > 0) {
    return Number(activeSession.durationMs) / 1000;
  }
  if (activeSession && Number.isFinite(Number(activeSession.duration)) && Number(activeSession.duration) > 0) return Number(activeSession.duration);
  return null;
}

function positionSeconds() {
  if (currentLocal && isLocalPlayback() && Number.isFinite(audio.currentTime)) return audio.currentTime;
  if (!activeSession) return null;
  const reported = reportedPosition(activeSession);
  if (reported == null) return null;
  let position = reported;
  if (positionAnchor.key === sessionIdentity(activeSession) && positionAnchor.playing) {
    position = positionAnchor.seconds + Math.max(0, (Date.now() - positionAnchor.at) / 1000);
  }
  const total = durationSeconds();
  if (Number.isFinite(total) && total > 0) position = Math.min(position, total);
  return Math.max(0, position);
}

function canSeek() {
  if (currentLocal && isLocalPlayback()) return durationSeconds() !== null;
  return Boolean(activeSession?.canSeek && durationSeconds() !== null);
}

/* ------------------------------------------------------- last session memory */

// The card remembers where the listener was, and in which service, so reopening it does not start
// from nothing. The record lives in this document's localStorage (the capri:// origin survives the
// window closing) and holds only a validated service name, a Capri catalog ID and a bounded
// position: no titles, no addresses and no paths.
const MEMORY_KEY = 'capri.music.last';
const MEMORY_VERSION = 1;
const MEMORY_WRITE_MS = 5000;
const MEMORY_MAX_POSITION = 24 * 60 * 60;

let remembered = readMemory();
let lastMemoryWrite = 0;
let serviceRestored = false;
let resumePosition = 0;
let resumeApplied = false;

function cleanServiceName(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9_-]/gu, '').slice(0, 24);
}

function cleanTrackId(value) {
  return typeof value === 'string' && /^[a-z0-9_-]{1,80}$/iu.test(value) ? value : '';
}

// Anything that is not exactly the shape written below is ignored: an older record, a hand-edited
// value or another document's key must never stop the player from opening.
function readMemory() {
  try {
    const raw = window.localStorage?.getItem(MEMORY_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw);
    if (!value || typeof value !== 'object' || value.version !== MEMORY_VERSION) return null;
    const service = cleanServiceName(value.service);
    const position = Number(value.position);
    if (!service || !Number.isFinite(position) || position < 0 || position > MEMORY_MAX_POSITION) return null;
    const at = Number(value.at);
    return {
      service,
      trackId: service === 'local' ? cleanTrackId(value.trackId) : '',
      position: Math.round(position * 10) / 10,
      at: Number.isFinite(at) ? at : 0,
    };
  } catch {
    return null;
  }
}

function writeMemory(record) {
  try {
    window.localStorage?.setItem(MEMORY_KEY, JSON.stringify({ version: MEMORY_VERSION, ...record }));
    return true;
  } catch {
    return false; // a full or disabled store never stops the player
  }
}

// What is playing right now, in the same shape — or null when there is nothing to remember.
function memorySnapshot() {
  if (currentLocal && isLocalPlayback()) {
    return { service: 'local', trackId: cleanTrackId(currentLocal.id), position: positionSeconds() };
  }
  if (activeSession) {
    return { service: cleanServiceName(activeSession.service), trackId: '', position: positionSeconds() };
  }
  return null;
}

// Written on a slow timer while a track plays, and once when it pauses: never on every
// timeupdate, and never while the player sits paused.
function saveMemory({ force = false } = {}) {
  try {
    const now = Date.now();
    if (!force && now - lastMemoryWrite < MEMORY_WRITE_MS) return false;
    if (!force && !playing) return false;
    const snapshot = memorySnapshot();
    if (!snapshot?.service) return false;
    const total = durationSeconds();
    const raw = Number(snapshot.position);
    const limit = Number.isFinite(total) && total > 0 ? Math.min(total, MEMORY_MAX_POSITION) : MEMORY_MAX_POSITION;
    const position = Math.round(Math.min(Math.max(Number.isFinite(raw) ? raw : 0, 0), limit) * 10) / 10;
    remembered = { service: snapshot.service, trackId: snapshot.trackId, position, at: now };
    lastMemoryWrite = now;
    return writeMemory(remembered);
  } catch {
    return false;
  }
}

// A position only belongs to the Capri sound it was taken from.
function rememberedPosition(song) {
  if (!remembered || remembered.service !== 'local' || !song) return 0;
  if (remembered.trackId !== cleanTrackId(song.id)) return 0;
  const position = Number(remembered.position);
  return Number.isFinite(position) && position > 3 ? position : 0;
}

function resumeLabel(song) {
  const position = rememberedPosition(song);
  return position ? `Reprendre à ${time(position)}` : '';
}

// Applied once, when the metadata of that same track is known; nothing ever plays by itself.
function applyResume() {
  if (!resumePosition || resumeApplied) return;
  resumeApplied = true;
  const planned = resumePosition;
  resumePosition = 0;
  const total = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  if (total && planned >= total - 3) return; // it was the very end of the track: start from the top
  try {
    audio.currentTime = planned;
  } catch { /* the next play simply starts from the beginning */ }
}

/* --------------------------------------------------------- favourite track */

function likeKey() {
  if (currentLocal) return `local:${currentLocal.id}`;
  if (activeSession) {
    const parts = [activeSession.service, activeSession.title, activeSession.artist].filter(Boolean).join(':');
    return parts ? parts.toLowerCase().slice(0, 200) : '';
  }
  return '';
}

async function persistPrefs(patch) {
  const result = await host?.musicPlayerSetPref?.(patch);
  if (!result?.ok) {
    notify(result?.error || 'La préférence n’a pas pu être enregistrée.');
    return false;
  }
  if (typeof result.loop === 'boolean') loop = result.loop;
  if (Array.isArray(result.liked)) liked = new Set(result.liked);
  return true;
}

// A like is Capri's own list, so it is only offered for the sounds Capri plays itself: neither
// the system applications nor the web players expose a favourite Capri could honour.
function canLike() {
  return Boolean(currentLocal) && isLocalPlayback();
}

function renderHeart() {
  const allowed = canLike();
  const key = allowed ? likeKey() : '';
  const on = Boolean(key && liked.has(key));
  heartButton.classList.toggle('is-liked', on);
  heartButton.setAttribute('aria-pressed', String(on));
  heartButton.disabled = !key;
  heartButton.title = allowed
    ? (on ? 'Retirer des sons aimés' : 'Aimer ce son')
    : 'Ce lecteur ne permet pas d’aimer le son depuis Capri';
  heartButton.setAttribute('aria-label', heartButton.title);
}

/* ----------------------------------------------------------------- progress */

function setProgress(position, total) {
  const hasTotal = Number.isFinite(total) && total > 0;
  const ratio = hasTotal && Number.isFinite(position) ? Math.min(1, Math.max(0, position / total)) : 0;
  document.documentElement.style.setProperty('--progress', `${(ratio * 100).toFixed(2)}%`);
  rail.setAttribute('aria-valuenow', String(Math.round(ratio * 100)));
  rail.setAttribute('aria-valuemax', hasTotal ? String(Math.max(1, Math.floor(total))) : '100');
  currentLabel.textContent = hasTotal ? time(position) : '--:--';
  durationLabel.textContent = hasTotal ? time(total) : '--:--';
}

function renderProgress() {
  if (dragging) return;
  const total = durationSeconds();
  const position = positionSeconds();
  setProgress(position, total);
  const seekable = canSeek();
  rail.classList.toggle('is-readonly', !seekable);
  rail.setAttribute('tabindex', seekable ? '0' : '-1');
  rail.setAttribute('aria-disabled', String(!seekable));
  // The local audio reports its duration only after its metadata arrives: the side buttons follow
  // that moment instead of staying disabled from the first render.
  if (rewindButton) rewindButton.disabled = !seekable;
  if (forwardButton) forwardButton.disabled = !seekable;
}

function ratioFromEvent(event) {
  const rect = rail.getBoundingClientRect();
  if (!rect.width) return 0;
  return Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
}

function previewRatio(ratio) {
  const total = durationSeconds();
  if (!total) return;
  setProgress(ratio * total, total);
}

async function commitSeek(ratio) {
  const total = durationSeconds();
  if (!total) {
    notify('La durée de ce son n’est pas encore connue.');
    return;
  }
  const target = Math.min(total, Math.max(0, ratio * total));
  if (currentLocal && isLocalPlayback()) {
    try {
      audio.currentTime = target;
      setProgress(target, total);
    } catch (error) {
      notify(`Déplacement impossible : ${error?.message || 'média non chargé'}`);
    }
    return;
  }
  if (!activeSession?.canSeek) {
    notify('Ce lecteur ne permet pas de déplacer la lecture depuis Capri.');
    return;
  }
  setProgress(target, total);
  const result = await host?.musicPlayerSeek?.({ position: target, service: activeSession.service, adapter: activeSession.adapter });
  if (!result?.ok) {
    notify(result?.error || 'Le déplacement a été refusé par le lecteur.');
    renderProgress();
    return;
  }
  activeSession.position = target;
  activeSession.positionMs = Math.round(target * 1000);
  activeSession.positionAt = Date.now();
  anchorPosition(activeSession, target);
  renderProgress();
  notify(`Position envoyée à ${activeSession.app || activeSession.service}.`, 1800);
}

rail.addEventListener('pointerdown', (event) => {
  if (!canSeek()) return;
  dragging = true;
  rail.classList.add('is-dragging');
  try { rail.setPointerCapture(event.pointerId); } catch { /* capture is best effort */ }
  previewRatio(ratioFromEvent(event));
});
rail.addEventListener('pointermove', (event) => {
  if (!dragging) return;
  previewRatio(ratioFromEvent(event));
});
const endDrag = async (event) => {
  if (!dragging) return;
  dragging = false;
  rail.classList.remove('is-dragging');
  await commitSeek(ratioFromEvent(event));
};
rail.addEventListener('pointerup', endDrag);
rail.addEventListener('pointercancel', () => { dragging = false; rail.classList.remove('is-dragging'); renderProgress(); });

// The two side buttons move the same playhead as the bar, ten seconds at a time, for a reader that
// is easier to aim at than a thin rail.
async function seekRelative(delta) {
  const total = durationSeconds();
  const position = positionSeconds();
  if (!Number.isFinite(total) || total <= 0) {
    notify('La durée de ce son n’est pas encore connue.');
    return;
  }
  if (position == null) {
    notify('La position de lecture n’est pas encore connue.');
    return;
  }
  const target = Math.min(total, Math.max(0, position + delta));
  if (Math.abs(target - position) < 0.2) return;
  await commitSeek(target / total);
}

rewindButton?.addEventListener('click', () => { void seekRelative(-10); });
forwardButton?.addEventListener('click', () => { void seekRelative(10); });
rail.addEventListener('keydown', async (event) => {
  if (!canSeek()) return;
  const total = durationSeconds();
  if (!total) return;
  const position = positionSeconds() || 0;
  let next = null;
  if (event.key === 'ArrowRight') next = Math.min(total, position + 5);
  else if (event.key === 'ArrowLeft') next = Math.max(0, position - 5);
  else if (event.key === 'Home') next = 0;
  else if (event.key === 'End') next = total;
  if (next === null) return;
  event.preventDefault();
  await commitSeek(next / total);
});

/* ------------------------------------------------------------------ render */

function render() {
  const hasPlayable = Boolean(currentLocal) || Boolean(activeSession);
  // A tab whose page cannot be read is displayed, but never driven: the buttons stay disabled
  // instead of sending a command the browser would refuse.
  const controllable = !activeSession || activeSession.canControl !== false;
  toggleButton.textContent = playing ? '❚❚' : '▶';
  toggleButton.setAttribute('aria-label', playing ? 'Pause' : 'Lecture');
  toggleButton.title = controllable
    ? (playing ? 'Pause' : 'Lecture')
    : (activeSession?.note || 'Ce lecteur ne peut pas être contrôlé depuis Capri');
  toggleButton.disabled = !hasPlayable || !controllable;
  el('previous').disabled = !controllable || (!hasPlayable && songs.length === 0);
  el('next').disabled = !controllable || (!hasPlayable && songs.length === 0);
  loopButton.classList.toggle('is-on', loop);
  loopButton.setAttribute('aria-pressed', String(loop));
  // Repeat is only offered where the reader really exposes it; a local track always can.
  const externalOnly = Boolean(activeSession && !isLocalPlayback());
  const repeatAllowed = !externalOnly || activeSession.canRepeat === true;
  loopButton.disabled = !repeatAllowed;
  loopButton.title = repeatAllowed
    ? 'Lecture en boucle'
    : `${activeSession.app || 'Ce lecteur'} ne permet pas la lecture en boucle depuis Capri`;
  loopButton.setAttribute('aria-label', loopButton.title);
  stage.classList.toggle('is-playing', playing);
  // Closing the tab that plays the track is offered only for a web reader, and only where the
  // system can prove the tab went away; otherwise the button explains why it stays inert.
  const webReader = Boolean(activeSession && activeSession.browser && !isLocalPlayback());
  // (the card always has this button; a minimal document may not)
  if (tabButton) {
    tabButton.hidden = !webReader;
    if (webReader) {
      tabButton.disabled = activeSession.canClose !== true;
      tabButton.title = activeSession.canClose === true
        ? `Fermer l’onglet ${activeSession.app || 'du navigateur'} qui joue cette piste`
        : (activeSession.closeCapability?.reason || 'Cet onglet ne peut pas être fermé et vérifié depuis Capri');
      tabButton.setAttribute('aria-label', tabButton.title);
    }
  }
  renderHeart();
  renderProgress();
}

function renderSession(session) {
  if (isLocalPlayback() && session) return;
  activeSession = session || null;
  if (!session) {
    playing = false;
    if (!isLocalPlayback()) { currentLocal = null; localTrackActive = false; }
    positionAnchor = { key: '', seconds: 0, at: 0, playing: false };
    const last = library.find((song) => rememberedPosition(song) > 0);
    title.textContent = 'Aucune session média active';
    // The remembered sound is only offered: playing it stays the listener's decision.
    artist.textContent = last
      ? `Dernier son : ${last.title} · ${resumeLabel(last)}`
      : 'Sons intégrés · lecteurs du système';
    setArt(DEFAULT_ART);
    setProgress(null, null);
    render();
    return;
  }
  title.textContent = session.title || 'Titre indisponible';
  const details = [session.artist, session.album, session.playlist].filter(Boolean).join(' · ');
  artist.textContent = details || session.app || 'Informations de l’artiste indisponibles';
  if (session.artwork) setArt(session.artwork);
  else setArt(DEFAULT_ART);
  playing = session.status === 'playing' || session.playing === true;
  if (session.repeat && !isLocalPlayback()) loop = session.repeat !== 'off';
  const sessionDuration = session.durationMs != null && Number.isFinite(Number(session.durationMs)) && Number(session.durationMs) > 0
    ? Number(session.durationMs) / 1000
    : session.duration;
  const sessionPosition = reportedPosition(session);
  anchorPosition(session, sessionPosition == null ? 0 : sessionPosition, session.positionAt);
  setProgress(positionSeconds(), sessionDuration);
  render();
}

/* ----------------------------------------------------------------- library */

function installLibrary(items) {
  const safeItems = Array.isArray(items) ? items.filter((song) => song
    && typeof song.id === 'string' && typeof song.title === 'string'
    && validSource(song.src)) : [];
  if (!safeItems.length) return false;
  const previousId = currentLocal?.id || '';
  const currentSource = audio.currentSrc || audio.src;
  if (currentSource && library.some((song) => song.src === currentSource)
    && !safeItems.some((song) => song.src === currentSource)) {
    playbackRequest += 1;
    audio.pause();
    audio.removeAttribute('src');
    audio.load();
    playing = false;
    localPlayback = false;
    localTrackActive = false;
    currentLocal = null;
  }
  library = safeItems;
  songs = library.map((song) => `local:${song.id}`);
  const kept = library.find((song) => song.id === previousId);
  // A track that disappeared from the catalog stops being the displayed one.
  if (!kept && !isLocalPlayback()) currentLocal = null;
  else if (kept) currentLocal = kept;
  if (kept && isLocalPlayback()) index = Math.max(0, songs.indexOf(`local:${kept.id}`));
  else index = Math.min(index, Math.max(0, songs.length - 1));
  renderSources();
  devLog(`[music-player] catalogue local chargé (${songs.length} titres)`);
  return true;
}

async function initializeLibrary() {
  devLog('[music-player] initialisation du catalogue', { bundled: bundledLibrary.length, hostAvailable: Boolean(host) });
  const catalogResult = await host?.musicPlayerLibrary?.();
  devLog('[music-player] résultat du catalogue Main', { ok: catalogResult?.ok, count: catalogResult?.tracks?.length, error: catalogResult?.error });
  if (catalogResult?.ok) installLibrary(catalogResult.tracks);
  const result = await host?.musicPlayerReady?.({ ok: library.length > 0, error: 'La bibliothèque des morceaux intégrés est indisponible.' });
  devLog('[music-player] accusé prêt', { count: library.length, ok: result?.ok });
  if (!library.length || !result?.ok) {
    artist.textContent = 'La bibliothèque des morceaux intégrés est indisponible.';
    devLog('[music-player] catalogue local indisponible');
  }
}

function localForId(id) {
  return library.find((song) => song.id === id) || null;
}

/* ------------------------------------------------------------ local playing */

async function playLocalTrack(local) {
  if (!local) return false;
  const request = ++playbackRequest;
  const pauseExternal = !isLocalPlayback() && activeSession?.playing && typeof host.musicPlayerMedia === 'function';
  const externalContext = activeSession ? { adapter: activeSession.adapter, service: activeSession.service } : {};
  localPlayback = true;
  localTrackActive = true;
  currentLocal = local;
  index = Math.max(0, songs.indexOf(`local:${local.id}`));
  activeSession = null;
  // A remembered position belongs to this track only, and is applied once its metadata arrives.
  resumePosition = rememberedPosition(local);
  resumeApplied = false;
  audio.loop = false;
  audio.src = local.src;
  audio.load();
  title.textContent = local.title;
  artist.textContent = [local.artist, local.album].filter(Boolean).join(' · ') || 'Artiste et album indisponibles dans les fichiers audio';
  setArt(local.artwork || DEFAULT_ART);
  setProgress(0, null);
  render();
  try {
    // Start synchronously in the current user-activation task. A chat request
    // arrives through an Electron userGesture dispatch, which is lost by awaiting
    // an unrelated IPC before calling HTMLMediaElement.play().
    const playback = audio.play();
    if (pauseExternal) await host.musicPlayerMedia('pause', externalContext).catch(() => {});
    await playback;
    if (request !== playbackRequest) return false;
    devLog('[music-player] lecture locale démarrée', { title: local.title, currentSrc: audio.currentSrc });
    localTrackActive = true;
    playing = true;
    render();
    return true;
  } catch (error) {
    if (request !== playbackRequest) return false;
    devLog('[music-player] échec de lecture locale', { title: local.title, src: audio.src, name: error?.name, error: error?.message });
    playing = false;
    localTrackActive = false;
    artist.textContent = `Lecture impossible : ${error.message}`;
    render();
    return false;
  }
}

function stopLocal() {
  playbackRequest += 1;
  audio.pause();
  audio.currentTime = 0;
  playing = false;
  localTrackActive = false;
  setProgress(0, audio.duration);
  render();
}

/* --------------------------------------------------------------- detection */

async function detectSessions() {
  if (!host?.musicPlayerSessions) return;
  if (!spotifyStatusReady) await loadSpotifyStatus().catch(() => {});
  const result = await host.musicPlayerSessions();
  if (!result?.ok) {
    if (!isLocalPlayback()) renderSession(null);
    renderSources([], result?.error);
    return;
  }
  const sessions = Array.isArray(result.sessions) ? result.sessions : [];
  renderSources(sessions);
  if (isLocalPlayback()) return;
  const previousId = activeSession?.id;
  // On opening, the service the listener used last comes back instead of whichever player happens
  // to be first; after that first look the usual order applies.
  const rememberedService = !serviceRestored && remembered && remembered.service !== 'local'
    ? sessions.find((session) => cleanServiceName(session.service) === remembered.service)
    : null;
  const active = sessions.find((session) => previousId && session.id === previousId)
    || rememberedService
    || sessions.find((session) => session.playing)
    || sessions[0];
  serviceRestored = true;
  if (!active) { renderSession(null); return; }
  renderSession(active);
}

function startProgressPolling() {
  clearInterval(progressTimer);
  progressTimer = setInterval(() => {
    if (document.hidden) return;
    if (playing) saveMemory();
    detectSessions().catch(() => {});
  }, 2000);
}

// Between two reads the clock still moves: the bar and the time are redrawn four times a second
// from the last reported position, never from a second-by-second guess.
function startPositionTicker() {
  clearInterval(progressTicker);
  progressTicker = setInterval(() => {
    if (document.hidden || dragging) return;
    if (!activeSession && !(currentLocal && isLocalPlayback())) return;
    renderProgress();
  }, 250);
}

/* --------------------------------------------------------- sounds panel */

function sourceRow({ label, sublabel, action, actions = [], quiet, disabled, current }) {
  const row = document.createElement('div');
  row.className = `sources__row${current ? ' is-current' : ''}`;
  const text = document.createElement('span');
  text.className = 'label';
  const strong = document.createElement('strong');
  strong.textContent = label;
  const small = document.createElement('small');
  small.textContent = sublabel || '';
  text.append(strong, small);
  row.append(text);
  const buttons = action ? [action, ...actions] : actions;
  for (const item of buttons) {
    if (!item) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = item.danger ? 'is-danger' : (quiet ? 'is-quiet' : '');
    button.textContent = item.label;
    button.disabled = Boolean(item.disabled ?? disabled);
    if (item.title) button.title = item.title;
    button.addEventListener('click', item.run);
    row.append(button);
  }
  return row;
}

// Closes the one browser tab that plays the track, through the adapter that re-reads the tab list
// before answering. A refusal is shown in Capri's own words, never as a success.
async function closeMediaTab(session) {
  if (!session?.browser) return false;
  if (session.canClose !== true) {
    notify(session.closeCapability?.reason || 'Cet onglet ne peut pas être fermé et vérifié depuis Capri.');
    return false;
  }
  const result = await host?.musicPlayerCloseTab?.({
    url: session.url, browser: session.browserName || '', app: session.app || '', service: session.service || '',
  });
  if (!result?.ok) {
    notify(result?.error || 'L’onglet n’a pas pu être fermé.');
    return false;
  }
  notify(`Onglet fermé : ${session.title || 'la piste'} s’arrête.`, 3600);
  setTimeout(() => detectSessions().catch(() => {}), 400);
  return true;
}

// The browser path: the account is connected on the service's own page, never with a password or
// a token given to Capri. The Spotify API path below is separate: it reads the account's active
// player through the Web API, with tokens kept encrypted by the main process.
async function openAccount(service) {
  const result = await host?.musicPlayerAccount?.(service.id);
  if (!result?.ok) {
    notify(result?.error || `La page de connexion ${service.label} n’a pas pu être ouverte.`);
    return;
  }
  notify(`Connecte-toi à ${service.label} dans l’onglet qui vient de s’ouvrir. Capri le détectera dès qu’une piste est lue.`, 7000);
}

async function refreshSpotifyStatus() {
  const result = await host?.musicPlayerSpotifyStatus?.();
  spotifyStatus = result?.ok
    ? {
      connected: result.connected === true,
      accountName: result.accountName || '',
      error: result.error || '',
      loading: false,
    }
    : {
      connected: false,
      accountName: '',
      error: result?.error || '',
      loading: false,
    };
}

function loadSpotifyStatus() {
  if (!spotifyStatusReady) {
    spotifyStatusReady = refreshSpotifyStatus().catch(() => {
      spotifyStatus = { connected: false, accountName: '', error: '', loading: false };
    });
  }
  return spotifyStatusReady;
}

async function connectSpotifyApi() {
  notify('Connexion à Spotify… valide l’autorisation dans ton navigateur.', 10000);
  const result = await host?.musicPlayerSpotifyConnect?.();
  if (!result?.ok) {
    notify(result?.error || 'La connexion Spotify a échoué.');
    await refreshSpotifyStatus().catch(() => {});
    renderAccounts(lastSessions);
    return;
  }
  spotifyStatus = { connected: true, accountName: result.accountName || '', error: '', loading: false };
  notify(`Spotify connecté${result.accountName ? ` : ${result.accountName}` : ''}.`, 5000);
  await detectSessions().catch(() => {});
}

async function disconnectSpotifyApi() {
  const result = await host?.musicPlayerSpotifyDisconnect?.();
  if (!result?.ok) {
    notify(result?.error || 'La déconnexion Spotify a échoué.');
    return;
  }
  spotifyStatus = { connected: false, accountName: '', error: '', loading: false };
  notify('Spotify déconnecté de Capri.', 4000);
  await detectSessions().catch(() => {});
}

function renderAccounts(sessions = []) {
  if (!accountsSources) return;
  accountsSources.replaceChildren();
  const list = Array.isArray(sessions) ? sessions : [];
  const spotifyDetected = list.some((session) => cleanServiceName(session.service) === 'spotify');
  if (spotifyStatus.loading) {
    accountsSources.append(sourceRow({
      label: 'Spotify',
      sublabel: 'Vérification de la connexion…',
      action: { label: 'Vérification…', disabled: true, run: () => {} },
    }));
  } else if (spotifyStatus.connected) {
    const base = `API connectée${spotifyStatus.accountName ? ` · ${spotifyStatus.accountName}` : ''}${spotifyDetected ? ' · lecteur actif' : ''}`;
    accountsSources.append(sourceRow({
      label: 'Spotify',
      sublabel: spotifyStatus.error ? `${base} · ${spotifyStatus.error}` : base,
      action: { label: 'Déconnecter', danger: true, run: () => { void disconnectSpotifyApi(); } },
    }));
  } else {
    accountsSources.append(sourceRow({
      label: 'Spotify',
      sublabel: spotifyStatus.error || (spotifyDetected ? 'Compte connecté : lecteur détecté par Capri' : 'Se connecter avec l’API Spotify'),
      action: { label: 'Connecter', run: () => { void connectSpotifyApi(); } },
      actions: [{ label: 'Ouvrir', quiet: true, run: () => { void openAccount({ id: 'spotify', label: 'Spotify' }); } }],
    }));
  }
  const deezerDetected = list.some((session) => cleanServiceName(session.service) === 'deezer');
  accountsSources.append(sourceRow({
    label: 'Deezer',
    sublabel: deezerDetected ? 'Compte connecté : lecteur détecté par Capri' : 'Se connecter dans le navigateur',
    action: {
      label: deezerDetected ? 'Ouvrir' : 'Se connecter',
      run: () => { void openAccount({ id: 'deezer', label: 'Deezer' }); },
    },
  }));
}

function renderSources(sessions = null, error = '') {
  if (!sourcesPanel || !capriSources || !externalSources) return;
  lastSessions = Array.isArray(sessions) ? sessions : [];
  renderAccounts(lastSessions);
  capriSources.replaceChildren();
  for (const song of library) {
    const active = currentLocal?.id === song.id && isLocalPlayback();
    // The sound the listener last stopped in offers its remembered position, unless it is the one
    // already playing.
    const resume = active && playing ? '' : resumeLabel(song);
    capriSources.append(sourceRow({
      label: song.title,
      sublabel: [song.artist, song.mode, resume].filter(Boolean).join(' · ') || 'Son Capri',
      current: active,
      action: {
        label: active ? (playing ? 'Pause' : 'Reprendre') : (resume ? 'Reprendre' : 'Lire'),
        run: () => {
          if (active) { togglePlayback(); return; }
          void playLocalTrack(song);
        },
      },
    }));
  }
  if (!library.length) {
    const empty = document.createElement('p');
    empty.className = 'sources__empty';
    empty.textContent = 'Aucun son intégré disponible.';
    capriSources.append(empty);
  }

  externalSources.replaceChildren();
  if (sessions === null) {
    const pending = document.createElement('p');
    pending.className = 'sources__empty';
    pending.textContent = 'Recherche des lecteurs du système…';
    externalSources.append(pending);
    return;
  }
  if (!sessions.length) {
    const empty = document.createElement('p');
    empty.className = 'sources__empty';
    empty.textContent = error
      ? `Lecteurs indisponibles : ${error}`
      : 'Aucun lecteur compatible détecté. Ouvre Spotify, Deezer ou Apple Music pour que Capri voie la piste en cours.';
    externalSources.append(empty);
    return;
  }
  for (const session of sessions) {
    const state = session.status === 'playing' ? 'en lecture' : session.status === 'paused' ? 'en pause' : session.status;
    // The service the listener used last is named, so the choice is not silently forgotten.
    const lastUsed = Boolean(remembered && remembered.service !== 'local' && cleanServiceName(session.service) === remembered.service);
    const webReader = session.browser === true && Boolean(session.url);
    externalSources.append(sourceRow({
      label: session.title || 'Titre indisponible',
      sublabel: [session.artist, session.app || session.service, state, lastUsed ? 'Dernier service utilisé' : '', session.note].filter(Boolean).join(' · '),
      current: activeSession?.id === session.id,
      action: {
        label: activeSession?.id === session.id ? 'Actif' : 'Choisir',
        quiet: activeSession?.id === session.id,
        run: () => {
          renderSession(session);
          setSourcesOpen(false);
        },
      },
      // A desktop application has no tab to close: the button only appears for a browser reader,
      // disabled with the adapter's own sentence when this system cannot verify the close.
      actions: webReader ? [{
        label: 'Fermer l’onglet',
        danger: true,
        disabled: session.canClose !== true,
        title: session.canClose === true
          ? `Fermer l’onglet ${session.app || 'du navigateur'} qui joue cette piste`
          : (session.closeCapability?.reason || 'Fermeture non vérifiable sur ce système'),
        run: () => { void closeMediaTab(session); },
      }] : [],
    }));
  }
}

function setSourcesOpen(open) {
  sourcesOpen = Boolean(open);
  sourcesPanel.hidden = !sourcesOpen;
  stage.classList.toggle('is-sources', sourcesOpen);
  libraryButton.setAttribute('aria-expanded', String(sourcesOpen));
  libraryButton.classList.toggle('is-busy', sourcesOpen);
  if (sourcesOpen) {
    renderSources(null);
    detectSessions().catch(() => {});
  }
}

/* ---------------------------------------------------------------- controls */

async function togglePlayback() {
  if (currentLocal && isLocalPlayback()) {
    localPlayback = true;
    if (audio.paused) {
      try { await audio.play(); } catch (error) { notify(`Lecture impossible : ${error.message}`); }
    } else audio.pause();
    return;
  }
  if (currentLocal && !activeSession) {
    await playLocalTrack(currentLocal);
    return;
  }
  if (!activeSession && library.length) {
    setSourcesOpen(true);
    notify('Choisis un son intégré, ou lance la lecture dans Deezer, Spotify ou Apple Music.', 3600);
    return;
  }
  if (!activeSession) return;
  const action = playing ? 'pause' : 'play';
  const mediaContext = { adapter: activeSession.adapter, service: activeSession.service };
  const result = await host?.musicPlayerMedia?.(action, mediaContext);
  if (!result?.ok) {
    notify(result?.error || 'Aucun lecteur actif ne peut exécuter cette commande.');
    return;
  }
  // A successful command flips the button at once; the next session poll confirms it.
  const next = result.status === 'playing' ? true
    : result.status === 'paused' ? false
      : action === 'play';
  const position = positionSeconds();
  playing = next;
  activeSession.playing = next;
  activeSession.status = next ? 'playing' : 'paused';
  if (position != null) {
    activeSession.position = position;
    activeSession.positionMs = Math.round(position * 1000);
    activeSession.positionAt = Date.now();
    anchorPosition(activeSession, position);
  }
  render();
  setTimeout(() => detectSessions().catch(() => {}), 350);
}

async function stepLocal(direction) {
  if (!songs.length) return false;
  localPlayback = true;
  index = (index + direction + songs.length) % songs.length;
  const local = localForId(songs[index].replace(/^local:/, ''));
  if (local) { await playLocalTrack(local); return true; }
  return false;
}

toggleButton.addEventListener('click', togglePlayback);
tabButton?.addEventListener('click', () => { void closeMediaTab(activeSession); });

el('previous').addEventListener('click', async () => {
  if (isLocalPlayback() || (currentLocal && !activeSession)) {
    if (audio.currentTime > 3) { audio.currentTime = 0; return; }
    await stepLocal(-1);
    return;
  }
  const result = await host.musicPlayerMedia('previous', activeSession ? { adapter: activeSession.adapter, service: activeSession.service } : {});
  if (!result?.ok) notify(result?.error || 'Aucun lecteur actif ne peut passer au titre précédent.');
  setTimeout(() => detectSessions().catch(() => {}), 350);
});

el('next').addEventListener('click', async () => {
  if (isLocalPlayback() || (currentLocal && !activeSession)) {
    await stepLocal(1);
    return;
  }
  const result = await host.musicPlayerMedia('next', activeSession ? { adapter: activeSession.adapter, service: activeSession.service } : {});
  if (!result?.ok) notify(result?.error || 'Aucun lecteur actif ne peut passer au titre suivant.');
  setTimeout(() => detectSessions().catch(() => {}), 350);
});

loopButton.addEventListener('click', async () => {
  const next = !loop;
  if (activeSession && !isLocalPlayback() && !currentLocal) {
    if (!activeSession.canRepeat) {
      notify(`${activeSession.app || 'Ce lecteur'} ne permet pas de régler la lecture en boucle depuis Capri.`);
      return;
    }
    const result = await host?.musicPlayerRepeat?.(next, { adapter: activeSession.adapter, service: activeSession.service });
    if (!result?.ok) {
      notify(result?.error || 'La lecture en boucle a été refusée par le lecteur.');
      return;
    }
  }
  if (!(await persistPrefs({ loop: next }))) return;
  render();
  notify(next ? 'Lecture en boucle activée.' : 'Lecture en boucle désactivée.', 1800);
});

heartButton.addEventListener('click', async () => {
  const key = likeKey();
  if (!key) return;
  const next = new Set(liked);
  if (next.has(key)) next.delete(key);
  else next.add(key);
  const before = new Set(liked);
  liked = next;
  renderHeart();
  if (!(await persistPrefs({ liked: [...next] }))) {
    liked = before;
    renderHeart();
    return;
  }
  renderHeart();
  notify(liked.has(key) ? 'Son ajouté à tes sons aimés.' : 'Son retiré de tes sons aimés.', 2000);
});

libraryButton.addEventListener('click', () => setSourcesOpen(!sourcesOpen));
el('sources-close').addEventListener('click', () => setSourcesOpen(false));
el('sources-refresh').addEventListener('click', () => { renderSources(null); detectSessions().catch(() => {}); });

el('minimize').addEventListener('click', async () => {
  const result = await host?.musicPlayerMinimize?.();
  if (!result?.ok) notify(result?.error || 'Le lecteur n’a pas pu être réduit dans le Dock.');
});

/* --------------------------------------------------------------- window move */

// The transparent window has no title bar of its own: grabbing the card's background moves it,
// the controls themselves staying clickable.
const card = el('card');
const GRABBED = 'button, .rail, .player__progress, .player__controls, .player__window';
let moveSession = null;

card?.addEventListener('pointerdown', (event) => {
  if (event?.button || event.target?.closest?.(GRABBED)) return;
  event?.preventDefault?.();
  moveSession = {
    x: Number(event?.screenX) || 0,
    y: Number(event?.screenY) || 0,
    left: window.screenX,
    top: window.screenY,
  };
  try { card.setPointerCapture?.(event.pointerId); } catch { /* capture is best effort */ }
  stage.classList.add('is-moving');
});
card?.addEventListener('pointermove', (event) => {
  if (!moveSession) return;
  const request = host?.musicPlayerMove?.({
    x: moveSession.left + ((Number(event?.screenX) || 0) - moveSession.x),
    y: moveSession.top + ((Number(event?.screenY) || 0) - moveSession.y),
  });
  request?.catch?.(() => {});
});
const endMove = () => {
  if (!moveSession) return;
  moveSession = null;
  stage.classList.remove('is-moving');
};
card?.addEventListener('pointerup', endMove);
card?.addEventListener('pointercancel', endMove);

/* ------------------------------------------------------------ audio events */

audio.addEventListener('loadedmetadata', () => {
  if (!isLocalPlayback()) return;
  applyResume();
  setProgress(audio.currentTime, audio.duration);
  renderProgress();
});
audio.addEventListener('timeupdate', () => {
  if (!isLocalPlayback() || dragging) return;
  setProgress(audio.currentTime, audio.duration);
  saveMemory(); // throttled: a second-by-second write would churn the record for nothing
});
audio.addEventListener('durationchange', () => {
  if (!isLocalPlayback()) return;
  renderProgress();
});
audio.addEventListener('play', () => {
  if (!isLocalPlayback()) return;
  localPlayback = true;
  playing = true;
  localTrackActive = true;
  render();
});
audio.addEventListener('pause', () => {
  if (!isLocalPlayback()) return;
  playing = false;
  saveMemory({ force: true }); // the position the listener stopped on
  render();
});
audio.addEventListener('ended', async () => {
  if (!isLocalPlayback()) return;
  if (loop) {
    try {
      audio.currentTime = 0;
      await audio.play();
    } catch (error) {
      notify(`Lecture impossible : ${error.message}`);
    }
    return;
  }
  playing = false;
  // A finished track starts from the top the next time: the remembered position is dropped.
  if (remembered?.service === 'local') {
    remembered = { ...remembered, position: 0 };
    writeMemory(remembered);
  }
  render();
  if (songs.length > 1) await stepLocal(1);
});
audio.addEventListener('error', () => {
  if (!isLocalPlayback()) return;
  playing = false;
  localTrackActive = false;
  const mediaError = audio.error;
  artist.textContent = mediaError
    ? `Fichier audio illisible (code ${mediaError.code}).`
    : 'Le fichier audio n’a pas pu être lu.';
  notify(artist.textContent);
  render();
});

/* ------------------------------------------------------- main → renderer */

window.addEventListener('capri:music-local-play', async (event) => {
  const { id, requestId } = event.detail || {};
  const local = library.find((song) => song.id === id);
  devLog('[music-player] demande locale reçue', { id, requestId, found: Boolean(local), source: local?.src });
  if (!local) {
    await host.musicPlayerLocalResult?.({ id, requestId, ok: false, error: 'Morceau Capri introuvable.' });
    return;
  }
  const ok = await playLocalTrack(local);
  await host?.musicPlayerLocalResult?.({ id, requestId, ok, error: ok ? '' : 'Le navigateur n’a pas pu démarrer la lecture audio.' });
});

let closeRequested = false;
async function closePlayer(event) {
  devLog('[music-player:close] renderer: événement reçu', event.type, {
    target: event.target?.id || event.target?.className || event.target?.tagName,
    defaultPrevented: event.defaultPrevented,
  });
  event.preventDefault();
  event.stopPropagation();
  if (closeRequested) return;
  closeRequested = true;
  try {
    const result = await host.musicPlayerClose();
    devLog('[music-player:close] renderer: résultat', result);
    if (!result?.ok) {
      closeRequested = false;
      console.error('Unable to close music player:', result?.error || 'IPC request failed');
    }
  } catch (error) {
    closeRequested = false;
    console.error('[music-player:close] renderer: exception', error);
  }
}
el('close').addEventListener('click', closePlayer);

document.addEventListener('visibilitychange', () => {
  if (!document.hidden) detectSessions().catch(() => {});
});
window.addEventListener('pagehide', () => {
  saveMemory({ force: true });
  clearInterval(progressTimer);
  clearInterval(progressTicker);
});

/* ------------------------------------------------------------------ startup */

render();
if (host?.musicPlayerLibrary) {
  installLibrary(bundledLibrary);
}
host?.onMusicLibraryChanged?.(() => initializeLibrary().catch((error) => devLog('[music-player] actualisation catalogue échouée', error)));
const storedPrefs = host?.musicPlayerPrefs?.();
storedPrefs?.then?.((prefs) => {
  if (prefs?.ok) {
    loop = prefs.loop === true;
    liked = new Set(Array.isArray(prefs.liked) ? prefs.liked : []);
    render();
  }
})?.catch?.(() => {});
initializeLibrary().catch((error) => {
  devLog('[music-player] initialisation de la bibliothèque échouée', error);
  host?.musicPlayerReady?.({ ok: false, error: 'La bibliothèque des morceaux intégrés n’a pas pu être chargée.' });
});
loadSpotifyStatus().then(() => renderAccounts(lastSessions)).catch(() => {});
detectSessions().catch((error) => console.error('Unable to detect music sessions:', error));
startProgressPolling();
startPositionTicker();
})();
