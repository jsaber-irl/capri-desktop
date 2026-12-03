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

See [docs/UPDATES.md](docs/UPDATES.md) for the secret setup and release procedure.

## Desktop action guard

The single confirmed click path is now also bounded by `src/main/action-guard.js`. The guard owns
three decisions that the renderer cannot override: the profile (`locked`, `cautious`, `normal`,
`autonomous`, `unlimited`), the hourly limit on executed clicks (0, 20, 60, 200 or none), the
maximum duration of one allowed stretch (`actionMaxMinutes`, 60 minutes by default, 0 for none) and
the user's global stop. A stretch starts when Capri starts, on **Reprendre les actions** and on any
deliberate profile change; the guard never restarts it by itself, so a forgotten session cannot run
indefinitely. One narrower limit sits beside them: `actionExclusions` names screen rectangles
(in display coordinates) where a click is refused with `excluded` before a plan is shown. The tray's
**Définir une zone d’exclusion…** overlay draws one (drag, Escape cancels, 16 px minimum), saves it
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
is not otherwise journaled and PC-care commands keep their existing per-operation confirmations.
Volume and window placement are undoable, but other system actions are not yet. It is a local rate and stop mechanism, not a sandbox: a compromised
Main process could call the adapter directly, and it does not replace macOS Accessibility/Screen
Recording checks or the operating system's own permissions. The tests use a fake clock, a fake
window and a fake pointer adapter; the global shortcut and journal export were exercised in
Electron, but no physical click was performed.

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
window grab now carries a `message` that the overlay speaks through `onCarryRefused`. Limits:
`windows.js` keeps its own close-tab wording, and `unkeep.js`, `devices.js` and `setups.js` still
build ad-hoc text; only the wording and one refusal code changed, not the guard's authorization.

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

**Rock paper scissors.** The new game is local like the others:
`renderer/games/rock-paper-scissors.js` keeps the score and series inside its own renderer with an
injectable random source, `game.js` only renders it and narrates rounds, and `games-window.js`
opens a 540×520 window from the same allowlist. Rounds reach the overlay as the existing bounded
reaction identifiers (`round-win`, `round-loss`, `round-draw`, `user-win`, `capri-win`); there is no
new IPC channel, no remote call and no free-form dialogue. Checked in an Electron harness with the
real preload and protocol: three rounds scored correctly, the match ended at three points, a new
match cleared the score, every scoring round reached the overlay, nothing was clipped at 540×520
and the window logged no console error. The installed app was not clicked through by hand.
