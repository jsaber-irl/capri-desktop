'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const DEFAULTS = {
  scale: 0.6,        // sprite scale, 0.6 ≈ 250px tall (her five sizes: 0.35 tiny, 0.45, 0.6, 0.8, 1 giant)
  ride: false,       // she rides the pointer: her feet follow it, beside it, never on it (presence.js)
  rideOffset: 0.5,   // how far below the pointer she stands while riding, 0..1
  wanderWindows: false, // idle for a while, she moves to the top edge of one of your open windows
  quiet: false,      // her own small talk is off (Ctrl+Alt+P); an answer, a reminder and an alert still come through
  onTop: false,      // she stays over a full-screen game instead of disappearing behind it
  muted: false,
  volume: 0.7,
  lang: 'auto',      // 'auto' follows the system language (Russian, English or French), or 'ru' / 'en' / 'fr'
  displayId: null,   // null = primary display
  wander: true,      // random teleports when idle
  possess: true,     // now and then she dives into the window she sits on and takes it over
  possessMove: true, // ...and may shake it, carry it about the screen and bounce it (it goes back where it was)
  visible: true,
  hologram: false, // her system menu's "Hologramme": asleep as a recording of herself, and nothing wakes her
  clickThrough: false, // the pointer passes through her window to whatever is under it (not Hologram: she keeps living)
  capriCursor: false, // use Capri's custom cursor assets in her overlay window
  welcomed: false,   // she has introduced herself (her welcome panel)
  assistant: 'auto', // the coding assistant she watches: 'claude', 'codex', 'agy', 'opencode' or 'freebuff' ('auto': whichever has her hooks)
  assistants: null,  // every assistant she watches at once: ['claude', 'codex', ...] (null: just `assistant`)
  linked: false,     // a Claude Code event has reached her at least once
  chatModel: null,   // the model she talks with (null: the provider's first one)
  provider: 'ollama', // who answers her chat: a key of llm.js PROVIDERS
  noMind: false,     // no AI at all (brain-picker.js): she answers from her own lines and sends nothing to a provider
  apiKeys: {},       // { openai: 'sk-...' }, else the provider's env variable
  customUrl: '',     // the 'custom' provider: any OpenAI-compatible base URL (http://host:port/v1)
  claudeCwd: null,   // the folder Claude Code works in (null: your home folder)
  userName: '',      // what she calls you
  persona: '',       // how you want her, in your words (her chat)
  myLines: [],       // lines of yours she says now and then, with hers
  memories: [],      // things you asked her to remember (her chat)
  claudeMode: 'default', // Claude Code's permission mode in her chat: 'default' only reads, 'acceptEdits' edits without asking
  activeDataMod: '', // ID of the one enabled data-only theme mod
  activeAppearanceMod: '', // ID of the one enabled appearance/accessory mod
  claude: true,      // she watches Claude Code (off: she just keeps you company, no word of it)
  rest: 'corner',    // where she rests when nothing's going on: 'corner', or 'taskbar' (sitting on it)
  theme: 'classic',    // her window style: 'nightcity' (cyberpunk.net) or 'classic'
  motion: 'auto',    // her animations: 'auto' (like Windows' animation effects), 'full' or 'reduced'
  motionAsked: false, // she asked once, Windows' animations being off, whether to move anyway
  render: 'auto',   // how her window is drawn: 'auto', 'gl' (OpenGL) or 'software' (no graphics card), for PCs that show it black
  follow: true,      // with several screens, she follows the pointer to the one you're on
  jealous: true,     // she gets jealous when she sees you on another AI (bond.js)
  closePages: true,  // jealous, she closes their pages in your browser, and pages to download them
  reminders: [],     // the reminders she keeps: [{ id, at, text, made }] (reminders.mjs)
  bond: null,        // how close she is to you: { xp, first, last, days, streak, caps } (bond.js)
  pcReact: true,     // she reacts to your PC: the processor at full tilt, the battery, the network, a USB stick, a game (pc.js)
  watchScreen: false, // she looks at your screen now and then and says something about it (look.js)
  lookAsked: false,  // she told you what looking means (where the picture goes) and you said yes
  breaks: true,      // after two hours at your PC without a real break, she tells you to take one (breaks.js)
  setups: {},        // your setups, by name: the apps you had open and where (setups.js)
  gameClose: [],     // the apps game mode closes, as you named them
  gameMode: null,    // game mode on: { plan, closed, since }, to put everything back after
  gamingMode: false, // quiet presence: user-enabled, local and never detects or controls games
  gameCommands: {},  // the phrases you added for a local game: { game: { start, move, reset, stop } }, read before the built-in ones (games/commands.js)
  gameReactions: true, // she says one short line about a local game (a win, a loss, a streak): at most one every 20 s, 30 a session
  memoryRetentionDays: 0, // 0: keep personal memories until the user removes them
  memoryRetentionByCategory: {}, // { fact, preference, goal, note }: days overriding memoryRetentionDays
  updateMode: 'automatic', // automatic checks/downloads, manual, or fully disabled
  lastUpdateInstalled: '', // shown as a success state after the new app starts
  // her character (mood.js, life.js, themes.js, speech.js)
  emotions: true,    // she has moods: she gets angry, laughs, sulks, gets flustered
  colourTheme: 'classic', // her colours: a key of themes.js THEMES, or 'mood'
  life: true,        // she finds things to do on her own (hacking, games, graffiti...)
  dj: true,          // DJ mode: while music plays she skips a track herself now and then
  musicAware: true,  // she knows what's playing (title and artist, from Windows' media controls)
  musicPlayerAutoOpen: false, // open the music mini-player by itself (at start-up and when a track plays)
  musicPlayerLoop: false,     // repeat the current sound in the mini-player
  musicPlayerLiked: [],       // sounds liked from the mini-player (local:<id>, title:artist…)
  musicPlayerSize: null,      // { width, height } the size the user gave the mini-player
  learn: true,       // she gets to know you and adapts to you (bond.js, kept in bond.json on this PC)
  voiceMode: 'chat', // her voice: 'off', 'chat' (her chat answers) or 'all' (everything she says)
  ttsEngine: 'system', // 'system' (Windows' voices, offline), 'chatterbox' or 'piper' (on this PC, run by her), 'openai', 'elevenlabs', 'fish' or 'custom' (tts.js)
  ttsVoice: '',      // the speech service's voice (empty: tts.js DEFAULTS)
  ttsModel: '',      // its model (empty: tts.js DEFAULTS)
  ttsUrl: '',        // 'custom': an OpenAI-compatible speech server (http://127.0.0.1:8000/v1)
  ttsFx: true,       // her "many minds" effect on a speech service's voice
  voiceEffects: true, // timbre effects below are applied (off: no retouch)
  voicePitch: 1,     // pitch multiplier (0.6..1.6)
  voiceRobot: 0,     // ring-modulation amount (0..1)
  voiceGlitch: 0,    // bit-crush/tremolo amount (0..1)
  voiceLayers: false, // two quiet copies, one higher and one lower
  voiceFirstDone: false, // the short first-run voice screen was answered (prepare.html): it stops asking
  chatterboxDir: '', // 'chatterbox': its folder ('' she looks for one with "chatterbox" in its name next to her)
  chatterboxAuto: true, // she starts it with herself and stops it when she quits (off: only an address of your own)
  chatterboxUrl: '', // an already running Chatterbox server of your own (http://127.0.0.1:8004/v1): then she starts nothing
  chatterboxDevice: 'auto', // 'auto', 'cuda', 'cpu' or 'mps': where the model runs
  hfEndpoint: '',    // a mirror of the model hub for Chatterbox's download (https://hf-mirror.com), where huggingface.co is blocked
  ollamaDir: '',     // Ollama's folder ('' she looks for one with "ollama" in its name next to her, then the PATH and the usual place)
  autoSetup: true,   // at start-up she gets her mind (Ollama) and her voice (Chatterbox) ready, installing what is missing
  prepareWindow: true, // her preparation window opens by itself when an install or a download takes long, or fails
  provisioned: false, // she has taken her voice (Chatterbox or Piper, by this PC) the first time, if yours was still the system's
  profile: 'auto',   // what this PC gets: 'auto' (she looks at it), or 'cloud', 'light', 'standard', 'strong' (profiles.js)
  wantModel: '',     // the model you picked in her main menu, to fetch if it is not there (then it becomes chatModel)
  autoMind: true,    // she gets Ollama and a model ready by herself (off after you took the models off the disk: her main menu turns it on again)
  autoNode: true,    // she looks for Node.js (the hooks of Codex and running from the sources need it) and fetches the portable one if it is missing
  hubDone: false,    // her main menu (hub.js) has been shown and used once: it does not open by itself any more
  profileApplied: '', // the profile whose model has been fetched (so that what you pick in her menu afterwards stays)
  piperDir: '',      // Piper's folder ('' she looks for one with "piper" in its name next to her, then fetches it)
  hardwareCache: null, // the last look at this PC ({ at, key, hw }): it is looked at again after two weeks, or when asked
  voiceBundledTaken: false, // the recording that came with her was taken as her voice once (voice-sample.js): taking it away stays taken away
  mindTune: null,    // how she asks her model on this PC (tune.js): the profile's numbers and what a short run measured ({ profile, base, model, tps, speed, onCard, at })
  ttsRate: 1,        // how fast she talks (0.5..2)
  // her senses and her hands (all off by default: each one is a permission you turn on)
  vision: false,     // she can take a picture of your screen and react to it (screen.js, eyes.js)
  visionProvider: '', // optional separate AI provider for screen and whiteboard vision; '' uses provider
  visionModel: '',   // the vision model (empty: her chat model if it can see, else a default)
  visionEvery: 45,   // at most once this many seconds she glances on her own (0: only when asked)
  rhythm: false,     // she moves to your music, from the real sound (loopback audio, rhythm.js)
  hands: false,      // she can work your windows and type for you when you ask (control.js, hands.js)
  handsType: true,   // she may type (messages, text); off: only open/close/arrange windows
  computerControl: false, // explicit click control from the local virtual-cursor panel; user-enabled only
  computerControlPreview: false, // show the compact upper-right screen preview while desktop control is enabled
  actionProfile: 'cautious', // what desktop actions are allowed: 'locked', 'cautious' (20 an hour), 'normal' (60), 'autonomous' (200) or 'unlimited'
  actionExclusions: [], // screen rectangles ({ x, y, width, height } in display coordinates) no guarded click may land in
  actionMaxMinutes: 60, // how long guarded actions stay allowed before they must be resumed (0: no maximum)
  macAutomationGranted: {}, // Apple Events targets already authorised ({ spotify: true, deezer: true… }): shown as authorised when the macOS permissions window opens
  ears: false,       // she listens to your microphone and writes down what you say (stt.js, ears.js)
  sttEngine: 'groq', // who turns your voice into text: 'groq', 'openai', 'custom' (OpenAI-compatible) or 'local' (on this PC, ears-local.js)
  earsModel: 'auto', // 'local': which model folder she listens with ('auto': the installed one that covers your language)
  earsModelsDir: '', // '' her ears-models folder in her data folder; another folder of sherpa-onnx models otherwise
  sttUrl: '',        // 'custom': http://127.0.0.1:8000/v1 (whisper.cpp, faster-whisper…)
  sttModel: '',      // its model (empty: the engine's default)
  pushToTalk: 'Control+Alt+Space', // hold it to talk to her
  converse: false,   // conversation mode: she keeps listening and you talk back and forth
  wakeWord: false,   // conversation mode waits for the word "Capri" before sending speech
  micDevice: '',     // which microphone ('' the system's default; an id from her ring menu › Microphone)
  micSensitivity: 0.4, // 0..1: how quietly you can speak and still be heard (ears.js micThreshold)
  micMeter: true,    // the live level in the mic badge by the clock
  audioOut: '',      // where her sounds and voice go ('' the system's default; her ring menu › Voice › Output)
  discordPresence: false, // Discord Rich Presence is opt-in on new installations
  translationProvider: 'mymemory', // translation API; MyMemory is free and needs no key
  translationApiKey: '',
  translationApiUrl: '',

};

let cache = null;
let pending = false; // changes not written yet (they're written a moment after the last one, or by flush())
let writeTimer = 0;

function file() {
  return path.join(app.getPath('userData'), 'config.json');
}

function load(fresh = false) {
  if (fresh) flush(); // (a change not written yet would be lost to the read)
  if (cache && (!fresh || pending)) return cache; // (pending still: the write failed, the file is older than what we hold)
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf8'));
    const legacyColours = saved.theme && !['classic', 'nightcity'].includes(saved.theme)
      ? saved.theme
      : null;
    cache = {
      ...DEFAULTS,
      ...saved,
      ...(legacyColours ? { theme: 'classic', colourTheme: legacyColours } : {}),
    };
  } catch {
    cache = { ...DEFAULTS };
  }
  if (cache.ttsEngine === 'capri') cache.ttsEngine = 'system'; // (the voice she once made herself is gone)
  return cache;
}

const same = (a, b) => a === b || (typeof a === 'object' && a !== null && JSON.stringify(a) === JSON.stringify(b));

// Puts the changes in. Returns the keys that really changed (none: nothing was new and nothing is
// written). The file follows within a quarter of a second, once, whatever the number of changes: a
// slider dragged in her ring menu is dozens of them a second.
function save(patch) {
  const before = load();
  const changed = Object.keys(patch).filter((k) => !same(before[k], patch[k]));
  if (!changed.length) return changed;
  cache = { ...before, ...patch };
  pending = true;
  clearTimeout(writeTimer);
  writeTimer = setTimeout(flush, 250);
  return changed;
}

// Writes what's waiting, now (before reading it back, and before she quits or restarts). Whole or
// not at all: a crash in the middle never leaves half a file.
function flush() {
  clearTimeout(writeTimer);
  writeTimer = 0;
  if (!pending) return;
  pending = false;
  try {
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
    fs.renameSync(tmp, file());
  } catch (err) {
    console.error('[capri] could not save config:', err.message);
    // (a file held by another program, a full disk): not lost, tried again with the next change or at exit
    pending = true;
  }
}

function reset({ persist = true } = {}) {
  clearTimeout(writeTimer);
  writeTimer = 0;
  cache = { ...DEFAULTS };
  pending = Boolean(persist);
  if (pending) flush();
  return cache;
}

module.exports = { load, save, flush, reset, file, DEFAULTS };
