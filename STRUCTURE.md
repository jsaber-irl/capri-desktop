# Capri Project Structure

## Architecture

Capri is an Electron desktop application. The Main process owns windows, configuration, system
services, filesystem operations, and external connections. Renderer pages draw the desktop pet,
menus, chat, and dedicated windows. Preloads expose a small set of capabilities through
`contextBridge`; Renderer modules call those capabilities through IPC rather than importing Node.js
or Electron directly.

Typical flow:

```text
user action or hook
        ↓
Renderer component → preload capability → Main IPC handler
        ↑                                      ↓
UI update / result ← service module ← OS, filesystem, local service, or provider
```

Provider calls may transmit the prompt, conversation context, image, or audio required by the
selected feature. See [SECURITY.md](SECURITY.md) for the data boundaries and known limitations.

## Project map

```text
capri-desktop/
├── assets/                 Character art, fonts, icons, sounds, voices, and bundled music tracks
├── build/                  Installer customization
│   └── mac-update-helper.sh Fixed macOS bundle staging and rollback helper
├── docs/                   Screenshots and feature illustrations
├── hooks/                  Claude Code, Codex, Antigravity, OpenCode and Freebuff hooks
├── mods/                   Local `.capri-mod` files; `bundled/` holds the four starter colour sets that ship with her
│   └── catalog.json        The curated list the directory window shows (data only, read-only)
├── scripts/                Development, setup, demo, release, and hook-install scripts
│   ├── create-update-manifest.js  Asset hashing and Ed25519 manifest signing in CI
│   ├── generate-update-key.js      Offline Ed25519 key-pair generator
│   ├── install-*-hooks.js          Per-assistant hook installers (Claude Code, Codex, Antigravity, OpenCode, Freebuff)
│   └── lang-audit.js               Localised strings per file and language (npm run lang:audit)
├── src/
│   ├── main/               Electron Main process and platform/service adapters
│   │   ├── main.js          Startup, windows, IPC registration, tray, lifecycle
│   │   ├── data-mods.js     Validated local palette/accessory mods, previews and saved-version history
│   │   ├── skins.js         Data-only .capri-skin PNG layers, one active, stored under mods/skins
│   │   ├── chess-game.js    Chess rules, SAN and in-memory position snapshots
│   │   ├── chess-window.js  Chess window, guarded commands and state publication
│   │   ├── games-window.js  Local game windows, reaction allowlist and column-move delivery
│   │   ├── game-reactions.js  Reaction switch, 20 s apart and 30 a window session
│   │   ├── game-commands-window.js  Per-game command profile editor window
│   │   ├── music-player.js Fixed-size mini-player window, sources panel, local-track requests and playback IPC
│   │   ├── music-control.js Shared media controller and platform reader adapters
│   │   ├── lyrics.js  LRCLIB lyrics lookup: exact record, search fallback, no key or account
│   │   ├── browser-media.js  Safari/Chrome/Edge/Brave/Vivaldi tab reader for music sites (macOS)
│   │   ├── browser-tabs.js   Allowlisted tab list and the verified media-tab close
│   │   ├── config.js        Persistent user configuration
│   │   ├── assistants.js    The assistants she can watch, their hooks and the watched set
│   │   ├── assistant-apps.js  Brings an assistant's own application forward from the action line
│   │   ├── structured-memory.js  Structured local memory store
│   │   ├── privacy-tools.js Local Markdown import/export, inventory, retention, deletion receipts and purge
│   │   ├── screen-memory.js One explicit screenshot, its index entry and orphan detection
│   │   ├── data-window.js  Data-management window, folder dialogs and guarded IPC
│   │   ├── mods-catalog.js Curated catalog reader, local star ratings and the bounded HTTPS mod download
│   │   ├── mods-window.js  Mods directory window, previews, stars and its sender-checked IPC
│   │   ├── draw-window.js  Drawing window, validated local files and autosave
│   │   ├── editor-window.js  Local Finder-like file browser, text editor, image editor and PDF reader
│   │   ├── computer-control.js  Permission-gated primary-screen capture, cursor overlay, and click adapter
│   │   ├── action-guard.js      Desktop action journal, profiles, hourly/task limits, session maximum, and global stop
│   │   ├── action-menu.js       "Capri's actions" tray submenu, built once for the tray and the tests
│   │   ├── tray-sections.js     The six tray sections, their order and separators
│   │   ├── menu-state.js        Which options the current platform can actually offer
│   │   ├── job-cancel.js        Cancel token and registry of running PC-care jobs
│   │   ├── refusals.js          One refusal vocabulary (fr/en/ru) shared by the guard, desktop control, the mover and the PC adapters
│   │   ├── action-journal-window.js  Read-only action journal window, filters, refresh and export
│   │   ├── action-journal-export.js  Bounded JSON export of the six journal fields
│   │   ├── games-window.js Allowlisted independent local-game windows
│   │   ├── version-window.js Update window and confirmed install IPC
│   │   ├── update-manager.js HTTPS release lookup, signature/hash validation and download
│   │   ├── update-helper.js Revalidates the handoff and starts platform installation
│   │   ├── update-public-key.pem Embedded Ed25519 release-verification key
│   │   ├── setup.js         AI provider/key setup and encrypted credential handling
│   │   ├── brain-picker.js  Provider-first registry: local, free, paid, own address and no AI, with presets
│   │   ├── personality.js   personality.md: her default, the edit, the reset, and the rules fixed in code
│   │   ├── system.js        Allowlisted OS actions, including chat PC care
│   │   ├── devices.js       Windows audio/radio/USB/brightness/Game Bar adapters
│   │   ├── setups.js        Saved window and audio workspace layouts
│   │   ├── unkeep.js        PC-care inspection and cleanup operations
│   │   ├── apps.js          Application discovery and launching support
│   │   ├── files.js         Local file search and opening
│   │   ├── documents.js     Safe text-document creation
│   │   ├── llm.js           AI provider requests
│   │   ├── web-search.js    Browser searches and short Wikipedia answers
│   │   ├── translation-window.js  Compact page/document translation window IPC
│   │   ├── translator.js    Translation providers and ordered batch segments
│   │   ├── translation-page.js  Public-page fetch, readable blocks and page results
│   │   ├── translation-document.js  Local HTML/Markdown/text translation and preview building
│   │   ├── active-page.js / active-page.ps1  Read-only active browser tab detection
│   │   ├── stt.js / tts.js  Speech recognition and synthesis
│   │   ├── ears-local.js    Her own ears: sherpa-onnx model families, the folder scan, the Auto picker and one local run
│   │   ├── sizes.js         Her five sizes, Tiny to Giant (the tray and the ring read this list)
│   │   ├── voice-settings.js  Validated pitch, speed, robot, glitch and layer settings
│   │   ├── voice-diagnostics.js  Bounded voice health record: engine, cache, speeds, 20 failure codes
│   │   ├── diagnostics.js   Capability report, including the voice block
│   │   ├── screen.js        Screen capture and display support
│   │   └── bridge.js        Loopback coding-assistant hook bridge
│   ├── renderer/
│   │   ├── js/              Pet, chat, menus, and feature components
│   │   │   ├── app.js       Renderer composition and lifecycle
│   │   │   ├── chat.js      Chat, intent routing, replies, and action offers
│   │   │   ├── care.js      PC-care intent parsing and review flows
│   │   │   ├── breaks.js    Idle-aware health-break reminders
│   │   │   ├── brain.js     Hook events to reactions: sessions, tools, turns and the mission report
│   │   │   ├── lines.js     Her lines in French, English and Russian, and each assistant's own wording
│   │   │   ├── hands.js     Window and message actions
│   │   │   ├── eyes.js      Screen-vision flow
│   │   │   ├── ears.js      Voice input and conversation flow, and the local WAV path
│   │   │   ├── wav.js       A recording written as a 16 kHz mono WAV for the local models
│   │   │   ├── presence.js  Sizes, riding the pointer, wandering onto a window, the Quiet gate and the four orders
│   │   │   ├── reminders.mjs Reminders and timer scheduling
│   │   │   ├── ring*.js     Circular menu and its UI
│   │   │   ├── nav-keys.js  Keyboard decisions, group walking and focus trap for the hub and the ring
│   │   │   └── panel.js     Chat, status, and notification panel
│   │   ├── styles/          Overlay, menu, and dedicated-window styles
│   │   ├── games/           Standalone tic-tac-toe, Connect Four, rock-paper-scissors and 2048 logic, plus the command profiles (commands.js)
│   │   ├── index.html       Main overlay document
│   │   ├── chess.html / chess-ui.js / chess.css  Chess board, history navigation and orientation
│   │   ├── game.html / game.js / game.css        Tic-tac-toe, Connect Four, rock-paper-scissors, 2048 and Pong game windows
│   │   ├── game-commands.html / .js / .css        Per-game command profiles and the reaction switch
│   │   ├── mods-directory.html / .js / .css       Curated mods directory: previews, stars and one button per mode
│   │   ├── editor.html / editor.js / editor.css  Finder-like file browser, text reader/editor, image editor and PDF page viewer
│   │   ├── action-journal.html / .js / .css        Read-only action journal with outcome filters and search
│   │   ├── computer-control.html / .js / .css     Compact live preview, target proposal, and control panel
│   │   ├── computer-confirm.html / .js / .css     Lower-right allow/refuse prompt for a pending click
│   │   ├── computer-cursor.html / .css             Transparent click-through cursor overlay
│   │   ├── music-player.html / music-player.js / music-player.css  Local and system media controls
│   │   ├── translation.html / translation.js / translation.css  Conversational page/document translator
│   │   ├── music-library.js Shared bundled MP3 catalog and local asset URLs
│   │   ├── hub.html         Main settings window
│   │   ├── terminal.html    Command terminal
│   │   ├── call.html        Voice-call window
│   │   └── version.html     Signed update status and controls
│   ├── preload.js           Narrow API for the main overlay
│   ├── data-preload.js      Data/Markdown window API
│   ├── draw-preload.js      Drawing window API
│   ├── editor-preload.js    File-editor window API
│   ├── computer-control-preload.js  Narrow preview, proposal, cancellation, and pointer-action API
│   ├── computer-control-confirm-preload.js  Allow/refuse access to the one pending click plan
│   ├── games-preload.js     Local-game window API
│   ├── game-commands-preload.js  Per-game command window API
│   ├── mods-preload.js      Mods directory window API (list, install, rate, close)
│   ├── version-preload.js   Narrow update-window API
│   ├── hub-preload.js       Settings-window API
│   ├── terminal-preload.js  Terminal-window API
│   └── prepare-preload.js   Setup-window API
├── tests/                   Node built-in tests, including privacy, drawing, file editor and game logic/IPC
├── package.json             Scripts, dependencies, build targets, packaging
├── SECURITY_AUDIT.md        Update-channel threats, protections and limits
├── HOOKS.md                 Installing, accepting and troubleshooting the hooks of every assistant
└── README.md                Installation, usage, features, and developer guide
```

Some platform helpers are JavaScript, PowerShell, or Python. Files are grouped by service and
feature rather than by UI screen alone.

### Data mods and mode editing

### The mods directory window

`mods-catalog.js` reads `mods/catalog.json` (read only, at most 256 KB, at most 100 entries) with a
strict schema: an allow-listed key set, a format number, unique ids, and exactly one source per entry
— a relative `.capri-mod` inside the catalog folder, or an HTTPS address without credentials. A path
that leaves the folder, an absolute path, a `.`/`..` part or a non-`.capri-mod` name is refused. Each
entry's local file is validated with the same `validateMod()` an import uses, and its card preview
comes from `modPreview()`, so a file that fails or whose id differs from its entry is listed without a
picture. `mods-window.js` is the window itself, built like the game windows: its own page, the narrow
`mods-preload.js`, one snapshot per load, and `mods:directory-install` / `mods:directory-rate` behind
the trusted-sender check. It installs nothing itself: Main passes `install` and `rate`, and Main owns
the mods folder, the import and the configuration. A shipped entry installs from its own file; an
entry with an address goes through `fetchModBytes()` — HTTPS only, a redirect to anything else is
refused, a declared or real size above 512 KB is refused, a 20-second limit stops a hanging request —
then the bytes go to a private temporary file, through the normal import, and the file is removed
whatever happens. Stars live in `mods/ratings.json` (0600) and are local: 0 clears a rating.

`data-mods.js` also serves the starter modes that ship in `mods/bundled/` (beside the sources, or in
the packaged resources): `bundled()` validates each file with the import schema and returns a name, a
validated preview and an `installed` flag, never a path; `installBundled()` takes only a strict id and
hands the file to the normal import, so it lands in the user's mods folder with the same validation,
backup and manifest rules. The starter folder is read only, and a file that fails validation is left
out of the list. The Mods tab shows them with the same `modPreview()` card and one **Install**
button, and a colour mode has an **Export…** button beside **Edit** and **Remove**.

`data-mods.js` validates `.capri-mod` data, stores the active mod manifest, applies edits, and keeps
up to 50 previous file versions per mod under the user's `mods/.history/<id>/` directory. Its
history API validates a selected snapshot before restoring it and snapshots the replaced version as
well. Main exposes update/history/restore through sender-checked IPC and refreshes the overlay
configuration after a successful change. `exportMod` re-reads and validates an installed mod, then writes a copy with mode 0600 to the destination the user picked, refusing an existing file; Main exposes it through the same sender-checked overlay. It also supports `kind: "music"` modes with legacy
home-relative paths, direct HTTPS sources, and local file/folder paths recorded in the private mod
manifest after native selection. Main turns local track IDs into a guarded
`capri://music/<mode>__<track>` source and resolves selected paths only for enabled modes. The
circular Mods tab can create a music mode from one selected file or a folder. The mini-player catalog merges active music modes with its
bundled tracks and can refresh when a mode is enabled or removed. The circular menu's Mods tab contains the editor; the
system tray's **Settings → Mods → Edit modes…** opens that same tab, with a rule between each installed mode. Palette values have
colour pickers for effect colours and numeric controls for hue, mix, saturation, and brightness.
Accessory editing includes a scaled Capri preview that can be dragged, pixel-exact X/Y inputs, and
size sliders. The card is wider than other circular-menu cards, stays vertically centered after
asynchronous content loads, and its body scrolls when the content exceeds the viewport.

### Where her answers come from, and her personality

`brain-picker.js` is the provider-first registry the settings window is built on: five modes
(**on this PC**, **free tier**, **paid**, **your own address**, **no AI**) and one entry per service,
with the provider id `llm.js` uses, a preset model, and which ones hand out a free key (NVIDIA Build
is in the free tier for that reason). `hub.js` builds its service list from that registry and adds
each service's mode to what it tells the page; the page asks for a mode before listing services, and
that mode row is the choice of mind (the old three-button row is gone); `patchFor` writes `noMind` when **no AI** is picked
and clears it when a mind is picked again, and `chat.js` answers from her own lines in that mode
without calling a provider. The registry neither reads a key nor reaches the network: the connection
test stays in `main.js` (`useProvider`).

`personality.js` owns `personality.md` in her data folder: the default text, the size-checked 0600
write through a temporary file, and **Reset to her default**. `SAFETY_RULES` is fixed in code and
`compose()` always puts it after the file's text, whatever the file says. Main reads it once and
sends the composed prompt as `personality` in the overlay's config, which `chat.js` puts in her
`persona()`; the settings window's card only edits the file, through `hub:personalitySave` and
`hub:personalityReset`, and a save pushes the new config to the overlay at once.

`modPreview()` gives every installed mod a validated preview for the Mods tab: a palette becomes two
`#rrggbb` colours and a hue, an accessory becomes the embedded PNG or an HTTPS image with its host
and its clamped layout, and a music mode becomes a track count; a relative source path is never
handed to the renderer. `skins.js` adds the `.capri-skin` appearance format beside the mods: one
file holding 1–8 PNG layers at the sprite's own 240×420, each at most 96 KB and 512 KB of PNG in a
file of at most 768 KB, a `blend` of `normal` or `add` and an allow-listed key set. It checks the
PNG signature and the real IHDR dimensions, stores `<id>.capri-skin` under `mods/skins/` in 0600
with the active id in `skins.json`, replaces the active skin when another is enabled, refuses a
reinstall and leaves no file behind on uninstall. The renderer merges the active skin's layers after
the appearance mods on the existing accessory layer, so they follow her move, turn and scale; a
layer that fails to load leaves her as she was, and no skin can execute code or reach the network.

## Main flows

### Startup and configuration

`src/main/main.js` acquires the single-instance lock, initializes configuration and services,
registers IPC, creates the transparent overlay and tray, and starts watchers. `config.js` persists
settings in Capri's user-data directory. Before configuration reaches a Renderer,
`rendererConfig()` removes API key values. `setup.js` seals new keys with Electron `safeStorage`
and exposes `openKey`, the unsealing function Main uses for those keys on later launches.
**Restart Capri** in the tray or the circular menu calls `app:restart`: `restartCapri()` flushes
pending configuration, calls `app.relaunch()` and quits normally, so the new process loads the
source tree on disk.

### Renderer composition

`src/renderer/js/app.js` creates the shared objects (Capri, panel, brain, chat, reminders, voice,
PC controls, and menus), wires their callbacks, and applies configuration updates. Components such
as `care.js`, `breaks.js`, `eyes.js`, and `jealousy.js` keep feature-specific behavior out of the
composition root.

Chat parses explicit requests in `chat.js` and `care.js`. It performs low-risk actions through
preload capabilities and presents buttons for actions requiring review. `preload.js` forwards
those requests to named Main handlers, which delegate to service modules such as `system.js`,
`devices.js`, `setups.js`, and `unkeep.js`.

### Assistant monitoring

Each supported assistant (Claude Code, Codex, Antigravity, OpenCode, Freebuff) gets one command
written into its own settings file by `scripts/install-*-hooks.js`, which keeps other hooks, backs up
an existing file and removes only its own entry. The command posts a trimmed event to the loopback
bridge (`src/main/bridge.js`, `127.0.0.1:47823`); Main forwards it to the overlay, where
`renderer/js/brain.js` turns it into her reactions. Hooks observe only: no hook output, no approval,
no blocking. Every application also keeps its own approval step (Claude Code and Codex `/hooks`,
Freebuff's **Settings → Hooks**, Antigravity's new conversation, OpenCode's restart), which Capri
does not and cannot perform.

Sessions carry the assistant that produced them (`codex:`, `agy:`, `opencode:`, `freebuff:`, or none
for Claude Code); `config.assistants` (validated by `src/main/assistants.js`) lists the ones she
follows at once, and `brain.js` ignores the rest except for a rival line. Because Freebuff reports
neither a prompt nor an end of turn, a task opens at its first tool and closes after 45 seconds
without a completed tool, which is what feeds the local mission log and the report card.

### Music player and bundled tracks

`src/renderer/music-library.js` is the single allowlisted catalog for the five bundled songs in
`assets/songs/`. The mini-player loads these assets through Capri's local application protocol and
handles browser audio playback and its controls in `music-player.js`. Chat recognizes explicit
play requests by matching a bundled title, then calls a narrow preload capability; during a voice
call the existing transcript-to-chat flow uses the same route. Main validates the overlay sender
and catalog ID, opens the mini-player, and reports success only after its renderer confirms that
`audio.play()` started. This keeps arbitrary paths and remote URLs out of the playback request.
If the browser script has no catalog at startup, the mini-player requests the fixed catalog through
its sender-validated preload IPC, then signals readiness before Main dispatches queued playback.
The selector is populated from that catalog, and playback acknowledgements are returned only after
the audio element's `play()` promise resolves; asynchronous audio errors update the visible player
state without changing the catalog or accepting arbitrary file paths. The player's own document
remembers the last reader and position in `localStorage` under `capri.music.last` (`version: 1`, a
sanitised service name, a catalog id only for the local catalog, a bounded position, a timestamp)
and offers **Resume at m:ss** on reopen; anything malformed is ignored, and it never autoplays,
never opens the window and keeps no title, address or path.

A desktop player is read by `music-control.js` through macOS's own **Now Playing** session
(`MediaRemote`, the state Control Center shows) with a short JXA script: the player's bundle
identifier, title, artist, album, duration, position and rate, plus a tiny artwork signature. The
full artwork is fetched once per track and shrunk with `sips`; a command re-reads the session
first and is refused when another app took the sound. `music-player.js` exposes the lyrics IPC;
`lyrics.js` reads LRCLIB with the title, artist, album and duration, without a key or an account,
and the renderer receives the words, never a token.

The card is a fixed 600×400 window with no resize channel in either direction: it is opened at that
size, Main exposes no size request, and only dragging its background moves it. The heart and repeat
buttons are disabled when the current reader cannot honour them — a favourite is Capri's own list,
so it is limited to bundled/local tracks, and repeat needs a reader that exposes it. Starting Capri
never opens the card by itself: with **Open the music mini-player automatically** enabled,
a playing session must be confirmed at startup (and again when a track starts) before it appears.

Web playback is read from the user's own browser instead of a Capri-hosted page.
`browser-media.js` lists the tabs of a running Safari, Chrome, Edge, Brave or Vivaldi through
AppleScript, keeps only allowlisted music hosts, and probes the page's Media Session metadata and
media element. Play/pause and seeking act on that same element. A tab whose page refuses the
browser's Apple Events JavaScript setting is listed read-only, with its title and the reason, rather
than being driven.

`browser-media.js` reads the page's Media Session rather than scraping it: three pure helpers pick
the artwork (the largest up to 1024 pixels, the smallest above it as a fallback, https or data URLs
only), make a position or duration that is missing, negative or beyond 24 hours safe and clamp the
position to the track, and read the playlist name; `music-control.js` shares one
`parseSessionMetadata` with the native, MPRIS, GSMTC and browser adapters. Local fixtures for
Spotify, Deezer and YouTube Music pin that parsing in `tests/media-metadata.test.js`; playing each
service in a real browser on each system remains a manual check. `browser-tabs.js` holds the
verified media-tab close: on macOS it reads the tab list, requires exactly one tab with that exact
address, closes it by its own window/tab position, reads the list again and only reports `closed`
when the address is gone (two matching tabs are `ambiguous` and nothing is closed); Windows reuses
the UI-Automation helper on the foreground tab, verifies by re-reading the tab count and asks you to
bring the tab forward when it is not the frontmost, and Linux or a browser without an adapter
refuses with the shared sentence. The mini-player exposes it as the header ⊘ button and a **Close the tab**
row action, disabled with the reason when the adapter is missing.

### Page and document translation

`translation-window.js` owns a single compact window with two paths. For a web page,
`active-page.js` reads the foreground browser's active tab (AppleScript on macOS, UI Automation on
Windows). On macOS it identifies the browser through `lsappinfo` (no Automation permission needed),
remembers it before Capri takes focus, and asks only that browser for the active tab address. When
macOS refuses the Apple Event, the renderer offers an "Allow in macOS Permissions" action that opens
the macOS Permissions window on the matching browser target and sends the explicit permission
request there; the window still accepts a pasted address when no browser can be read.
`translation-page.js` fetches only public HTTP(S) addresses, follows redirects manually so a page
cannot bounce into a private network, strips scripts/navigation/footers, and keeps headings,
paragraphs and list items as ordered blocks. `translation-document.js` translates local HTML while
preserving block structure, inline tags and tables, translates Markdown outside fenced code, and
reduces RTF to readable text. Local images are inlined as data URLs into a sanitized preview shown
in a sandboxed frame; the source file is never modified. Both paths report real read/scan/translate
progress over sender-checked IPC, and errors return a stable code so the renderer can answer in
Capri's voice rather than exposing provider text. `translation:save` opens a native save dialog and
writes only the last successful result; `translation:openResult` opens that file or a temporary copy.

Factual questions recognized by `chat.js` use `webAnswer` through preload and a sender-validated
Main IPC handler. `web-search.js` queries the fixed Wikipedia Action API in the selected language,
returns a bounded plaintext extract with its article URL, and leaves explicit general web searches
on the existing browser-opening path.

### Platform services

Keep operating-system behavior in Main-process service modules. `system.js` exposes named PC
operations and delegates platform-specific work to adapters. `apps.js` and `launch.js` resolve
applications; `files.js` handles local file search; `mover.js`, `windows.js`, and `screen.js` handle
window/display operations. Provider, media, voice, translation, and chess behavior also live in
separate service modules.

### Data tools and Markdown

The More menu and system tray open `data-window.js`; the system Settings menu has a data/privacy
entry as well. `data-preload.js` exposes only data-tool operations. `privacy-tools.js` reads existing
configuration, conversation, bond, reminder, and structured-memory stores. It imports selected
Markdown files into structured memory without an AI call, exports selected categories to a new
folder without overwriting, supports individual/category deletion, applies the global or
per-category retention to dated structured memories, previews that policy without deleting
anything, keeps a bounded receipt of each deletion in `purge-receipts.json` (at most 20 records:
operation, date, scope, per-category counts, relative file names and no stored value) that the
window can export as JSON through a sender-checked save dialog, and verifies the scope of a full
`userData` purge. Native directory and
confirmation dialogs are owned by the Main process.

`screen-memory.js` is the one store a screenshot can enter, and only from **Capture** in that
window: `data-tools:capture-screen` checks the sender, a native confirmation names the folder and
the retention, the frame comes from the existing `screen.js` capture with the overlay hidden and the
same macOS gate, and the JPEG (signature checked, at most 8 MiB) is written under `screen-memory/`
in 0600 with a `screen-memory.json` index in 0600 holding a bounded label, its date, size and expiry.
The inventory lists it as its own category with provenance and orphans (a picture without a valid
entry), individual and category deletion cover it, the retention preview and apply accept a `screen`
duration, the full purge counts it, and the receipts name only relative files. The periodic vision
path cannot reach it.

### Drawing and local games

`draw-window.js` owns a dedicated drawing window and validates bounded normalized strokes before
autosave, save, or open. `draw-preload.js` exposes only drawing operations; `renderer/draw.js` handles
pointer input, Canvas rendering, undo/redo, and PNG export. Drawings autosave under Capri's
user-data directory. The explicit recognition action sends a bounded PNG through its dedicated
IPC handler, converts it to a resized JPEG in Main, and calls the currently configured `llm.see`
provider (the optional `visionProvider` config may differ from the chat provider). If a selected model
rejects image input, `llm.js` uses same-provider models advertising image input; for Pollinations it
reads the Gen model catalog and calls the Gen API, while regular text chat keeps the legacy keyless
endpoint. NVIDIA Build exposes curated free vision-model choices in the Senses tab. A successful description is routed through the Main command event to the
overlay's chat, where it is included as context for a natural-language answer. The drawing window
reports provider failures without silently retrying elsewhere.

`editor-window.js` owns the local file window: a Finder-like browser of the computer with a
text editor, an image editor and a PDF reader inside it. `action-journal-window.js` owns the
read-only journal window: a sandboxed page whose handlers return `actionGuard.entries()`
(newest first, at most 500) and write an exported copy through a native save dialog; it cannot
clear or edit the journal. `action-journal-export.js` keeps the export to the six guarded fields,
the newest 500 entries and a dated JSON file name. Main lists a folder with every entry (name, kind, size, date, hidden and
symlink flags), exposes the existing home/desktop/documents/downloads/pictures/music/videos
shortcuts, previews images at any size, opens any existing file with the system application, and
creates one folder at a time after validating its name. A PDF opens in a page-by-page reader
(pdf.js loaded from the local `node_modules`, its worker on the same `capri://` origin): page
navigation, a page number field and zoom. Pages can be turned a quarter at a time or removed from
the copy; `pdf-edit.js` applies those edits with `pdf-lib` and writes the result only through a
native save dialog, leaving the opened file untouched. A button still opens
the original in its own application. An image opens in an integrated viewer with zoom, quarter-turn rotation and a
horizontal mirror; **Copy PNG…** renders the result to a PNG copy beside the original through a
native save dialog, leaving the original untouched. Every file opens and can be edited,
whatever its type and size: bytes that are UTF-8 text are read as text, anything else one
character per byte (latin1), so it is written back unchanged; a character that is not one byte
(0–255) is refused on save rather than changing the file, and a file past 4 MB is flagged as slow
rather than refused. A binary file opens in a page-by-page hex view (offset, sixteen bytes and
their ASCII), where each byte is edited in place with two hex digits, and a **Text** switch
to edit the bytes one character each; a text file has no hex view.
`renderer/editor.js` draws the sidebar, breadcrumbs, search, list/grid views and inspector, and only
shows and changes what Main returns. `editor-preload.js` exposes start, list, read, preview, mkdir
and openExternal beside open, save, save-as and a dirty flag; every handler verifies the calling
window and main frame. Closing with unsaved changes asks first. The window keeps the title
**Capri // Files** whatever file is open; the open path is shown in the page's breadcrumbs.
The window opens from the system tray's **Tools** submenu and from the circular menu's **Tools**
section, and it never contacts an AI provider or the network.

`refusals.js` holds the one sentence each refusal rule shows, in French, English and Russian: the
action guard, `computer-control.js`, `mover.js`, `system.js`, `unkeep.js`, `devices.js`, `setups.js`
and `cleanup.js` take their wording from it instead of writing their own, so a rule reads the same
wherever it stops an action, and an action with no adapter on the platform is refused by name
rather than by a silent failure or a bare `false`. `refusedResult()` builds the answer those helpers
return, the table gained one rule (`not-ours`, for something that is not hers to remove), and the
chat's PC-care flow shows that sentence in every mutating action instead of announcing a refusal as
done.

`computer-control.js` owns the optional control window, primary-display capture, permission gate,
coordinate validation, and platform pointer adapters. `action-guard.js` is the one gate in front of
that path: it holds the saved profile (`locked`, `cautious`, `normal`, `autonomous`, `unlimited`),
the hourly limit on executed actions, the excluded screen rectangles, the user's global stop and a
short in-memory undo stack. `zone-picker.js` covers the primary display with a transparent overlay
so a drag becomes one of those rectangles. The
control service asks it before capturing the screen, again before showing a proposal and once more
immediately before the platform adapter runs; a refusal clears the pending plan and records a
reason. `hands:type` and `hands:prepare` ask it too, so typing stops with the same switch. `Ctrl+Alt+X`
and the tray stop a pending plan, the moving cursor, further clicks and typing until the user
resumes; the same stop puts back a window `mover.js` is holding and refuses a new grab until
resume. The same stop cancels a running PC-care job between its steps through `job-cancel.js` (a
cancel token and a registry of running jobs): a cleanup, a duplicate scan or trash, a saved-setup
launch, a rescue, game mode (saving the apps it must restore), update-all (stopping the
package-manager child while keeping finished installs) and the data window's remove-all check the
token between two items, answer with the shared `stopped` sentence and journal a `cancelled` entry
with a short label. A stopped user is refused anything that changes the PC, while read-only checks
still answer. Each outcome is appended to `action-journal.json` in Capri's user-data folder with a short
target label only, bounded to 500 entries and stripped of control characters. `rememberUndo()`/`undoLast()`
keep at most twenty inverses for five minutes in memory; volume changes, `system.arrange()` window
placements, brightness, microphone mute, the default audio output, the Wi-Fi/Bluetooth radios, a
window moved to another screen, minimise-all, the system theme, game mode, a startup app and an
overwritten saved setup register one (the undo closure is kept out of the IPC reply); `main.js`
names each inverse, and the tray's **Undo the last action** runs the newest one and journals it. A
refused action registers none.
The same paragraph's click path remains confirmation-first: a proposal alone never clicks. Explicit click requests in `chat.js` route
through a validated overlay IPC handler to this window; voice-call transcripts share the chat path.
The dedicated preload exposes status, snapshot, click proposals, cancellation, resizing, and
confirmed click requests. A separate transparent BrowserWindow animates the bundled Capri cursor
GIF over the actual desktop with mouse input ignored. The compact panel shows a local screen preview.
Each proposed click also opens a lower-right allow/refuse window with a separate narrow preload;
Main verifies its sender and the pending plan ID before acting.
macOS requires Accessibility, Screen Recording, and a successful explicit System Events permission
probe. Windows uses user32 via a fixed PowerShell command; Linux uses `xdotool` when installed. The
current adapter targets the primary display and a single confirmed click per request. Both desktop
control and its compact preview default to off. A persistent `computerControlPreview` preference
independently shows or hides the compact preview panel; enabling desktop control opens that panel
when the preference is on.
System-tray configuration now lives in six sections — **Capri AI**, **System**, **Interaction**,
**Appearance**, **Personality**, **Tools** — built by `tray-sections.js` without changing their
underlying config keys.

`games-window.js` opens independent, work-area-bounded windows for allowlisted game IDs.
`renderer/games/` contains standalone logic for tic-tac-toe, Connect Four, rock paper scissors and
2048; `renderer/game.js`
provides their localized UI, delayed tic-tac-toe and Connect Four responses, cancels its timer on
reset/page close, and reports 2048's target and no-moves outcomes. Connect Four keeps its grid in
that renderer: a column named in chat or during a call is bounded by Main to 1–7, delivered to the
open game window through sender-checked preload IPC, and the window reports whether it applied the
move. `games-preload.js` exposes a close request and allowlisted reaction requests that Main
forwards to the overlay. The separate chess service records SAN and
position snapshots; it also supports either player color and a local opening move when Capri plays
White. `chess-ui.js` renders the move list, read-only position navigation, and visual board rotation
without changing the live game position. Chess reactions are derived from validated game results.

`renderer/games/commands.js` holds the per-game command profiles, read by both the renderer and
Main: `gameCommands` in `config.js` keeps at most eight phrases per action and sixty characters
each, a phrase is matched against the whole message with accents, case and apostrophes ignored,
`{n}` accepts a digit or a word, movement is bounded to the game's own range and every literal
character is escaped so a phrase is never a pattern. A start, move, reset or stop command reaches
only the window that is already open, through sender-checked IPC (`games:move-tictactoe`,
`games:local-command`); `game-commands-window.js` edits the profiles with its own narrow preload.
`game-reactions.js` is the one gate for reaction lines: `gameReactions` is read in Main, two lines of
the same game are at least 20 seconds apart, a window session sends at most 30, end-of-game lines
skip the interval but still count, and a new window or board resets the session. With the switch off
the renderer drops the line as well, so nothing is shown or spoken.

`renderer/js/app.js` loads the required main sprite and optional animation frames. `renderer/js/sprite.js`
fits the rendered character scale to unusually short work areas while retaining the configured
preferred scale. Optional close-up
assets fall back to available images; image-load errors include the failing asset path for diagnosis.

### Updates

`version-window.js` hosts the update interface and validates its IPC sender/frame. `version-preload.js`
exposes only state, check, download, mode, install, repository, and subscription operations.
`update-manager.js` calls the fixed GitHub Releases API, validates the signed manifest and
platform-specific asset, downloads to Capri's user-data folder, and verifies SHA-512. The embedded
public key is in `update-public-key.pem`; the private signing key is supplied to GitHub Actions as
`CAPRI_UPDATE_PRIVATE_KEY` and never enters the app package.

`update-helper.js` verifies the signed handoff and file a second time. Windows launches the
per-user NSIS installer after Capri exits. macOS validates archive paths, then starts the fixed
`build/mac-update-helper.sh` from application resources; the helper stages beside the app, preserves
Gatekeeper quarantine, swaps the bundle, and restores the previous bundle if startup cannot be
confirmed. Update modes are persisted in `config.js`: Automatic checks and downloads, Manual waits
for the user, and Disabled prevents updater requests.

`scripts/create-update-manifest.js` creates and signs release metadata after build artifacts exist.
`.github/workflows/release.yml` runs tests, builds platform packages, and signs/publishes only from
the `v2` branch. See [.project/others/UPDATES.md](.project/others/UPDATES.md) and [SECURITY_AUDIT.md](SECURITY_AUDIT.md)
for key setup, release steps, and known limits.

### Gaming Mode

The `gamingMode` configuration value is toggled from the circular menu or system tray. The renderer
shows an active status badge and gates autonomous activity, health-break prompts, visual
observation, rhythm reactions, and PC reactions. It does not detect running processes or activate
automatically.

### Hologram mode

The system tray's **Hologram** checkbox, directly under **Bring her back** / **Put her away**, saves
`hologram` in `config.js`, so the choice survives a restart; turning it on first brings her back if
she was put away, then the flag is saved. `app.js` passes it to `Capri.setHologram()` at startup and
on every configuration update.
 In the renderer, `capri.js` forces her existing sleep
state and reasserts its dim, glinting look after a move; `wake()`, `setMode()`, `perform()` and
`react()` ignore anything but that sleep. Her feelings and dialogue pause with her: `heart.js` stops
advancing her mood and ignores messages, pointer events and remarks; `panel.js` drops new lines
except a coding-assistant permission request (`alert`), a chat you opened yourself (`kind: 'chat'`,
only produced by her chat), and a setup/configuration panel you launched (`config: true`, set by
`setup.js`, the settings guides and her customisation), and hides the ticker; a bare `guide` — her
welcome, menu tours and automatic prompts — stays paused. `speech.js` stays silent except for that
chat.
 The `onHologram` callback in `app.js` also removes the panel on screen and stops any speech.
Her mood values are kept, not reset, so turning the checkbox off wakes her and shows how she
already felt. Reminder notices and those two exceptions still appear; all other panel dialogue,
including coding-assistant messages, waits until she is back.

### Voice diagnostics and interruptions

`voice-diagnostics.js` keeps a bounded record in `voice-diagnostics.json` (0600) of the selected
engine and whether it can speak, the device Chatterbox chose, the measured cache, the last
generation (milliseconds and characters a second), the last download speed, the last twenty
repairable failures as codes, and the fallback it recommends; it is fed from `tts.js`, `piper.js`,
`chatterbox.js` and `speech.js` and never records what was said, a key or a provider address.
`diagnostics.js` reports it as a `voice` check, the hub shows it read-only behind
`hub:voiceDiagnostics` and applies the fallback through `hub:voiceFallback`, and the overlay says
the fallback once every ten minutes. In the renderer, `ears.js` compares your own level with hers
(320 ms, 1.8× the listening floor, conversation or call mode), stops her, drops the pending
utterance and calls `onInterrupted`; a `devicechange` listener and a track ending re-open the
microphone cleanly and explain it in fr/en/ru. `speech.js` bounds a synthesis start with
`TTS_START_TIMEOUT_MS` (15 s) and then lets the system voice speak. The preparation window's single
**My voice** screen writes `ttsEngine` through `prepare:voice` and records `voiceFirstDone`, so the
question is asked once.

### Her ears on this computer

`ears-local.js` is the one speech engine with no address in it: `MODELS` names the three families
(Parakeet TDT 0.6B for English, the v3 model for 25 European languages, SenseVoice for Chinese,
Japanese, Korean, Cantonese and English), `scanModels()` reads her `ears-models` folder and counts a
sub-folder with `tokens.txt` and at least one `.onnx` file as one installed model, and
`resolveModel()` answers what **Auto** picks: the installed model that covers the language, the
narrowest list first, with `nomodel` and `nolanguage` as answers rather than exceptions.
`cliArgs()` builds the flags of `sherpa-onnx-offline` by finding the encoder, decoder and joiner by
name, `parseOutput()` reads the `"text"` line of its output, and `transcribe()` runs it once per
recording with a timeout and its own error codes (`nomodel`, `nolang`, `noaudio`, `noargs`,
`nobin`, `timeout`, `failed`). `stt.js` routes the `local` engine there: it writes the recording to
`os.tmpdir()` with mode 0600, reads the answer and deletes the file in a `finally`. The overlay
records differently for this engine: `ears.js` taps the microphone as numbers and `wav.js`
turns them into one 16 kHz mono WAV (`encodeWav`, `downsample`, `pcmToWav`), because a local model
reads WAV and nothing else. The **TALK** button in `index.html` does what `Ctrl+Alt+Space` does.

### Her size, her place and her quiet

`presence.js` holds the pure parts of the five sizes and the three behaviours around them:
`SIZES`, `sizeFor` and `scaleFor`; `ridePoint` puts her feet beside the pointer, clamped inside the
screen; `seatBetween` picks one of your open windows and puts her on its top edge; `quietAllows`
says what the **Quiet** switch silences (`life` only — an answer, a reminder and an alert still
come through); and `PHRASES`/`parsePresence` read the four orders she takes herself (`sleep`,
`wake`, `quiet`, `loud`) in fr/en/ru, with a six-word limit and a negation guard so "I can't
sleep" is not an order. The `Presence` class moves `capri.pos` from the pointer the app already
polls and asks `host.windows()` for a seat, at most every 250 ms for the pointer and once a minute
for a window. `outOfReach()` holds the pointer back while she teleports, falls, carries one of your
windows (`holding`), sits in your hand (`dragging`), is hidden or asleep, or is busy with a job, and
`HOLD_MS` (700 ms) keeps the place her own move gave her for a moment after it ends; a pointer that
has not moved no longer writes her position again on every tick. `sizes.js` carries the same five numbers for the tray, and `tests/sizes.test.js`
keeps the two lists equal. `panel.js` gates `life: true` messages on `setQuiet()`, `chat.js` runs
`parsePresence` before any provider is asked (its four answers are in `ORDERS`, fr/en/ru), and
`main.js` writes `quiet` from `Ctrl+Alt+P`, the tray and the ring.

### Tray menu, the hub and the keyboard

`tray-sections.js` describes the six sections and their order and adds one separator between them,
so the tray is built from named arrays instead of one flat list; `main.js` keeps the header (version,
port, mood) first and help, farewell and quit last. `menu-state.js` decides availability:
`PLATFORM_FEATURES`, `platformAvailable()` and `platformCheckbox()` mean window hands, typing, music
awareness, rival-tab closing, window listing, macOS permissions, device control and media-tab close
only appear — or say **Windows only** / **Not available on this system** — where the adapter
exists. In the renderer, `nav-keys.js` holds the keyboard decisions as pure functions (`stepIndex`,
`tabTarget`, `escapeAction`, `isActivation`, `focusables`) plus a group walker and two focus guards:
the hub traps Tab inside its document, moves arrows and Home/End inside a group, activates with
Enter or Space and sends Escape to the armed action, then the open panel, then the window; the ring
uses arrows and Home/End to change sector, Enter to open it, lets forms keep their own keys and is
one tab stop with `aria-current`. A field a card focuses takes the keyboard with
`preventScroll`, so a tall card opens at its top instead of jumping down to that field. Both styles
add an amber `:focus-visible` outline, and neither removes it.

### Tests and scripts

Tests use Node's built-in `node:test` runner. Run all tests with `npm test`; focused scripts such as
`npm run test:chat` and `npm run test:desktop-integration` are listed in `package.json`. Desktop
integration tests may query real devices and sessions and have explicit opt-in environment flags.
The privacy, drawing, file-editor, games, and update tests cover local data operations, validation,
game logic, Ed25519 manifests, SHA-512 downloads, and simulated Electron window/IPC lifecycles; they
do not substitute for interactive cross-platform Electron testing. The newer suites cover the voice
diagnostics and the first-run voice screen (`tests/voice-diagnostics.test.js`,
`tests/prepare-voice.test.js`), a PC-care job stopped mid-run (`tests/pc-care.test.js`), screen memory
(`tests/screen-memory.test.js`), skins and previews (`tests/skins.test.js`), game commands and
reactions (`tests/game-commands.test.js`), the media metadata fixtures and click-through
(`tests/media-metadata.test.js`, `tests/click-through.test.js`), the six-section tray
(`tests/tray-menu.test.js`), the keyboard map (`tests/nav-keys.test.js`,
`tests/hub-keyboard.test.js`) and the language audit (`tests/lang-audit.test.js`).
`tests/hooks.test.js` (`npm run test:hooks`) drives the real loopback bridge with each assistant's
hook script, and covers the installers and uninstallers, the acceptance lines per application, the
watched set, the quiet end of a Freebuff turn and the late completion that must not reopen it.
`tests/assistant-apps.test.js` covers the application each assistant is brought forward through, and
`tests/editor-window.test.js` the Files-window fallback. `tests/opencode.test.js` and
`tests/labels.test.js` cover the plugin and the per-assistant wording.

Useful commands:

```bash
npm install
npm start
npm run dev
npm test
npm run demo
npm run test:hooks
npm run check:llm
npm run lang:audit
npm run voices:demo
npm run dist
npm run dist:mac
npm run dist:linux
```

## Supported languages

The application's supported UI and dialogue languages are French, English, and Russian. System
language detection selects among those languages and falls back to English. A configured AI model
may answer in another language, but that does not mean Capri's interface or local feature messages
support it. `npm run lang:audit` measures what another language would cost from the sources: 2161
localised strings today (2110 in dictionaries, 51 inline triples in three files), and no gap left
between French, English and Russian. The shared tables carry the same message keys in all three
languages; Russian plural entries use `one`/`few`/`many`/`other`, while French and English use two
forms.
