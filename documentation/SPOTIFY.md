# Spotify in Capri

Capri can connect one Spotify account and use the **Spotify Web API** to read the track playing on
the listener's active Spotify device and to control it. Capri does not play Spotify audio itself: it
drives the device that is already playing (the desktop app, a phone, a speaker, ...). No Spotify
password ever reaches Capri.

The account is managed from the mini-player's **Comptes** panel.

## What the integration does

- Reads the title, artist, album, artwork, duration, progress, active device and repeat/shuffle
  state of the current Spotify item.
- Controls play/pause, next/previous, seek, repeat and volume where the device supports it.
- Shows the API session in the same mini-player as the system readers. While the API session is
  active, the duplicate Spotify session reported by the operating system is hidden.
- Keeps the account connected between launches. When a stored account is found, the panel shows
  **Déconnecter** only; **Connecter** appears again only after a disconnect (or when Spotify
  invalidates the stored session and the module clears it).
- Flips the play/pause button immediately after a successful command, then reconciles with the
  session poll every two seconds. A change made directly in Spotify is therefore reflected on the
  next poll, while a command made in Capri is visible at once.
- Keeps Spotify's `duration_ms` and `progress_ms` as exact milliseconds. The progress bar uses those
  milliseconds; the `m:ss` labels use whole seconds, truncated rather than rounded up. A track of
  225.6 seconds reads `3:45`, not `3:46`.

## Requirements

- **Spotify Premium** on the account. Playback commands are refused on a free account.
- A Spotify **developer application** with the Web API enabled.
- The exact redirect URI registered in that application:
  `http://127.0.0.1:47824/spotify/callback`
  Spotify refuses `localhost`; use the literal loopback address. Do not add a trailing slash.
- The account added in the application's **User Management** while the application is in
  development mode. Development mode allows up to five users and shares a request quota.
- Port `47824` free on the computer while connecting.
- Capri running while the browser authorization completes.

## Spotify dashboard setup

1. Open the [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) and create or
   open the application.
2. In **Edit settings**, add the redirect URI above exactly.
3. Select the **Web API** usage. The Web Playback SDK, iOS, Android and Ads API are separate APIs;
   they are not required by this desktop controller.
4. Copy the **Client ID**. Capri uses it as a public identifier.
5. Do **not** put the **Client Secret** in Capri. The desktop flow uses PKCE and never needs it.
   If a secret was pasted into a chat, a ticket or a commit, rotate it in the dashboard.
6. In **User Management**, add the Spotify account that will connect.

## Connect and disconnect

1. Open Capri's mini-player and its sounds/library panel.
2. Open **Comptes** and choose **Connecter** on the Spotify row.
3. The system browser opens Spotify's authorization page. Sign in and approve the requested scopes.
4. Spotify redirects to Capri's local loopback server; the page confirms the connection and can be
   closed.
5. Start a track on any Spotify device. The session appears in the mini-player with its controls.
6. To remove the account locally, choose **Déconnecter**. To revoke the application's access at
   Spotify as well, remove it from the Spotify account's applications page.

If the stored access token expires, Capri refreshes it silently. If the refresh token is rejected,
the module clears the stored session and the **Connecter** button returns; that is the same state as
a disconnect.

## How it works

- **OAuth Authorization Code with PKCE.** A desktop application cannot keep a Client Secret, and
  Spotify's PKCE flow does not require one. A random verifier and its S256 challenge are generated
  for each connection.
- **Loopback callback.** A temporary HTTP server listens on `127.0.0.1:47824`, checks the `state`
  parameter, exchanges the code and then closes. The redirect URI must match the dashboard exactly.
- **Scopes:** `user-read-playback-state`, `user-modify-playback-state` and `user-read-private`.
- **Token storage.** The access and refresh tokens are sealed with Electron's `safeStorage` and
  stored in `config.json` as `spotifyTokens`; the display name is stored separately as
  `spotifyAccountName`. The configuration is flushed immediately after a connect or disconnect so a
  token survives an immediate quit.
- **Media adapter.** `src/main/spotify-api.js` exposes an adapter named `spotify-web`. It returns a
  session in the same shape as the system adapters, so the existing play/pause, previous/next, seek
  and repeat controls work without a second player.
- **No duplicate.** When the `spotify-web` session exists, the Spotify session reported by the OS is
  filtered out; the API is the authoritative account.
- **State loading.** The **Comptes** row loads the stored status before offering an action. It never
  flashes **Connecter** for an account that is already stored; while the status is being read it
  shows a disabled **Vérification…** action.
- **Exact time.** The API session carries `durationMs` and `positionMs` in addition to the
  human-readable seconds. The renderer prefers the millisecond fields for the bar and truncates the
  displayed whole seconds.

## Controls

| Action | Spotify Web API |
| --- | --- |
| Play / pause | `PUT /v1/me/player/play` and `PUT /v1/me/player/pause` |
| Next / previous | `POST /v1/me/player/next` and `POST /v1/me/player/previous` |
| Seek | `PUT /v1/me/player/seek?position_ms=…` |
| Repeat | `PUT /v1/me/player/repeat?state=track` or `off` |
| Volume | `PUT /v1/me/player/volume?volume_percent=…` when the device supports it |

The commands target the **active** Spotify device. If playback moves to another device, that device
becomes the one Capri controls.

## Troubleshooting

| Symptom | Likely cause | What to do |
| --- | --- | --- |
| `403` after authorization | Account not added to User Management, or no Premium | Add the account in the dashboard; use a Premium account |
| `Aucun appareil Spotify actif` / `404` | Nothing is playing on a Spotify device | Open Spotify, start a track, then retry |
| `429` | Development quota or request rate | Wait and retry; the development quota is shared by the application's users |
| Authorization page says the redirect URI is invalid | Dashboard URI differs from `http://127.0.0.1:47824/spotify/callback` | Register the exact URI, including the IP and port, with no trailing slash |
| Port already in use | Another process owns `47824` | Close it, then retry the connection |
| **Connecter** appears after a restart | No stored token could be read, or Spotify rejected the refresh token | Connect again; if it repeats, inspect the connection error in the panel |
| Account connected but no track appears | The account has no active device, or the API returned an empty player state | Start playback on a device, then use the panel's refresh |
| Button state looks stale | The command failed, or an external change is waiting for the two-second poll | Read the notification; the next poll reconciles with Spotify |

## Limits

- Spotify exposes the track duration as read-only. Capri can seek and repeat, but cannot change a
  track's `duration_ms`.
- Capri is a controller, not a Spotify player. It does not use the Web Playback SDK, so it does not
  create its own Spotify device. In-app playback through the SDK would require the `streaming` scope,
  a Premium account and an internal player; it is a separate feature.
- The iOS and Android SDKs and the Ads API target mobile applications and advertising. They are not
  used by this desktop integration.
- A restricted device may refuse Web API commands even when the account is connected; the panel
  reports the refusal.
- Development-mode applications are limited to the users listed in User Management and share a
  request quota. A production application needs Spotify's review and its own quota.

## Security

- No Client Secret, password or token is written to source files or logs.
- Tokens are sealed with the operating system's encryption through Electron `safeStorage`.
- The loopback server binds only to `127.0.0.1` and checks the OAuth `state` value.
- **Déconnecter** clears the local tokens and flushes the configuration. It does not revoke the
  authorization at Spotify; remove the application from the Spotify account if full revocation is
  required.
- If a Client Secret was exposed, rotate it in the developer dashboard. Capri does not use it.

## Files and tests

- `src/main/spotify-api.js` — PKCE flow, token storage, player state, commands.
- `src/main/music-control.js` — media adapter normalization and the `spotify-web` duplicate filter.
- `src/main/music-player.js` — mini-player IPC for Spotify status/connect/disconnect and media
  contexts.
- `src/preload.js` — renderer bridge.
- `src/renderer/music-player.js` — account panel, status loading, play/pause synchronization and
  exact duration display.
- `src/main/config.js` — `spotifyClientId`, `spotifyTokens`, `spotifyAccountName`.
- Tests: `tests/spotify.test.js`, `tests/music-control.test.js`, `tests/music-player.test.js`.
