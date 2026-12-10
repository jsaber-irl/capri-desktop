'use strict';

// The parts of her chat (src/renderer/js/chat.js) that read what you and her model write: what you ask
// for plainly (the music keys), how her answer is cleaned for the bubble, and her chat opening once.
//   node --test tests/chat.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

globalThis.matchMedia ??= () => ({ matches: false, addEventListener() {} });
const load = (file) => import(pathToFileURL(path.join(__dirname, '..', 'src', 'renderer', 'js', file)).href);

test('her answer is cleaned of markdown, and of nothing else', async () => {
  const { clean } = await load('chat.js');
  assert.equal(clean('**Привет**, *чумба*! Это `код` и _акцент_.'), 'Привет, чумба! Это код и акцент.');
  assert.equal(clean('# Заголовок\n* пункт\n- не трогаем'), 'Заголовок\nпункт\n- не трогаем');
  // what is only text stays text
  assert.equal(clean('Пиши на C# и F#, my_var_name, 2*3 и 2 * 3 * 4, snake_case'), 'Пиши на C# и F#, my_var_name, 2*3 и 2 * 3 * 4, snake_case');
  // her tags and her thoughts never show; half a bold while the answer comes in doesn't either
  assert.equal(clean('[[mood: smug]] Ну привет. [[open: Spotify]]'), 'Ну привет.');
  assert.equal(clean('<think>хм</think>Ладно'), 'Ладно');
  assert.equal(clean('Это **жирн'), 'Это жирн');
  assert.equal(clean('[[mood: ha'), '');
});

test('cyberpunk thinking commands are localized and simple thanks or apologies get a fast reply', async () => {
  const { quickReply, thinkingCommands } = await load('chat.js');
  assert.match(thinkingCommands('fr')[0], /^> ICE\/\//);
  assert.match(thinkingCommands('en')[1], /^> NEURAL_LINK/);
  assert.match(thinkingCommands('ru')[2], /^> GHOST_PROTOCOL/);
  assert.deepEqual(quickReply('Merci beaucoup, Capri !'), {
    kind: 'thanks',
    text: 'De rien, choom. Pour toi, même le réseau sait dire merci.',
  });
  assert.equal(quickReply('Je suis désolée.').kind, 'apology');
  assert.equal(quickReply('спасибо').kind, 'thanks');
  assert.equal(quickReply('Sorry about that').kind, 'apology');
  assert.equal(quickReply('Merci, peux-tu continuer ?'), null, 'a substantive request still goes to the model');
});

test('affection gets an immediate localized line while keeping model answers available', async () => {
  const { affectionReply } = await load('chat.js');
  for (const [text, lang, tags] of [['Je t’aime', 'fr', ['love']], ['I love you', 'en', ['love']], ['Я тебя люблю', 'ru', ['love']]]) {
    assert.ok(affectionReply(text, lang, tags));
  }
  assert.equal(affectionReply('What time is it?', 'en', []), null);
});

test('whiteboard recognition shows a quiet pending line and the vision result in chat without a user question', async () => {
  const { Chat } = await load('chat.js');
  const turns = [];
  const lines = [];
  const thinking = [];
  const chat = Object.assign(Object.create(Chat.prototype), {
    open: false, turn: 0, brain: { lang: 'fr' },
    start: async () => { chat.open = true; },
    stopThinking: () => thinking.push('stopped'),
    panel: {
      setChatBusy() {},
      chatTurn: (value) => turns.push(value),
      stream: (line, options) => lines.push({ line, options }),
      setFace() {},
    },
  });
  assert.equal(await chat.drawingStarted(), true);
  assert.equal(await chat.answerDrawing('un petit chat avec un collier rouge.'), true);
  assert.deepEqual(turns, [{ quote: '', face: 'look' }, { quote: '', face: 'look' }]);
  assert.deepEqual(lines, [
    { line: 'Voyons ce que tu as dessiné…', options: { done: true } },
    { line: 'Je vois que tu as dessiné un petit chat avec un collier rouge.', options: { done: true } },
  ]);
  await chat.answerDrawing('Nous n’avons rien identifié dans le tableau, l’analyse ne trouve rien de précis.');
  assert.equal(lines.at(-1).line, 'Je ne distingue pas encore clairement ton dessin. Tu peux ajouter quelques traits ou détails plus nets ?');
  assert.equal(thinking.length, 3);
});

test('a whiteboard question uses the vision result instead of Wikipedia or web-answer routing', async () => {
  const { Chat } = await load('chat.js');
  const requests = [];
  const chat = Object.assign(Object.create(Chat.prototype), {
    open: true, turn: 0, history: [], brain: { lang: 'fr' }, appsReady: Promise.resolve(),
    panel: {
      setChatBusy() {}, setActions() {}, chatTurn() {}, stream() {}, setFace() {},
    },
    host: {
      chatSend: async (request) => { requests.push(request); return { ok: true, text: 'Tu as dessiné un chat avec un collier rouge.' }; },
      webAnswer: async () => assert.fail('whiteboard question must not be sent to Wikipedia'),
    },
    capri: { pulse() {} },
    persona: () => 'Capri persona',
    startThinking() {}, stopThinking() {}, runManagedRequest: (request) => request(),
    remember(message) { this.history.push(message); }, sayLater() {}, listApps() {}, after() {},
  });

  await chat.send('Qu’est-ce que j’ai dessiné dans le tableau blanc ?', { drawingContext: 'Un petit chat avec un collier rouge.' });

  assert.equal(requests.length, 1);
  assert.ok(requests[0].messages.some((message) => message.role === 'system' && message.content.includes('Un petit chat avec un collier rouge.')));
  assert.equal(requests[0].messages.at(-1).content, 'Qu’est-ce que j’ai dessiné dans le tableau blanc ?');
});

test('thinking commands type one at a time, clear, and then type the next command', async () => {
  const { Chat, thinkingCommands } = await load('chat.js');
  const previousSetInterval = globalThis.setInterval;
  const previousClearInterval = globalThis.clearInterval;
  const frames = [];
  let timer;
  globalThis.setInterval = (callback, delay) => {
    timer = { callback, delay, cleared: false };
    return timer;
  };
  globalThis.clearInterval = (id) => { if (id) id.cleared = true; };
  try {
    const chat = Object.assign(Object.create(Chat.prototype), {
      turn: 42,
      open: true,
      brain: { lang: 'fr' },
      panel: {
        thinking: (text) => frames.push(text),
        clearThinking() {},
      },
    });
    const [first, second] = thinkingCommands('fr');
    chat.startThinking(42);
    assert.equal(timer.delay, 34);
    for (let i = 0; i < first.length; i++) timer.callback();
    assert.ok(frames.at(-1).startsWith(first), 'the command appears progressively');
    for (let i = 0; i < 12; i++) timer.callback();
    assert.equal(frames.at(-1), first, 'the completed command stays visible briefly');
    timer.callback();
    assert.equal(frames.at(-1), '', 'the completed command is erased');
    timer.callback();
    assert.equal(frames.at(-1), second.slice(0, 1), 'the next command starts from its first character');
    assert.ok(frames.slice(1, first.length + 1).every((text, i) => text === first.slice(0, i + 1)));
    chat.stopThinking();
    assert.equal(timer.cleared, true);
  } finally {
    globalThis.setInterval = previousSetInterval;
    globalThis.clearInterval = previousClearInterval;
  }
});

test('simple thanks and apologies are answered without calling the chat model and are remembered', async () => {
  const { Chat } = await load('chat.js');
  const saved = [];
  const shown = [];
  let modelCalls = 0;
  const chat = Object.assign(Object.create(Chat.prototype), {
    open: true,
    turn: 0,
    history: [],
    brain: { lang: 'fr' },
    capri: { pulse() {} },
    host: {
      chatRemember: (history) => saved.push([...history]),
      chatSend: () => { modelCalls++; },
    },
    panel: {
      setChatBusy() {},
      setActions() {},
      chatTurn() {},
      stream: (text, options) => shown.push({ text, options }),
      setFace() {},
    },
    heart: {
      enabled: true,
      feel: () => ({ tags: ['thanks'], reaction: null }),
      answered() {},
    },
    bond: { observe: () => 0, replied() {}, reflect() {} },
    listApps() {},
    sayLater() {},
  });
  await chat.send('Merci !');
  assert.equal(modelCalls, 0);
  assert.equal(chat.history.at(-1).role, 'assistant');
  assert.match(chat.history.at(-1).content, /De rien/);
  assert.equal(saved.length, 1);
  assert.equal(shown[0].options.done, true);

  chat.heart.feel = () => ({ tags: ['apology'], reaction: 'forgive' });
  await chat.send('Excuse-moi.');
  assert.equal(modelCalls, 0);
  assert.equal(chat.history.at(-1).role, 'assistant');
  assert.match(chat.history.at(-1).content, /Ma colère baisse/);
  assert.equal(saved.length, 2);
});

test('"next", "pause" and "go on" in talk are not the music keys; asking for the music is', async () => {
  const { Chat } = await load('chat.js');
  const ask = (text, playing = false) => Chat.prototype.asked.call({
    hands: null,
    askedToClose: () => null,
    mediaAsked: Chat.prototype.mediaAsked,
    life: { media: { playing } },
  }, text);
  // said in talk
  assert.equal(ask('продолжай'), null, '"go on" is not the play key');
  assert.equal(ask('давай следующий вопрос про код'), null);
  assert.equal(ask('what is next for me'), null, 'nothing playing: just talk');
  // said to her about the music
  assert.deepEqual(ask('следующий'), { kind: 'media', action: 'next' });
  assert.deepEqual(ask('пауза'), { kind: 'media', action: 'pause' });
  assert.deepEqual(ask('what is next for me', true), { kind: 'media', action: 'next' }, 'with music playing, in a few words');
  assert.deepEqual(ask('включи следующую песню'), { kind: 'media', action: 'next' });
  assert.deepEqual(ask('продолжи музыку'), { kind: 'media', action: 'play' });
  // the volume doesn't need the music
  assert.deepEqual(ask('сделай громче'), { kind: 'media', action: 'volup' });
});

test('native PC commands are parsed without executing power actions', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), {
    hands: null,
    askedToClose: () => null,
    mediaAsked: Chat.prototype.mediaAsked,
    life: { media: { playing: false } },
  });
  assert.deepEqual(chat.asked('Ouvre le Bluetooth'), { kind: 'pc', what: 'settings', page: 'bluetooth' });
  assert.deepEqual(chat.asked('Quel est le niveau de ma batterie ?'), { kind: 'pc', what: 'info', info: 'battery' });
  assert.deepEqual(chat.asked('Règle le volume à 30'), { kind: 'pc', what: 'volume', level: 30 });
  assert.deepEqual(chat.asked('Minuteur de 10 minutes'), { kind: 'pc', what: 'timer', ms: 600000 });
  assert.deepEqual(chat.asked('Mets Discord à gauche et Chrome à droite'), {
    kind: 'pc',
    what: 'arrange',
    places: [{ name: 'Discord', side: 'left' }, { name: 'Chrome', side: 'right' }],
  });
  assert.deepEqual(chat.asked('Éteins mon PC dans une heure'), {
    kind: 'pc',
    what: 'power',
    power: 'shutdown',
    seconds: 3600,
  });
  assert.deepEqual(chat.asked('Annule l’arrêt'), { kind: 'pc', what: 'power', power: 'cancel' });
});

test('plain French app-opening commands from text or voice enter the shared app resolver path', async () => {
  const { Chat } = await load('chat.js');
  const ask = (text) => Chat.prototype.asked.call({
    hands: null,
    askedToClose: () => null,
    mediaAsked: Chat.prototype.mediaAsked,
    life: { media: { playing: false } },
  }, text);
  for (const phrase of ["Ouvre l'application météo", 'Lance l’application météo', 'Démarre Weather', 'Ouvre Weather']) {
    assert.deepEqual(ask(phrase), { kind: 'open', text: phrase });
  }

  let voiceRequest;
  const voiceChat = Object.create(Chat.prototype);
  Object.assign(voiceChat, { later: '', turn: 0, send: (text) => { voiceRequest = ask(text); } });
  voiceChat.say('Ouvre l’application météo'); // the voice recognizer forwards its transcript through say()
  assert.deepEqual(voiceRequest, { kind: 'open', text: 'Ouvre l’application météo' });
});

test('app launch commands are not mistaken for YouTube searches', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), {
    hands: null,
    askedToClose: () => null,
    mediaAsked: Chat.prototype.mediaAsked,
    life: { media: { playing: false } },
  });
  assert.deepEqual(chat.asked('Lance Discord'), { kind: 'open', text: 'Lance Discord' });
  assert.deepEqual(chat.asked('Ouvre Discord'), { kind: 'open', text: 'Ouvre Discord' });
  assert.deepEqual(chat.asked('Ouvre discord et lance Spotify'), {
    kind: 'multi',
    parts: [{ kind: 'open', text: 'Ouvre discord' }, { kind: 'open', text: 'lance Spotify' }],
  });
  assert.deepEqual(chat.asked('Mets Bohemian Rhapsody'), { kind: 'youtube', song: 'Bohemian Rhapsody' });
  assert.deepEqual(chat.asked('Mets Bohemian Rhapsody sur YouTube'), { kind: 'youtube', song: 'Bohemian Rhapsody' });
});

test('successful app launch produces only a concise spoken confirmation; failures do not claim success', async () => {
  const { Chat } = await load('chat.js');
  const shown = [];
  const spoken = [];
  const chat = Object.assign(Object.create(Chat.prototype), {
    open: true, turn: 0, brain: { t: { chat: { opened: 'Done!', failed: 'Could not open:' } } },
    panel: { setActions() {}, stream: (text) => shown.push(text), setFace() {} },
    host: { launch: async () => ({ ok: true }) }, zap() {}, onSpokenText: (text) => spoken.push(text),
  });
  await chat.launch({ name: 'Calendar' }, 'A long model answer that should be replaced.', { now: true });
  assert.deepEqual(shown, ['Done!']);
  assert.deepEqual(spoken, ['Done!']);
  chat.host.launch = async () => ({ ok: false, error: 'Permission denied.' });
  await chat.launch({ name: 'Calendar' }, 'A long model answer.', { now: true });
  assert.equal(shown.at(-1), 'A long model answer.\nCould not open: Permission denied.');
});

test('website commands can target a named browser', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), {
    hands: null,
    askedToClose: () => null,
    mediaAsked: Chat.prototype.mediaAsked,
    life: { media: { playing: false } },
  });
  assert.deepEqual(chat.asked('Ouvre ipinfo.io sur safari'), {
    kind: 'openSite',
    address: 'https://ipinfo.io',
    browser: 'safari',
  });
});

test('French mini-player requests from chat open the integrated music player', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Ouvre le mini lecteur de musique.'), { kind: 'musicPlayer' });
  assert.deepEqual(chat.asked('Affiche le mini-lecteur.'), { kind: 'musicPlayer' });
  assert.deepEqual(chat.asked('Lance le son This FFFire dans le mini lecteur de musique intégré.'), {
    kind: 'localSong', id: 'this-fffire', song: 'This Fffire',
  });
  assert.deepEqual(chat.asked('Joue THIS   FFFIRE.'), {
    kind: 'localSong', id: 'this-fffire', song: 'This Fffire',
  });
});

test('translation requests from chat open the translator with a file or web page', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Traduis le fichier "/tmp/notes.txt".'), { kind: 'translation', source: { kind: 'file', value: '/tmp/notes.txt' } });
  assert.deepEqual(chat.asked('Translate this web page https://example.com/help.'), { kind: 'translation', source: { kind: 'url', value: 'https://example.com/help' } });
  assert.deepEqual(chat.asked('Traduit moi cette page web.'), { kind: 'translation', source: null });
  assert.deepEqual(chat.asked('Traduit moi le fichier test.pdf qui est sur mon bureau.'), {
    kind: 'translation', source: { kind: 'file', value: 'test.pdf', location: 'desktop' },
  });
  assert.deepEqual(chat.asked('Traduis le document rapport.docx dans mes documents.'), {
    kind: 'translation', source: { kind: 'file', value: 'rapport.docx', location: 'documents' },
  });
  assert.deepEqual(chat.asked('Ouvre la page de traduction.'), { kind: 'translation', source: null });
});

test('natural TextEdit document requests preserve the quoted text for the verified document action', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Ouvre TextEdit, crée un nouveau fichier et écris "Hello World!"'), { kind: 'createText', filename: 'Note.txt', content: 'Hello World!', openIn: 'TextEdit' });
  assert.deepEqual(chat.asked('Crée un fichier nommé test.txt et écris "Hello World!" dedans.'), { kind: 'createText', filename: 'test.txt', content: 'Hello World!', openIn: '' });
});

test('verified automatic actions replace the model answer instead of appending to it', async () => {
  const { Chat } = await load('chat.js');
  const rendered = [];
  const spoken = [];
  const chat = Object.assign(Object.create(Chat.prototype), {
    open: true,
    turn: 0,
    brain: { t: { chat: {} } },
    panel: {
      stream: (line, options) => rendered.push({ line, options }),
      setFace: () => {},
    },
    onSpokenText: (line) => spoken.push(line),
    addLine: () => assert.fail('the unverified model answer must not be kept'),
  });
  await chat.after('[[open: Weather]] Je ne peux pas ouvrir Weather.', 'Je ne peux pas ouvrir Weather.', { kind: 'open' }, Promise.resolve({ line: 'Weather est ouvert.', face: 'laugh' }), 'Ouvre Weather');
  assert.deepEqual(rendered, [{ line: 'Weather est ouvert.', options: { done: true } }]);
  assert.deepEqual(spoken, ['Weather est ouvert.']);
});

test('chess requests from French and English chat are routed to the shared game action', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Capri, jouons aux échecs.'), { kind: 'chess' });
  assert.deepEqual(chat.asked('Let’s play chess.'), { kind: 'chess' });
});

test('connect four requests open the local grid instead of being read as chess', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Capri, jouons au Puissance 4.'), { kind: 'connect4' });
  assert.deepEqual(chat.asked('Let’s play Connect Four.'), { kind: 'connect4' });
  assert.deepEqual(chat.asked('Сыграем в четыре в ряд ?'), { kind: 'connect4' });
});

test('rock paper scissors requests open the local game instead of being read as chess', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Capri, jouons à pierre-feuille-ciseaux.'), { kind: 'rockPaperScissors' });
  assert.deepEqual(chat.asked('Let’s play rock paper scissors.'), { kind: 'rockPaperScissors' });
  assert.deepEqual(chat.asked('Сыграем в камень-ножницы-бумага ?'), { kind: 'rockPaperScissors' });
  assert.deepEqual(chat.asked('On fait un chifoumi ?'), { kind: 'rockPaperScissors' });
});

test('the rock paper scissors handler opens the game window and reports a refusal', async () => {
  const { Chat } = await load('chat.js');
  const run = (asked, host) => Chat.prototype.doNow.call({ t: {}, brain: { lang: 'fr', custom: {} }, host }, asked);
  const opened = [];
  const result = await run({ kind: 'rockPaperScissors' }, { openLocalGame: async (id) => { opened.push(id); return { ok: true }; } });
  assert.deepEqual(opened, ['rock-paper-scissors']);
  assert.match(result.line, /premier à trois points/i);
  assert.equal(result.face, 'smug');
  const failed = await run({ kind: 'rockPaperScissors' }, { openLocalGame: async () => ({ ok: false, error: 'Jeu inconnu.' }) });
  assert.deepEqual(failed, { line: 'Jeu inconnu.', face: 'aside' });
});

test('a PC action with no adapter answers with its refusal instead of a success line', async () => {
  const { Chat } = await load('chat.js');
  const run = (asked, host) => Chat.prototype.doNow.call({ t: {}, brain: { lang: 'fr', custom: {} }, host }, asked);
  const message = 'Cette action n’a pas d’adaptateur sur ce système : rien n’a été fait.';
  const host = { pcDo: async () => ({ ok: false, code: 'unsupported-platform', message }) };
  for (const asked of [
    { kind: 'pc', what: 'tidy' },
    { kind: 'pc', what: 'theme', dark: true },
    { kind: 'pc', what: 'settings', page: 'wifi' },
    { kind: 'pc', what: 'snip' },
    { kind: 'pc', what: 'tidy', back: true },
    { kind: 'pc', what: 'power', power: 'cancel' },
    { kind: 'pc', what: 'arrange', places: [{ name: 'Chrome', side: 'left' }] },
  ]) {
    assert.deepEqual(await run(asked, host), { line: message, face: 'aside' }, JSON.stringify(asked));
  }
  // the shorter arrange answer carries the same words
  assert.deepEqual(
    await run({ kind: 'pc', what: 'arrange', places: [{ name: 'Chrome', side: 'left' }] }, { pcDo: async () => ({ found: false, code: 'unsupported-platform', message }) }),
    { line: message, face: 'aside' },
  );
  // a real success is still read as a success
  const worked = await run({ kind: 'pc', what: 'tidy' }, { pcDo: async () => true });
  assert.equal(worked.face, 'smug');
});

test('a column named in chat, or a bare number during a call, is read as a connect four move', async () => {
  const { Chat } = await load('chat.js');
  const speech = { callMode: false };
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } }, speech });
  assert.deepEqual(chat.asked('Joue en colonne 4.'), { kind: 'connect4Move', column: 4 });
  assert.deepEqual(chat.asked('column four'), { kind: 'connect4Move', column: 4 });
  assert.deepEqual(chat.asked('colonne numéro 7'), { kind: 'connect4Move', column: 7 });
  assert.deepEqual(chat.asked('столбец четыре'), { kind: 'connect4Move', column: 4 });
  assert.equal(chat.asked('colonne 10'), null, 'a two-digit column is not column 1');
  assert.equal(chat.asked('4'), null, 'a bare number outside a call is not a move');
  assert.equal(chat.asked('8'), null);
  speech.callMode = true;
  assert.deepEqual(chat.asked('4'), { kind: 'connect4Move', column: 4, bare: true });
  assert.deepEqual(chat.asked('sept'), { kind: 'connect4Move', column: 7, bare: true });
  assert.equal(chat.asked('Bonjour Capri'), null);
});

test('the connect four handler plays, reports a full column, and ignores a bare number without a grid', async () => {
  const { Chat } = await load('chat.js');
  const run = (asked, host) => Chat.prototype.doNow.call({ t: {}, brain: { lang: 'fr', custom: {} }, host }, asked);
  let played = 0;
  const open = { connect4Open: async () => true, connect4Move: async () => { played += 1; return { ok: true }; } };
  assert.deepEqual(await run({ kind: 'connect4Move', column: 4 }, open), { line: 'Jeton lâché en colonne 4.', face: 'smug' });
  assert.equal(played, 1);
  const full = await run({ kind: 'connect4Move', column: 6 }, { connect4Open: async () => true, connect4Move: async () => ({ ok: false, error: 'full' }) });
  assert.equal(full.line, 'La colonne 6 est pleine.');
  const closed = { connect4Open: async () => false, connect4Move: async () => ({ ok: false, error: 'not-open' }) };
  assert.match((await run({ kind: 'connect4Move', column: 4 }, closed)).line, /n’est pas ouverte/);
  const untouched = { connect4Open: async () => false, connect4Move: async () => { throw new Error('must not play'); } };
  assert.equal(await run({ kind: 'connect4Move', column: 4, bare: true }, untouched), null, 'a bare number without a grid is ordinary talk');
  assert.equal(played, 1);
});

test('local file and folder requests are routed to the safe open path action', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Capri, ouvre le fichier "/tmp/notes.txt".'), { kind: 'openPath', path: '/tmp/notes.txt' });
  assert.deepEqual(chat.asked('Open the folder "/tmp/projects".'), { kind: 'openPath', path: '/tmp/projects' });
  assert.deepEqual(chat.asked('Capri, ouvrir les images "C:\\Users\\Capri\\Pictures\\photo.png".'), { kind: 'openPath', path: 'C:\\Users\\Capri\\Pictures\\photo.png' });
  assert.deepEqual(chat.asked('Ouvre le document "C:\\Users\\Capri\\Documents\\rapport.pdf".'), { kind: 'openPath', path: 'C:\\Users\\Capri\\Documents\\rapport.pdf' });
});

test('latest YouTube video requests open a date-sorted search instead of choosing an arbitrary video', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Ouvre la dernière vidéo de Mister Beast sur YouTube depuis Safari.'), { kind: 'videoSearch', creator: 'MrBeast', browser: 'Safari' });
  assert.deepEqual(chat.asked('Ouvre YouTube.'), { kind: 'open', text: 'Ouvre YouTube.' });
});

test('online research requests are routed to the shared web search action', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Capri, recherche en ligne les horaires du Louvre.'), { kind: 'webSearch', query: 'les horaires du Louvre' });
  assert.deepEqual(chat.asked('Search for the latest Node.js release online.'), { kind: 'webSearch', query: 'the latest Node.js release' });
  assert.deepEqual(chat.asked('Quelles sont les informations actuelles sur le trafic à Paris ?'), { kind: 'webSearch', query: 'Quelles sont les informations actuelles sur le trafic à Paris' });
});

test('explicit click requests from chat route through the computer-control confirmation panel', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Capri, clique sur le bouton Enregistrer.'), { kind: 'computerControl', instruction: 'le bouton Enregistrer' });
  assert.deepEqual(chat.asked('Please click on the Save button.'), { kind: 'computerControl', instruction: 'the Save button' });
  assert.deepEqual(chat.asked('Пожалуйста, нажми на кнопку Сохранить.'), { kind: 'computerControl', instruction: 'кнопку Сохранить' });
});

test('local paths take priority and preserve Finder or Explorer destinations', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } } });
  assert.deepEqual(chat.asked('Ouvre le fichier "/tmp/rapport actuel.pdf" dans Finder.'), { kind: 'openPath', path: '/tmp/rapport actuel.pdf' });
  assert.deepEqual(chat.asked('Open the folder "C:\\Users\\Capri\\My Projects" with Explorer.'), { kind: 'openPath', path: 'C:\\Users\\Capri\\My Projects' });
  assert.deepEqual(chat.asked('Ouvre le fichier test.pdf qui est sur mon bureau.'), { kind: 'openPath', path: 'test.pdf' });
});

test('current Swiss time is answered locally without opening a browser search', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } }, brain: { lang: 'fr' } });
  assert.deepEqual(chat.asked('Quelle heure est-il actuellement en Suisse ?'), { kind: 'currentTime', zone: 'Europe/Zurich' });
});

test('French text and voice music requests identify actions, current-track requests, and explicit services', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), {
    hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } },
  });
  assert.deepEqual(chat.asked('Mets la musique en pause.'), { kind: 'media', action: 'pause' });
  assert.deepEqual(chat.asked('Reprends la musique.'), { kind: 'media', action: 'play' });
  assert.deepEqual(chat.asked('Passe au morceau suivant.'), { kind: 'media', action: 'next' });
  assert.deepEqual(chat.asked('Remets la chanson précédente.'), { kind: 'media', action: 'previous' });
  assert.deepEqual(chat.asked('Qu’est-ce que j’écoute ?'), { kind: 'media', action: 'current', service: null });
  assert.deepEqual(chat.asked('Arrête Deezer.'), { kind: 'media', action: 'pause', service: 'deezer' });
  assert.deepEqual(chat.asked('Mets Spotify en pause.'), { kind: 'media', action: 'pause', service: 'spotify' });
});

test('her chat opens once however many times it is asked', async () => {
  const { Chat } = await load('chat.js');
  let begun = 0;
  let release;
  const chat = Object.create(Chat.prototype);
  chat.begin = () => { begun += 1; return new Promise((r) => { release = r; }); };
  const a = chat.start();
  const b = chat.start();
  assert.equal(a, b, 'the same opening');
  assert.equal(begun, 1);
  release();
  await a;
  chat.start(); // once it is done, a new one is a new one
  assert.equal(begun, 2);
  release();
});

test('what you say with your voice while she is still answering is sent once she is done', async () => {
  const { Chat } = await load('chat.js');
  const sent = [];
  const chat = Object.create(Chat.prototype);
  Object.assign(chat, { later: '', open: true, turn: 0, send: (t) => sent.push(t) });
  chat.say('раз');
  assert.deepEqual(sent, ['раз'], 'she is free: said at once');
  chat.turn = 123; // she is answering
  chat.say('два');
  chat.say('три');
  assert.deepEqual(sent, ['раз'], 'not thrown at her mid-answer');
  assert.equal(chat.later, 'два три');
  chat.turn = 0;
  chat.sayLater();
  assert.equal(chat.later, '');
  await new Promise((r) => setTimeout(r, 760));
  assert.deepEqual(sent, ['раз', 'два три']);
  // her chat was shut meanwhile: nothing is said into the void
  chat.later = 'поздно';
  chat.open = false;
  chat.sayLater();
  await new Promise((r) => setTimeout(r, 760));
  assert.deepEqual(sent, ['раз', 'два три']);
});

test('a bare number without an open grid goes through the call pipeline to the model answer', async () => {
  const { Chat } = await load('chat.js');
  const streamed = [];
  const spoken = [];
  let moves = 0;
  let request = null;
  const chat = Object.assign(Object.create(Chat.prototype), {
    open: true, turn: 0, answer: '', shown: '', history: [], later: '',
    hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked, life: { media: { playing: false } },
    brain: { lang: 'fr', custom: {}, t: { chat: {} } },
    speech: { callMode: true, stop() {}, say: (line) => spoken.push(line) },
    capri: { pulse() {}, react() {} },
    panel: {
      setChatBusy() {}, setActions() {}, chatTurn() {}, setFace() {}, thinking() {}, clearThinking() {},
      stream: (line) => streamed.push(line),
    },
    host: {
      chatSend: async (asked) => { request = asked; return { ok: true, text: 'Quatre quoi ?' }; },
      chatRemember() {}, openApps: async () => [],
      connect4Open: async () => false,
      connect4Move: async () => { moves += 1; return { ok: false, error: 'not-open' }; },
    },
    startThinking() {}, stopThinking() {}, persona: () => 'system',
  });
  await chat.send('4');
  await new Promise((resolve) => setTimeout(resolve, 0)); // (the action state is cleared once the answer is done)
  assert.ok(request, 'the message reached the model');
  assert.deepEqual(request.messages.at(-1), { role: 'user', content: '4' });
  assert.deepEqual(streamed, ['Quatre quoi ?']);
  assert.ok(!streamed.some((line) => /Puissance 4/.test(line)), 'no Connect Four error is shown');
  assert.equal(spoken.at(-1), 'Quatre quoi ?');
  assert.equal(moves, 0, 'no move is attempted without a grid');
  assert.equal(chat.actionTurn, false, 'the pending action state is cleared');
});

test('the first real chat stream chunk informs the satellite wait manager immediately', async () => {
  const { Chat } = await load('chat.js');
  const events = [];
  const chat = Object.create(Chat.prototype);
  Object.assign(chat, {
    turn: 77, answer: '', panel: { stream: (text) => events.push(['stream', text]) },
    voice: { play: () => {} }, satelliteWait: { response: (id) => events.push(['response', id]) },
  });
  chat.onDelta(77, 'Voici');
  assert.deepEqual(events, [['response', 77], ['stream', 'Voici']]);
  chat.onDelta(76, 'ancienne réponse');
  assert.equal(events.length, 2, 'late chunks from a stopped turn are ignored');
});

test('her game command profiles start, move, reset and stop a game', async () => {
  const { Chat } = await load('chat.js');
  const chat = Object.assign(Object.create(Chat.prototype), { brain: { lang: 'fr' }, gameCommands: {} });
  assert.deepEqual(chat.gameAsked('morpion'), { kind: 'localGame', game: 'tic-tac-toe' });
  assert.deepEqual(chat.gameAsked('case 5'), { kind: 'ticTacToeMove', cell: 5 });
  assert.deepEqual(chat.gameAsked('colonne 3'), { kind: 'connect4Move', column: 3 });
  assert.deepEqual(chat.gameAsked('nouvelle partie de morpion'), { kind: 'localGameCommand', game: 'tic-tac-toe', action: 'reset' });
  assert.deepEqual(chat.gameAsked('abandonne les échecs'), { kind: 'localGameCommand', game: 'chess', action: 'stop' });
  assert.deepEqual(chat.gameAsked('2048'), { kind: 'localGame', game: '2048' });
  // what you added is read before the built-in phrases
  chat.gameCommands = { '2048': { start: ['mon puzzle'] } };
  assert.deepEqual(chat.gameAsked('mon puzzle'), { kind: 'localGame', game: '2048' });
  // a phrase inside a sentence is a sentence, not a command
  assert.equal(chat.gameAsked('joue au morpion tous les jours'), null);
  assert.equal(chat.gameAsked('explique-moi les règles des échecs'), null);
  // and the plain request path reads the profile before its fixed game wordings
  const plain = Object.assign(Object.create(Chat.prototype), {
    hands: null, askedToClose: () => null, mediaAsked: Chat.prototype.mediaAsked,
    life: { media: { playing: false } }, brain: { lang: 'fr' },
    gameCommands: { 'tic-tac-toe': { start: ['on fait une partie de morpion'] } },
  });
  assert.deepEqual(plain.asked('On fait une partie de morpion ?'), { kind: 'localGame', game: 'tic-tac-toe' });
});

test('the game profile handlers open, play a cell, reset and stop through her host', async () => {
  const { Chat } = await load('chat.js');
  const run = (asked, host) => Chat.prototype.doNow.call({ t: {}, brain: { lang: 'fr', custom: {} }, host }, asked);
  const opened = [];
  assert.deepEqual(
    await run({ kind: 'localGame', game: 'tic-tac-toe' }, { openLocalGame: async (id) => { opened.push(id); return { ok: true }; } }).then((r) => r.face),
    'smug',
  );
  assert.deepEqual(opened, ['tic-tac-toe']);
  assert.deepEqual(
    await run({ kind: 'localGame', game: 'tic-tac-toe' }, { openLocalGame: async () => ({ ok: false, error: 'Jeu inconnu.' }) }),
    { line: 'Jeu inconnu.', face: 'aside' },
  );
  const cells = [];
  const played = await run({ kind: 'ticTacToeMove', cell: 4 }, { ticTacToeMove: async (cell) => { cells.push(cell); return { ok: true }; } });
  assert.deepEqual(cells, [4]);
  assert.match(played.line, /case 4/);
  assert.deepEqual(
    await run({ kind: 'ticTacToeMove', cell: 4 }, { ticTacToeMove: async () => ({ ok: false, error: 'taken' }) }),
    { line: 'La case 4 est déjà prise.', face: 'aside' },
  );
  assert.deepEqual(
    await run({ kind: 'ticTacToeMove', cell: 12 }, { ticTacToeMove: async () => ({ ok: false, error: 'bad-cell' }) }),
    { line: 'Les cases vont de 1 à 9.', face: 'aside' },
  );
  const commands = [];
  const reset = await run({ kind: 'localGameCommand', game: 'connect-four', action: 'reset' }, { localGameCommand: async (game, action) => { commands.push([game, action]); return { ok: true }; } });
  assert.deepEqual(commands, [['connect-four', 'reset']]);
  assert.match(reset.line, /table est nette/);
  const stopped = await run({ kind: 'localGameCommand', game: 'chess', action: 'stop' }, { localGameCommand: async (game, action) => { commands.push([game, action]); return { ok: true }; } });
  assert.deepEqual(commands.at(-1), ['chess', 'stop']);
  assert.match(stopped.line, /abandonné/);
  // a game that is not open is said in her words, not with the wire code
  assert.deepEqual(
    await run({ kind: 'localGameCommand', game: 'chess', action: 'reset' }, { localGameCommand: async () => ({ ok: false, error: 'not-open' }) }),
    { line: 'Cette partie n’est pas ouverte. Demande-moi de la commencer d’abord.', face: 'aside' },
  );
  assert.deepEqual(
    await run({ kind: 'localGameCommand', game: 'chess', action: 'reset' }, { localGameCommand: async () => ({ ok: false, error: 'broken' }) }),
    { line: 'broken', face: 'aside' },
  );
});

test('no AI at all: her chat opens without asking a provider and says nothing leaves the PC', async () => {
  const { Chat } = await load('chat.js');
  const said = [];
  const chat = Object.assign(Object.create(Chat.prototype), {
    open: false, turn: 0, history: [], cold: false, agent: false, bond: null, listApps() {},
    brain: {
      noMind: true,
      lang: 'en',
      t: { chat: {
        badge: 'AI', hello: ['Hi.'], again: ['Again.'], placeholder: 'Say something…', send: 'Send',
        close: 'Close', noteTag: 'AI', note: 'local AI', noteCloud: 'online AI', noteNoMind: 'her own lines',
      } },
    },
    panel: {
      say: (payload) => { said.push(payload); return true; },
      chatInput: { focus() {} }, chatTurn() {}, stream() {}, setFace() {}, setChatBusy() {}, setActions() {}, hide() {},
    },
    host: {
      chatStatus: () => assert.fail('no AI: there is no provider to ask about'),
      chatMemory: async () => [],
      focusOverlay() {},
    },
    capri: { stowed: false, wake() {}, perform() {}, towardCenter: () => null, nextMove: 0, nextGaze: 0 },
  });
  await chat.begin();
  assert.equal(chat.open, true, 'she opens as she is');
  assert.equal(said.length, 1);
  assert.equal(said[0].kind, 'chat');
  assert.equal(said[0].tag, '', 'no model to name');
  assert.equal(said[0].chat.note, 'her own lines', 'the note says nothing leaves the PC');
});

test('no AI at all: a request is answered from her own line and nothing is sent to any provider', async () => {
  const { Chat } = await load('chat.js');
  const shown = [];
  const make = (lang) => Object.assign(Object.create(Chat.prototype), {
    open: true, turn: 0, history: [], actionTurn: false, drawingNow: '', later: '',
    brain: { noMind: true, lang }, heart: null, bond: null, speech: null, hands: null, eyes: null,
    panel: {
      setChatBusy() {}, setActions() {}, chatTurn() {}, setFace() {}, thinking() {}, clearThinking() {},
      stream: (line, options) => shown.push({ line, options }),
    },
    host: {
      chatSend: () => assert.fail('no AI: nothing may be sent to a provider'),
      chatStatus: () => assert.fail('no AI: no provider status'),
    },
    capri: { pulse() {} },
    asked: () => null,
    remember() {}, sayLater() {}, listApps() {},
  });
  for (const [lang, words] of [['fr', /sans modèle/], ['en', /without a model/], ['ru', /без модели/]]) {
    shown.length = 0;
    await make(lang).send('Raconte-moi une blague');
    assert.equal(shown.length, 1, `${lang}: one answer, from her`);
    assert.deepEqual(shown[0].options, { done: true });
    assert.match(shown[0].line, words, `${lang}: she says it in that language`);
  }
});
