import { Capri } from './capri.js';
import { FxLayer, GRAB_FRAMES } from './fx.js';
import { scan as scanScreen } from './fx-life.js';
import { Chip, Mask } from './chip.js';
import { Panel } from './panel.js';
import { Voice } from './voice.js';
import { Brain } from './brain.js';
import { Guide } from './guide.js';
import { Mission } from './mission.js';
import { Chat } from './chat.js';
import { createSatelliteWait } from './satellite-wait.js';
import { CapriSatelliteTest } from './capri-satellite-test.js';
import { Setup } from './setup.js';
import { Custom } from './custom.js';
import { Heart } from './heart.js';
import { Life } from './life.js';
import { Speech } from './speech.js';
import { Eyes } from './eyes.js';
import { Rhythm } from './rhythm.js';
import { Hands } from './hands.js';
import { Ears } from './ears.js';
import { Presence } from './presence.js';
import { Pc } from './pc.js';
import { Reminders, clock } from './reminders.mjs';
import { Bond } from './bond.js';
import { Jealousy } from './jealousy.js';
import { devLog } from './dev-log.js';
import { Ring } from './ring.js';
import { applyTheme, applyDataModPalette, applyDataModAppearance, applyWindowTheme, resolveTheme, askedTheme } from './themes.js';
import { classify } from './mood.js';
import { Care } from './care.js';
import { Breaks } from './breaks.js';
import { linesFor } from './lines.js';
import { lifeLines } from './lines-life.js';
import { pick, fmt, reducedMotion } from './util.js';

const host = window.host;
// Her game reaction switch, as of the last configuration she applied (applied by Main as well).
let gameReactions = true;

// Every assistant she follows at once: the ones her menu ticks, else the one in the config.
const watchedAssistants = (cfg) => (Array.isArray(cfg.assistants) && cfg.assistants.length ? cfg.assistants : [cfg.assistant]);
const sameAssistants = (a, b) => a.length === (b || []).length && a.every((id) => b.includes(id));

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Animation image failed to load: ${src}`));
    img.src = src;
  });
}

// close-ups of her for the cut-ins, frames of the show (tools/build-cutins.py)
const CUTINS = ['grin', 'laugh', 'eyes', 'many', 'look'];
const WATCH_MS = 2000; // how often she checks the pointer still reaches her

// what you made her, from the config (custom.js)
const mine = (cfg) => ({ userName: cfg.userName || '', persona: cfg.persona || '', myLines: cfg.myLines || [], memories: cfg.memories || [] });

async function boot() {
  const [config, image, intro, ...cutins] = await Promise.all([
    host.getConfig(),
    loadImage('../../assets/capri/capri-full.png'),
    // her intro: her close-up grabbing the screen, and its drawings with her mouth and arm moving
    Promise.all(GRAB_FRAMES.map((name) => loadImage(`../../assets/capri/intro-${name}.webp`).catch(() => null)))
      // decoded now, not the first time each one shows up (a hitch right on "hi", on the wave)
      .then((cels) => Promise.all(cels.map((cel) => cel && createImageBitmap(cel))))
      .then((cels) => (cels[0] ? Object.fromEntries(GRAB_FRAMES.map((name, i) => [name, cels[i]])) : null)),
    ...CUTINS.map((name) => loadImage(`../../assets/capri/cutin-${name}.png`).catch((error) => {
      devLog('animation asset unavailable', { src: `../../assets/capri/cutin-${name}.png`, error: String(error) });
      return null;
    })),
    document.fonts.load('600 16px "Chakra Petch"'),
    document.fonts.load('400 11px "JetBrains Mono"'),
  ]);
  document.documentElement.lang = config.lang;
  const gamingBadge = document.getElementById('gaming-badge');
  if (gamingBadge) { gamingBadge.hidden = config.gamingMode !== true; gamingBadge.textContent = config.lang === 'en' ? 'GAMING MODE' : config.lang === 'ru' ? 'ИГРОВОЙ РЕЖИМ' : 'MODE GAMING'; }
  const applyCapriCursor = (enabled) => {
    document.documentElement.dataset.capriCursor = enabled === true
      ? (host.platform === 'win32' ? 'windows' : 'animated')
      : 'off';
  };
  applyCapriCursor(config.capriCursor);
  // her animations: like Windows, full or reduced (her menu)
  const applyMotion = (setting) => {
    reducedMotion.setting = setting || 'auto';
    document.documentElement.dataset.motion = reducedMotion.matches ? 'reduced' : 'full';
  };
  applyMotion(config.motion);
  reducedMotion.onSystemChange(() => applyMotion(reducedMotion.setting));

  const fx = new FxLayer(document.getElementById('fx'), {
    cutins: Object.fromEntries(CUTINS.map((name, i) => [name, cutins[i] || cutins[0] || image])),
    intro,
  });
  fx.resize(innerWidth, innerHeight);
  // how far the top of the taskbar is from the bottom of her window: she covers it too while she
  // rests on it (the floor she stands on stays its top)
  let floorGap = config.floorGap ?? 0;
  const chip = new Chip(document.getElementById('chip'));
  chip.place(innerWidth, innerHeight - floorGap);
  const mask = new Mask(document.getElementById('mask'));

  const voice = new Voice();
  voice.configure(config);
  host.listSounds().then((list) => list.length && voice.loadCustom(list));

  const panel = new Panel({
    panel: document.getElementById('panel'),
    ticker: document.getElementById('ticker'),
    labels: linesFor(config.lang, config.assistant),
  });

  const capri = new Capri({
    root: document.getElementById('capri'),
    canvas: document.getElementById('sprite'),
    image,
    fx,
    voice,
    onAnimation: (name) => host.animationLog(name),
  });
  const capriRoot = document.getElementById('capri');
  // Her skin: data-only PNG layers over the mascot (Main validates them, skins.js). They ride the
  // same accessory layer the appearance mods use, so they follow her move, turn and scale exactly;
  // a skin that fails to load leaves her as she is, never an empty pet.
  let skinLayers = []; // [{ id, appearance }] of the active skin
  let skinShown = ''; // which skin those layers belong to
  const appearanceEntries = (cfg) => {
    const base = cfg.appearanceMods?.length
      ? cfg.appearanceMods
      : (cfg.appearanceMod?.appearance ? [{ id: cfg.appearanceMod.id || 'legacy', appearance: cfg.appearanceMod.appearance }] : []);
    return [...(Array.isArray(base) ? base : []), ...skinLayers];
  };
  const paintAppearance = (cfg) => applyDataModAppearance(appearanceEntries(cfg), { capriRoot });
  const syncSkinLayers = async (cfg) => {
    const id = cfg.activeSkin?.id || '';
    if (id === skinShown) return;
    skinShown = id;
    let layers = [];
    if (id && host.skinsActive) {
      const result = await host.skinsActive().catch(() => null);
      if (result?.ok && result.skin?.id === id && Array.isArray(result.skin.layers)) layers = result.skin.layers;
    }
    skinLayers = layers;
    paintAppearance(cfg);
  };
  paintAppearance(config);
  syncSkinLayers(config).catch(() => {});
  capri.onHandstandState = (active) => host.handstandState(active);
  capri.wander = config.wander;
  capri.possessWindows = config.possess;
  capri.moveWindows = config.possessMove !== false;
  // she can move the windows she has taken over (the host does it: main/mover.js)
  if (host.windowGrab && host.platform === 'win32') capri.mover = { grab: (id) => host.windowGrab(id), move: (id, x, y) => host.windowMove(id, x, y), release: (id, restore) => host.windowRelease(id, restore) };
  host.onWindowLost?.(({ id }) => capri.moverLost(id));
  capri.restOn = config.rest || 'corner';
  capri.lang = config.lang;
  capri.setView(innerWidth, innerHeight, innerHeight - floorGap);
  capri.setScale(config.scale);

  const mission = new Mission();
  const brain = new Brain({ capri, panel, voice, host, mission, lang: config.lang, assistant: config.assistant });
  brain.assistants = watchedAssistants(config);
  const reminders = new Reminders({ host, list: config.reminders });
  reminders.onDue = (reminder) => {
    devLog('[reminders] app onDue received', { id: reminder.id, text: reminder.text, at: reminder.at });
    const lang = brain.lang === 'fr' ? 'fr-FR' : brain.lang === 'ru' ? 'ru-RU' : 'en-US';
    const notice = {
      line: brain.lang === 'fr'
        ? `Rappel terminé : ${reminder.text}`
        : brain.lang === 'ru'
          ? `Напоминание выполнено: ${reminder.text}`
          : `Reminder finished: ${reminder.text}`,
      kind: 'remind',
    };
    devLog('[reminders] requesting top-right notice', notice);
    panel.notice(notice);
    host.reminderNotification({
      title: brain.lang === 'fr' ? 'Rappel' : brain.lang === 'ru' ? 'Напоминание' : 'Reminder',
      body: reminder.text,
    }).then((result) => {
      if (!result?.ok) console.warn('[reminders] desktop notification unavailable:', result?.error || 'unknown error');
    }).catch((error) => {
      console.error('[reminders] desktop notification failed:', error);
    });
    panel.say({
      kind: 'remind',
      face: 'wide',
      line: brain.lang === 'fr'
        ? `Rappel : ${reminder.text} (${clock(reminder.at, lang, true, reminder.timeZone)}).`
        : brain.lang === 'ru'
          ? `Напоминание: ${reminder.text} (${clock(reminder.at, lang, true, reminder.timeZone)}).`
          : `Reminder: ${reminder.text} (${clock(reminder.at, lang, true, reminder.timeZone)}).`,
      hold: null,
    });
    try {
      capri.perform('remind');
    } catch (error) {
      console.error('[reminders] reminder animation failed', error);
    }
  };
  reminders.start();

  // Her feelings (heart.js, mood.js): what she shows, and her colours when they follow her mood.
  const heart = new Heart({ capri, panel, voice, brain, host });
  brain.heart = heart;
  applyWindowTheme(config.theme || 'classic');
  let themeSetting = config.colourTheme || 'classic';
  let themeShown = applyTheme(resolveTheme(themeSetting, heart.state.mood), { capri });
  let activeDataMod = config.dataMod?.id || '';
  if (config.dataMod?.palette) applyDataModPalette(config.dataMod.palette, { capri });
  // Heart can publish its initial state before the jealousy watcher is created.
  let jealousy = null;
  const updateMoodState = () => {
    const m = heart.getJournal();
    const j = jealousy
      ? jealousy.getJournal()
      : { enabled: true, active: false, paused: false, pauseRemainingMs: 0, rival: null, canCancel: false };
    host.moodState({
      mood: heart.state.mood,
      level: heart.state.level,
      moodStartedAt: m.startedAt,
      moodOrigin: m.origin,
      moodReasonTag: m.reasonTag,
      moodReasonDetail: m.reasonDetail,
      canCancelMood: m.canCancel,
      jealousy: j,
    });
  };
  heart.onMood = (state) => {
    updateMoodState();
    if (themeSetting === 'mood') themeShown = applyTheme(resolveTheme('mood', state.mood), { capri });
  };
  heart.configure(config);
  heart.start();
  jealousy = new Jealousy({
    host,
    panel,
    heart,
    capri,
    lang: () => brain.lang,
  });
  jealousy.configure(config);
  jealousy.onStatus = () => updateMoodState();
  updateMoodState();
  // Her bond with you (bond.js): she learns who she's talking to, adapts to you, and grows closer.
  const bond = new Bond({ host, brain, heart });
  bond.configure(config);
  bond.start().catch(() => {});
  brain.bond = bond;
  capri.onPet = ({ kind }) => {
    if (kind === 'enough') {
      panel.say({ kind: 'error', face: 'annoyed', line: pick(brain.t.pet.enough), hold: 3000 });
      return;
    }
    heart.clearJealousy();
    heart.event('petted');
    bond.feel('petted');
    const lines = bond.data.level >= 2 ? brain.t.pet.high : brain.t.pet.low;
    if (Math.random() < 0.35) {
      panel.say({ kind: 'info', face: bond.data.level >= 2 ? 'shy' : 'look', line: pick(lines), hold: 2800 });
    }
  };
  // Her voice (speech.js): her chat answers read out, or everything she says
  const speech = new Speech({ voice, host });
  speech.configure(config);
  speech.onTalk = () => capri.perform('talk');
  let voiceWarned = 0;
  speech.onError = (error) => {
    if (Date.now() - voiceWarned < 10 * 60000) return; // said once in a while, not on every line
    voiceWarned = Date.now();
    panel.say({ kind: 'error', face: 'aside', line: fmt(lifeLines(brain.lang).voice.failed, { error: String(error).slice(0, 90) }), hold: 6000 });
  };
  // Her menu's "Hologramme" (capri.js): a recording of her does not talk and does not feel. Her
  // panel's lines and her voice pause with her; once she is herself again, she shows how she feels.
  capri.onHologram = (on) => {
    panel.paused = on;
    speech.paused = on;
    if (on) {
      ring?.hide(); // a menu opened before: it steps aside with the rest
      panel.hide();
      speech.stop();
    } else {
      heart.show(heart.state);
    }
  };
  panel.onLine = (msg) => {
    if (speech.wants('line') && msg.kind !== 'chat') speech.say(msg.line, { mood: heart.state.mood, kind: 'line' });
  };
  let lastGameRemarkAt = 0;
  // The switch lives in her settings (config gameReactions) and is enforced in Main too: with it
  // off nothing reaches her here, so nothing is shown and nothing is spoken.
  host.onGameReaction?.(({ game, reaction } = {}) => {
    if (gameReactions === false) return;
    const key = `${game}:${reaction}`;
    const lines = {
      'tic-tac-toe:blocked': { face: 'curious', fr: 'Oh, bien joué, tu as bloqué mon alignement !', en: 'Nice move, you blocked my line!', ru: 'Хорошо! Ты заблокировал мою линию!' },
      'tic-tac-toe:threat': { face: 'smug', fr: 'Oh, tu prépares quelque chose… je vois ça !', en: 'Oh, you’re setting something up… I see you!', ru: 'О, ты что-то задумал… я вижу!' },
      'tic-tac-toe:user-win': { face: 'happy', fr: 'Bien joué ! Tu as gagné. Je veux ma revanche !', en: 'Well played! You won. I want a rematch!', ru: 'Отличная игра! Ты победил. Хочу реванш!' },
      'tic-tac-toe:capri-win': { face: 'giggle', fr: 'Hihi, cette fois, c’est moi qui gagne !', en: 'Hehe, I won this time!', ru: 'Хи-хи, в этот раз победила я!' },
      'tic-tac-toe:draw': { face: 'curious', fr: 'Quelle partie serrée ! On en refait une ?', en: 'That was close! Another round?', ru: 'Вот это партия! Ещё раз?' },
      'pong:user-win': { face: 'happy', fr: 'Bien joué ! Tu m’as battue au pong.', en: 'Well played! You beat me at Pong.', ru: 'Отличная игра! Ты обыграл меня в понг.' },
      'pong:capri-win': { face: 'giggle', fr: 'Hihi, le pong est à moi cette fois !', en: 'Hehe, Pong is mine this time!', ru: 'Хи-хи, в этот раз понг мой!' },
      'connect-four:threat': { face: 'smug', fr: 'Trois jetons alignés… je vois ta menace !', en: 'Three in a row… I see your threat!', ru: 'Три фишки в ряд… я вижу угрозу!' },
      'connect-four:user-win': { face: 'happy', fr: 'Quatre jetons alignés ! Bien joué, tu m’as battue.', en: 'Four in a row! Well played, you beat me.', ru: 'Четыре в ряд! Молодец, ты победил.' },
      'connect-four:capri-win': { face: 'giggle', fr: 'Quatre jetons d’affilée ! Hihi, cette manche est pour moi.', en: 'Four in a row! Hehe, this round is mine.', ru: 'Четыре в ряд! Хи-хи, этот раунд мой.' },
      'connect-four:draw': { face: 'curious', fr: 'Grille pleine, aucune ligne complète : égalité !', en: 'Full grid, no complete line: a draw!', ru: 'Поле заполнено, линии нет: ничья!' },
      'rock-paper-scissors:round-win': { face: 'smug', fr: 'Ha ! Ce point est pour moi… enfin, presque.', en: 'Ha! That point is mine… almost.', ru: 'Ха! Это очко моё… почти.' },
      'rock-paper-scissors:round-loss': { face: 'curious', fr: 'Bien joué, ce point est à toi.', en: 'Well played, that point is yours.', ru: 'Молодец, очко твоё.' },
      'rock-paper-scissors:round-draw': { face: 'curious', fr: 'Même choix ! On recommence.', en: 'Same choice! Again.', ru: 'Одинаково! Ещё раз.' },
      'rock-paper-scissors:streak': { face: 'giggle', fr: 'Trois points d’affilée, tu es en feu !', en: 'Three points in a row, you’re on fire!', ru: 'Три очка подряд, ты в ударе!' },
      'rock-paper-scissors:user-win': { face: 'happy', fr: 'Tu gagnes le match ! Je veux ma revanche.', en: 'You win the match! I want a rematch.', ru: 'Ты выиграл матч! Хочу реванш.' },
      'rock-paper-scissors:capri-win': { face: 'giggle', fr: 'Match gagné ! Hihi, je suis imbattable à ce jeu.', en: 'Match won! Hehe, I’m unbeatable at this one.', ru: 'Матч за мной! Хи-хи, в этой игре мне нет равных.' },
      '2048:win': { face: 'happy', fr: 'Incroyable, tu as atteint 2048 !', en: 'Amazing, you reached 2048!', ru: 'Невероятно, ты достиг 2048!' },
      '2048:game-over': { face: 'shy', fr: 'La grille est bloquée… belle tentative !', en: 'No moves left… nice try!', ru: 'Ходов больше нет… хорошая попытка!' },
      '2048:big-merge': { face: 'happy', fr: 'Oh ! Quelle belle combinaison !', en: 'Whoa! What a great combo!', ru: 'Ого! Какая отличная комбинация!' },
      '2048:high-tile': { face: 'curious', fr: 'Tu te rapproches du but !', en: 'You’re getting closer to the goal!', ru: 'Ты всё ближе к цели!' },
      'chess:user-win': { face: 'happy', fr: 'Bien joué, tu m’as battue ! Une revanche ?', en: 'Well played, you beat me! Rematch?', ru: 'Отличная игра, ты меня победил! Реванш?' },
      'chess:capri-win': { face: 'giggle', fr: 'Hihi, échec et mat ! Je suis un peu fière de moi.', en: 'Checkmate! I’m a little proud of that one.', ru: 'Мат! Немного горжусь собой.' },
      'chess:draw': { face: 'curious', fr: 'On n’a pas réussi à se départager !', en: 'We couldn’t get the better of each other!', ru: 'Мы не смогли определить победителя!' },
      'chess:check': { face: 'smug', fr: 'Oh, joli échec !', en: 'Oh, nice check!', ru: 'О, хороший шах!' },
      'chess:capture': { face: 'curious', fr: 'Belle prise, je vais devoir faire attention.', en: 'Nice capture. I’ll have to watch out.', ru: 'Хорошее взятие. Надо быть осторожнее.' },
      'chess:bot-check': { face: 'smug', fr: 'Échec ! À toi de trouver la parade.', en: 'Check! Let’s see you find a way out.', ru: 'Шах! Посмотрим, как ты ответишь.' },
      'chess:bot-capture': { face: 'curious', fr: 'Oups, j’ai pris une de tes pièces.', en: 'Oops, I captured one of your pieces.', ru: 'Ой, я взяла твою фигуру.' },
    };
    const line = lines[key];
    if (!line) return;
    const terminal = /:((user-win)|(capri-win)|(draw)|(game-over))$/.test(key);
    if (!terminal && Date.now() - lastGameRemarkAt < 3500) return;
    lastGameRemarkAt = Date.now();
    capri.react(line.face).catch(() => {});
    panel.say({ kind: 'info', face: line.face, line: line[brain.lang] || line.en, hold: 3200 });
  });

  // Click-through everywhere except on her body, the panel and her biochip.
  let interactive = false;
  let mouse = null;
  const setInteractive = (on) => {
    if (on === interactive) return;
    interactive = on;
    host.setInteractive(on);
  };
  panel.onNotice = (visible) => {
    if (visible) setInteractive(true);
    else refreshHit();
  };
  const noticeEl = document.getElementById('notice');
  const onChip = () => Boolean(chip.visible && mouse && chip.contains(mouse.x, mouse.y, 0));
  let onHer = false; // the pointer is on her body (as of the last refreshHit)
  let ring = null; // her circular menu (below): while it's open the whole overlay takes clicks
  // Where she is and how loud she is: riding the pointer, wandering onto a window, her Quiet switch
  // (presence.js). Made here, before the pointer loop below reads it; configured from her config.
  const presence = new Presence({ host, capri, panel });
  const refreshHit = () => {
    onHer = false;
    if (capri.dragging || ring?.open) return setInteractive(true);
    if (!mouse) return setInteractive(false);
    const r = panel.rect();
    const onPanel = r && mouse.x >= r.left && mouse.x <= r.right && mouse.y >= r.top && mouse.y <= r.bottom;
    const nr = noticeEl && !noticeEl.hidden ? noticeEl.getBoundingClientRect() : null;
    const onNotice = nr && mouse.x >= nr.left && mouse.x <= nr.right && mouse.y >= nr.top && mouse.y <= nr.bottom;
    const tr = panel.tickerRect(); // the action she is showing: a click opens its project
    const onTicker = tr && mouse.x >= tr.left && mouse.x <= tr.right && mouse.y >= tr.top && mouse.y <= tr.bottom;
    const chipHit = onChip();
    // Keep the biochip's and the ticker's link affordance in CSS so they can use the selected Capri cursor too.
    document.body.dataset.capriCursorRole = chipHit || onTicker ? 'link' : '';
    onHer = capri.hit(mouse.x, mouse.y);
    return setInteractive(Boolean(onPanel || onNotice || onHer || chipHit || onTicker));
  };
  // Her biochip: her eyes on it follow the pointer over it, and she comes out when you click it
  // (only then, so the pointer passing through that corner doesn't call her back).
  // Her mask, asleep: the pointer coming over it stirs her, and a moment of that wakes her up.
  let wakeTimer = 0;
  const comeOut = () => {
    if (capri.stowed) host.setConfig({ visible: true }); // the tray and Ctrl+Alt+C follow
    capri.unstow();
  };
  const hoverChip = () => {
    chip.pointer = chip.visible && mouse && chip.contains(mouse.x, mouse.y) ? mouse : null;
    const near = mask.visible && mouse && mask.contains(mouse.x, mouse.y, 30);
    mask.pointer = near ? mouse : null;
    if (!near) {
      clearTimeout(wakeTimer);
      wakeTimer = 0;
    } else if (!wakeTimer) {
      wakeTimer = setTimeout(() => {
        wakeTimer = 0;
        if (capri.dormant) capri.wake();
      }, 400);
    }
  };
  // Her hover TALK button: while her ears are on, the pointer resting on her offers one click that
  // starts press-to-talk, so talking to her does not need the keyboard (the shortcut still works).
  const talkEl = document.getElementById('talk');
  const TALK_LABEL = { en: 'TALK', fr: 'PARLER', ru: 'ГОВОРИ' };
  let earsRef = null; // her ears are made further down: the button reads them through this, never directly
  const placeTalk = () => {
    if (!talkEl) return;
    const show = earsRef?.enabled === true && onHer && !capri.hidden && !capri.dormant && !ring?.open && !chip.visible;
    talkEl.hidden = !show;
    if (!show) return;
    const head = capri.head();
    talkEl.style.transform = `translate3d(${Math.round(head.x + 26 * capri.scale)}px, ${Math.round(head.y - 24 * capri.scale)}px, 0)`;
  };
  talkEl?.addEventListener('click', (e) => {
    e.stopPropagation();
    earsRef?.toggle();
    placeTalk();
  });
  let lastMove = 0;
  window.addEventListener('mousemove', (e) => {
    lastMove = performance.now();
    mouse = { x: e.clientX, y: e.clientY };
    refreshHit();
    hoverChip();
    placeTalk();
    // tickling her, patting her head, shaking the pointer about, resting it by her (heart.js)
    heart.moved(mouse.x, mouse.y, performance.now(), onHer);
    if (!capri.hidden && capri.stance !== 'fall') {
      const h = onHer && capri.head();
      const onHead = onHer && !capri.pettingRefused && Math.hypot(mouse.x - h.x, mouse.y - (h.y - 34 * capri.scale)) < 62 * capri.scale;
      heart.pointer(onHer, onHead);
    }
  });
  document.addEventListener('mouseleave', () => {
    mouse = null;
    refreshHit();
    hoverChip();
    placeTalk();
  });
  // Where the pointer really is, every couple of seconds: if it moved over her window and no
  // mousemove came, the hook that brings it to her is gone (Windows drops it without a word, after
  // sleep say), and main.js puts in a new one.
  let seen = null;
  let rearmedAt = -Infinity;
  let restLevel = 'awake'; // how deeply she rests (updateRest below)
  const watchPointer = async () => {
    const at = await host.cursor().catch(() => null);
    const before = seen;
    seen = at;
    presence.tick(performance.now(), at ? { x: at.x, y: at.y } : null); // riding the pointer, or a window
    const now = performance.now();
    // the pointer is on her window and she isn't clickable (its moves stopped reaching her): she is now
    if (at?.inside && !interactive && now - lastMove > WATCH_MS) {
      mouse = { x: at.x, y: at.y };
      refreshHit();
    }
    const moved = at?.inside && before?.inside && (at.x !== before.x || at.y !== before.y);
    if (moved && now - lastMove >= WATCH_MS * 1.5 && now - rearmedAt >= 20000) {
      rearmedAt = now;
      host.rearm();
    }
    // resting deeply, only her mask or chip can be clicked: no need to check as often
    setTimeout(watchPointer, restLevel === 'deep' ? WATCH_MS * 3 : WATCH_MS);
  };
  setTimeout(watchPointer, WATCH_MS);
  window.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    if (chip.visible && chip.contains(e.clientX, e.clientY, 0)) host.openMenu();
  });
  window.addEventListener('click', (e) => {
    if (chip.visible && chip.contains(e.clientX, e.clientY, 0)) comeOut();
    const tr = panel.tickerRect();
    if (tr && e.clientX >= tr.left && e.clientX <= tr.right && e.clientY >= tr.top && e.clientY <= tr.bottom) {
      // the assistant's own window on that project, and her Files window only if it has none
      const action = panel.tickerAction;
      host.focusAssistant({ assistant: action?.assistant, project: action?.project })
        .then((result) => { if (!result?.ok) return host.openEditor(action?.path || ''); return undefined; })
        .catch(() => host.openEditor(action?.path || '').catch(() => {}));
    }
  });

  // wiring
  capri.onMove = (head) => {
    // pointing at something: the panel goes on her other side, so it doesn't cover it
    panel.setAnchor({ ...head, lean: capri.pointing ? -capri.pointing.dir : 0 }, capri.view);
    // she may have moved out from under a still pointer: never leave a dead click zone behind
    refreshHit();
  };
  capri.onTeleport = (phase) => {
    if (phase === 'start') {
      ring?.hide(); // she's off somewhere (or folding away): the menu was drawn round where she stood
      panel.suspend();
    } else panel.resume();
  };
  let leapTarget = null;
  capri.canCross = (side) => leapTarget?.side === side;
  capri.onCross = async () => {
    const target = leapTarget;
    if (!target) return null;
    const cursor = await host.moveScreen(target.id);
    leapTarget = null;
    return cursor ? { y: cursor.y } : null;
  };
  const startScreenLeap = async (id, side) => {
    leapTarget = { id, side: side === 1 ? 1 : -1 };
    for (let i = 0; capri.busy && i < 40; i++) await new Promise((resolve) => setTimeout(resolve, 100));
    const started = await capri.leapTo(leapTarget.side);
    if (!started) leapTarget = null;
  };
  // the pointer on another of your screens: she follows it there (unless turned off in her menu)
  let followOn = config.follow !== false;
  capri.onScreenOf = (cursor) => (followOn ? startScreenLeap(cursor.display, cursor.side) : undefined);
  // a screen picked in her menu: she goes there, leaping over the side that faces it
  const goToScreen = async (id) => {
    const screens = await Promise.resolve(host.screens?.()).catch(() => null);
    const here = screens?.list?.find((d) => d.id === screens.current);
    const there = screens?.list?.find((d) => d.id === id);
    if (!here || !there || here.id === there.id) return;
    await startScreenLeap(id, there.x + there.w / 2 >= here.x + here.w / 2 ? 1 : -1);
  };
  capri.chipAt = () => chip.center();
  capri.onStow = () => {
    chip.setMode(capri.mode);
    chip.show();
  };
  capri.onUnstow = () => chip.hide();
  capri.onDoze = (phase, face) => {
    if (phase === 'start') {
      mask.place(face.x, face.y, capri.scale * 1.1);
      mask.show();
    } else if (phase === 'waking') {
      mask.wake();
    } else {
      mask.hide();
    }
  };
  capri.onMode = (mode, prev) => chip.setMode(mode, prev);
  // now and then she says something about the satellite: while she looks at it, or once
  // the red light has gone up (never during, nothing should cover that)
  capri.onGaze = (when) => {
    const lines = when === 'end' ? brain.t.uplink : brain.t.gaze;
    if (!panel.visible && Math.random() < (when === 'end' ? 0.6 : 0.4)) panel.say({ kind: 'info', line: pick(lines), hold: 3800 });
  };
  capri.onClick = (click) => {
    if (jealousy.relieve()) return;
    if (heart.poke()) return; // poked too many times: she's had it
    const double = heart.tapped(); // the second click of two: she has a word about it, instead of putting her line away
    if (panel.visible && !(double && panel.current?.kind === 'idle')) panel.hide();
    else brain.status({ ...click, double });
  };
  capri.onDragStart = () => heart.dragStarted();
  capri.onDrop = (drop) => heart.dragged(drop);
  capri.onDragMove = (x, y, now) => heart.dragMoved(x, y, now);
  capri.onKnockout = () => heart.knockedOut();
  // she says hi now and then when she lands on another screen (heart.dragged above handles the throws)
  capri.onThrown = ({ how } = {}) => {
    const hello = brain.t.screens?.hello;
    if (how === 'leap' && hello && Math.random() < 0.4) panel.say({ kind: 'info', face: 'smug', line: pick(hello), hold: 3000 });
  };
  // you try to pick her up while she's sulking: she dodges
  capri.onDodge = () => {
    const dodge = brain.t.thrown?.dodge;
    if (dodge) panel.say({ kind: 'info', face: 'smug', line: pick(dodge), hold: 2500 });
  };
  // With no AI to answer her she says so, with a button for her main menu; asked now and then (not while she is being set up)
  heart.onConnect = () => host.hubShow?.();
  let aiTimer = 0;
  const checkAi = async () => {
    clearTimeout(aiTimer);
    heart.aiReady = (await host.chatReady?.().catch(() => 'ready')) !== 'none';
    // (with one connected she hardly needs to ask again; without, she looks every minute and a half)
    aiTimer = setTimeout(checkAi, heart.aiReady ? 15 * 60000 : 90000);
  };
  const askAiSoon = (ms) => {
    clearTimeout(aiTimer);
    aiTimer = setTimeout(checkAi, ms);
  };
  askAiSoon(8000);
  panel.onChar = (kind) => voice.play('blip', { mood: kind });
  panel.onTalk = (talking) => talking && capri.perform('talk');
  capri.onMenu = () => (ring ? ring.toggle() : host.openMenu()); // right-click: her circular menu

  // Her guide (guide.js): her welcome on first launch, and "How does it work?" in her menu,
  // where she takes you to things and points at them.
  const guide = new Guide({ capri, panel, voice, host, brain });
  // Talking to her (chat.js): "Talk to her" in her menu, or the button when you click her idle.
  let satelliteAnimationRunning = false;
  let satelliteAnimationOwned = false;
  let satellitePlayer = null;
  let satelliteReconnectTimer = 0;
  let satelliteReconnectEpoch = 0;
  const satelliteWait = createSatelliteWait({
    onStart: () => {
      const epoch = ++satelliteReconnectEpoch;
      panel.setSatelliteWait(true);
      const connect = async () => {
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        if (epoch !== satelliteReconnectEpoch) return;
        capri.wake();
        const attempt = () => {
          if (epoch !== satelliteReconnectEpoch || satelliteAnimationRunning) return;
          if (capri.stance === 'peek') { capri.unpeek(); return; }
          if (!capri.sky && !capri.busy && capri.gaze({ big: !satelliteAnimationOwned })) {
            satelliteAnimationRunning = true;
            satelliteAnimationOwned = true;
            satellitePlayer = capri.act?.player || null;
          }
        };
        attempt();
        satelliteReconnectTimer = setInterval(() => {
          if (capri.sky) return;
          satelliteAnimationRunning = false;
          attempt();
        }, 500);
      };
      connect().catch((error) => {
        if (epoch !== satelliteReconnectEpoch) return;
        console.error('[CapriSatelliteTest] Could not start satellite animation:', error);
      });
    },
    onStop: () => {
      satelliteReconnectEpoch += 1;
      clearInterval(satelliteReconnectTimer);
      satelliteReconnectTimer = 0;
      if (satelliteAnimationOwned && capri.sky && capri.act?.player === satellitePlayer) capri.endAct(false);
      satelliteAnimationRunning = false;
      satelliteAnimationOwned = false;
      satellitePlayer = null;
      panel.hideSatelliteWait();
    },
  });
  const chat = new Chat({ capri, panel, voice, host, brain, reminders, satelliteWait });
  chat.gameCommands = config.gameCommands || {}; // her game command profiles, before the first onConfig
  gameReactions = config.gameReactions !== false;
  const pc = new Pc({ capri, panel, brain, host, voice, chat, guide, enabled: config.pcReact !== false && config.gamingMode !== true });
  let wantsOut = config.visible !== false; // not put away in your settings (Ctrl+Alt+C, her menu)
  pc.wantsOut = () => wantsOut;
  // a quiet moment: nothing going on that a line from her would step on
  const isQuiet = () => !capri.busy && !capri.act && !capri.dragging && !capri.stowed && !capri.dormant && !capri.hidden
    && capri.mode !== 'alert' && !chat.open && !guide.running && !panel.visible && ['stand', 'sit'].includes(capri.stance);
  // two hours at your PC without a real break: she tells you to get up (breaks.js)
  const breaks = new Breaks({ host, panel, brain, capri, pc, quiet: isQuiet });
  breaks.enabled = config.breaks !== false && config.gamingMode !== true;
  const satelliteTest = new CapriSatelliteTest({
    chat, panel, isAnimating: () => satelliteAnimationRunning,
    log: (message) => host.terminalDemoLog?.(message),
  });
  let callActive = false;
  let callId = null;
  let callHasError = false;
  chat.onSpokenText = (text) => { if (callActive) host.callTranscript('capri', text, true); };
  brain.onTalk = () => chat.start();
  chat.heart = heart;
  chat.speech = speech;
  chat.bond = bond;
  // Her own little life (life.js): things to do, music, noticing you
  const life = new Life({ capri, panel, voice, host, brain, heart, bond, fx });
  life.chat = chat;
  life.guide = guide;
  life.configure(config);
  life.start();
  chat.life = life;
  // she has been in one of your windows: a word about what she did there, now and then
  capri.onPossessed = (kind) => {
    const lines = life.t.possessed?.[kind];
    if (lines && Math.random() < 0.55 && life.free()) life.say(pick(lines), { face: 'smug', hold: 4200 });
  };
  // A window she could not take says why (no adapter on this system, actions stopped, gone): the
  // sentence comes from the shared refusal vocabulary, already in the user's language.
  capri.onCarryRefused = (grab) => {
    if (!grab || typeof grab.message !== 'string' || !grab.message) return;
    panel.say({ kind: 'info', face: 'aside', line: grab.message.slice(0, 200), hold: 4400 });
  };

  // Her senses and her hands, all off until you turn them on (each in her menu).
  // Eyes: she takes a look at your screen and reacts (eyes.js, screen.js).
  const eyes = new Eyes({ host, brain, heart, panel, capri, voice, life });
  eyes.configure(config.gamingMode === true ? { ...config, vision: false } : config);
  chat.eyes = eyes;
  // Hands: windows and messages on your PC, only when you ask (hands.js, control.js).
  const hands = new Hands({ host, capri, panel, voice, brain });
  hands.configure(config);
  chat.hands = hands;
  // She moves to your real music (rhythm.js): the beat drives her, and she keeps her headphones on.
  const rhythm = new Rhythm({ host, capri });
  rhythm.onPlaying = (playing) => {
    capri.setDancing(playing); // she grooves whenever she's standing (capri.baseAct)
    life.setAudio(playing);    // headphones on while there's sound, even if no player reports a title
  };
  rhythm.configure(config.gamingMode === true ? { ...config, rhythm: false } : config);
  // Ears: you talk, she writes it down and answers (ears.js, stt.js); speech.js reads her answer out.
  const ears = new Ears({ host, capri, panel, voice, brain, speech });
  earsRef = ears;
  ears.configure(config);
  // Riding the pointer, a seat on one of your windows, the Quiet switch: one tick per pointer check,
  // and the same switch from the tray, the ring and chat.
  presence.configure(config);
  chat.onOrder = (order) => {
    if (order === 'sleep') capri.doze();
    else if (order === 'wake') capri.wake();
    else if (order === 'quiet' || order === 'loud') host.setConfig({ quiet: order === 'quiet' });
  };
  ears.onTranscript = (text) => {
    if (callActive) {
      host.callTranscript('user', text, true);
      if (chat.open) chat.say(text);
      else heart.feel(text);
      return;
    }
    // show what you said and send it to her chat (open it first if need be)
    if (!chat.open) chat.start().then(() => setTimeout(() => chat.say(text), 400));
    else chat.say(text);
  };
  // Her circular menu (ring.js): right-click her. Its settings are the tray menu's, plus the mic and the bond.
  ring = new Ring({
    host, capri, panel, brain, bond, ears, voice, reminders, heart, jealousy,
    actions: { run: (name, extra) => runCommand({ name, ...extra }) },
  });
  ring.configure(config);
  ring.onToggle = () => refreshHit(); // click-through again once it's shut
  panel.onUrgent = () => ring.hide();  // a permission prompt, a chat or her guide: the menu steps aside
  ring.onGuide = () => { guide.answer(null); panel.hide(); }; // (and the other way: the menu opened over her guide's question)
  life.ring = ring;
  eyes.ring = ring;
  // the always-visible badge: a sense is never silently on
  const sensesEl = document.getElementById('senses');
  const eyeEl = sensesEl.querySelector('.senses__eye');
  const micEl = sensesEl.querySelector('.senses__mic');
  const barsEl = micEl.querySelector('.senses__bars');
  const micStop = micEl.querySelector('.senses__stop');
  let meterOn = config.micMeter !== false;
  const showSenses = ({ state = ears.state } = {}) => {
    const ll = lifeLines(brain.lang);
    eyeEl.hidden = !eyes.enabled;
    eyeEl.querySelector('.senses__label').textContent = ll.eyes.badge;
    micEl.hidden = !ears.enabled;
    const active = ['listening', 'thinking', 'speaking', 'metering'].includes(state);
    micEl.classList.toggle('is-live', active);
    micEl.classList.toggle('is-speaking', state === 'speaking');
    barsEl.hidden = !meterOn || !(active || ears.stream);
    micEl.querySelector('.senses__label').textContent = ll.ears[state] || (ears.stream ? 'MIC' : 'MIC');
    sensesEl.hidden = eyeEl.hidden && micEl.hidden;
  };
  ears.onState = (state) => {
    // 'metering': the mic is open only to show its level (her ring menu's Mic tab): live all the same
    const live = ['listening', 'thinking', 'speaking', 'metering'].includes(state);
    host.senseState({ eyes: eyes.enabled, ears: ears.enabled, listening: live });
    showSenses({ state });
    if (state === 'listening') capri.perform?.('curious', capri.towardCenter());
    if (callActive && state === 'thinking') { callHasError = false; host.callUiState('processing'); }
    else if (callActive && state === 'listening') { callHasError = false; host.callUiState('listening'); }
    else if (callActive && state === 'idle' && !callHasError && !chat.turn && !speech.speaking) host.callUiState('listening');
  };
  micStop.addEventListener('click', (event) => {
    event.stopPropagation();
    host.setConfig({ ears: false, converse: false, wakeWord: false });
  });
  ears.onCallError = (message) => {
    if (!callActive) return;
    callHasError = true;
    host.callUiState('error', message);
  };
  // the level in the badge, a dozen times a second at most
  let barsAt = 0;
  ears.onLevel = (level) => {
    const now = performance.now();
    if (!meterOn || now - barsAt < 80) return;
    barsAt = now;
    barsEl.style.setProperty('--lvl', level.toFixed(2));
  };
  showSenses();
  // while she's talking, her ears don't listen to her own voice
  speech.onStart = () => {
    ears.heardSelf(true);
    if (ears.stream) ears.setState('speaking');
    if (callActive) host.callUiState('speaking');
  };
  speech.onDone = () => {
    ears.heardSelf(false);
    if (ears.stream) ears.setState(ears.converse ? 'idle' : (ears.metering ? 'metering' : 'off'));
    if (callActive) host.callUiState('listening');
  };

  // How deeply she rests: awake, dozing (still drawn, 6 drawings a second), or deep (down to her
  // mask, or put away in her chip). Resting deeply she costs next to nothing: her body isn't drawn,
  // the main process stops watching your windows and music, she stops listening for beats, and she
  // checks things less often. Anything that wakes her brings it all back.
  const updateRest = () => {
    const level = capri.dormant || capri.stowed ? 'deep' : capri.mode === 'sleep' ? 'sleep' : 'awake';
    if (level === restLevel) return;
    restLevel = level;
    host.restLevel?.(level);
    rhythm.pause(level === 'deep');
    life.paused = level === 'deep';
  };
  for (const hook of ['onStow', 'onUnstow', 'onDoze', 'onMode']) {
    const was = capri[hook];
    capri[hook] = (...args) => {
      was?.(...args);
      updateRest();
    };
  }
  setInterval(updateRest, 3000); // and a check now and then, whatever path she took

  // Getting her chat going with buttons (setup.js): Ollama and a model, a key, or an address
  const setup = new Setup({ guide, panel, host, brain, capri, voice });
  guide.setup = setup;
  guide.onTalk = () => chat.start();
  chat.onSetup = (status) => setup.chat(status);
  chat.onBetterModel = () => setup.better();
  // taking care of your PC from her chat (care.js): what slows it, room, startup, updates, sound,
  // devices, windows, setups, game mode, the internet
  chat.care = new Care({ chat, host, panel, brain, capri });
  setup.onReady = () => chat.start();
  // What she calls you, how she is, your lines, what she remembers (custom.js)
  const custom = new Custom({ guide, host, brain, capri, voice });
  guide.custom = custom;
  brain.custom = mine(config);
  brain.personality = config.personality || ''; // personality.js: her file, then the rules fixed in code
  brain.noMind = config.noMind === true;        // no AI at all: nothing is sent to a provider
  // the first Claude Code event that ever reaches her: so you know it worked
  brain.linked = config.linked;
  brain.watching = config.claude !== false;
  brain.onLinked = () => {
    host.setConfig({ linked: true, welcomed: true });
    voice.play('hello');
    capri.perform('hop');
    panel.say({ kind: 'done', badge: 'LINK', line: brain.t.welcome.linked, hold: 6000 });
  };

  // The demo's second half, after its fake Claude session: everything she does on her own, one
  // after the other, a line before each.
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (done, max = 15000) => {
    for (const t0 = Date.now(); !done() && Date.now() - t0 < max;) await wait(100);
  };
  const free = () => !capri.busy && !capri.act && capri.stance !== 'fall';
  brain.onShowcase = async () => {
    const t = brain.t.showcase;
    const caption = (line) => panel.say({ kind: 'info', line, hold: 2200 });
    capri.nextMove = capri.nextGaze = performance.now() + 120000; // nothing of her own in between
    if (capri.stowed) await capri.unstow();
    if (capri.dormant) capri.wake();
    await until(free);
    panel.hide();

    caption(t.minds);
    await wait(1000);
    await capri.perform('split');
    await wait(900);

    caption(t.zap);
    await wait(1000);
    const h = capri.head();
    capri.zap(h.x + capri.towardCenter() * 280, h.y - 170);
    await wait(1800);

    panel.hide();
    if (capri.gaze({ big: true })) await until(() => !capri.sky);
    await wait(2500);

    // a little terminal opens for her to take over, and closes under her once she's done with it
    if (capri.possessWindows && (await host.demoWindow(true))) {
      const top = () => capri.windows.wins.find((w) => capri.canSit(w)); // it opens on top of everything
      await until(top, 4000);
      const win = top();
      const seat = win && { win, dx: win.w * 0.4 };
      if (seat) {
        panel.hide();
        await capri.sitOn(seat);
        await until(free);
        caption(t.possess);
        await wait(1400);
        panel.hide();
        await capri.possess();
        await wait(1800);
      }
      host.demoWindow(false);
      await wait(400);
      await until(free); // she may have fallen off it
      await wait(900);
    }

    caption(t.sleep);
    await wait(1400);
    panel.hide();
    capri.setMode('sleep');
    await wait(2500); // dozing off
    await capri.doze();
    await wait(4500);
    capri.wake();
    await until(free);
    await wait(1200);

    caption(t.chip);
    await wait(1600);
    panel.hide();
    await capri.stow();
    await wait(3500);
    await capri.unstow();
    await wait(600);
    panel.say({ kind: 'info', line: t.end, hold: 5000 });
  };
  brain.onSatelliteTest = () => satelliteTest.run();

  host.onClaudeEvent((evt) => {
    if (String(evt?.session_id || '').startsWith('freebuff:')) {
      devLog('[freebuff:renderer] event received', {
        name: evt.hook_event_name, tool: evt.tool_name || null, session: evt.session_id,
      });
    }
    brain.handle(evt);
  });
  let lastFg = null;
  host.onWindows((data) => {
    capri.setWindows(data);
    jealousy.onWindows(data);
    brain.onWindows(data);
    pc.onWindows(data);
    if (data && data.fg !== lastFg) {
      lastFg = data.fg;
      eyes.onForeground(); // the window in front changed: worth a glance soon
    }
  });
  // (she glances at the screen on her own, now and then, when she's allowed and things are calm: eyes.js
  // keeps that clock itself, and only while vision is on)
  // the windows as they are now: the watcher only speaks again when something changes
  host.windowsNow().then((data) => {
    if (!data) return;
    capri.setWindows(data);
    jealousy.onWindows(data);
    pc.onWindows(data);
  });

  // her window resized, or moved to another screen (whose pixels may be another size)
  let dpr = window.devicePixelRatio;
  host.onResize(({ width, height, gap = 0 }) => {
    floorGap = gap;
    fx.resize(width, height);
    chip.place(width, height - gap);
    capri.setView(width, height, height - gap);
    if (window.devicePixelRatio !== dpr) {
      dpr = window.devicePixelRatio;
      capri.setScale(capri.preferredScale); // her drawing redone at the new screen's pixels
    }
  });
  let screenTransition = null;
  host.onScreenTransition(({ id, side }) => {
    if (screenTransition) return;
    screenTransition = startScreenLeap(id, side).catch((error) => {
      console.error('[capri] screen transition failed:', error);
    }).finally(() => {
      screenTransition = null;
    });
  });
  window.addEventListener('resize', () => {
    fx.resize(innerWidth, innerHeight);
    chip.place(innerWidth, innerHeight - floorGap);
    capri.setView(innerWidth, innerHeight, innerHeight - floorGap);
  });

  host.onConfig((cfg) => {
    document.documentElement.classList.toggle('gaming-mode', cfg.gamingMode === true);
    const gamingBadge = document.getElementById('gaming-badge');
    if (gamingBadge) { gamingBadge.hidden = cfg.gamingMode !== true; gamingBadge.textContent = cfg.lang === 'en' ? 'GAMING MODE' : cfg.lang === 'ru' ? 'ИГРОВОЙ РЕЖИМ' : 'MODE GAMING'; }
    applyCapriCursor(cfg.capriCursor);
    askAiSoon(2500); // (a new AI is connected, or taken away; many changes at once ask once)
    voice.configure(cfg);
    gameReactions = cfg.gameReactions !== false;
    chat.gameCommands = cfg.gameCommands || {};
    heart.configure(cfg);
    jealousy.configure(cfg);
    bond.configure(cfg);
    life.configure(cfg);
    meterOn = cfg.micMeter !== false;
    followOn = cfg.follow !== false;
    breaks.enabled = cfg.breaks !== false && cfg.gamingMode !== true;
    wantsOut = cfg.visible !== false;
    speech.configure(cfg);
    eyes.configure(cfg.gamingMode === true ? { ...cfg, vision: false } : cfg);
    hands.configure(cfg);
    rhythm.configure(cfg.gamingMode === true ? { ...cfg, rhythm: false } : cfg).catch(() => {});
    ears.configure(cfg);
    presence.configure(cfg);
    presence.setQuiet(cfg.quiet === true); // the Quiet switch: her own small talk stops (panel.js)
    if (talkEl) talkEl.textContent = TALK_LABEL[cfg.lang] || TALK_LABEL.en;
    placeTalk();
    pc.configure(cfg.gamingMode === true ? { ...cfg, pcReact: false } : cfg);
    reminders.sync(cfg.reminders);
    host.senseState({ eyes: eyes.enabled, ears: ears.enabled, listening: false });
    showSenses();
    capri.lang = cfg.lang;
    applyWindowTheme(cfg.theme || 'classic');
    const nextDataMod = cfg.dataMod?.id || '';
    if (nextDataMod !== activeDataMod) {
      activeDataMod = nextDataMod;
      if (cfg.dataMod?.palette) applyDataModPalette(cfg.dataMod.palette, { capri });
      else applyTheme(resolveTheme(themeSetting, heart.state.mood), { capri });
    } else if (cfg.dataMod?.palette && activeDataMod) {
      applyDataModPalette(cfg.dataMod.palette, { capri });
    }
    paintAppearance(cfg);
    syncSkinLayers(cfg).catch(() => {});
    if (!cfg.dataMod?.id && (cfg.colourTheme || 'classic') !== themeSetting) {
      // new colours: a twirl to show them off (and a word, unless her chat already said one)
      themeSetting = cfg.colourTheme || 'classic';
      const next = resolveTheme(themeSetting, heart.state.mood);
      if (next !== themeShown) {
        themeShown = applyTheme(next, { capri });
        capri.twitch();
        if (capri.stance === 'stand') capri.perform('spin');
        const h = capri.head();
        fx.burst(h.x, h.y - 30 * capri.scale, { count: 18, power: 0.7, spread: 90 * capri.scale });
        if (!chat.open && !panel.visible && !ring.open) panel.say({ kind: 'info', face: 'smug', line: themeSetting === 'mood' ? lifeLines(cfg.lang).theme.mood : pick(lifeLines(cfg.lang).theme.done), hold: 3500 });
      }
    }
    capri.wander = cfg.wander;
    capri.setHologram(cfg.hologram === true); // her menu's "Hologramme": asleep, and back to normal
    capri.possessWindows = cfg.possess;
    capri.moveWindows = cfg.possessMove !== false;
    capri.restOn = cfg.rest || 'corner';
    applyMotion(cfg.motion);
    const nextAssistants = watchedAssistants(cfg);
    if ((cfg.claude === false && brain.watching) || cfg.assistant !== brain.assistant || !sameAssistants(nextAssistants, brain.assistants)) {
      guide.answer(null);
      panel.hide();
      capri.stopPointing();
      brain.replyFor = null;
      brain.linked = cfg.linked;
      // no longer watching Claude Code: whatever it was in the middle of is no business of hers
      brain.sessions.clear();
      panel.setTicker(null);
      if (capri.mode === 'work' || capri.mode === 'alert') capri.setMode('idle');
    }
    brain.watching = cfg.claude !== false;
    brain.custom = mine(cfg);
    brain.personality = cfg.personality || '';
    brain.noMind = cfg.noMind === true;
    brain.assistant = cfg.assistant;
    brain.assistants = nextAssistants;
    panel.labels = linesFor(cfg.lang, cfg.assistant);
    if (cfg.scale !== capri.scale) capri.setScale(cfg.scale);
    if (cfg.lang !== brain.lang) {
      brain.lang = cfg.lang;
      panel.labels = linesFor(cfg.lang, cfg.assistant);
      document.documentElement.lang = cfg.lang;
    }
    // last: it redraws its open card from everything above (the senses its Mic tab reads, the language, the colours)
    ring.configure(cfg);
  });

  // Her voice, set up with buttons: which engine, then its key or address, then which voice, then a test.
  async function setupVoice() {
    const tv = lifeLines(brain.lang).voice;
    let saved = false;
    await guide.scene(async () => {
      const cfg = await host.getConfig();
      const engine = await guide.ask({
        config: true, face: 'look', line: tv.which, quote: tv.whichHow,
        actions: [...['system', 'piper', 'chatterbox', 'openai', 'elevenlabs', 'fish', 'custom'].map((id) => ({ id, label: tv.engines[id], primary: id === cfg.ttsEngine })), { id: 'later', label: tv.later }],
      });
      if (!engine || engine === 'later') return;
      if (engine === 'system' || engine === 'piper') { // (nothing to ask: no key, no address; Piper is fetched by her, by the preparation)
        await host.ttsSetup({ engine });
        saved = true;
        return;
      }
      if (engine === 'chatterbox') { // (her folder is looked for next to her; only if there is none she asks for it)
        await host.ttsSetup({ engine });
        if (!(await host.chatterboxStatus()).dir) await host.chatterboxChoose();
        saved = true;
        return;
      }
      const choice = { engine };
      if (engine === 'custom') {
        const got = await guide.askText({ config: true, face: 'look', line: tv.url, quote: tv.urlHow, placeholder: cfg.ttsUrl || 'http://127.0.0.1:8000/v1', actions: cfg.ttsUrl ? [{ id: 'skip', label: tv.skip }] : [] });
        if (!got) return;
        if (got.text) choice.url = got.text;
      } else {
        const slot = engine;
        const has = cfg.keys?.includes(slot);
        const name = tv.engines[engine];
        const got = await guide.askText({
          config: true, face: 'look', line: fmt(tv.key, { name }), quote: fmt(tv.keyHow, { name }), secret: true, placeholder: 'API key…',
          actions: [{ id: 'where', label: tv.where }, ...(has ? [{ id: 'skip', label: tv.skip }] : [])],
          onAction: (id) => {
            if (id !== 'where') return false;
            host.ttsKeyPage(engine);
            return true; // the panel stays
          },
        });
        if (!got || (!got.text && !has)) return;
        if (got.text) choice.key = got.text;
      }
      const voiceGot = await guide.askText({ config: true, face: 'smug', line: tv.voiceId, quote: tv.voiceIdHow, placeholder: cfg.ttsVoice || (engine === 'openai' ? 'nova' : engine === 'elevenlabs' || engine === 'fish' ? 'voice ID' : 'af_bella'), actions: [{ id: 'skip', label: tv.skip }] });
      if (voiceGot?.text) choice.voice = voiceGot.text;
      await host.ttsSetup(choice);
      saved = true;
    });
    if (!saved) return;
    const cfg = await host.getConfig();
    speech.configure(cfg);
    if (cfg.voiceMode === 'off') host.setConfig({ voiceMode: 'chat' });
    capri.perform('hop');
    panel.say({ kind: 'done', face: 'grin', line: tv.saved, quote: tv.test, hold: 6000 });
    speech.say(tv.test, { mood: heart.state.mood, force: true });
  }

  // Which model she sees your screen with (her menu › Senses): just the model name; the key is her
  // chat provider's, already set up.
  async function setupVision() {
    const te = lifeLines(brain.lang).eyes;
    let got = null;
    await guide.scene(async () => {
      const cfg = await host.getConfig();
      got = await guide.askText({ config: true, face: 'look', line: te.setup, quote: te.setupHow, placeholder: cfg.visionModel || te.setupPlaceholder, send: brain.t.setup.save, actions: [{ id: 'skip', label: lifeLines(brain.lang).ears.skip }] });
    });
    if (!got || got.action) return;
    await host.setConfig({ visionModel: got.text.trim(), vision: true });
    capri.perform('curious', capri.towardCenter());
    panel.say({ kind: 'done', face: 'smug', line: te.saved, hold: 5000 });
    setTimeout(() => eyes.look({ ask: true }), 600);
  }

  // What she's learned about you (her menu › Character › What she knows about me), and a way to wipe it.
  async function showBond() {
    const tb = lifeLines(brain.lang).bond;
    let wipe = false;
    await guide.scene(async () => { // (it brings her out of her chip, if need be)
      const line = bond.enabled ? bond.summary() : `${bond.summary()} ${tb.off}`;
      const actions = [{ id: 'keep', label: tb.keep, primary: true }, ...(bond.data.talks ? [{ id: 'forget', label: tb.forget }] : [])];
      if ((await guide.ask({ config: true, face: 'smug', line, badge: tb.badge, actions })) !== 'forget') return;
      wipe = (await guide.ask({ config: true, face: 'wide', line: tb.sure, actions: [{ id: 'wipe', label: tb.wipe }, { id: 'no', label: tb.no, primary: true }] })) === 'wipe';
    });
    if (!wipe) return;
    bond.forget();
    panel.say({ kind: 'info', face: 'aside', line: pick(tb.forgot), hold: 5000 });
  }

  // Which service turns your voice into text (her menu › Senses): engine, then its key or address.
  async function setupEars() {
    const te = lifeLines(brain.lang).ears;
    let saved = false;
    await guide.scene(async () => {
      const cfg = await host.getConfig();
      const engine = await guide.ask({
        config: true, face: 'look', line: te.setup, quote: te.setupHow,
        actions: [...['local', 'groq', 'openai', 'custom'].map((id) => ({ id, label: te.engines[id], primary: id === cfg.sttEngine })), { id: 'later', label: te.later }],
      });
      if (!engine || engine === 'later') return;
      const choice = { engine };
      if (engine === 'local') {
        // Her own ears: one of the models really installed in her folder, or Auto. Main reads the
        // folder (ears-local.js) and says what it found instead of pretending a model is there.
        const found = await host.earsModels?.().catch(() => null);
        const installed = found?.installed || [];
        const at = await guide.ask({
          config: true, face: 'look', line: te.model,
          quote: installed.length ? `${te.modelsFolder}: ${found.dir}` : te.noModel,
          actions: [
            { id: 'auto', label: te.modelAuto, primary: (cfg.earsModel || 'auto') === 'auto' },
            ...installed.map((model) => ({ id: model.id, label: model.name, primary: model.id === cfg.earsModel })),
            { id: 'later', label: te.later },
          ],
        });
        if (!at || at === 'later') return;
        choice.model = at;
      } else if (engine === 'custom') {
        const g = await guide.askText({ config: true, face: 'look', line: te.url, quote: te.urlHow, placeholder: cfg.sttUrl || 'http://127.0.0.1:8000/v1', actions: cfg.sttUrl ? [{ id: 'skip', label: te.skip }] : [] });
        if (!g) return;
        if (g.text) choice.url = g.text;
      } else {
        const slot = engine === 'groq' ? 'groq' : 'openai';
        const has = cfg.keys?.includes(slot);
        const name = te.engines[engine];
        const g = await guide.askText({
          config: true, face: 'look', line: fmt(te.key, { name }), quote: fmt(te.keyHow, { name }), secret: true, placeholder: 'gsk-… / sk-…', send: te.save,
          actions: [{ id: 'where', label: te.where }, ...(has ? [{ id: 'skip', label: te.skip }] : [])],
          onAction: (id) => { if (id !== 'where') return false; host.sttKeyPage(engine); return true; },
        });
        if (!g || (!g.text && !has)) return;
        if (g.text) choice.key = g.text;
      }
      await host.sttSetup(choice);
      saved = true;
    });
    if (!saved) return;
    host.setConfig({ ears: true });
    capri.perform('hop');
    panel.say({ kind: 'done', face: 'grin', line: te.saved, hold: 6000 });
  }

  let farewellInProgress = false;
  async function wakeForModMessage() {
    if (capri.stowed) {
      host.setConfig({ visible: true });
      await capri.unstow();
    }
    capri.wake();
    setInteractive(true);
  }

  async function showModsDuplicatePrompt(cmd) {
    const k = lifeLines(brain.lang).ring.mods;
    const token = cmd.confirmationToken;
    const duplicate = cmd.duplicate;
    if (typeof token !== 'string' || !duplicate || typeof duplicate.name !== 'string') {
      panel.say({ kind: 'error', face: 'wide', line: k.importFailed.replace('{error}', 'The duplicate confirmation is invalid.'), hold: 8000 });
      return;
    }
    await wakeForModMessage();
    let finished = false;
    let busy = false;
    const cancel = () => {
      if (finished) return;
      finished = true;
      host.modsImportCancel(token).catch((error) => console.error('[capri] could not cancel duplicate mod import:', error));
    };
    const shown = panel.say({
      kind: 'alert',
      face: 'look',
      line: fmt(k.duplicatePrompt, {
        name: duplicate.name,
        version: duplicate.version || k.unknownVersion,
        copyName: duplicate.copyName,
      }),
      hold: null,
      actions: [
        { id: 'import', label: k.importCopy, primary: true },
        { id: 'cancel', label: k.cancel },
      ],
      onAction: async (id) => {
        if (busy) return;
        busy = true;
        if (id !== 'import') {
          cancel();
          panel.hide();
          return;
        }
        let result;
        try {
          result = await host.modsImportConfirm(token);
        } catch (error) {
          result = { ok: false, error: error?.message || String(error) };
        }
        finished = true;
        panel.hide();
        if (result?.ok) {
          panel.say({ kind: 'done', face: 'grin', line: fmt(k.imported, { name: result.mod?.name || duplicate.copyName }), hold: 6000 });
        } else {
          panel.say({ kind: 'error', face: 'wide', line: fmt(k.importFailed, { error: result?.error || 'The mod could not be imported.' }), hold: 8000 });
        }
      },
      onLeave: cancel,
    });
    if (!shown) cancel();
  }

  let translationScanTimer = 0;
  const translationScanEffects = [];
  const stopTranslationScan = () => {
    if (!translationScanTimer) return;
    clearInterval(translationScanTimer);
    translationScanTimer = 0;
    for (const effect of translationScanEffects.splice(0)) effect.life = 0;
  };
  const startTranslationScan = () => {
    if (translationScanTimer) return;
    if (capri.dormant) capri.wake();
    const sweep = () => {
      const effect = scanScreen(fx, { life: 3200 });
      if (effect) {
        translationScanEffects.push(effect);
        if (translationScanEffects.length > 3) translationScanEffects.splice(0, translationScanEffects.length - 3);
      }
    };
    sweep();
    translationScanTimer = setInterval(sweep, 3000);
    capri.perform?.('curious', capri.towardCenter?.());
  };

  async function runCommand(cmd) {
    const t = brain.t;
    switch (cmd.name) {
      case 'translationScan':
        if (cmd.on) startTranslationScan();
        else stopTranslationScan();
        break;
      case 'modsDuplicatePrompt':
        await showModsDuplicatePrompt(cmd);
        break;
      case 'modsImportDone': {
        const k = lifeLines(brain.lang).ring.mods;
        await wakeForModMessage();
        panel.say({ kind: 'done', face: 'grin', line: fmt(k.imported, { name: String(cmd.modName || 'mod') }), hold: 6000 });
        break;
      }
      case 'modsImportFailed':
      case 'modsActionFailed': {
        const k = lifeLines(brain.lang).ring.mods;
        await wakeForModMessage();
        panel.say({ kind: 'error', face: 'wide', line: fmt(k.operationFailed, { error: String(cmd.error || 'Unknown error').slice(0, 300) }), hold: 8000 });
        break;
      }
      case 'handstand':
        if (cmd.win) capri.handstandOn(cmd.win);
        break;
      case 'sit': {
        // The menu names a window; the renderer sits on it only if the
        // geometry still leaves her the room above it (the watcher may be a
        // moment behind a window that just moved or closed).
        const win = capri.windows.wins.find((w) => w.id === cmd.id);
        if (win && capri.canSit(win)) {
          // A window may have room above it and still be hidden at the spot she would use:
          // try the usual place, then the parts of its top edge that are still visible.
          const dx = [0.4, 0.2, 0.6, 0.8]
            .map((f) => Math.max(60, Math.min(win.w - 190, Math.round(win.w * f))))
            .find((x) => !capri.covered(win, win.x + x));
          if (dx != null) capri.sitOn({ win, dx });
        }
        break;
      }
      case 'stopHandstand':
        capri.stopHandstand();
        break;
      case 'teleport':
        capri.teleport(capri.spot('random'));
        break;
      case 'status':
        brain.status();
        break;
      case 'customize': // "Make her yours" in her menu
        custom.open();
        break;
      case 'setupChat': // "Set it up with her" in her menu's AI model
        setup.chat();
        break;
      case 'setupKey': // "API key or address" in her menu's AI model, or a service picked there that needs one
        setup.key();
        break;
      case 'setupFree': // --dev: Claude Code (or Codex) through Ollama
        setup.free();
        break;
      case 'setupStep': // --dev: one step of her setup on its own (pickModel, pull, pickKeyed, address…)
        guide.scene(() => setup[cmd.step]?.(...(cmd.args || [])));
        break;
      case 'goScreen': // a screen picked in her menu: she goes there
        goToScreen(cmd.id);
        break;
      case 'rearmed': // a new mouse hook (main.js): click-through until the pointer comes over her again
        mouse = null;
        refreshHit();
        break;
      case 'rearm': // --dev: as if she'd noticed the pointer no longer reaches her
        host.rearm();
        break;
      case 'loseGl': { // --dev: as if the GPU had been reset (waking from sleep): she goes, then comes back
        const lose = capri.sprite.gl.getExtension('WEBGL_lose_context');
        lose?.loseContext();
        setTimeout(() => lose?.restoreContext(), cmd.ms ?? 1500);
        break;
      }
      case 'answer': { // --dev: as if that button of her panel had been clicked (her chat's too)
        const button = document.querySelector(`.panel__action[data-id="${CSS.escape(cmd.id)}"]`);
        if (button) button.click();
        else guide.answer(cmd.id);
        break;
      }
      case 'assistantChanged': // Claude Code, Codex or Antigravity, picked in her menu
        guide.welcome();
        break;
      case 'welcome': // "How does it work?" in her menu
        guide.menu();
        break;
      case 'forget': // "Forget our conversations" in her menu, maybe with her chat open
        chat.history = [];
        break;
      case 'reloadConversations':
        host.chatMemory().then((history) => { chat.history = Array.isArray(history) ? history : []; }).catch(() => {});
        break;
      case 'forgetBond':
        bond.clearInMemory();
        ring?.refresh();
        break;
      case 'reloadBond':
        bond.start().then(() => ring?.refresh()).catch(() => {});
        break;
      case 'calmMood':
        heart.calm();
        ring?.refresh();
        updateMoodState();
        break;
      case 'clearJealousy':
        jealousy.clear();
        ring?.refresh();
        updateMoodState();
        break;
      case 'chat': // "Talk to her" in her menu
        chat.start();
        break;
      case 'drawingStarted':
        await chat.drawingStarted();
        break;
      case 'drawingAnswer': // present the vision model's answer directly, without fabricating a user turn
        await chat.answerDrawing(cmd.description);
        break;
      case 'drawingFailure': // errors from explicit whiteboard recognition are spoken by Capri, not printed in that window
        await chat.reportDrawingError({ code: cmd.code, message: cmd.message });
        break;
      case 'callAccepted':
        if (callActive) break;
        callActive = true;
        callId = cmd.id;
        callHasError = false;
        (async () => {
          try {
            host.callUiState('connecting');
            if (capri.stowed) {
              host.setConfig({ visible: true });
              await capri.unstow();
            }
            capri.wake();
            const status = await host.chatStatus();
            if (!status.ok) throw new Error(status.error === 'offline' ? 'Le service de conversation est hors ligne.' : status.error || 'La conversation IA n’est pas prête.');
            chat.close();
            panel.hide();
            await chat.start({ hidden: true });
            if (!chat.open) throw new Error('Impossible d’ouvrir la conversation de Capri.');
            const greeting = lifeLines(brain.lang).callGreeting;
            host.callTranscript('capri', greeting, true);
            panel.chatTurn({ quote: '', face: 'look' });
            panel.stream(greeting, { done: true });
            chat.speech.callMode = true;
            host.callUiState('speaking');
            await chat.speech.say(greeting, { mood: 'happy', kind: 'chat', force: true });
            if (!callActive || callId !== cmd.id) return;
            panel.hide();
            const opened = await ears.startCall();
            if (!opened) {
              const err = ears.lastMicError;
              const explanation = err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
                ? ({ fr: 'Autorise le microphone dans les réglages de confidentialité, puis réessaie.', en: 'Allow microphone access in privacy settings, then try again.', ru: 'Разреши доступ к микрофону в настройках конфиденциальности и попробуй снова.' }[brain.lang] || 'Allow microphone access in privacy settings, then try again.')
                : err?.message || ({ fr: 'Aucun microphone utilisable n’a été trouvé.', en: 'No usable microphone was found.', ru: 'Не удалось найти доступный микрофон.' }[brain.lang] || 'No usable microphone was found.');
              throw new Error(explanation);
            }
            host.callUiState('listening');
          } catch (error) {
            ears.endCall();
            chat.speech.callMode = false;
            chat.speech.stop();
            chat.close();
            panel.hide();
            callHasError = true;
            host.callUiState('error', String(error.message || error));
          }
        })();
        break;
      case 'callEnded':
        if (callId !== null && cmd.id !== callId) break;
        callActive = false;
        callId = null;
        callHasError = false;
        ears.endCall();
        chat.speech.callMode = false;
        chat.speech.stop();
        if (chat.turn) host.chatStop(chat.turn);
        chat.close();
        panel.hide();
        break;
      case 'callCancelled':
        break;
      case 'setupVoice': // her menu › Voice › Key, address or voice
        setupVoice();
        break;
      case 'testVoice': // her menu › Voice › Test her voice
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        panel.say({ kind: 'info', face: 'grin', line: lifeLines(brain.lang).voice.test, hold: 5000 });
        speech.say(lifeLines(brain.lang).voice.test, { mood: heart.state.mood, force: true });
        break;
      case 'lookNow': // her menu › Senses › Look at my screen
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        eyes.look({ ask: true });
        break;
      case 'setupVision': // her menu › Senses › Vision model
        setupVision();
        break;
      case 'setupEars': // her menu › Senses › Speech-to-text
        setupEars();
        break;
      case 'bond': // her menu › Character › What she knows about me
        showBond();
        break;
      case 'pushToTalk': // the shortcut (main.js), or the mic button
        ears.toggle();
        break;
      case 'sleep': // "go to sleep" (the tray, the ring, or what you told her): down to her mask
        capri.doze();
        break;
      case 'feel': // --dev: as if you'd sent her this message (her feelings only), or a reaction / an event
        if (cmd.text) heart.feel(cmd.text);
        if (cmd.reaction) capri.react(cmd.reaction);
        if (cmd.event) heart.event(cmd.event);
        if (cmd.mood) {
          heart.mood.apply(cmd.mood);
          heart.mood.changed();
        }
        break;
      case 'life': // --dev: one of her activities (hack, read, game, graffiti, scan, minds, stretch, offer)
        life.nextAt = Infinity;
        life.begin(cmd.activity);
        break;
      case 'media': // --dev: as if this were playing ({ title, artist, playing })
        life.onMedia(cmd.now || {});
        break;
      case 'presence': // --dev: as if you'd been away this long (s), or were back
        life.onPresence({ idle: cmd.idle ?? 0 });
        break;
      case 'report': // "Mission report" in her menu
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (brain.report()) capri.perform('curious', capri.towardCenter());
        break;
      case 'fakeClaude': { // --dev: the topmost window (the test window) is where a prompt was typed, and you're elsewhere
        const win = capri.windows.wins[0];
        if (win) {
          brain.sessions.set('dev', { id: 'dev', project: 'dev', taskStart: Date.now(), count: 0, files: new Set(), log: [], working: true, waiting: false, window: win.id, seen: Date.now() });
          capri.windows = { ...capri.windows, fg: -1 };
        }
        break;
      }
      case 'guide': // --dev: one topic of her guide (welcome, menu, connect, icon, claude, folder)
        if (cmd.topic === 'welcome') guide.welcome();
        else if (cmd.topic === 'menu') guide.menu();
        else if (typeof guide[cmd.topic] === 'function') guide.scene(() => guide[cmd.topic]());
        break;
      case 'stow': // Ctrl+Alt+C: into her biochip, or back out
        if (cmd.on) capri.stow();
        else capri.unstow();
        break;
      case 'quit':
        host.quit?.();
        break;
      case 'satellite': // the whole sequence, on demand (tray)
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (capri.stance === 'peek') await capri.unpeek();
        if (!capri.gaze({ big: true })) setTimeout(() => capri.gaze({ big: true }), 1500);
        break;
      case 'demoSatellite':
        satelliteTest.run();
        break;
      case 'hooks': {
        // what to do in that very app to accept the hook (Codex needs trusting, Freebuff a switch,
        // Claude Code a review, Antigravity a new conversation): the lines of the one just changed
        const who = cmd.assistant ? linesFor(brain.lang, cmd.assistant) : t;
        if (cmd.ok) panel.say({ kind: 'info', line: cmd.action === 'install' ? who.hooksOk : who.hooksRemoved, hold: 9000 });
        else panel.say({ kind: 'error', line: fmt(who.hooksFail, { error: cmd.error }), hold: 9000 });
        break;
      }
      // --dev helpers
      case 'intro': // her intro again, as when she starts (still: as with Windows' animations off)
        panel.hide();
        await capri.intro(capri.spot('post'), cmd.still ? { still: true } : {});
        break;
      case 'farewell':
        if (farewellInProgress) break;
        farewellInProgress = true;
        try {
          panel.hide();
          capri.wake();
          if (capri.stance === 'peek') await capri.unpeek();
          const caption = typeof cmd.caption === 'string' && /^Bye bye(?: .+)?$/.test(cmd.caption) ? cmd.caption : 'Bye bye';
          await capri.intro(capri.spot('post'), { label: '', caption });
        } catch (err) {
          console.error('[capri] farewell animation failed:', err);
        } finally {
          host.farewellDone();
        }
        break;
      case 'pose':
        capri.debug = cmd.params || null;
        if (cmd.still) capri.nextMove = capri.nextGaze = Infinity; // no wandering off mid-test
        if (cmd.hush) {
          panel.setTicker(null);
          panel.hide();
        }
        if (cmd.scale) capri.setScale(cmd.scale);
        if (cmd.stance) capri.setStance(cmd.stance, cmd);
        if (cmd.at) capri.pos = cmd.at;
        if (cmd.facing) capri.facing = cmd.facing;
        capri.drawFrame();
        break;
      case 'config': // a setting, as if changed from her menu
        host.setConfig(cmd.patch || {});
        break;
      case 'focus': // as if window `fg` had come to the front
        capri.windows = { ...capri.windows, fg: cmd.fg };
        brain.onWindows(capri.windows);
        break;
      case 'freeze':
        capri.hidden = Boolean(cmd.on);
        break;
      case 'act':
        // behaviours by method name (gaze, celebrate, hurt, shed, peek, fall, wanderStep...) or acts by name
        if (cmd.act === 'sit') {
          // pile: n-th window she could sit on from the top of the pile (0: the --dev test window
          // opened last), instead of the usual choice
          const top = cmd.pile !== undefined && capri.windows.wins.filter((w) => capri.canSit(w))[cmd.pile];
          const seat = top ? { win: top, dx: top.w * 0.4 } : capri.pickSeat();
          if (seat) capri.sitOn(seat);
        } else if (typeof capri[cmd.act] === 'function') capri[cmd.act](...(cmd.args || []));
        else capri.perform(cmd.act, cmd.dir || 0);
        break;
      case 'ring': // her circular menu (tray, or --dev): { tab } picks the card
        if (capri.stowed) {
          host.setConfig({ visible: true });
          await capri.unstow();
        }
        capri.wake();
        if (cmd.open === false) ring.hide();
        else ring.show(cmd.tab);
        break;
      default:
        break;
    }
  }
  host.onCommand(runCommand);

  // what's in here, for --dev scripts (debug route `eval`)
  window.dev = { capri, brain, panel, chat, guide, fx, voice, heart, life, bond, jealousy, reminders, eyes, hands, ears, pc, setup, breaks, runCommand, screens: () => host.screens?.() };

  // the overlay opened in a plain browser (tests, screenshots): its pieces, to drive it from there
  if (location.protocol === 'http:') window.__capri = { capri, fx, panel, brain, heart, life, chat, speech, voice, eyes, hands, rhythm, ears, bond, ring };

  // Regular expressions are compiled the first time they run: the patterns that read your messages
  // (her feelings, her hands, her colours, her notebook) cost ~150 ms on the first one, which would
  // be a pause under your first message. Run once now, in a quiet moment, instead.
  const warmParsers = () => {
    const sample = 'привет, как дела? ты классная, спасибо, открой телеграм и напиши маме';
    for (let i = 0; i < 2; i++) {
      classify(sample);
      hands.parse(sample);
      askedTheme(sample);
      chat.asked(sample);
      bond.warm(sample);
    }
  };
  setTimeout(() => {
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(warmParsers);
    else setTimeout(warmParsers, 0);
  }, 6000);

  // entrance: her face big in the corner says hi, then she dives down to her spot
  // (put away last time: she starts in her biochip)
  if (config.visible === false) capri.stowNow();
  else if (intro) await capri.intro(capri.spot('post'));
  else await capri.materialize(capri.spot('post'));
  // turned into a hologram last time: she comes back as a recording of herself, asleep
  capri.setHologram(config.hologram === true);
  // Windows has its animations off and she's following it: she barely moves. The first time, she
  // says so and asks whether to move anyway (her menu › Animations changes it later).
  if (reducedMotion.setting === 'auto' && reducedMotion.system && !config.motionAsked) {
    const m = brain.t.motion;
    await new Promise((done) => {
      const asked = panel.say({
        kind: 'info',
        face: 'aside',
        guide: true,
        line: m.line,
        quote: m.quote,
        actions: [{ id: 'full', label: m.full, primary: true }, { id: 'reduced', label: m.still }],
        onAction: (id) => {
          host.setConfig({ motion: id, motionAsked: true });
          panel.hide();
          if (id === 'full') capri.perform('hop');
        },
        onLeave: done,
        hold: null,
      });
      if (!asked) done();
    });
  }
  const hooks = await host.hooksStatus();
  // her welcome: the first time, or while she's meant to watch Claude Code and isn't plugged into it
  if (!config.welcomed || (config.claude && !hooks.installed)) guide.welcome();
  else panel.say({ kind: 'info', line: brain.onlineLine(), hold: 4000 });

  // In the evening, after a real day's work, she brings you her report card once, on her own,
  // at a quiet moment.
  setInterval(() => {
    const day = mission.day;
    const quiet = !brain.busySessions.length && !panel.visible && !guide.running && !capri.busy && !capri.act;
    // two hours at your PC without a real break: she tells you to get up (breaks.js)
    const breaks = new Breaks({ host, panel, brain, capri, pc, quiet });
    breaks.enabled = config.breaks !== false;
    if (new Date().getHours() < 18 || day.reported || day.missions < 3 || !quiet) return;
    if (capri.stowed || capri.dormant || capri.mode === 'sleep') return;
    if (brain.report()) {
      mission.markReported();
      capri.perform('curious', capri.towardCenter());
    }
  }, 60000);
}

boot().catch((err) => {
  console.error(`[capri] boot failed\n${err?.stack || String(err)}`);
});
