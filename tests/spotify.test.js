'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const net = require('node:net');
const crypto = require('node:crypto');
const { createSpotifyApi, createPkce, normalizePlayer } = require('../src/main/spotify-api');

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (response) => {
      response.resume();
      response.on('end', resolve);
    }).on('error', reject);
  });
}

function sealedStore() {
  let cfg = { spotifyTokens: '', spotifyAccountName: '', spotifyClientId: 'client-test' };
  return {
    config: { load: () => cfg },
    updateConfig: (patch) => { cfg = { ...cfg, ...patch }; },
    seal: (value) => `enc:${Buffer.from(value).toString('base64')}`,
    open: (value) => (value.startsWith('enc:') ? Buffer.from(value.slice(4), 'base64').toString() : value),
    read: () => cfg,
  };
}

test('PKCE uses a valid verifier and its base64url SHA-256 challenge', () => {
  const { verifier, challenge } = createPkce();
  assert.ok(verifier.length >= 43 && verifier.length <= 128);
  assert.match(verifier, /^[A-Za-z0-9._~-]+$/);
  const expected = crypto.createHash('sha256').update(verifier).digest('base64')
    .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  assert.equal(challenge, expected);
});

test('a player state becomes a media session with duration, position and controls', () => {
  const session = normalizePlayer({
    is_playing: true,
    progress_ms: 30000,
    repeat_state: 'track',
    shuffle_state: false,
    device: { name: 'Mac', volume_percent: 42, supports_volume: true, is_restricted: false },
    item: {
      type: 'track',
      name: 'Night Drive',
      duration_ms: 200000,
      artists: [{ name: 'Capri' }],
      album: { name: 'After Dark', images: [{ url: 'https://i.scdn.co/image/cover' }] },
    },
  });
  assert.equal(session.title, 'Night Drive');
  assert.equal(session.artist, 'Capri');
  assert.equal(session.album, 'After Dark');
  assert.equal(session.duration, 200);
  assert.equal(session.position, 30);
  assert.equal(session.durationMs, 200000);
  assert.equal(session.positionMs, 30000);
  assert.equal(session.status, 'playing');
  assert.equal(session.canSeek, true);
  assert.equal(session.canRepeat, true);
  assert.equal(session.canVolume, true);
  assert.equal(session.repeat, 'track');
  assert.equal(session.note, 'Appareil : Mac');
});

test('the PKCE callback connects the account, stores sealed tokens and controls playback', async (t) => {
  const port = await freePort();
  const redirectUri = `http://127.0.0.1:${port}/spotify/callback`;
  const store = sealedStore();
  let authUrl = '';
  let flushes = 0;
  const calls = [];
  const player = {
    is_playing: true,
    progress_ms: 12000,
    repeat_state: 'off',
    device: { name: 'Mac', volume_percent: 50, supports_volume: true, is_restricted: false },
    item: {
      type: 'track',
      name: 'Track',
      duration_ms: 180000,
      artists: [{ name: 'Artist' }],
      album: { name: 'Album', images: [{ url: 'https://i.scdn.co/image/cover' }] },
    },
  };
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, method: options.method || 'GET', body: options.body ? String(options.body) : '' });
    if (target === 'https://accounts.spotify.com/api/token') {
      return new Response(JSON.stringify({
        access_token: 'access-1', refresh_token: 'refresh-1', expires_in: 3600,
        token_type: 'Bearer', scope: 'user-read-playback-state',
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (target === 'https://api.spotify.com/v1/me') {
      return new Response(JSON.stringify({ display_name: 'Test User', id: 'tester' }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (target === 'https://api.spotify.com/v1/me/player') {
      return new Response(JSON.stringify(player), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (target.includes('/me/player/')) {
      return new Response(null, { status: 204 });
    }
    return new Response(JSON.stringify({ error: { message: 'unexpected' } }), { status: 400 });
  };
  const api = createSpotifyApi({
    clientId: 'client-test',
    redirectUri,
    fetchImpl,
    shell: { openExternal: async (url) => { authUrl = url; } },
    ...store,
    flush: () => { flushes += 1; },
  });
  t.after(() => api.disconnect());

  assert.equal(api.status().connected, false);
  const connecting = api.connect();
  await new Promise((resolve, reject) => {
    const started = Date.now();
    const wait = () => {
      if (authUrl) return resolve();
      if (Date.now() - started > 3000) return reject(new Error('the authorization URL was never opened'));
      setTimeout(wait, 10);
    };
    wait();
  });

  const authorize = new URL(authUrl);
  assert.equal(`${authorize.origin}${authorize.pathname}`, 'https://accounts.spotify.com/authorize');
  assert.equal(authorize.searchParams.get('client_id'), 'client-test');
  assert.equal(authorize.searchParams.get('response_type'), 'code');
  assert.equal(authorize.searchParams.get('redirect_uri'), redirectUri);
  assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
  assert.match(authorize.searchParams.get('scope'), /user-read-playback-state/);
  assert.match(authorize.searchParams.get('scope'), /user-modify-playback-state/);

  const state = authorize.searchParams.get('state');
  await httpGet(`${redirectUri}?code=code-1&state=${state}`);
  const result = await connecting;
  assert.equal(result.ok, true);
  assert.equal(result.accountName, 'Test User');
  assert.equal(api.status().connected, true);
  assert.equal(api.status().accountName, 'Test User');
  assert.match(store.read().spotifyTokens, /^enc:/);
  const stored = JSON.parse(store.open(store.read().spotifyTokens));
  assert.equal(stored.access_token, 'access-1');
  assert.equal(stored.refresh_token, 'refresh-1');
  assert.ok(flushes >= 1, 'the sealed tokens are written to disk immediately');

  const tokenCall = calls.find((call) => call.url === 'https://accounts.spotify.com/api/token');
  assert.ok(tokenCall);
  assert.match(tokenCall.body, /grant_type=authorization_code/);
  assert.match(tokenCall.body, /code_verifier=/);
  assert.match(tokenCall.body, /redirect_uri=/);
  assert.match(tokenCall.body, /client_id=client-test/);
  assert.doesNotMatch(tokenCall.body, /client_secret/, 'a desktop app never sends a Client Secret');

  const sessions = await api.list();
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].title, 'Track');
  assert.equal(sessions[0].artist, 'Artist');
  assert.equal(sessions[0].canSeek, true);
  assert.equal(sessions[0].canRepeat, true);

  assert.equal((await api.control(sessions[0], 'seek', 42)).ok, true);
  assert.equal((await api.control(sessions[0], 'repeat', true)).ok, true);
  assert.equal((await api.control(sessions[0], 'pause')).ok, true);
  assert.ok(calls.some((call) => call.url.includes('/me/player/seek?position_ms=42000')));
  assert.ok(calls.some((call) => call.url.includes('/me/player/repeat?state=track')));
  assert.ok(calls.some((call) => call.url.endsWith('/me/player/pause') && call.method === 'PUT'));

  api.disconnect();
  assert.equal(api.status().connected, false);
  assert.equal(store.read().spotifyTokens, '');
  assert.ok(flushes >= 2, 'disconnecting persists the cleared tokens immediately');
});

test('a saved Spotify account is still connected when the app starts again', () => {
  const store = sealedStore();
  store.updateConfig({
    spotifyTokens: store.seal(JSON.stringify({
      access_token: 'access-1', refresh_token: 'refresh-1', expires_at: Date.now() + 3600000,
    })),
    spotifyAccountName: 'Tester',
  });
  const open = () => createSpotifyApi({
    clientId: 'client-test',
    config: store.config,
    updateConfig: store.updateConfig,
    seal: store.seal,
    open: store.open,
  });
  assert.equal(open().status().connected, true);
  assert.equal(open().status().accountName, 'Tester');
});

test('the setup module exposes the unsealing function the Spotify adapter uses', () => {
  const Module = require('node:module');
  const original = Module._load;
  Module._load = function patched(request, parent, isMain) {
    if (request === 'electron') {
      return { safeStorage: {
        isEncryptionAvailable: () => true,
        encryptString: (value) => Buffer.from(String(value)),
        decryptString: (buffer) => Buffer.from(buffer).toString(),
      } };
    }
    return original.call(this, request, parent, isMain);
  };
  try {
    const setup = require('../src/main/setup');
    assert.equal(typeof setup.openKey, 'function');
    assert.equal(setup.openKey(setup.sealKey('secret-token')), 'secret-token');
  } finally {
    Module._load = original;
  }
});

test('Spotify keeps exact milliseconds instead of rounding the track length', () => {
  const session = normalizePlayer({
    is_playing: false,
    progress_ms: 59600,
    item: { type: 'track', name: 'Long track', duration_ms: 225600, artists: [{ name: 'Artist' }] },
  });
  assert.equal(session.durationMs, 225600);
  assert.equal(session.positionMs, 59600);
  assert.equal(session.duration, 225.6);
  assert.equal(session.position, 59.6);
});

test('an expired access token is refreshed without a Client Secret and reused', async () => {
  const store = sealedStore();
  store.updateConfig({
    spotifyTokens: store.seal(JSON.stringify({
      access_token: 'expired', refresh_token: 'refresh-1', expires_at: 1,
    })),
  });
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    const target = String(url);
    calls.push({ url: target, body: options.body ? String(options.body) : '' });
    if (target === 'https://accounts.spotify.com/api/token') {
      return new Response(JSON.stringify({ access_token: 'access-2', expires_in: 3600 }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    if (target === 'https://api.spotify.com/v1/me/player') {
      const authorization = options.headers?.authorization;
      assert.equal(authorization, 'Bearer access-2', 'the refreshed token is used');
      return new Response(JSON.stringify({ is_playing: false, item: null }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(null, { status: 204 });
  };
  const api = createSpotifyApi({
    clientId: 'client-test',
    redirectUri: 'http://127.0.0.1:47824/spotify/callback',
    fetchImpl,
    shell: { openExternal: async () => {} },
    ...store,
  });
  assert.deepEqual(await api.list(), []);
  const refresh = calls.find((call) => call.url === 'https://accounts.spotify.com/api/token');
  assert.ok(refresh);
  assert.match(refresh.body, /grant_type=refresh_token/);
  assert.match(refresh.body, /refresh_token=refresh-1/);
  assert.match(refresh.body, /client_id=client-test/);
  assert.doesNotMatch(refresh.body, /client_secret/);
  const saved = JSON.parse(store.open(store.read().spotifyTokens));
  assert.equal(saved.access_token, 'access-2');
  assert.equal(saved.refresh_token, 'refresh-1');
});
