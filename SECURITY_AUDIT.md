# Capri update security review

This is a source-level review of Capri's GitHub update path. It is not a penetration test, operating-system installer certification, code-signing statement, or guarantee that all platform UI behavior has been exercised on physical devices.

## Trust model

- The only update source is the fixed GitHub repository `jsaber-irl/capri-desktop` over HTTPS.
- GitHub's latest-release API identifies the current stable release. The release must include `update-manifest.json` and `update-manifest.sig`.
- Capri verifies the Ed25519 signature over the exact raw manifest bytes using the public key in `src/main/update-public-key.pem`. A hash alone is not accepted as publisher authentication.
- The signed manifest pins the release tag/version, release notes and publication time, the package for each supported OS/architecture, the exact official asset URL/name, expected byte size, and SHA-512 digest.
- Capri rejects invalid versions, mismatched tags, unsupported architectures, non-HTTPS or non-GitHub asset URLs, unexpected paths, signature failures, size mismatches, interrupted downloads, and hash mismatches. A download streams to a private temporary file and is renamed into place only after verification.
- Immediately before installation, the helper validates the signed handoff and re-hashes the package. No downloaded JavaScript, shell fragment, or installer argument is evaluated. The only executed Windows file is the expected NSIS installer; on macOS, a fixed bundled shell helper invokes system tools with separately quoted paths.

The updater has three persistent modes. **Automatic** checks periodically and downloads a verified update but still waits for user confirmation to install. **Manual** performs requests only after the user asks. **Disabled** makes no updater requests. Requests are not made on unsupported platforms/architectures.

## Electron and filesystem boundaries

The bundled-song path was reviewed at source level: chat resolves requested titles against the
fixed five-track catalog, preload exposes only the selected track ID, and Main checks the trusted
overlay before asking the mini-player to play it. The mini-player's catalog fallback is available
only to its own validated WebContents. Main triggers a fixed DOM event with Electron's user-gesture
flag, containing a catalog ID and generated request token; the player accepts only catalog IDs and
reports success after the audio element's `play()` promise resolves. Audio files are local packaged
assets; the command does not fetch a track from a remote service. This source review does not
constitute runtime playback validation on each operating system.

Browser-tab music reading was reviewed at source level. `browser-media.js` only looks at running
Safari, Chrome, Edge, Brave and Vivaldi, and only keeps tabs whose address is an allowlisted music
host; every AppleScript payload (tab listing, Media Session probe, play/pause/seek) is a constant
defined in that module, and no renderer-supplied text is interpolated into it. Reading requires the
macOS Automation permission, and control additionally requires the browser's **Allow JavaScript from
Apple Events** setting; a tab that refuses the probe is surfaced read-only with the reason instead
of being driven. No page content, history or unrelated tabs are collected, and the mini-player no
longer hosts remote pages. This is a source review, not a runtime verification against a live music
tab.
The current automated renderer test uses a controlled `audio.play()` implementation to verify the
catalog-to-audio-to-IPC acknowledgement sequence, while `ffmpeg` successfully decoded every bundled
MP3 locally. Neither check confirms that a physical audio output device played sound, and no
Windows runtime test was performed in this environment.

The short-answer search path uses a fixed language-specific Wikipedia HTTPS endpoint and bounds the
query and returned extract. Main validates the calling overlay before issuing the request, and the
Renderer cannot supply a host. The user's question is sent to Wikimedia when this explicit question
feature is used. Network behavior and Wikimedia availability have not been runtime-tested here.

The update window uses a dedicated preload, `contextIsolation: true`, `nodeIntegration: false`, and a sandbox. IPC handlers verify the version window's `webContents` and main frame. The renderer can request a check, download, mode change, or installation; it cannot choose a URL, local file path, target application path, or installer command. The Main process owns those values and restricts downloads to fixed GitHub release paths.

Download data is written below Electron's user-data directory with restrictive file permissions where supported. The updater rejects symlinked update roots and version folders, bounds manifest and package sizes, removes partial downloads on failure, and does not pass release notes to HTML parsing. The release notes are displayed as text.

The macOS helper first validates ZIP entry paths and the expected `.app` structure, checks space and app replacement paths, extracts beside the installed app, and sets a quarantine attribute so Gatekeeper continues to apply. It waits for Capri to exit, keeps the old bundle as a rollback copy, and restores it if the updated app does not start far enough to confirm initialization. It does not remove quarantine, change Gatekeeper settings, alter SIP, or request elevated privileges. Installing into a protected location such as `/Applications` may fail without write permission; failure is reported and the old app is retained where rollback succeeds.

Windows installation uses the official per-user NSIS installer after the running Capri process closes. It does not request administrator elevation, change Defender, or use a shell command built from remote input. Windows SmartScreen can still warn because the installer has no Authenticode signature. An interrupted NSIS installation is not covered by a custom whole-directory rollback; use the official installer again to repair/reinstall if necessary.

## Signing key and release pipeline

The private Ed25519 key is not stored in Git or the application. GitHub Actions reads it from the repository secret `CAPRI_UPDATE_PRIVATE_KEY` only in the signing step. The release workflow is restricted to the `v2` branch, requires `v<package.json version>`, and verifies the key corresponds to the checked-in public key before it uploads the manifest. A missing or mismatched secret stops release publication. The key fingerprint is:

```text
c18863bf10787b9b7af2768951df5ad571561ba0b6ba2a09e16027ac6b57274c
```

Treat the private key as a production signing credential: keep a protected offline backup, restrict Actions secret access, never print it, and rotate it after suspected exposure. The current client embeds one public key; rotation therefore requires a planned trust-transition release or manual installation. Simply replacing the repository secret would make older clients reject future manifests.

Project signature verification does not sign the macOS app bundle or the Windows executable in the operating system's trust system. The distributions remain unsigned/not notarized unless separately signed with platform certificates. No update code disables or bypasses Gatekeeper or SmartScreen.

## Known limitations and validation

- GitHub API availability and unauthenticated rate limits can prevent a check; Capri reports failure and does not install an unverified fallback.
- Releases from before signed manifests are ineligible for automatic updating. No package.json/raw-file fallback exists.
- The updater supports macOS ARM64, macOS Intel, and Windows x64 official installations. Linux, Windows IA32, portable Windows copies, and development builds do not receive integrated installation.
- macOS app replacement and quarantine behavior depends on filesystem permissions and Gatekeeper policy. An unsigned app may require the user to approve it through macOS's normal interface.
- Windows uses NSIS's installer flow; no custom atomic rollback is implemented for a failed/interrupted NSIS transaction.
- The automated updater tests use generated signing keys, temporary files, and a simulated HTTPS transport. They validate cryptographic and state logic, not live GitHub release operations or full installer execution on every OS/architecture.

See [.project/others/UPDATES.md](.project/others/UPDATES.md) for the secret setup and release procedure.

## Desktop action guard

The single confirmed click path is now also bounded by `src/main/action-guard.js`. The guard owns
three decisions that the renderer cannot override: the profile (`locked`, `cautious`, `normal`,
`autonomous`, `unlimited`), the hourly limit on executed clicks (0, 20, 60, 200 or none), the
maximum duration of one allowed stretch (`actionMaxMinutes`, 60 minutes by default, 0 for none) and
the user's global stop. A stretch starts when Capri starts, on **Resume actions** and on any
deliberate profile change; the guard never restarts it by itself, so a forgotten session cannot run
indefinitely. One narrower limit sits beside them: `actionExclusions` names screen rectangles
(in display coordinates) where a click is refused with `excluded` before a plan is shown. The tray's
**Set an exclusion zone…** overlay draws one (drag, Escape cancels, 16 px minimum), saves it
through `actionExclusions`, and the guard applies it without a restart. `computer-control.js` calls
`authorize()` before taking a screenshot, after locating the point and before showing a proposal,
again on confirmation with that point and the plan id, and once more before the platform adapter
runs; a refusal clears the pending plan, hides the cursor and records
why. The animation loop also aborts as soon as the guard reports a stop, so a stop during cursor
movement prevents the real click rather than delaying it.

`Ctrl+Alt+X` and the tray call `stopDesktopActions()`, which asks `mover` to put back a window it is
holding, then calls `computer-control:stop` to cancel the pending plan, hide the cursor, mark the
guard stopped and send the cancellation to the control panel. While stopped, `window:grab` returns
`stopped` and `window:move` releases instead of moving. The guard stays stopped until the user
resumes it from the tray; the state is deliberately transient and is not written to `config.json`,
so a restart returns to the saved profile and to a non-stopped state.

The journal (`action-journal.json`, mode 0600, at most 500 entries, atomic rename on write) records
`at`, `kind`, `origin`, `target`, `outcome` and `reason`. Values are truncated to 120 characters
and stripped of control characters; kinds are checked against a fixed list and an unknown kind is
stored as `unknown`. Callers pass a short label such as a proposed button name, not page text,
arguments, file contents or clipboard data. A corrupt or unreadable journal is treated as empty and
never blocks a user-confirmed action, and a write failure is swallowed because the journal is
diagnostic rather than an authorization source.

The journal window can export those entries through a native save dialog. `journalExport()` copies
only the six fields above, keeps the newest 500 and adds a format, version and export date; the
file is written with mode 0600 (and chmodded in case it already existed). Only the journal window's
main frame may ask for the export, and a cancelled or untrusted request writes nothing.

Typing goes through the same gate, once typing is enabled: `hands:type` and `hands:prepare` return
`off` before calling `authorize()` when the feature is disabled, then refuse with the rule that
applies. `refusalMessage()` now reads `src/main/refusals.js`, one table of refusal sentences in French,
English and Russian, so a locked profile is not reported as a global stop and the click gate, the
typing path, window possession and the PC adapters word the same rule the same way. The refusal is recorded with the
target window name only; the text, the chat and the message never reach the journal, and
`hands:send` keeps its separate confirmation.

Reversible actions can be undone. `rememberUndo({ label, undo })` keeps at most twenty inverses in
memory for five minutes; nothing is written to disk and the inverse function is never exposed over
IPC. `undoLast()` pops the newest entry, runs it, records an `undo` entry and reports
`nothing-to-undo` or `undo-failed` otherwise. Undo deliberately skips `authorize()`, so a user can
restore an earlier state while actions are stopped or locked, and `usedLastHour()` excludes `undo`
entries so restoring does not consume the allowance. Volume was the first integrated action: `pc:do`
reads the previous level, applies the change and registers the inverse only when the change
succeeded. Window placement is the second: `arrange()` reads the rectangle through the same
PowerShell call that moves the window, closes over it in an `undo` closure, and leaves that
function out of the IPC reply. The closure checks that the window is still where Capri left it
(`moved` otherwise) before setting it back, so undoing never drags a window the user moved in the
meantime. Both are Windows paths; the macOS builds return before either runs.

Limits and gaps: the guard counts only outcomes recorded as `executed`, so a refused or failed
action does not consume the hourly allowance. It applies to confirmed desktop-control clicks and
to typing; the global stop also releases window possession and refuses a new grab, but possession
is not otherwise journaled. PC-care commands keep their existing per-operation confirmations; since
the Part A pass below they are also cancelled by the global stop and leave one `system`/`care`
journal line. Volume, window placement, brightness, microphone mute, the default audio output, the
Wi-Fi/Bluetooth radios, a window sent to another screen, minimise-all, the theme, game mode, a
startup app and an overwritten saved setup each register their own inverse; the inverse stays a
closure in Main, is never persisted or sent over IPC, and a refused action registers none. It is a local rate and stop mechanism, not a sandbox: a compromised
Main process could call the adapter directly, and it does not replace macOS Accessibility/Screen
Recording checks or the operating system's own permissions. The tests use a fake clock, a fake
window and a fake pointer adapter; the global shortcut and journal export were exercised in
Electron, but no physical click was performed.

## 2.9.4 pass: no-AI mode, the personality file and the brain registry

The provider-first picker (`src/main/brain-picker.js`) is data only: one entry per service, holding
the provider id `llm.js` keeps, a preset model, a menu tag and whether its key is free. It reads no
key, opens no socket and writes no file. `hub.js` builds the services it offers from that registry
instead of keeping a second list, and copies each service's mode into the state the window receives.
The registry cannot widen what a provider may do: the connection test stays in `useProvider` and the
key storage in `safeStorage`.

**No AI at all** (`noMind`) is enforced where the decision is made rather than by hiding a control.
Main marks no service as connected while it is set, and the overlay's chat (`src/renderer/js/chat.js`)
skips the provider status call when it opens and never calls `chatSend` for a message: the reply is
one of her own localised lines. Actions that need no model (the music, an app the user named, the
volume) still run through the same allowlisted adapters. The setting changes only by an explicit
choice in the settings window; dismissing the window leaves it untouched, and the patch that turns
it off is written only when a mind is picked again.

Her personality is `personality.md` under `userData`, written by `src/main/personality.js` with mode
0600 through a temporary file renamed into place, bounded to 8,000 characters and stripped of NUL
bytes. The safety rules are constants in that module and `compose()` appends them after the file's
text, so the file cannot replace or precede them. The composed prompt is only sent inside a normal
request to the provider the user selected; the settings window reads the editable text alone through
`hub:personalitySave` and `hub:personalityReset`, both owned by Main.

This pass is source-level plus automated tests (`tests/brain-picker.test.js`,
`tests/personality.test.js`, `tests/hub.test.js`, `tests/chat.test.js`). No Electron window was opened,
so the new mode row and the personality card were not exercised on screen; the chat path is covered
through the module's public methods with a stubbed host, not in a running renderer.

## Other changes reviewed in the current source

Local game enhancements keep game state within Capri's game service or dedicated renderer. Chess
history snapshots and SAN are produced locally; the renderer can select a historical snapshot or
flip its display without mutating the current position. Existing chess move IPC remains sender
checked. Tic-tac-toe delays only its local opponent move, 2048 win/loss detection is local, and rock paper
scissors scores each round locally against an injectable random source.
Connect Four keeps its grid in that same dedicated renderer. A column asked in chat or during a call
is accepted only from the trusted overlay, bounded to 1–7, delivered only to the open Connect Four
window, and the renderer confirms whether it applied the move, so a full column or a finished game
cannot be played by arbitrary renderer input.
The existing chess opponent can send a FEN position to the HTTPS Lichess Cloud Eval endpoint for a
suggested move; it falls back to local search if the request fails. The local game preload now
allows only bounded reaction identifiers; Main verifies the originating game window and event
allowlist before forwarding them to the overlay. The chess Main service emits its own reactions
from the validated move result. No free-form game dialogue is exposed. This is a source-level review;
the Electron UI and audio playback have not been manually exercised on all platforms.

The optional virtual-cursor feature is an OS-input surface. It is disabled by default and checks the
persisted user opt-in on every Main-process request. IPC accepts only an integer point inside the
primary display bounds; it does not accept key presses, arbitrary scripts, executable names, or
commands. The dedicated panel is the only permitted sender for screen snapshots and proposals; the
panel and the separate confirmation window can invoke only validated confirmation/refusal handlers.
The main overlay may only open the panel with a bounded target description. Explicit
chat and call requests such as “click the Save button” open the same confirmation flow. Main sends
the primary-screen screenshot to the configured vision provider, receives a bounded point and target
label, and requires user confirmation within 60 seconds. Invalid, low-confidence, mismatched,
cancelled, and expired plans do not click. Before execution, a separate transparent window animates
the bundled cursor GIF with mouse events ignored; the panel is hidden, and Main performs one left
click only after confirmation. Stop can cancel a queued plan or cursor animation; it cannot reverse
a click after the platform adapter has begun executing that atomic action. macOS gating checks
Accessibility and Screen Recording and requires a successful user-initiated System Events probe;
Windows uses fixed user32 calls through a PowerShell encoded command with validated integers; Linux
invokes the fixed `xdotool` executable and fixed click arguments. The current implementation targets
only the primary display and one click per request; it does not perform arbitrary multi-step tasks.
Both `computerControl` and `computerControlPreview` default to false. The saved
`computerControlPreview` preference controls whether the compact top-right panel remains visible;
enabling computer control opens it when this preference is on. Hiding the preview does not
disable the confirmed-action IPC capability. The compact panel displays a local primary-screen
preview. A separate lower-right notification is
created for each proposed click and exposes allow/refuse for that single expiring plan through a
dedicated preload; dismissing it refuses the action. The cursor overlay is displayed at the proposed
point before confirmation and remains click-through.
Automated tests cover intent routing, validation, confirmation, cancellation during virtual motion,
adapter dispatch with injected executors, and the confirmation sender and placement. They do not
exercise a real desktop click. Actual screen-capture rendering, pointer alignment/scaling, overlay
behavior, TCC prompts, and application interaction remain unverified on macOS, Windows, and Linux.

Whiteboard recognition submits a bounded, signature-checked PNG only after its trusted window
invokes the explicit identify action. Main converts it to a bounded JPEG and calls the configured
vision adapter; provider choice and credentials remain in Main. A remote provider may receive the
image, as disclosed in the whiteboard UI; the image provider may be selected separately from chat.
Unit tests check sender validation, image conversion, provider dispatch, and NVIDIA model routing
with stubs; no real provider request was made. A model input rejection can retry
against same-provider vision models; Pollinations uses its Gen model catalog and filters for entries
advertising image input. Pollinations vision requests use the optional encrypted API key and Gen
endpoint; its legacy text endpoint is retained for keyless text chat. On success, Main forwards only the
bounded text description to the trusted overlay chat; it does not send the image through that chat
IPC. The system-tray settings were
grouped under Settings while preserving their config keys and handlers. These checks are
not a full desktop security assessment.

New-install defaults for Capri Cursor and Discord Rich Presence are disabled. Config loading merges
saved user values over defaults, preserving existing opt-ins. Discord startup remains gated by the
saved setting. A missing optional animation cut-in now falls back to another bundled image and emits
a development diagnostic; the required main sprite still prevents startup if it cannot load.

The local file browser and editor were reviewed at source level. It is a dedicated sandboxed window
with its own preload; each IPC handler (`editor:start`, `editor:list`, `editor:read`, `editor:preview`,
`editor:mkdir`, `editor:open-external`, `editor:open`, `editor:save`, `editor:save-as`, `editor:dirty`)
verifies the editor's WebContents and main frame. The browser necessarily receives absolute paths from
the renderer; Main resolves them, requires them to exist and checks whether they are a directory or a
file. Folder creation accepts one plain name inside the folder being browsed and refuses separators,
`.`/`..`, control characters and an existing target. There is no delete, rename, move or recursive
creation. Every file opens and is written back whatever its type or size: UTF-8 text without a NUL
byte as that text, anything else one character per byte (latin1, refusing a character that is not one
byte on save), with the same checks on the open and save paths; text is detected from the bytes rather
than the extension, and a file past 4 MB is flagged in the window, not refused. Image previews have no
size cap. Opening with the system application accepts only an existing path. The feature makes no
network or AI calls. Closing with unsaved changes prompts before discarding them. Automated tests use
faked windows, dialogs and shell with real temporary files to check listing, any-extension text reads,
byte-for-byte binary round trips, large reads and saves, folder creation and name
validation, previews, external opening, sender refusal, saving, Save As and the close guard; no
interactive native file-dialog or visual Finder test was performed here.

This source review does not constitute a Windows runtime animation test or a real cross-platform
visual test. Asset path checks and automated game tests can establish repository integrity and logic,
but do not prove GPU, display-scaling, or Electron behavior on Windows/macOS/Linux hardware.

The local data-mod editor loads full details only for the selected mod and permits changes only to
allowlisted palette values and accessory geometry. Main's detail, update, history, and restore IPC handlers verify the trusted overlay sender; the
service validates updates against the existing strict schema and only opens history files whose
names match its generated timestamp/random pattern. Restores verify that the embedded mod ID matches
the selected mod and preserve the replaced data as another snapshot. History is capped at 50 files
per mod. Automated service tests exercise update, history, restore, and invalid-field rejection.
This is source-level validation: no interactive desktop test of dragging the accessory preview or
the menu's screen-edge/scroll behavior has been performed. Existing import, enable, list, and remove
handlers retain their previous IPC policy; this change does not claim a uniform sender-validation
review of every older mods handler.

Music modes use native file/folder pickers and a strict track schema. Paths selected by the user are
stored in the private local mod manifest; the renderer receives only opaque IDs. Main's
`capri://music` resolver verifies the enabled mode, track-to-path mapping, file existence, and
supported audio extension before serving a selected file. Legacy relative `.capri-mod` sources stay
confined to the home folder with symlink checks. Direct HTTPS audio URLs remain user-imported
metadata exposed to Chromium's media loader. Audio is not copied. Runtime audio decoding, HTTPS provider behavior, and file access across macOS, Windows, and Linux were not manually verified.

## Refusal vocabulary, deletion receipts and player memory

These parts were reviewed in the same source pass.

**Shared refusals.** `src/main/refusals.js` is now the only place where a refusal rule becomes a
sentence, in French, English and Russian. `action-guard.js` (`refusalMessage()`, `authorize()`),
`computer-control.js` (`gateReason()`), `mover.js` (through `moverRefusal()`, which maps its short
codes such as `nowin`, `off` and `denied`) and the `pc:do` path in `system.js` all read it, so the
click gate, the typing path, window possession and the PC adapters cannot describe the same rule
differently. `system.act()` answers an action with no adapter on this platform with
`{ ok: false, code: 'unsupported-platform', message }` instead of a bare `false`; `chat.js` renders
that message rather than a generic failure, and `system.supported()` drives the menu. A refused
window grab now carries a `message` that the overlay speaks through `onCarryRefused`. The PC-care
modules joined that table: `unkeep.js`, `devices.js`, `setups.js`, `cleanup.js` and the
settings/snippet/power paths in `system.js` answer with a named code (`permission`,
`unsupported-platform`, `busy`, `disabled`, `not-found`, `invalid`, `helper-failed`) and the shared
sentence instead of a bare `false`, and one new rule, `not-ours`, says that something is not hers to
remove. No refusal sentence, reason code or journal line carries a path, a file name or a value;
the PC-care journal target is a short label from a fixed table (cleanup, microphone, game mode…).
Limits: `windows.js` keeps its own close-tab wording, and only wording and refusal codes changed,
not the guard's authorization.

**Deletion receipts.** `privacy-tools.js` records each deletion in `purge-receipts.json` (mode 0600,
atomic rename, at most 20 receipts): an id, an ISO date, an operation (`purge-all`,
`clear-category`, `delete-entry`, `apply-retention`), a bounded scope string, per-category counts
and up to 200 relative file names. Every field is normalised on read and write: control characters
are stripped, text is cut to 120 characters, absolute paths and any entry containing `..` are
dropped, and an unknown operation discards the whole record. No stored value, page text, key or
absolute personal path can reach a receipt. The receipt is written after a purge on purpose, so it
outlives the data it describes, and a failed write never blocks the deletion the user asked for.
Export is sender-checked (the Data window's main frame only), honours a cancelled dialog, writes
`{ tool: 'capri', kind: 'deletion-receipt', exportedAt, receipts }` with mode 0600 and refuses to
overwrite an existing file. The renderer only receives the normalised objects, with paths relative
to `userData`. Checked in Electron: one structured deletion produced one receipt, the export wrote
a 0600 file that held no stored value, and a second export to the same name was refused.

**Mini-player memory.** `music-player.js` remembers the last reader and playback position in
`localStorage` under `capri.music.last` (version 1): a sanitised service name of at most 24
characters, a catalog track id matching `[a-z0-9_-]{1,80}` and only for the local catalog, a finite
position between 0 and 24 hours rounded to a tenth, and a timestamp. A record of another version or
shape, a hand-edited value or another document's key is ignored and never prevents the card from
opening; a full or disabled store makes writes fail silently. It is written at most every five
seconds while playing and once when playback pauses, never on every `timeupdate`. It autoplays
nothing, opens no window, and holds no title, address or path, so the offered resume is a
convenience over a validated local record rather than an instruction from the page.

**Spotify account removed (2.9.4).** The optional Spotify Web API account, its PKCE flow, its
sealed tokens, its loopback redirect and its `documentation/SPOTIFY.md` were removed at source
level: `spotify-api.js`, its IPC handlers, its preload bridge, its Accounts row and its tests are
gone, and `config.js` no longer keeps `spotifyClientId`, `spotifyTokens` or `spotifyAccountName`.
A stored config with those keys still loads: an unknown key is ignored, and the UI no longer reads
it. The card now reads desktop players through macOS's own Now Playing session (MediaRemote, the
state Control Center shows). The request object is read from a short JXA script; the old C
functions are refused without an entitlement since macOS 15.4, so they are not used. Only the
player's bundle identifier, title, artist, album, duration, position, rate and a tiny artwork
signature are read; the full artwork is fetched once per track and shrunk with `sips`. A command
re-reads the session first and is refused when another app took the sound, so it never lands on
the wrong player. Residual risk: MediaRemote and JXA are private, undocumented interfaces that a
future macOS may change or refuse; the adapter then lists nothing and the browser and AppleScript
readers still answer. Nothing is stored, and no account, token or password is involved.

**Lyrics (2.9.4).** The card's **Aa** button asks LRCLIB (`src/main/lyrics.js`) for the words of
the playing sound: one HTTPS request with the title, artist, album and duration, a user agent
title, an 8 s abort, and nothing written to disk. A not-found answer, a network failure and an
empty title are each reported as a message, never as an empty panel. The words are sent to the
renderer over the card's own IPC handler, which only the card's window can call.

**Restart action.** `app:restart` is a no-argument Main handler exposed through the shared preload,
which every Capri window loads from a local application document. It reads no sender data, writes
pending configuration with `config.flush()`, calls `app.relaunch()` and quits; it accepts no path,
command or environment value, adds no permission, and sends nothing off the computer. Residual risk:
any local Capri renderer can request a restart, which is an availability action rather than a data
boundary. The action was reviewed in source and exercised through the lifecycle helper; the packaged
installer was not relaunched by hand.

**Rock paper scissors.** The new game is local like the others:
`renderer/games/rock-paper-scissors.js` keeps the score and series inside its own renderer with an
injectable random source, `game.js` only renders it and narrates rounds, and `games-window.js`
opens a 540×520 window from the same allowlist. Rounds reach the overlay as the existing bounded
reaction identifiers (`round-win`, `round-loss`, `round-draw`, `user-win`, `capri-win`); there is no
new IPC channel, no remote call and no free-form dialogue. Checked in an Electron harness with the
real preload and protocol: three rounds scored correctly, the match ended at three points, a new
match cleared the score, every scoring round reached the overlay, nothing was clipped at 540×520
and the window logged no console error. The installed app was not clicked through by hand.

**Size (2.9.1).** The window's default size is now 540×570, so the emoji arena and the three buttons
fit; `tests/games-window.test.js` asserts that size and that a smaller display still clamps it. The
layout at 570 was not re-verified visually: the clipping check above was made at 540×520.

## 2.9.1 pass: Freebuff, several assistants, mission accounting

Reviewed against the 2.9.1 working tree. This pass is source-level plus automated tests; the runtime
evidence is limited to the hook scripts driven through the real bridge module and one launch of the
installed Freebuff command the way Freebuff launches it, against a running Capri. No Electron window
was opened, and no approval dialog in another application was clicked.

**Freebuff adapter.** `hooks/capri-freebuff-hook.js` reuses `hooks/capri-hook.js` and is observe-only:
no standard output, exit 0, a 2 s bail, an 8 MiB input cap, a 280-character trim per field (6000 for
the final message) and the same fixed field list, so file contents, command output and edit payloads
never reach the app. It prefixes the session with `freebuff:` and translates Freebuff's tool names to
the ones Capri already narrates (`run_terminal_command`, `process_start`, `process_write`,
`terminal_write` and `request_elevation` → `Bash`; `write_file` → `Write`; `str_replace` and
`apply_patch` → `Edit`; `read_files` → `Read`; `code_search` → `Grep`; `glob` → `Glob`;
`list_directory` → `LS`; the web, agent and question tools to their Claude names). A `PostToolUse`
carrying an error becomes `PostToolUseFailure`. Verified through the real bridge: `freebuff:s1`
sessions, `Bash`/`Read`/`Write` events with their inputs, silence on malformed payloads and on a
closed port.

**Installer.** `scripts/install-freebuff-hooks.js` writes only `PreToolUse` and `PostToolUse` into
`~/.agents/hooks.json` — the two events Freebuff Desktop runs, leaving the file's other events alone —
validates the file's shape before rewriting it, keeps other hooks, writes a timestamped backup, is
idempotent, removes only Capri's command, and refuses invalid JSON or an invalid hooks shape without
changing a byte. Its command is plain ASCII, which Freebuff requires to show it for approval. The
approval itself belongs to Freebuff: its packaged main process records a hash of the exact bytes,
sealed with `safeStorage` and authenticated with an HMAC, and the runner filters hooks through
`approvals.runnable()`, so nothing runs until the human switches it on in **Settings → Hooks**. Capri
neither reads nor writes that record. Checked on the review machine: the file held both events and no
`state.json.hook-approvals.json` existed, which is exactly why Freebuff ran nothing; launched the way
Freebuff launches it, the same command reached Capri and marked the link. The approval click was not
exercised — it is a human action in another application, by design.

**Several assistants.** `config.assistants` (`null` = the single `assistant`, as before) is validated
by `watching()`, which drops unknown ids, deduplicates and falls back to the resolved assistant. The
tray ticks several, offers each one's hooks under **Hooks…**, and reads each assistant's file status
on its own; the renderer's `Brain` accepts a session only when its prefix is in the watched set, so an
unwatched assistant still only earns a rival line. No new IPC channel, no new permission, no new
network destination.

**Mission accounting without a completion event.** Antigravity has no prompt event, and Freebuff has
neither a prompt nor an end of turn. A task now opens at the first tool when no prompt opened it — and
counts that prompt, so the local mission log and the report card are no longer empty — and a Freebuff
turn closes 20 seconds after its last completed tool: mission counted, done line, ticker cleared. The
quiet timer exists only for Freebuff (`NO_STOP`), so every assistant that has a `Stop` hook is still
ended by it. The action line keeps showing the tool that is running instead of claiming each one
done — a Read ends in a second while the turn goes on — and Freebuff never shows the counted
"thinking" ticker: silence there means the turn is ending, not a model thinking. A completion that
arrives in the minute after the turn closed (`CLOSED_GRACE_MS`) is read as that turn's tail: it
neither reopens the task nor announces a second done, which is what kept her repeating "done" after
a turn was over. Documented limit: a Freebuff turn that pauses longer than 20 seconds mid-task
counts as two. The report card also shows when only actions were recorded, which covers the day a
hook could not count prompts.

Freebuff approves each hook entry separately, keyed on event, matcher, command and timeout: a human
who switched on `PreToolUse` alone would see actions start and never finish. Capri therefore keeps a
fallback on a started tool as well — 90 seconds while no completion has ever arrived, ten minutes
once completions do, so a long build is not mistaken for a finished turn. Both cases stay inside the
same bounded session, and the timer is disarmed by the next event.

**Ticker to the assistant's window.** The floating action line is clickable: `app.js` counts it
among the overlay's interactive areas, so the click reaches the page instead of passing through, and
asks the preload's `focusAssistant` capability for the assistant and project carried by the event.
Main (`src/main/assistant-apps.js`) activates that assistant's own application — `open -a` with a
fixed name on macOS, `control.windowOp('focus', …)` by project or application name on Windows,
`wmctrl -a` on Linux — and never types, clicks, resizes or closes anything. The assistant id comes
from the ticked session, not from the page, and an unknown id returns `{ ok: false }` without
running a command. When the application cannot be brought forward, the overlay falls back to her
Files window on the project folder: Main validates that it is a directory (anything else falls back
to home), opens or navigates the existing window, and reads no file. `tests/assistant-apps.test.js`
covers the per-platform application names and the macOS activation; `tests/editor-window.test.js`
covers the fallback, both created and already-open.

**Tests.** `tests/hooks.test.js` covers the adapter through the real bridge, the installer and its
uninstaller (other hooks kept, backup, idempotence, invalid file refused), the per-application
acceptance lines, `watching()`, two assistants followed at once with an unwatched one reported as a
rival, the quiet end of a Freebuff turn with a non-empty report card, and a Codex session ended by
`Stop` alone. The Codex installer test now points every other assistant's configuration home at an
empty temporary directory, so it no longer depends on what is installed on the machine running the
tests, and a completion arriving after the turn closed no longer reopens it.
`npm test`: 862 tests, 853 passing, 9 skipped, no failure.

## Part A pass (2.9.0): voice, PC care, screen memory, skins, games, media tab and menus

Reviewed in the same source pass, against the 2.9.0 working tree. Everything below is a source-level
review plus automated tests; no Electron window was opened in this pass, so none of it is a runtime
verification unless a paragraph says otherwise.

**Voice health and interruptions.** `src/main/voice-diagnostics.js` writes
`voice-diagnostics.json` in Capri's userData with mode 0600 and an atomic rename, bounded to the
last twenty failures and a fixed set of failure codes. The file stores the last generation duration
and throughput, the last download throughput and the last twenty failures as `{ at, engine, code }`.
The report the hub shows adds the live picture: which engine is selected and whether it can speak,
the device the local Chatterbox server chose, and the byte/file count of the cache she measured. It
holds no utterance text, no API key, no provider URL and no path outside the cache folders she made;
every value is re-validated on read, and a write failure is swallowed so a diagnostic can never stop
speech. The cache walk is bounded to 4000 files, six levels and no
symlinks, which keeps start-up from freezing on a huge model folder. The live report carries the
cache folder path because it measured it, but that path is one of her own directories and it is
never written to the file. Barge-in reads the microphone input she already has: your voice 1.8× above
the listening floor for 320 ms stops synthesis and drops the pending utterance, a synthesis start
that produces no audio within `TTS_START_TIMEOUT_MS` (15 s) fails visibly and the system voice
speaks, and a `devicechange` or an ended track is reported and re-opened explicitly. Residual risk:
the barge-in threshold is a heuristic, so speaker echo or a loud room can false-trigger it, and a
quiet voice over hers may not; the timeout is a fixed value rather than one adapted per engine. No
real audio device, engine or microphone change was exercised here.

**Interruptible PC care.** `src/main/job-cancel.js` gives each long job its own token; `system.js`
owns the registry and `main.js` wires the guard's `onStop` to `cancelJobs()`. A cancelled token stays
cancelled, so a later request never inherits an older stop, and every runner asks
`shouldContinue()` before starting a step; the long jobs (`clean`, `updateAll`, `trashDuplicates`,
`launchSetup`, `rescue`, `gameMode`) also register cleanup that kills a `winget` child or ends a
wait. The refusal is the shared `stopped` sentence and the journal line is
`{ kind: 'system', origin: 'care', target: <short label>, outcome: 'cancelled' | 'refused' }`, so no
file name or path reaches the journal. A stopped guard refuses every action in the `CHANGES` set and
still answers the read-only checks (`heavy`, `space`, `updates`, `info`, `startup`, `internet`,
`outputs`, `usb`). Residual risk: a step already inside a blocking operating-system call cannot be
interrupted until it returns, and a job stopped mid-way can leave a partial result (some apps
closed, some updates installed) — the reply says it was cancelled rather than complete. The Windows
paths were exercised with fake PowerShell answers and a fake `winget`, not on a real PC.

**Screen memory.** `src/main/screen-memory.js` is the only writer, and nothing calls it on a timer,
at start-up or from the periodic vision path (`eyes.js` cannot reach the module; a test pins that).
The data window handler is sender-checked, requires a native confirmation naming the folder and the
retention, and takes one frame with Capri's window hidden. The image is validated (JPEG signature,
≤ 8 MiB, base64 length checked before decoding, exclusive creation, 0600 in a 0700 folder) and the
index holds only what the window shows. Every index field is re-validated: a malformed entry is
dropped, a JPEG without a valid entry is reported as `orphan:<file>` and can be deleted through the
same validated path, and an index write that fails deletes the picture instead of leaving an
invisible capture. Retention, category deletion, the purge scope check and the bounded receipt all
cover the new category with relative names only. Residual risk: the stored picture is a full frame of
whatever was on screen and is not encrypted at rest, like the rest of the userData folder; the
confirmation is the only gate in front of it, and orphan pictures are removed only when the user
asks. No real capture was taken here (no Electron run).

**Data-only skins and previews.** `src/main/skins.js` validates before it installs: a strict key
allow-list, 1–8 layers, each an embedded PNG at exactly 240×420 pixels with its signature and real
IHDR dimensions read from the bytes, ≤ 96 KB per layer, ≤ 512 KB of PNG in total, ≤ 768 KB file,
unique layer ids and only the `appearance` permission. A layer cannot be a path or a URL, a skin
cannot execute code, and an invalid layer installs nothing. One skin is active at a time; installs
are atomic with mode 0600 under the user's mods folder, an existing id is refused rather than
overwritten, and removal deletes the single file and clears the active id. Mutating handlers check
the overlay sender; `skins:list` and `skins:active` are read-only and not sender-checked, and return
only installed-skin metadata and the user's own layer images. `data-mods.js` previews hand the
renderer validated colours, clamped geometry and an image it can really load (an embedded PNG data
URL, or an HTTPS image address with no embedded credentials), never a relative or arbitrary path. Residual risk: a valid skin is
arbitrary artwork drawn over her, so it can imitate a different appearance but cannot run anything;
the `add` blend relies on Chromium's `plus-lighter`, and the tint mask and layer stacking were not
looked at in a running window.

**Game commands and reactions.** `gameCommands` is user-authored text, normalised in one shared
module: at most eight phrases per action per game, 60 characters each, deduplicated, unknown games
and actions dropped. Every literal character is escaped before matching and the match is
whole-message, so a phrase cannot become a pattern that matches other text; the `{n}` slot accepts a
digit or a number word inside the game's own range, and a two-digit column is still refused. A
matched command travels only to the open game window through sender-checked preload IPC, never to
the OS and never to a provider. `game-reactions.js` decides in Main: the `gameReactions` switch
silences everything, two lines of the same game are at least 20 s apart, and one window sends at
most 30 a session; end-of-game lines skip the interval but not the session bound. Residual risk: a
very short user phrase can claim a message that was meant for the model, but the blast radius is
opening or closing a local game window. No capture, clip or network call is involved; clips are not
implemented.

**Music metadata and media-tab close.** `browser-media.js` reads the page's own Media Session through
a constant AppleScript probe: artwork is filtered to HTTPS or data URLs and bounded in size, and
position/duration values that are not finite, negative or beyond 24 hours are discarded, with the
position clamped to the track. The close path is a new automation surface and is deliberately
narrow: `closeMedia()` in `browser-tabs.js` reads the tab list, requires exactly one tab with that
exact allow-listed address, closes it by window/tab position (Safari `close tab`, Chromium
`delete tab`), then re-reads and reports `closed` only if the address is gone; duplicates return
`ambiguous` and close nothing. Linux and Firefox refuse with the shared `unsupported-platform`
sentence. Windows reuses the existing UI-Automation helper on the foreground tab, so a tab that is
not in front is explained rather than guessed at. The renderer sends only an HTTP(S) music address;
no window name, tab index or browser command comes from it. Residual risk: a page that changes its
address, a slow browser, or two genuinely identical tabs can make the close refuse or mis-report;
closing a tab is a browser-level action through the browser's own automation interface. Only
fixtures were used (Spotify, Deezer, YouTube Music shapes in `tests/fixtures/music-probes/`); no real
browser session was closed here.

**Click-through.** `clickThrough` is off by default and applied with
`setIgnoreMouseEvents(true, { forward: true })`, restored on disable and at quit, and re-applied
when her visibility changes; the hover re-arm path and the `overlay:interactive` handler both
re-check the setting while it is on, so a stray re-arm cannot make her clickable again. The way back
is one tray checkbox and the `Ctrl+Alt+T` global shortcut. Residual risk: while it is on the pet
cannot be clicked at all, so recovery depends on that shortcut or the tray; the registration result
of the shortcut is not surfaced to the user, so an application that already owns `Ctrl+Alt+T` leaves
the tray as the only way back. Window behaviour (`setIgnoreMouseEvents`) cannot be exercised by a
node test: the automated test pins the default, the persistence and the wiring only.

**Menus, platform labels, keyboard and language cost.** The tray is built by `tray-sections.js` in
the six release-note sections, from one named array each, with one separator between blocks and the
footer last; the caller decides every item, so grouping changes no capability. `menu-state.js`
holds `PLATFORM_FEATURES` with `platformAvailable()` and `platformCheckbox()`: an undeclared feature
counts as unavailable, so an item that forgot to declare itself cannot appear where it would fail,
and a missing adapter shows a disabled line that says why instead of a checkbox that does nothing.
`src/renderer/js/nav-keys.js` adds keyboard operation of the hub and the ring with the focus trapped
in the window, a visible focus ring and a single tab stop for the ring. Escape follows a fixed
order — cancel an armed two-press delete, close an open panel, then close the window — which is a
safety choice, not a data boundary: keyboard use exposes nothing new. `scripts/lang-audit.js` is
read-only: it counts 2161 localised strings across the tables and call sites, reports per-language
gaps, writes no file and exits 0; no interface language was added in this release.

**Verification status.** New automated tests pin these behaviours: `tests/voice-diagnostics.test.js`,
`tests/prepare-voice.test.js`, `tests/pc-care.test.js`, `tests/screen-memory.test.js`,
`tests/skins.test.js`, `tests/game-commands.test.js`, `tests/media-metadata.test.js`,
`tests/click-through.test.js`, `tests/tray-menu.test.js`, `tests/nav-keys.test.js`,
`tests/hub-keyboard.test.js` and `tests/lang-audit.test.js`, beside updated guard, refusal, games,
music, hub and chat tests. Not verified in this pass: no Electron window was opened, so the new hub
panels, the three-choice voice screen, the ring cards, the six tray submenus, the focus ring and
click-through were not seen on screen; no real Spotify, Deezer or YouTube Music session was used,
only fixtures; the macOS tab close was not exercised against a live browser; the barge-in and the
synthesis timeout ran against fakes, not a real input device or engine; and the Windows PC-care paths
were driven by fake PowerShell and `winget` helpers. Automated tests confirm validation, wiring and
state logic — they are not cross-platform runtime proof, and none of the above should be described
as verified on a physical machine.

## 2.9.5 pass: starter mods and the colour export

`mods/bundled/` adds four data-only palette files (Night City Red, Neon Mint, Chrome Amber, Violet
Static). `data-mods.js` reads that folder through the existing `inspect()` path, so every starter file
passes the same `validateMod()` rules as an imported one (strict key allow-list, `format: 1`, id and
name patterns, numeric palette bounds, six-digit FX colours, `appearance` as the only permission) and a
file that fails is silently left out of the list rather than surfaced. `bundled()` returns only the id,
name, version, description, kind, preview from `modPreview()` and an `installed` flag — no path and no
raw palette reaches the renderer. `installBundled()` rejects an id that does not match
`^[a-z0-9][a-z0-9-]{0,47}$`, so no `../` or absolute name can be composed, refuses a file that is not
there, and then calls the ordinary `import()`, which keeps the duplicate rule, the `.backup-*` copy and
the manifest source tracking. The starter folder is never written to; the test asserts its listing is
unchanged after an install.

Main exposes the two operations as `mods:bundled` and `mods:install-bundled`, both behind the
trusted-overlay check, and enabling a copy reuses `setEnabled()`, which reads and re-validates the
installed file before it can be active. The packaged build copies the folder through
`extraResources`, so the same read-only file set is used outside the sources. Creating a colour mode
now accepts optional `hue`, `mix`, `sat` and `val` numbers; Main clamps each to a finite number, the
factory clamps them again to 0–1.5, and the finished file still goes through `validateMod()`.

**Verification status.** `tests/data-mods.test.js` covers the starter listing, the skipped broken and
misnamed files, the install, the untouched starter folder, the rejected ids and the four shipped
files. `npm run lang:audit` still exits 0 with the three new label sets. Not verified in this pass: no
Electron window was opened, so the new starter section, its previews and the **Install** and
**Export…** buttons were not seen on screen, and no packaged build was made, so the
`extraResources` copy was not exercised.

## 2.9.5 pass: the mods directory window

`mods/catalog.json` is read-only data and is reviewed as such: a 256 KB file limit, a format number, an
allow-listed root key set (`format`, `updated`, `entries`), at most 100 entries with unique ids, and an
allow-listed entry key set. Each entry names exactly one source. A relative file must stay inside the
catalog folder: absolute paths, backslashes, empty, `.` and `..` parts, and anything but `.capri-mod`
are refused, and the resolved path is checked again against the folder before it is read. A remote
source must be `https:` with a host and no credentials. A local file is validated with `validateMod()`
against the running platform before `modPreview()` draws anything, and an entry whose file fails or
whose id differs from the file's id is listed without a preview rather than trusted. No path ever
reaches the window: `list()` returns the id, name, version, author, description, kind, source flag,
validated preview, installed flag and your stars.

`mods-window.js` follows the game-window shape: its own `BrowserWindow` with `contextIsolation`, no
`nodeIntegration`, `sandbox: true`, and a page limited by CSP to `'self'` and `capri:` (images may also
be `data:` for an embedded accessory PNG). `mods-preload.js` exposes four calls and nothing else. The
list, install and rate channels accept only the window's own main frame or the trusted overlay;
`mods:directory-close` accepts only the window. The window performs no install: Main supplies
`install` and `rate`, and Main writes the mods folder, the config and the tray exactly as it does for
an import from the Mods tab.

A remote entry goes through `fetchModBytes()`: the URL is re-validated, `fetch` runs with a 20-second
abort limit, a non-2xx answer fails, `response.url` is checked so a redirect cannot land on
`http:`, and both the declared `content-length` and the received length are bounded to 512 KB (the
same limit the importer applies). Main then writes the bytes to an exclusively created 0600 temporary
file, calls the ordinary `import()`, which validates the schema and refuses a platform mismatch, and
removes the file in a `finally` block. The catalog itself is never written to. Stars are stored in
`mods/ratings.json` (0600, atomic rename) and validated on read: only integer 1–5 values under a valid
mod id are kept, and a damaged file reads as no ratings.

**Verification status.** `tests/mods-catalog.test.js` covers the schema refusals (unknown keys, both or
no source, `http:` and credentialed addresses, `../` and absolute paths, duplicate ids, an unknown
kind), the shipped catalog (four entries, each with a validated preview and a resolved file), the
mismatched-id case, the ratings store (write, reload, clear, refusals, 0600 mode, damaged file) and the
download refusals (non-HTTPS, credentialed URL, HTTP error, insecure redirect, empty body, oversized
declared and received body). Every download test used an injected `fetch`, so no network was used. Not
verified in this pass: no Electron window was opened, so the directory page, its previews, its stars and
its buttons were not seen on screen; no packaged build was made, so the `mods/catalog.json` copy in the
resources was not exercised; and no real HTTPS mod host was used, so a live download was not run.

## 2.9.6 pass: her ears on this computer, her size, her place and her quiet

**Speech on this PC sends nothing.** `src/main/ears-local.js` is the `local` speech engine and the
only one with no address in it: no `fetch`, no URL, no key. It writes no file itself; `stt.js` writes
the recording the renderer sent to `os.tmpdir()` with mode 0600, spawns
`sherpa-onnx-offline` (or the path in `CAPRI_EARS_BIN`) with a bounded argument list built from files
inside the model folder, waits at most 60 seconds, and deletes the temporary file in a `finally`
block. A failure is answered with a code — `nomodel`, `nolanguage`, `noaudio`, `noargs`, `nobin`,
`timeout`, `failed` — and never with a path or a stack trace. The models are read-only input:
`scanModels()` lists one sub-folder with `tokens.txt` and at least one `.onnx` file, `resolveModel()`
picks the model Auto uses, and Capri downloads no model on its own. A model file that is missing a
part makes `cliArgs()` return `null`, so no process is started with half a model.

The renderer side is bounded too: the local engine records through a `ScriptProcessorNode` tap that
feeds a silent gain (so the tap runs without being heard) and writes one 16 kHz mono WAV with
`wav.js`; `encodeWav()` clamps every sample into the 16-bit range instead of wrapping, and an empty
recording becomes a valid empty file rather than a crash. The same messages reach the panel as
before, so a missing model says so in her own words.

**Her position, her size and her Quiet switch add no capability.** `presence.js` is pure: it reads
`capri.pos`, the pointer the overlay already polls through `overlay:cursor`, and the window list the
watcher already collects through `host.windows()`. Riding the pointer and wandering onto a window
clamp her inside the view, never place her over the pointer, and never move a window. `quiet` gates
one thing: a panel message marked `life: true` (what she says on her own) is dropped, while an
answer, a reminder, a permission request and a setup panel still show — `panel.setQuiet()` is a
separate switch from the menu-open gate (`panel.quiet`) and does not touch it. `onTop` calls
`setVisibleOnAllWorkspaces` and raises her window; it changes no permission and captures nothing.
The four orders (`sleep`, `wake`, `quiet`, `loud`) are read by `parsePresence()` in fr/en/ru with a
six-word limit and a negation guard, so a sentence about sleeping is not an order, and they only
reach the same switches the tray and the ring already offer.

**Her own moves win over the pointer.** `outOfReach()` in `presence.js` stops the pointer from
moving her while she teleports, falls, carries one of your windows (`holding`), sits in your hand
(`dragging`), is hidden, stowed, dormant or a hologram, or is busy with a job, and `HOLD_MS`
(700 ms) keeps the place her own move gave her after it ends. Two smaller guards came with it: a
pointer that has not moved no longer rewrites her position on every tick, and a field that a ring
card focuses takes the keyboard with `preventScroll`, so the tall **More** card opens at its top
(the size row and the switches) instead of jumping down to the reminder field. None of this adds a
capability, a capture or an address; it only decides when `capri.pos` may change, and the window she
carries is still moved only through the existing mover.

**Verification status.** `tests/ears-local.test.js`, `tests/ears-wav.test.js`,
`tests/presence.test.js` (ten tests), `tests/sizes.test.js` and `tests/ring.test.js` cover the model
scan and Auto choice, the argument builder, the output parser, the WAV header and clamping, the
pointer and window seats, the pointer held back during her own moves and the pause after them, the
Quiet gate, the four orders in three languages and the two size lists. The local speech run used an
injected `spawn` that printed a result line, so no real sherpa-onnx tool and no real model were
installed, and no audio device was opened, so the local WAV path was not recorded from a
microphone. This pass did open the application (`npm run dev`) and looked at it through the
development capture route: the five sizes changed her size, the ring's **More** card showed the
**Tiny** to **Giant** row and the **Ride**, **Wander**, **On top** and **Quiet** switches at its top,
**Quiet** lit and wrote `quiet: true`, **Go to sleep** took her down to her mask, and the **TALK**
button appeared beside her head with her ears on and the pointer over her. Following a moving
pointer was not exercised (the real mouse was not moved), the microphone was refused in that
session (so the **TALK** button was seen, not a recording), and no packaged build was made.
`npm test` ran the whole suite: 936 tests, 927 passing, 9 skipped, 0 failing.
