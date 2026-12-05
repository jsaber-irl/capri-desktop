'use strict';

// Spotify Web API, for the account the listener connects in Capri's music card.
//
// Authorization uses the Authorization Code flow with PKCE: a desktop application cannot keep a
// client secret, and Spotify's PKCE flow does not need one. The Client ID below is public. Never
// put a Client Secret in this file or in the app: it would be readable by anyone with the app.
//
// The redirect URI must be registered exactly in the Spotify developer dashboard. Spotify refuses
// `localhost`; only a loopback IP literal such as 127.0.0.1 is allowed over plain HTTP.

const http = require('node:http');
const crypto = require('node:crypto');

const DEFAULT_CLIENT_ID = 'a95c5e10c0e5473eb8ec9ed686a10fb5';
const DEFAULT_REDIRECT_URI = 'http://127.0.0.1:47824/spotify/callback';
const DEFAULT_SCOPES = 'user-read-playback-state user-modify-playback-state user-read-private';

const AUTHORIZE_URL = 'https://accounts.spotify.com/authorize';
const TOKEN_URL = 'https://accounts.spotify.com/api/token';
const API_URL = 'https://api.spotify.com/v1';

const CONNECT_TIMEOUT_MS = 5 * 60 * 1000;
const PLAYER_CACHE_MS = 1500;
const REQUEST_TIMEOUT_MS = 10000;
const MAX_SEEK_SECONDS = 24 * 60 * 60;

function base64url(value) {
  return Buffer.from(value).toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function createPkce() {
  const verifier = base64url(crypto.randomBytes(64)); // 86 characters, inside Spotify's 43..128
  const challenge = base64url(crypto.createHash('sha256').update(verifier).digest());
  return { verifier, challenge };
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[character]));
}

function page(title, message) {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8">`
    + `<meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title>`
    + '<style>body{font-family:system-ui,-apple-system,sans-serif;background:#0d0b14;color:#f4eefb;'
    + 'display:grid;place-items:center;min-height:100vh;margin:0}main{max-width:540px;padding:32px;'
    + 'text-align:center}h1{font-size:22px;margin:0 0 12px}p{line-height:1.55;color:#c9c0d8;margin:0}</style>'
    + `</head><body><main><h1>${title}</h1><p>${message}</p></main></body></html>`;
}

function apiErrorMessage(result) {
  const body = result?.body;
  const message = typeof body?.error === 'string'
    ? (body.error_description || body.error)
    : body?.error?.message;
  if (message) return String(message).slice(0, 300);
  if (result?.status === 403) {
    return 'Spotify a refusé l’accès : ajoute ce compte dans User Management de l’application développeur, et vérifie que le compte est Premium.';
  }
  if (result?.status === 404) return 'Aucun appareil Spotify actif. Ouvre Spotify et lance une piste, puis réessaie.';
  if (result?.status === 429) return 'Spotify limite les requêtes, ou le quota de développement est atteint. Réessaie dans un instant.';
  if (result?.status === 401) return 'La session Spotify a expiré. Reconnecte ton compte.';
  return result?.error || `Spotify a répondu ${result?.status || 'sans réponse'}.`;
}

// A player state from GET /me/player becomes the same shape every media adapter gives Capri.
// `positionAt` is when Spotify's progress was read: the card can then advance that position while
// it plays instead of showing a value up to two seconds old.
function normalizePlayer(state, positionAt = Date.now()) {
  const item = state && typeof state === 'object' ? state.item : null;
  if (!item || typeof item !== 'object') return null;
  const episode = item.type === 'episode';
  const artists = Array.isArray(item.artists)
    ? item.artists.map((artist) => artist && artist.name).filter(Boolean)
    : [];
  const device = state.device && typeof state.device === 'object' ? state.device : null;
  const durationMs = Number.isFinite(Number(item.duration_ms))
    ? Math.max(0, Math.round(Number(item.duration_ms)))
    : null;
  let positionMs = Number.isFinite(Number(state.progress_ms))
    ? Math.max(0, Math.round(Number(state.progress_ms)))
    : null;
  if (positionMs !== null && durationMs !== null && durationMs > 0) positionMs = Math.min(positionMs, durationMs);
  const duration = durationMs == null ? null : durationMs / 1000;
  const position = positionMs == null ? null : positionMs / 1000;
  const playing = state.is_playing === true;
  const restricted = device?.is_restricted === true;
  const volume = Number.isFinite(Number(device?.volume_percent)) ? Number(device.volume_percent) : null;
  return {
    id: 'spotify-web',
    service: 'spotify',
    app: 'Spotify (API)',
    mode: 'native',
    status: playing ? 'playing' : 'paused',
    playing,
    title: item.name || null,
    artist: episode ? (item.show?.name || 'Podcast') : (artists.join(', ') || null),
    album: episode ? (item.show?.name || null) : (item.album?.name || null),
    artwork: episode ? (item.images?.[0]?.url || null) : (item.album?.images?.[0]?.url || null),
    duration,
    position,
    durationMs,
    positionMs,
    positionAt,
    volume,
    canSeek: true,
    canRepeat: true,
    canVolume: device?.supports_volume === true,
    canControl: !restricted,
    repeat: ['off', 'track', 'context'].includes(state.repeat_state) ? state.repeat_state : null,
    shuffle: state.shuffle_state === true,
    note: restricted
      ? 'Appareil Spotify restreint : les commandes Web API sont refusées.'
      : (device?.name ? `Appareil : ${device.name}` : null),
  };
}

function createSpotifyApi({
  clientId = '',
  redirectUri = DEFAULT_REDIRECT_URI,
  scopes = DEFAULT_SCOPES,
  fetchImpl = globalThis.fetch,
  shell = null,
  config = null,
  updateConfig = () => {},
  flush = null,
  seal = (value) => value,
  open = (value) => value,
  now = Date.now,
  httpModule = http,
  cryptoModule = crypto,
} = {}) {
  let pendingConnect = null;
  let cancelPending = null;
  let refreshPromise = null;
  let lastError = '';
  let playerCache = { at: 0, value: null };

  const settings = () => {
    try { return config?.load?.() || {}; } catch { return {}; }
  };
  const client = () => String(clientId || settings().spotifyClientId || DEFAULT_CLIENT_ID).trim();

  function readTokens() {
    const sealed = settings().spotifyTokens;
    if (!sealed || typeof sealed !== 'string') return null;
    try {
      const raw = open(sealed);
      if (!raw) return null;
      const tokens = JSON.parse(raw);
      return tokens && typeof tokens.access_token === 'string' ? tokens : null;
    } catch {
      return null;
    }
  }

  function writeTokens(tokens) {
    updateConfig({ spotifyTokens: seal(JSON.stringify(tokens)) });
    persist();
  }

  function clearTokens() {
    updateConfig({ spotifyTokens: '', spotifyAccountName: '' });
    playerCache = { at: 0, value: null };
    persist();
  }

  // The config writes on a short debounce; a token must survive an immediate quit.
  function persist() {
    try { flush?.(); } catch { /* the config keeps the pending write and retries it */ }
  }

  function status() {
    const tokens = readTokens();
    return {
      ok: true,
      connected: Boolean(tokens?.access_token),
      accountName: String(settings().spotifyAccountName || ''),
      error: lastError,
    };
  }

  async function apiFetch(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    timer?.unref?.();
    try {
      const response = await fetchImpl(url, { ...options, signal: controller.signal });
      const text = await response.text();
      let body = null;
      if (text) {
        try { body = JSON.parse(text); } catch { body = text; }
      }
      return { ok: response.ok, status: response.status, body, headers: response.headers };
    } catch (error) {
      return {
        ok: false,
        status: 0,
        error: error?.name === 'AbortError'
          ? 'Spotify n’a pas répondu à temps.'
          : (error?.message || 'Réseau indisponible.'),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async function refresh(stored) {
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      if (!stored?.refresh_token) {
        clearTokens();
        return { ok: false, status: 'reconnect', error: 'La session Spotify a expiré. Reconnecte ton compte.' };
      }
      const body = new URLSearchParams({
        grant_type: 'refresh_token',
        refresh_token: stored.refresh_token,
        client_id: client(),
      });
      const result = await apiFetch(TOKEN_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!result.ok || !result.body?.access_token) {
        if (result.status === 400 || result.status === 401) {
          clearTokens();
          return { ok: false, status: 'reconnect', error: 'La session Spotify a expiré. Reconnecte ton compte.' };
        }
        return { ok: false, status: 'error', error: apiErrorMessage(result) };
      }
      const tokens = {
        ...stored,
        access_token: result.body.access_token,
        refresh_token: result.body.refresh_token || stored.refresh_token,
        expires_at: now() + Number(result.body.expires_in || 3600) * 1000,
        scope: result.body.scope || stored.scope,
        token_type: result.body.token_type || stored.token_type || 'Bearer',
      };
      try {
        writeTokens(tokens);
      } catch (error) {
        return {
          ok: false,
          status: 'storage',
          error: `Le stockage chiffré du système est indisponible : ${error?.message || error}`,
        };
      }
      lastError = '';
      playerCache = { at: 0, value: null };
      return { ok: true, value: tokens.access_token };
    })().finally(() => { refreshPromise = null; });
    return refreshPromise;
  }

  async function accessToken() {
    const stored = readTokens();
    if (!stored) return { ok: false, status: 'disconnected', error: 'Spotify n’est pas connecté.' };
    if (stored.expires_at && Number(stored.expires_at) - 60000 > now()) {
      return { ok: true, value: stored.access_token };
    }
    return refresh(stored);
  }

  async function authorizedFetch(path, options = {}) {
    let token = await accessToken();
    if (!token.ok) return token;
    const call = (value) => apiFetch(`${API_URL}${path}`, {
      ...options,
      headers: { ...(options.headers || {}), authorization: `Bearer ${value}` },
    });
    let result = await call(token.value);
    if (result.status === 401) {
      const rolled = await refresh(readTokens());
      if (!rolled.ok) return rolled;
      result = await call(rolled.value);
    }
    return result;
  }

  async function fetchPlayer() {
    const result = await authorizedFetch('/me/player');
    if (!result.ok) {
      const error = apiErrorMessage(result);
      lastError = error;
      if (result.status === 401) {
        clearTokens();
        return { ok: false, status: 'reconnect', error };
      }
      return { ok: false, status: result.status === 404 ? 'no_device' : 'error', error };
    }
    lastError = '';
    if (result.status === 204 || !result.body) return { ok: true, raw: null };
    return { ok: true, raw: normalizePlayer(result.body, now()) };
  }

  async function playerState({ force = false } = {}) {
    if (!force && now() - playerCache.at < PLAYER_CACHE_MS) return playerCache.value;
    const value = await fetchPlayer();
    playerCache = { at: now(), value };
    return value;
  }

  async function list() {
    const result = await playerState();
    return result.ok && result.raw ? [result.raw] : [];
  }

  async function control(session, action, value) {
    const verb = String(action || '').toLowerCase();
    if (session?.canControl === false) {
      return { ok: false, status: 'restricted', error: 'Cet appareil Spotify est restreint : les commandes Web API sont refusées.' };
    }
    const state = await playerState({ force: true });
    if (!state.ok) return state;
    if (verb === 'toggle') {
      return control(session, state.raw?.playing ? 'pause' : 'play', value);
    }
    let method = 'PUT';
    let path = null;
    if (verb === 'play') path = '/me/player/play';
    else if (verb === 'pause') path = '/me/player/pause';
    else if (verb === 'next' || verb === 'previous') {
      method = 'POST';
      path = `/me/player/${verb}`;
    } else if (verb === 'seek') {
      const seconds = Number(value);
      if (!Number.isFinite(seconds) || seconds < 0 || seconds > MAX_SEEK_SECONDS) {
        return { ok: false, status: 'invalid_value', error: 'Position Spotify invalide.' };
      }
      path = `/me/player/seek?position_ms=${Math.round(seconds * 1000)}`;
    } else if (verb === 'repeat') {
      path = `/me/player/repeat?state=${value ? 'track' : 'off'}`;
    } else if (verb === 'volume' || verb === 'volup' || verb === 'voldown') {
      let level = Number(value);
      if (verb === 'volup' || verb === 'voldown') {
        level = Number(state.raw?.volume);
        if (!Number.isFinite(level)) {
          return { ok: false, status: 'unsupported', error: 'Le volume Spotify est indisponible sur cet appareil.' };
        }
        level += verb === 'volup' ? 5 : -5;
      }
      if (!Number.isFinite(level) || level < 0 || level > 100) {
        return { ok: false, status: 'invalid_value', error: 'Le volume doit être compris entre 0 et 100.' };
      }
      path = `/me/player/volume?volume_percent=${Math.round(level)}`;
    } else {
      return { ok: false, status: 'unsupported', error: `Action Spotify inconnue : ${verb}` };
    }
    const result = await authorizedFetch(path, { method });
    if (!result.ok) {
      const error = apiErrorMessage(result);
      lastError = error;
      return { ok: false, status: result.status === 404 ? 'no_device' : 'error', error };
    }
    lastError = '';
    playerCache = { at: 0, value: null };
    return {
      ok: true,
      status: verb === 'play' ? 'playing'
        : verb === 'pause' ? 'paused'
          : verb === 'seek' ? 'sought'
            : verb === 'repeat' ? 'repeat'
              : 'controlled',
      action: verb,
      ...(verb === 'seek' ? { position: Number(value) } : {}),
      ...(verb === 'repeat' ? { repeat: value === true } : {}),
    };
  }

  async function command({ action = 'status', position = null, volume = null, repeat = null } = {}) {
    const verb = String(action || '').toLowerCase();
    if (verb === 'status' || verb === 'current') {
      const result = await playerState({ force: true });
      return result.ok
        ? { ok: true, status: result.raw?.status || 'stopped', session: result.raw }
        : result;
    }
    return control(null, verb, verb === 'seek' ? position : verb === 'repeat' ? repeat : volume);
  }

  function connect() {
    if (pendingConnect) return pendingConnect;
    let redirect;
    try {
      redirect = new URL(redirectUri);
    } catch {
      return Promise.resolve({ ok: false, status: 'config', error: 'L’adresse de retour Spotify est invalide.' });
    }
    const host = redirect.hostname === '[::1]' ? '::1' : redirect.hostname;
    if (host !== '127.0.0.1' && host !== '::1') {
      return Promise.resolve({ ok: false, status: 'config', error: 'Spotify exige une adresse de bouclage 127.0.0.1 pour le retour.' });
    }
    const port = Number(redirect.port || (redirect.protocol === 'https:' ? 443 : 80));
    if (!Number.isInteger(port) || port <= 0 || port > 65535) {
      return Promise.resolve({ ok: false, status: 'config', error: 'Le port de retour Spotify est invalide.' });
    }
    const { verifier, challenge } = createPkce();
    const state = base64url(cryptoModule.randomBytes(16));

    pendingConnect = new Promise((resolve) => {
      let settled = false;
      let server = null;
      let timer = null;

      const finish = (result) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        timer = null;
        try { server?.close(); } catch { /* already closed */ }
        server = null;
        pendingConnect = null;
        cancelPending = null;
        resolve(result);
      };
      cancelPending = () => finish({ ok: false, status: 'cancelled', error: 'Connexion Spotify annulée.' });

      const respond = (res, statusCode, title, message) => {
        try {
          res.writeHead(statusCode, {
            'content-type': 'text/html; charset=utf-8',
            'cache-control': 'no-store',
            connection: 'close',
          });
          res.end(page(title, message));
        } catch { /* the browser may already be gone */ }
      };

      server = httpModule.createServer(async (req, res) => {
        const requestUrl = new URL(req.url || '/', `http://${host}`);
        if (requestUrl.pathname !== redirect.pathname) {
          respond(res, 404, 'Capri', 'Cette adresse n’est pas la page de retour Spotify.');
          return;
        }
        if (requestUrl.searchParams.get('error')) {
          respond(res, 400, 'Connexion annulée', 'La connexion Spotify a été annulée. Tu peux fermer cet onglet et réessayer depuis Capri.');
          finish({ ok: false, status: 'cancelled', error: 'Connexion Spotify annulée.' });
          return;
        }
        if (requestUrl.searchParams.get('state') !== state) {
          // A stale or foreign callback must not cancel the real one still waiting.
          respond(res, 400, 'Connexion refusée', 'Cette réponse ne correspond pas à la connexion demandée. Reviens dans Capri et réessaie.');
          return;
        }
        const code = requestUrl.searchParams.get('code');
        if (!code) {
          respond(res, 400, 'Connexion incomplète', 'Spotify n’a pas renvoyé de code d’autorisation. Reviens dans Capri et réessaie.');
          finish({ ok: false, status: 'error', error: 'Spotify n’a pas renvoyé de code d’autorisation.' });
          return;
        }
        try {
          const body = new URLSearchParams({
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
            client_id: client(),
            code_verifier: verifier,
          });
          const tokensResult = await apiFetch(TOKEN_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body,
          });
          if (!tokensResult.ok || !tokensResult.body?.access_token) {
            respond(res, 400, 'Connexion refusée', 'Spotify n’a pas accepté l’autorisation. Reviens dans Capri pour voir le détail.');
            finish({ ok: false, status: 'error', error: apiErrorMessage(tokensResult) });
            return;
          }
          const tokens = {
            access_token: tokensResult.body.access_token,
            refresh_token: tokensResult.body.refresh_token || '',
            expires_at: now() + Number(tokensResult.body.expires_in || 3600) * 1000,
            scope: tokensResult.body.scope || scopes,
            token_type: tokensResult.body.token_type || 'Bearer',
          };
          try {
            writeTokens(tokens);
          } catch (error) {
            respond(res, 500, 'Stockage impossible', 'Capri n’a pas pu enregistrer la connexion de façon chiffrée. Reviens dans Capri pour voir le détail.');
            finish({ ok: false, status: 'storage', error: `Le stockage chiffré du système est indisponible : ${error?.message || error}` });
            return;
          }
          const profile = await apiFetch(`${API_URL}/me`, {
            headers: { authorization: `Bearer ${tokens.access_token}` },
          });
          const accountName = profile.body?.display_name || profile.body?.id || 'Spotify';
          updateConfig({ spotifyAccountName: String(accountName).slice(0, 120) });
          persist();
          lastError = '';
          playerCache = { at: 0, value: null };
          respond(res, 200, 'Spotify connecté', `Le compte ${escapeHtml(accountName)} est connecté à Capri. Tu peux fermer cet onglet.`);
          finish({ ok: true, accountName });
        } catch (error) {
          respond(res, 500, 'Connexion impossible', 'La connexion Spotify a échoué. Reviens dans Capri pour voir le détail.');
          finish({ ok: false, status: 'error', error: error?.message || 'La connexion Spotify a échoué.' });
        }
      });

      server.on('error', (error) => {
        const message = error?.code === 'EADDRINUSE'
          ? `Le port ${port} est déjà utilisé : ferme l’application qui l’occupe, puis réessaie.`
          : `Le serveur de connexion Spotify n’a pas pu démarrer : ${error?.message || error}`;
        finish({ ok: false, status: 'server_error', error: message });
      });

      server.listen(port, host, () => {
        const url = new URL(AUTHORIZE_URL);
        url.search = new URLSearchParams({
          client_id: client(),
          response_type: 'code',
          redirect_uri: redirectUri,
          scope: scopes,
          code_challenge_method: 'S256',
          code_challenge: challenge,
          state,
        }).toString();
        try {
          Promise.resolve(shell?.openExternal?.(url.toString())).catch((error) => {
            finish({ ok: false, status: 'browser_error', error: error?.message || 'Le navigateur n’a pas pu être ouvert.' });
          });
        } catch (error) {
          finish({ ok: false, status: 'browser_error', error: error?.message || 'Le navigateur n’a pas pu être ouvert.' });
        }
      });

      timer = setTimeout(() => {
        finish({ ok: false, status: 'timeout', error: 'La connexion Spotify a expiré. Réessaie depuis Capri.' });
      }, CONNECT_TIMEOUT_MS);
      timer?.unref?.();
    });
    return pendingConnect;
  }

  function disconnect() {
    if (cancelPending) cancelPending();
    clearTokens();
    lastError = '';
    return { ok: true };
  }

  return {
    name: 'spotify-web',
    status,
    connect,
    disconnect,
    list,
    control,
    command,
    // exposed for tests and diagnostics
    player: () => playerState({ force: true }),
    pkce: createPkce,
  };
}

module.exports = {
  createSpotifyApi,
  createPkce,
  normalizePlayer,
  DEFAULT_CLIENT_ID,
  DEFAULT_REDIRECT_URI,
  DEFAULT_SCOPES,
};
