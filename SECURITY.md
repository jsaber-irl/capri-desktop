# Capri Security Overview

This document describes the security boundaries and sensitive behavior visible in the current
source tree. It is a maintenance reference, not a fresh penetration test, formal security audit,
or dependency vulnerability assessment. Platform behavior also depends on operating-system
permissions and installed tools.

## Process boundaries

Capri is an Electron application. The Main process owns privileged operations such as filesystem
access, process launching, system controls, configuration, screen capture, and network connections.
Renderer code runs with Node integration disabled and context isolation enabled; preload scripts
expose selected capabilities through `contextBridge` instead of exposing Node.js or `ipcRenderer`.
The chat and menus request those capabilities through IPC.

The local application protocol confines page assets to the application root, and Electron blocks
popups and navigation outside the local app. External URLs are opened through explicit Main-process
operations.

**Known limitation:** IPC sender and payload validation is not yet uniform across all handlers.
A script injection in a trusted local page could invoke capabilities exposed by its preload. Keep
sensitive handlers narrowly scoped, validate sender/frame and payload at the Main boundary, and
avoid adding general command execution or raw Electron objects to the preload API.

The data-management, drawing, file-editor, and local-game windows use dedicated sandboxed preloads
with context isolation and Node integration disabled.
 Their Main handlers check the calling window and
main frame before accessing data. Data-folder access begins with an Electron directory picker;
Markdown import is limited to selected files, avoids symlinks and paths escaping the selected
folder, and enforces file-count and size limits. Import and export do not call an AI provider.
Exports write into a new folder and use exclusive file creation rather than overwriting existing
files.

Drawing operations are restricted to a versioned, bounded stroke format. File selection and PNG
export use native dialogs; autosaves stay in Capri's user-data directory.

The file browser is a separate sandboxed window with its own preload. Its Main handlers verify the
editor's `webContents` and main frame, and the renderer supplies only absolute paths for listing,
reading, previewing, opening externally and creating a folder. An image copy is accepted only as a
PNG data URL (30 MB decoded maximum), is always written with a `.png` name from a native save
dialog, and never overwrites the original under another format. A PDF is read in the same sandboxed
window with a locally served pdf.js; page rotations and deletions are applied with the local
`pdf-lib` to a **new file** chosen in a native save dialog, and the opened PDF is never written
back. No PDF bytes leave the computer. Main resolves each path, requires it
to exist, and distinguishes directories from files; folder creation accepts one plain name (no
separators, no `.`/`..`, no control characters, no existing target) inside the folder being browsed.
There is no delete, rename or move operation. Every file opens and can be edited, whatever its type
or size: bytes that are valid UTF-8 text without a NUL byte are read and written as that text, and
anything else one character per byte (latin1), written back unchanged; a character that is not one
byte (0–255) is refused on save instead of changing the file, and a file past 4 MB is flagged in
the window rather than refused. Image previews have no size cap and are returned inline. Opening
with the system application only accepts an existing path. Nothing is sent to an AI provider or over
the network, and saving happens only when the user asks for it.
Saving writes over the file that is open, which is the point of an editor; **Save As…** writes to
the path chosen in the dialog, and closing with unsaved changes asks before discarding them. Local
games use separate
windows and an allowlist of game identifiers. Their preload exposes a close request and a
restricted reaction request. Main validates the sending game window and an allowlist of reaction
names before forwarding a contextual event to the overlay; game windows cannot send free-form
dialogue or invoke arbitrary Capri actions.

The drawing-recognition action is explicit: only a click in the trusted drawing window can submit
its canvas image. Main validates the sender, PNG data URL, signature, and size, then resizes and
converts the image before sending it to the user's configured vision provider. If the selected
model rejects image input, Main retries only with models listed by that same provider as accepting
image input; it does not change providers. Pollinations' legacy text endpoint remains available for
keyless text chat, while image analysis uses its Gen API and requires an optionally saved Pollinations
API key. The key uses the existing encrypted provider-key flow. The resulting description is sent to
the overlay chat as context for Capri's answer. The image is not sent while drawing or autosaving.
Chat and image analysis can use different providers. Screenshots and board images are sent to the
separately selected vision provider, which may be remote even when chat uses a local provider; its
privacy policy applies to those image requests. NVIDIA Build vision uses the existing encrypted API
key flow and its free endpoint models may have changing availability and rate limits.

The optional virtual cursor and its compact screen-preview panel are both disabled by default. The
control requires its own saved opt-in. A separate saved setting controls whether the compact panel
remains visible; hiding that panel does not grant or revoke computer-control permission. Its dedicated
sandboxed preload exposes only capability status, a primary-display snapshot, bounded target
proposals, cancellation, and a bounded coordinate click. Main validates the calling window and
coordinates against display bounds. Explicit click requests from chat or a voice call open the same
human-confirmed flow; the model cannot execute a click itself. The compact upper-right window shows
a local preview, and a separate lower-right notification offers **Allow** or **Refuse** for the
specific proposed target. On macOS, Accessibility and Screen Recording must be granted and the user
must explicitly verify the System Events Automation
permission in the macOS permissions window. On Windows, a fixed PowerShell payload invokes only
user32 pointer positioning and left-click APIs; no remote text is evaluated or typed. Linux uses
`xdotool` if present. Before authorization, a separate transparent, click-through window shows the
bundled Capri cursor GIF at the proposed target without clicking. When allowed, it animates to the
target while the control window is hidden. The panel returns to a compact top-right position after
the action. A click plan expires after 60 seconds and requires an explicit confirmation; refusing,
dismissing, timing out, or pressing Stop cancels the pending plan before the click.
This feature has no background input monitoring, keyboard injection, or multi-action automation.
Screenshots are disclosed to the configured vision provider when Capri must locate a target. Leave
the feature off unless needed.
Chess history is held in the in-memory game service and sent to the trusted chess renderer; browsing
old positions is read-only and does not issue a move command. The existing chess opponent may send
the current FEN position to Lichess Cloud Eval over HTTPS for a move suggestion, then uses local
search when the service is unavailable. Tic-tac-toe, Connect Four, rock paper scissors, 2048 and Pong
logic runs locally in their own renderer, without monitoring other applications or contacting a game
service. Pong draws its table on a canvas; chat and a call can only open, reset or stop it, and the
ball, the paddles and the score never leave that window. Connect Four
also accepts a column asked in chat or during a call: the request must come from the trusted
overlay, is bounded to 1–7, and reaches only the open Connect Four window through sender-checked
preload IPC. That window stays the owner of the grid and reports whether it applied the move; a
full column, a finished game, or a reply still being considered is refused rather than written.

Game commands and reactions are bounded in Main. `gameCommands` holds only the phrases the user
added for a local game (at most eight per action, 60 characters each, deduplicated); every
character of a phrase is escaped before matching, so a phrase such as `stop.*now` is read as text
and cannot become a pattern that matches another message, and a matched command reaches only the
open game window through sender-checked preload IPC — never the operating system. Reactions go
through `game-reactions.js`: the `gameReactions` switch silences them everywhere, two lines of the
same game are at least 20 seconds apart, and one game window sends at most 30 a session, so a
window cannot flood the overlay. Neither feature captures the screen, records a clip or contacts
the network; game clips are not implemented.

Bundled music is served from Capri's local application assets. Chat and voice-call song requests
match titles from the fixed `music-library.js` catalog and send only a catalog ID through preload.
Main accepts the request only from the trusted overlay; the mini-player confirms whether local
audio playback actually started. The player can retrieve the same fixed catalog through its
sender-checked preload IPC if its asset script did not initialize. For chat-launched playback,
Main dispatches only the allowlisted ID and an internal request token to the player using Electron's
documented user-gesture execution flag so Chromium can permit audible playback. No renderer-supplied
path or URL is accepted for these tracks.

The mini-player's own document remembers the last reader and playback position in its local
storage, so a reopened card can offer to resume. The record is a small validated object (version,
service id, catalog track id, finite non-negative position, timestamp) written at most every five
seconds while playing; a malformed, foreign or stale record is ignored rather than trusted. It
autoplays nothing, never opens the window, and falls back to the local catalog only. Clearing
Capri's site data or its user-data folder removes it.

The Spotify Web API account was removed: there is no sign-in, no PKCE flow, no sealed token, no
Client ID and no play control from an account. The mini-player reads a desktop player through the
system's own Now Playing session (MediaRemote, the state Control Center shows): only the player's
bundle identifier, title, artist, album, duration, position, rate and a tiny artwork signature are
read, the full artwork is fetched once per track and shrunk with `sips`, and a command re-reads the
session first so it is refused when another app took the sound. Nothing is written: no account name,
no token and no artwork beyond that per-track JPEG.

Web players are read from the user's own browser, not through a Capri-hosted page. On macOS,
`browser-media.js` asks Safari, Chrome, Edge, Brave and Vivaldi (AppleScript, macOS Automation
permission) for their tab titles and addresses, keeps only allowlisted music hosts (YouTube Music
and YouTube watch pages, Spotify, Deezer, SoundCloud, Apple Music, TIDAL), and runs a short fixed
probe in that tab to read its Media Session metadata and media element. Every AppleScript payload —
tab listing, probe and play/pause/seek — is a constant defined in Main; no renderer input, address
or arbitrary script reaches the browser. Executing script in a tab requires the browser's own
**Allow JavaScript from Apple Events** setting; without it the tab is listed read-only with the
reason and is never driven. No page content, history or other tabs are collected, and Capri no
longer loads remote music pages in its own windows.

Metadata read from a page stays metadata: artwork is restricted to HTTPS or data URLs and to bounded
sizes, and a position or duration that is not finite, negative or beyond 24 hours is discarded rather
than trusted. Closing the tab that owns the media is a separate automation surface. On macOS the
same Apple Events/Automation permission lets Capri read the browser's tab list, and it closes a tab
only when exactly one tab carries the exact allow-listed music address it was given: it closes that
tab by its window/tab position, then re-reads the list and reports success only if the address is
gone. Duplicate matches close nothing. On Windows the close reuses the existing UI-Automation helper
and acts on the foreground tab, saying so when the tab is not in front; Linux and Firefox refuse with
the shared refusal sentence. The renderer names only an HTTP(S) music address, never a window, a tab
index or a browser command. Residual risk: a page that changes its address after the list was read,
or two genuinely identical tabs, can make the close refuse or be reported as ambiguous; closing a tab
is a browser-level action taken through the browser's own automation interface, not a Capri-hosted
page.

When a user asks a recognized factual question, Capri sends that query to the fixed HTTPS Wikipedia
Action API for the configured French, English, or Russian language and returns its plaintext
summary with an article link. The sender is checked at the Main IPC boundary; the Renderer cannot
choose a remote URL or host. General web-search requests continue to open the configured search
engine. As with any web request, the question text is disclosed to Wikimedia when this feature is
used.

The update window also has a dedicated preload and validates its IPC sender/frame. The renderer
cannot supply a URL or installation path. The Main-process update manager accepts only HTTPS assets
from the official GitHub release paths, verifies the embedded Ed25519 public-key signature before
trusting the manifest, checks the platform/architecture and signed SHA-512/size, and rechecks the
package immediately before installation. It stages partial downloads privately and removes them on
failure. Automatic mode checks and downloads; installation still needs a separate confirmation.
Manual mode makes requests only when asked; Disabled mode makes no updater requests.

Windows updates launch the expected per-user NSIS installer after Capri closes. macOS updates use a
fixed helper and quarantine the new bundle so Gatekeeper still applies. The helper does not remove
quarantine or alter Gatekeeper/SIP settings and attempts to restore the previous bundle if the new
app does not initialize. These project signatures do not constitute Apple Developer ID notarization
or Windows Authenticode signing; Gatekeeper and SmartScreen warnings remain possible. Windows NSIS
does not have a custom rollback for an interrupted installation. See [SECURITY_AUDIT.md](SECURITY_AUDIT.md)
for the updater threat model and known limits, and [.project/others/UPDATES.md](.project/others/UPDATES.md) for private-key
handling and the release procedure.

Data mods remain local JSON data and do not execute code. The mode editor sends only an allowlisted
mod ID and validated palette/accessory fields through the overlay preload. Main checks the overlay
sender when loading a selected mod for editing and for edit, history, and restore requests, validates the complete mod schema, and restricts
history filenames to generated timestamp/random names beneath the mod's history directory. Up to 50
prior versions are retained per mod; restoring a version also snapshots the current one. These
snapshots are local user-data files and are not encrypted or included in Capri's external backups.
An HTTPS accessory image remains a separate opt-in network feature; changing its dimensions or
position does not download or upload the image.

The mods directory window shows a curated catalog and never installs on its own. `mods/catalog.json`
is read-only data with a strict schema: at most 100 entries, unique ids, an allow-listed key set, and
exactly one source per entry — a relative `.capri-mod` inside the catalog folder (no absolute path, no
`.`/`..` part, no other extension) or an HTTPS address without credentials. A local file is validated
with the same schema an import uses before its preview is drawn, and the install goes through the
ordinary import. A remote entry is downloaded by `fetchModBytes()`: HTTPS only, a redirect to a
non-HTTPS address is refused, a declared or received size above 512 KB is refused, a 20-second limit
ends a hanging request, the bytes go to a private temporary file (0600, exclusive creation) and then
through the same validation and import, and the file is removed whatever happens. The download is a
network request to the host named in the catalog, so that host sees the request and your IP address;
nothing is sent with it. Stars are yours: `mods/ratings.json` (0600) in her data folder, never sent,
and the window's list, install and rate channels accept only the trusted directory window or the
trusted overlay.

Starter mods are read only. `mods/bundled/` holds the four colour sets that ship with her:
`bundled()` validates each file with the schema an imported mod must pass and returns only a name, a
preview and an install flag, never a path, and a file that fails validation is left out of the list
instead of being offered. `installBundled()` accepts only an id matching the strict id pattern,
refuses a missing or escaped name, and copies the file into the user's mods folder through the normal
import, so the usual validation, backup and manifest rules apply. Nothing is downloaded, the starter
folder is never written to, and a copy becomes an installed mode like any other.

Appearance skins are data only as well. A `.capri-skin` file holds one to eight embedded PNG layers
drawn at the sprite's own size, and `skins.js` validates every field before anything is installed: a
strict key allow-list, 1–8 layers, each an embedded PNG of exactly 240×420 pixels (signature and
real IHDR dimensions read from the bytes), at most 96 KB per layer and 512 KB of PNG in total, a file
no larger than 768 KB, unique layer ids and a permissions list that may contain only `appearance`.
A layer can be neither a file path nor a web address, a skin cannot execute code, and an invalid
layer installs nothing. One skin is active at a time; files are written atomically under the user's
mods folder with mode 0600, reinstalling an existing id is refused instead of overwriting it, and
removing a skin deletes its single file and clears it as active. Import, enable/disable and remove
requests are accepted only from the trusted overlay; the two read-only handlers (`skins:list`,
`skins:active`) are not sender-checked and return only installed-skin metadata and the user's own
layer images. Mod previews hand the renderer only validated colours and an image it can really load
(an embedded PNG data URL, or an HTTPS image address without embedded credentials); a relative or
arbitrary path is never returned.

Music modes use native file/folder pickers and accept only supported audio formats. Selected absolute
paths are stored in Capri's private local mod manifest; renderer code does not receive filesystem
paths. The player receives an opaque mode/track ID, and Main resolves a selected path only for the
matching enabled mode and track before serving it through Capri's local protocol. Legacy relative
sources from imported `.capri-mod` files remain confined to the home folder, including after symlink
resolution.
Imported online sources are direct HTTPS media URLs without embedded credentials; these URLs are
played by the audio element and disclose the user's network request to that host. Capri does not
call arbitrary catalog APIs or execute content from a music mode. Only one music mode is active at
a time.

Capri Cursor is disabled for new configurations, and Discord Rich Presence is opt-in. Main-process
Discord startup checks the saved preference before connecting; saved values override defaults so an
upgrade does not silently change an existing user's choice.

## Sensitive actions

- Locking, sleeping, shutting down, and restarting require a confirmation action in chat. Delayed
  shutdown or restart can be cancelled through Capri's controlled operation.
- **Restart Capri** writes pending configuration and relaunches the same installation. Its IPC
  channel takes no argument, reads no sender data, requires no permission and sends nothing.
- PC-care operations preview or describe the proposed change and use chat buttons for changes such
  as closing apps, deleting selected files, changing startup state, applying updates, ejecting a
  device, or restoring a saved setup. File cleanup sends selected user files to the Recycle Bin;
  temporary-file cleanup is performed by the dedicated cleanup operation.
- Prepared messages are not sent until the user confirms them. Document creation checks for an
  existing destination rather than overwriting it and verifies the created file; the file browser is
  the deliberate exception, since it writes over the file it opened, only on an explicit save.
  It opens and edits any file, whatever its type or size (UTF-8 text as text, anything else byte
  for byte, refusing a character that is not one byte on save), and closing with pending changes
  asks first.
- Hologram mode is a local display setting stored in `config.js`; it adds no IPC channel, calls no
  provider, and sends nothing. It forces Capri's existing sleep state and pauses her panel lines,
  ticker, speech synthesis, reactions, and mood updates until it is turned off. While it is on,
  ordinary panel dialogue is not displayed, but a coding-assistant permission request, a chat or a
  configuration panel you open yourself still appear (and that chat is spoken), while her automatic
  guides stay paused;   the top-right reminder notice continues as well. All other panel dialogue
  resumes when the mode is turned off.
- Click-through (`clickThrough`) is off by default. When it is on, Electron is asked to ignore mouse
  events on Capri's overlay with forwarding, so the pointer reaches whatever is under her while she
  keeps running — unlike Hologram, which is a sleeping, silent recording. The setting is restored
  when it is turned off, re-applied when her visibility changes and restored at quit, so the pet is
  not left unclickable by the setting alone. Because her own window cannot be clicked while it is on, the way back is the tray
  checkbox and the `Ctrl+Alt+T` global shortcut; if another application already owns that shortcut,
  the tray remains the only way back. It adds no permission and no data flow.
- Voice effects (pitch, speed, robot, glitch, layers) are validated and stored
  locally in `config.json`; they change the audio graph in the renderer and send
  nothing. The system voice receives pitch and speed only.
- Voice health is remembered locally in `voice-diagnostics.json` (mode 0600, atomic rename, bounded):
  how long the last line took to make, how fast the last download went, and the last twenty failures
  as codes. The panel beside it adds the live picture: which engine is selected and whether it can
  speak, the device the local Chatterbox server chose, and the size and file count of the caches she
  created. The file never holds the text of anything she said, an API key, a provider address, or a
  path outside the folders she made under her own data directory; the live cache measurement walks
  only those folders (bounded to 4000 files and six levels, never through symlinks). A write failure
  is swallowed, because her voice must not stop because a note could not be saved. One sentence said
  over her own voice for 320 ms stops synthesis at once (the pending utterance is dropped, not
  resumed); a synthesis start that has produced no audio within `TTS_START_TIMEOUT_MS` (15 s) fails
  visibly and the system voice speaks instead; and a microphone that disappears during a conversation
  is reported and re-opened explicitly rather than left as a dead stream.
- Desktop actions are gated by one local guard before any click or typed text is sent. The saved
  `actionProfile` (`locked`, `cautious`, `normal`, `autonomous`, `unlimited`) sets an hourly limit on
  executed actions (`unlimited` removes it); `actionMaxMinutes` caps how long one allowed stretch
  lasts (default 60 minutes, `0` removes it), after which a refusal names the expired session until
  the user resumes; `actionExclusions` lists screen rectangles where a click is refused, drawn from
  the tray's **Set an exclusion zone…** overlay. `Ctrl+Alt+X` or the
  tray's action menu stops a pending plan, the virtual cursor, further clicks and typing until the
  user resumes. Every refusal takes its wording from one table (`src/main/refusals.js`, French,
  English and Russian), so the click gate, the typing path, the window mover and the PC adapters
  never word the same rule differently; a window she cannot take reports why, and a PC action with
  no adapter on this system is refused by name instead of failing silently. **View the action journal…** opens a separate sandboxed window that can
  read the newest 500 entries and export them through a native save dialog to a JSON file
  (mode 0600) containing only `at`, `kind`, `origin`, `target`, `outcome` and `reason`;
  clearing stays in the tray menu. Each attempted action is appended to
  `action-journal.json` in Capri's user-data folder (mode 0600, at most 500 entries) with its kind,
  origin, a short target label, the outcome and a reason code. The journal never contains page
  text, typed values, file contents, API keys, or clipboard data. Reversible actions keep their
  inverse in memory only (at most 20, for five minutes, never written to disk or sent over IPC);
  the tray's **Undo the last action** runs it and records an `undo` entry. Volume changes, the
  placement of a window she arranged, brightness, microphone mute, the default audio output, the
  Wi-Fi/Bluetooth radios, a window sent to another screen, minimise-all, the light/dark theme, game
  mode, a startup app and an overwritten saved setup can all be undone; the guard is consulted for
  typing only when typing is enabled, and a refusal distinguishes a global stop, the locked profile
  and the hourly limit. Undo is allowed while actions are stopped and does not count toward the
  hourly limit. The same stop puts back a window held by window possession and refuses a new grab
  until resume. A long PC-care job now holds a cancel token (`src/main/job-cancel.js`) checked
  between its bounded steps: the stop ends it there, the job never resumes, the remaining steps are
  not started, a running `winget` child is killed, and the reply is the shared `stopped` sentence
  rather than a success. While the guard is stopped, only read-only PC checks still answer; every
  action that changes the PC is refused. The guard adds no network request
  and does not replace the operating-system permission checks.
- Application, website, music, and file opening can happen after a direct user request. These
  operations may launch applications or open user-selected content.
- Downloaded runtimes, models, voices, and packages run with the user's operating-system
  permissions. Only some downloads have a verified checksum or signature; review the source and
  release notes when installing them.

Capabilities vary by operating system. The extended PC-care controls, including startup/update
management, cleanup, USB, radio, brightness, Game Bar, and workspace restoration, are principally
Windows features. An operation with no adapter on the current platform is refused by name
(`unsupported-platform`, with a message in the user's language) rather than reported as a success
or as a silent failure; the same refusal vocabulary is shared with the action guard, the click gate
and the window mover (`src/main/refusals.js`).

## Speech recognition on this computer

The `local` speech engine (`src/main/ears-local.js`) is the one that opens no network connection: the
module contains no fetch and no address, and it runs a local tool (`sherpa-onnx-offline`, or the
path in `CAPRI_EARS_BIN`) once per recording. `src/main/stt.js` writes the recording to
`os.tmpdir()` with mode 0600, waits for the tool with a 60-second timeout, and deletes the file in a
`finally` block whatever the outcome. The models are read-only input from her `ears-models` folder
(or the folder chosen in the tray): Capri never downloads a model by itself, and a folder that does
not hold `tokens.txt` and its `.onnx` files is skipped. Only the text the tool writes reaches the
chat, and it travels no further than any typed message would.

The other speech engines still send the audio to the service they name, and the README says which.
Nothing about the microphone changes because of the local engine: it is off until you turn it on,
and the badge by the clock says when it is live.

## Her quiet mode and her position

`quiet` (the tray, the ring, `Ctrl+Alt+P` or an order in chat) only stops the lines she says on her
own: the panel drops a message marked `life: true` and keeps an answer, a reminder, a permission
request and any setup panel. It changes no permission, stops no sense and sends nothing. The
`ride`, `wanderWindows` and `onTop` settings move her window or its visibility only: they read the
pointer through the existing `overlay:cursor` handler and the window list the watcher already
collects, and they add no new capture, no input injection and no address. Following the pointer is
suspended by her own moves (`presence.js` `outOfReach()`: a teleport, a fall, a window she carries,
your hand on her, a hidden or sleeping state, a running job) and for 700 ms after them, so the
pointer can never pull her out of an action; this is a check inside the same tick and adds no
capability.

## Credentials and local data

New provider keys are encrypted with Electron `safeStorage`. Spotify's access and refresh tokens use
the same boundary (`spotifyTokens`); the public Client ID and the account display name are not
secrets. If encryption is unavailable, Capri
refuses to save a new key. Renderer configuration omits API key values. Older unencrypted key
entries remain readable for compatibility; remove and re-enter those keys after encrypted storage
is available.

Chat history, reminders, user memories, preferences, and saved work setups are stored locally in
Capri's data directory. They can contain personal information. Structured memory is not transmitted
unless the user explicitly includes it in a request. Normal chat requests send the prompt and
relevant conversation history to the selected AI provider. Screen vision sends the captured image to
the selected vision provider; cloud speech recognition and synthesis send the audio or text needed
for that service. Local Ollama, Piper, and Chatterbox can keep those requests on the device after
their components have been installed.

**No AI at all** is a real mode, not a label on a button. `noMind` is checked where the request would
be made: Main reports no service as connected while it is set, and her chat opens without asking any
provider and answers a message from her own localised lines instead of sending it. Prompt,
conversation history and screen descriptions stay on the computer in that mode. What she does
locally without a model (the music, an app the user named, the volume) still runs through the same
allowlisted actions. The mode is left only by choosing a mind again in the same window; closing the
window without choosing leaves the setting as it is.

Her personality is a local file, `personality.md` in Capri's data directory: written with mode 0600
through a temporary file renamed into place (so a failed save cannot truncate the previous text),
bounded to 8,000 characters, NUL bytes stripped. Only the editable text lives there — the safety
rules are fixed in `src/main/personality.js` and `compose()` appends them after the file's text, so an
edited or imported personality cannot remove them. The composed prompt is sent to the selected
provider only as part of a normal chat request; the file is never uploaded on its own, and the
settings window receives the editable part through the same IPC as the rest of its state.

The **Data and privacy** window can inventory local categories, import/export Markdown, delete
individual entries or categories, configure retention for dated structured-memory entries (globally
or per category, with a **Preview** that only counts the entries a policy would remove before
anything is deleted), keep a bounded receipt of each deletion, and request a full purge. A receipt
records only the date, the operation, the category, per-category counts and relative file names
under Capri's user-data folder — never a stored value, an absolute personal path or a secret. At
most twenty are kept in `purge-receipts.json` (mode 0600); exporting one writes a dated JSON copy
with mode 0600 through a native save dialog and refuses to overwrite an existing file. A purge removes and verifies files under Capri's Electron `userData` directory;
it does not inspect operating-system backups, external/synced copies, or locations outside that
directory. Capri reports failures rather than claiming a verified purge when files remain or cannot
be accessed. A successful purge restarts the application because its configuration and local state
have been removed. Preferences exported to Markdown omit credential-like keys and selected private
path fields; review exported files before sharing them.

Screen memory is the one place a picture of the screen is stored, and only when the user asks for one
from the **Data and privacy** window. The periodic vision flow cannot reach it: the module
(`src/main/screen-memory.js`) is not called by it. The capture handler verifies the data window, shows
a native confirmation naming the destination folder and the retention that will apply, then takes one
frame through the same service vision uses (so macOS Screen Recording applies) with Capri's window
hidden. The JPEG (≤ 8 MiB, signature checked, written with exclusive creation) goes to
`<userData>/screen-memory/<uuid>.jpg`, mode 0600 inside a 0700 folder; the index
(`screen-memory.json`, 0600, atomic) holds only a bounded label, the category, the source, the date and
the size — never the image bytes. An entry that does not match the expected shape is dropped, a JPEG
with no valid entry is reported as an orphan the user can delete, and a capture whose index write
fails is deleted rather than kept invisibly. Captures follow the retention policy (global or a
`screen` override), are counted by the purge scope check, and their deletion produces the same
bounded receipt, with relative file names only.

Gaming Mode is a manual preference. It reduces Capri's autonomous activity without scanning running
processes, terminating applications, injecting code, or changing game settings. It does not provide
a performance guarantee for every game or desktop environment.

Desktop notifications can expose reminder text in the operating system's notification history or
lock-screen preview, depending on system settings. Window titles and bounds are read locally, on
macOS through System Events (Automation permission required) and on Linux through `wmctrl` on X11
when available, to let her perch on and sit on windows as well as to check for rival AIs; the list
stays inside the app (the overlay and the tray's **Sit on a window** menu), is never sent anywhere,
and the reading stops while she rests deeply. Page closing is Windows-only.

## Local services and hooks

The hook bridge listens on loopback and limits request sizes. It does not authenticate every local
process that can connect without an `Origin` header; an untrusted local process may be able to
inject hook events. Development routes are intended for development only. A random session token
and stricter debug-route controls would improve this boundary if untrusted local processes are in
scope.

Hook installers back up existing configuration before editing it and can remove the installed
hooks. Hooks are not required for the coding assistant to run.

Each installer writes one command into that assistant's own configuration —
`~/.claude/settings.json`, `~/.codex/hooks.json`, `~/.gemini/config/hooks.json`, the OpenCode plugin
directory, or `~/.agents/hooks.json` for Freebuff — keeps the other hooks in the file, writes a
timestamped backup of an existing file, and removes only its own entry. None of them opens an
outbound connection: the command posts a trimmed event to `127.0.0.1:47823`, where Capri listens.

Every application keeps its own approval, and Capri never performs it. Claude Code reviews new hooks
in `/hooks` and only runs them in a folder you have trusted; Codex binds trust to the exact hook
hash and skips what it has not reviewed; Freebuff keeps a keychain-sealed, hash-bound approval that
only its own native dialog can write, and its command is plain ASCII so that dialog can show it
whole; Antigravity loads its hooks when a conversation starts; OpenCode loads its plugin at start-up.
Until that step the hook is inert, and editing it reopens the review. Several assistants can be
watched at once; each one's approval, status and settings file are independent, and an event from an
assistant that is not ticked is only treated as a rival, never as work.

Freebuff's hook carries the event and tool name, and that application has no prompt, permission or
end-of-turn event to forward. Freebuff approves its two entries (`PreToolUse`, `PostToolUse`)
separately, so Capri also closes a turn from the fallback when no completion ever arrives: a
completed tool is quiet for 20 seconds, and a started tool that never reports a completion gets a
longer 90-second fallback (ten minutes once completions do arrive, so a long build is not mistaken
for a finished turn). The turn is counted in the local mission log and its sessions are labelled
`freebuff:` so they cannot be confused with another assistant's. Clicking the action ticker asks
Main to activate the assistant's own application — `open -a` on macOS, a window focus by name on
Windows, `wmctrl` on Linux — and falls back to her Files window on the project folder when that
application cannot be brought forward. It only raises a window: it types nothing, clicks nothing,
reads no file and makes no request of its own.

## Permissions

Microphone, screen capture/vision, Accessibility, and Apple Events are separate capabilities and
require user action and applicable system permission. Screen vision and microphone features are
disabled until enabled. macOS permission states can remain unknown until a real operation is
attempted; permission status should not be interpreted as a successful operation until verified.

Closing a media tab is a browser action taken through the same Automation permission and asks for no
new one; click-through, Hologram, the tray sections, platform-aware labels and keyboard navigation
add no permission and no data flow. Keyboard use changes no data boundary, and Escape deliberately
cancels a delete waiting for its second press before it closes a panel or the window.

## Dependency and release limits

The npm dependency tree is locked by `package-lock.json`, but the project does not configure a
continuous dependency vulnerability scanner. Downloaded components are not all signed or checksum
verified. Release signing depends on CI secrets and is not guaranteed for every build. Do not treat
an unsigned artifact as a signed release.

Interface languages are measured rather than guessed. `scripts/lang-audit.js`
(`npm run lang:audit`) is a read-only tool: it counts the localised strings in the tables and call
sites and reports the gaps between French, English and Russian. It currently reports 2218 strings and finds no gap between the three languages; it
writes nothing to the repository and adds no interface language, so a new language remains a
deliberate, measured decision.

## Reporting a security issue

Please avoid posting secrets, personal data, or an exploitable vulnerability in a public issue.
Use the repository host's private vulnerability reporting channel when available. Include the
affected version, operating system, reproduction steps, and impact without attaching real keys or
private user data.
