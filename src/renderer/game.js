'use strict';

const params = new URLSearchParams(location.search);
const id = params.get('game');
const lang = ['en', 'ru', 'fr'].includes(params.get('lang')) ? params.get('lang') : 'fr';
const boardEl = document.getElementById('board');
const message = document.getElementById('message');
const title = document.getElementById('game-title');
const copy = {
  fr: { ttt: 'Morpion contre Capri', your: 'À toi : X · Capri : O', think: 'Capri réfléchit…', draw: 'Égalité. Nouvelle partie ?', youWin: 'Partie terminée : tu as gagné.', capriWin: 'Partie terminée : Capri a gagné.', blocked: 'Capri réfléchit…', threat: 'Capri réfléchit…', thinking: 'Capri réfléchit…', gameOver: 'Plus de coup possible. Nouvelle partie ?', won2048: '2048 atteint.', canContinue: 'Tu peux continuer.', bigMerge: 'Déplacement effectué.', highTile: 'Déplacement effectué.', restart: 'Nouvelle partie', close: 'Fermer le jeu', keyHelp: 'Flèches ou glissement · Échap ferme cette fenêtre.', c4: 'Puissance 4 contre Capri', c4your: 'À toi : rouge · Capri : jaune', c4help: 'Clique une colonne pour lâcher un jeton · Échap ferme cette fenêtre.',
    rpsYou: 'Toi', rpsCapri: 'Capri', rpsShaking: 'Pierre… feuille… ciseaux !',
    rock: 'Pierre', paper: 'Feuille', scissors: 'Ciseaux',
    rps: 'Pierre-feuille-ciseaux contre Capri',
    rpsYour: 'Choisis Pierre, Feuille ou Ciseaux. Premier à 3 points.',
    rpsScore: (you, capri, draws) => `Toi ${you} · Capri ${capri} · Égalités ${draws}`,
    rpsWin: (mine, hers) => `${mine} bat ${hers} : tu marques un point.`,
    rpsLoss: (mine, hers) => `${hers} bat ${mine} : Capri marque un point.`,
    rpsDraw: (mine, hers) => `${mine} contre ${hers} : égalité, personne ne marque.`,
    rpsMatchWin: 'Match terminé : tu as gagné !',
    rpsMatchLoss: 'Match terminé : Capri gagne.',
    rpsStreak: 'Trois points d’affilée !',
    pong: 'Pong contre Capri', pongYour: 'Premier à 5 points · flèches, W/S ou pointeur',
    pongTable: 'Table de pong', pongServe: 'Capri sert…',
    pongScore: (you, capri) => `Toi ${you} · Capri ${capri}`,
    pongUserWin: 'Partie terminée : tu as gagné.', pongCapriWin: 'Partie terminée : Capri a gagné.' },
  en: { ttt: 'Tic-tac-toe vs Capri', your: 'Your turn: X · Capri: O', think: 'Capri is thinking…', draw: 'Draw. Start a new game?', youWin: 'Game over: you won.', capriWin: 'Game over: Capri won.', blocked: 'Capri is thinking…', threat: 'Capri is thinking…', thinking: 'Capri is thinking…', gameOver: 'No moves left. Start a new game?', won2048: '2048 reached.', canContinue: 'You can keep playing.', bigMerge: 'Move complete.', highTile: 'Move complete.', restart: 'New game', close: 'Close game', keyHelp: 'Arrow keys or swipe · Escape closes this window.', c4: 'Connect Four vs Capri', c4your: 'Your turn: red · Capri: yellow', c4help: 'Click a column to drop a token · Escape closes this window.',
    rpsYou: 'You', rpsCapri: 'Capri', rpsShaking: 'Rock… paper… scissors!',
    rock: 'Rock', paper: 'Paper', scissors: 'Scissors',
    rps: 'Rock paper scissors vs Capri',
    rpsYour: 'Pick Rock, Paper or Scissors. First to 3 points.',
    rpsScore: (you, capri, draws) => `You ${you} · Capri ${capri} · Draws ${draws}`,
    rpsWin: (mine, hers) => `${mine} beats ${hers}: you take the point.`,
    rpsLoss: (mine, hers) => `${hers} beats ${mine}: Capri takes the point.`,
    rpsDraw: (mine, hers) => `${mine} against ${hers}: a draw, no point.`,
    rpsMatchWin: 'Match over: you won!',
    rpsMatchLoss: 'Match over: Capri wins.',
    rpsStreak: 'Three points in a row!',
    pong: 'Pong vs Capri', pongYour: 'First to 5 points · arrow keys, W/S or pointer',
    pongTable: 'Pong table', pongServe: 'Capri serves…',
    pongScore: (you, capri) => `You ${you} · Capri ${capri}`,
    pongUserWin: 'Game over: you won.', pongCapriWin: 'Game over: Capri won.' },
  ru: { ttt: 'Крестики-нолики с Capri', your: 'Твой ход: X · Capri: O', think: 'Capri думает…', draw: 'Ничья. Начать заново?', youWin: 'Игра окончена: ты победил.', capriWin: 'Игра окончена: победила Capri.', blocked: 'Capri думает…', threat: 'Capri думает…', thinking: 'Capri думает…', gameOver: 'Ходов больше нет. Начать заново?', won2048: 'Достигнуто 2048.', canContinue: 'Можно продолжать.', bigMerge: 'Ход завершён.', highTile: 'Ход завершён.', restart: 'Новая игра', close: 'Закрыть игру', keyHelp: 'Стрелки или свайп · Escape закрывает это окно.', c4: 'Четыре в ряд с Capri', c4your: 'Твой ход: красный · Capri: жёлтый', c4help: 'Нажми на столбец, чтобы бросить фишку · Escape закрывает окно.',
    rpsYou: 'Ты', rpsCapri: 'Capri', rpsShaking: 'Камень… ножницы… бумага!',
    rock: 'Камень', paper: 'Бумага', scissors: 'Ножницы',
    rps: 'Камень-ножницы-бумага с Capri',
    rpsYour: 'Выбери камень, бумагу или ножницы. До трёх очков.',
    rpsScore: (you, capri, draws) => `Ты ${you} · Capri ${capri} · Ничьи ${draws}`,
    rpsWin: (mine, hers) => `${mine} бьёт ${hers}: очко тебе.`,
    rpsLoss: (mine, hers) => `${hers} бьёт ${mine}: очко Capri.`,
    rpsDraw: (mine, hers) => `${mine} против ${hers}: ничья, без очков.`,
    rpsMatchWin: 'Матч окончен: ты победил!',
    rpsMatchLoss: 'Матч окончен: победила Capri.',
    rpsStreak: 'Три очка подряд!',
    pong: 'Понг с Capri', pongYour: 'До 5 очков · стрелки, W/S или указатель',
    pongTable: 'Стол для понга', pongServe: 'Capri подаёт…',
    pongScore: (you, capri) => `Ты ${you} · Capri ${capri}`,
    pongUserWin: 'Игра окончена: ты победил.', pongCapriWin: 'Игра окончена: победила Capri.' },
};
const t = copy[lang];
let state;
let thinking = false;
let ended2048 = false;
let winAnnounced = false;
let turnId = 0;
let lastQuip = '';
let thinkTimer = null;
let gameClosing = false;
// Rock paper scissors shakes both hands before showing them: 'idle', then 'shaking', then 'reveal'.
let rpsPhase = 'idle';
let rpsShown = { user: null, capri: null };
const RPS_EMOJI = Object.freeze({ rock: '✊', paper: '✋', scissors: '✌️' });
const pick = (key) => {
  const choices = Array.isArray(t[key]) ? t[key] : [t[key]];
  const distinct = choices.filter((line) => line && line !== lastQuip);
  const line = (distinct.length ? distinct : choices)[Math.floor(Math.random() * (distinct.length || choices.length))];
  lastQuip = line || '';
  return line || '';
};
const report = (reaction) => { void window.gameWindow.react(reaction).catch(() => {}); };

function draw() {
  // Pong draws itself on its own clock: the board is created once, and the frames only move
  // what is already inside it.
  if (id === 'pong') { if (!pongCanvas) startPong(); return; }
  boardEl.replaceChildren();
  if (id === 'tic-tac-toe') {
    boardEl.className = 'ttt';
    state.board.forEach((mark, index) => {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.textContent = mark || '';
      cell.disabled = Boolean(mark) || Boolean(state.over) || thinking;
      cell.setAttribute('aria-label', `${lang === 'fr' ? 'Case' : lang === 'ru' ? 'Клетка' : 'Cell'} ${index + 1} ${mark || ''}`);
      cell.addEventListener('click', () => playTicTacToe(index));
      boardEl.append(cell);
    });
    if (!message.textContent) message.textContent = thinking ? pick('think') : state.over ? outcomeLine(state.over) : t.your;
    document.body.classList.toggle('is-thinking', thinking);
    return;
  }
  if (id === 'connect-four') {
    boardEl.className = 'connect4';
    for (let columnIndex = 0; columnIndex < ConnectFour.COLS; columnIndex += 1) {
      const column = document.createElement('button');
      column.type = 'button';
      column.className = 'c4col';
      column.disabled = Boolean(state.over) || thinking || ConnectFour.columnFull(state.board, columnIndex);
      column.setAttribute('aria-label', `${lang === 'fr' ? 'Colonne' : lang === 'ru' ? 'Столбец' : 'Column'} ${columnIndex + 1}`);
      column.addEventListener('click', () => playConnect4(columnIndex));
      for (let rowIndex = 0; rowIndex < ConnectFour.ROWS; rowIndex += 1) {
        const mark = state.board[ConnectFour.index(rowIndex, columnIndex)];
        const cell = document.createElement('span');
        cell.className = `c4cell${mark ? ` is-${mark}` : ''}`;
        cell.setAttribute('aria-hidden', 'true');
        column.append(cell);
      }
      boardEl.append(column);
    }
    document.body.classList.toggle('is-thinking', thinking);
    if (!message.textContent) message.textContent = thinking ? pick('thinking') : state.over ? c4Line(state.over) : t.c4your;
    return;
  }
  if (id === 'rock-paper-scissors') {
    boardEl.className = 'rps';
    const shaking = rpsPhase === 'shaking';
    const last = shaking ? null : state.last;
    const arena = document.createElement('div');
    arena.className = `rps-arena${shaking ? ' is-shaking' : ''}`;
    const versus = document.createElement('span');
    versus.className = 'rps-vs';
    versus.setAttribute('aria-hidden', 'true');
    versus.textContent = 'VS';
    arena.append(rpsHand('user', t.rpsYou, shaking, last), versus, rpsHand('capri', t.rpsCapri, shaking, last));

    const choices = document.createElement('div');
    choices.className = 'rps-choices';
    for (const move of RockPaperScissors.MOVES) {
      const cell = document.createElement('button');
      cell.type = 'button';
      cell.className = `rps-move rps-${move}`;
      const emoji = document.createElement('span');
      emoji.className = 'rps-move-emoji';
      emoji.setAttribute('aria-hidden', 'true');
      emoji.textContent = RPS_EMOJI[move];
      const label = document.createElement('span');
      label.textContent = t[move];
      cell.append(emoji, label);
      cell.disabled = Boolean(state.over) || shaking;
      cell.setAttribute('aria-label', t[move]);
      cell.addEventListener('click', () => playRockPaperScissors(move));
      choices.append(cell);
    }
    const score = document.createElement('p');
    score.className = 'rps-score';
    score.textContent = t.rpsScore(state.score.user, state.score.capri, state.score.draws);
    boardEl.append(arena, choices, score);
    document.body.classList.remove('is-thinking');
    if (!message.textContent) message.textContent = state.over ? rpsMatchLine(state.over) : t.rpsYour;
    return;
  }
  boardEl.className = 'grid2048';
  state.forEach((value) => {
    const cell = document.createElement('div');
    cell.className = `tile v${Math.min(value, 2048)}`;
    cell.textContent = value || '';
    cell.setAttribute('aria-label', value ? String(value) : (lang === 'fr' ? 'Vide' : lang === 'ru' ? 'Пусто' : 'Empty'));
    boardEl.append(cell);
  });
  document.body.classList.remove('is-thinking');
  if (ended2048) message.textContent = winAnnounced ? `${t.won2048} ${t.gameOver}` : t.gameOver;
  else if (!message.textContent) message.textContent = t.keyHelp;
}

// One side of the table: a closed fist while the hands shake, then the move that was played.
// The round's winner is highlighted and the loser dimmed; a draw leaves both as they were.
function rpsHand(side, who, shaking, last) {
  const move = shaking ? null : rpsShown[side];
  const hand = document.createElement('div');
  hand.className = `rps-hand rps-${side}`;
  if (last && last.outcome !== 'draw') hand.classList.add(last.outcome === side ? 'is-win' : 'is-lose');
  if (move) hand.classList.add('is-reveal');
  const emoji = document.createElement('span');
  emoji.className = 'rps-emoji';
  emoji.setAttribute('aria-hidden', 'true');
  emoji.textContent = shaking ? RPS_EMOJI.rock : move ? RPS_EMOJI[move] : '❔';
  const label = document.createElement('span');
  label.className = 'rps-who';
  label.textContent = who;
  hand.append(emoji, label);
  hand.setAttribute('aria-label', move ? `${who}: ${t[move]}` : who);
  return hand;
}

function outcomeLine(outcome) {
  return pick(outcome === 'draw' ? 'draw' : outcome === 'X' ? 'youWin' : 'capriWin');
}

function playTicTacToe(index) {
  if (gameClosing) return 'closed';
  if (!Number.isInteger(index) || index < 0 || index > 8) return 'bad-cell';
  if (thinking) return 'thinking';
  if (state.over) return 'over';
  if (state.board[index]) return 'taken';
  const before = state;
  const blocksCapri = TicTacToe.tacticalMove(before.board, 'O') === index;
  const next = TicTacToe.playerMove(before, index);
  if (next === before) return 'taken';
  state = next;
  if (state.over) {
    const event = state.over === 'draw' ? 'draw' : state.over === 'X' ? 'user-win' : 'capri-win';
    report(event);
    message.textContent = pick(state.over === 'draw' ? 'draw' : state.over === 'X' ? 'youWin' : 'capriWin');
    draw();
    return 'ok';
  }
  const hasThreat = TicTacToe.tacticalMove(state.board, 'X') >= 0;
  if (blocksCapri) report('blocked');
  else if (hasThreat) report('threat');
  message.textContent = blocksCapri ? t.blocked : hasThreat ? t.threat : pick('thinking');
  thinking = true;
  draw();
  const turn = ++turnId;
  // A short, non-blocking pause lets Capri visibly consider the board before replying.
  thinkTimer = setTimeout(() => {
    thinkTimer = null;
    if (gameClosing || turn !== turnId || !thinking || id !== 'tic-tac-toe') return;
    state = TicTacToe.capriMove(state);
    thinking = false;
    if (state.over) {
      report(state.over === 'draw' ? 'draw' : state.over === 'X' ? 'user-win' : 'capri-win');
      message.textContent = outcomeLine(state.over);
    }
    else if (message.textContent === t.thinking) message.textContent = t.your;
    draw();
  }, 360 + Math.floor(Math.random() * 180));
  return 'ok';
}

const c4Line = (outcome) => pick(outcome === 'draw' ? 'draw' : outcome === 'user' ? 'youWin' : 'capriWin');
const c4Event = (outcome) => outcome === 'draw' ? 'draw' : outcome === 'user' ? 'user-win' : 'capri-win';

// The one place a Connect Four move is accepted, whether it is clicked or asked in chat/a call.
// Returns 'ok', or why the move was refused, which the chat reads back to you.
function playConnect4(columnIndex) {
  if (!Number.isInteger(columnIndex) || columnIndex < 0 || columnIndex >= ConnectFour.COLS) return 'bad-column';
  if (gameClosing) return 'closed';
  if (state.over) return 'over';
  if (thinking) return 'thinking';
  if (ConnectFour.columnFull(state.board, columnIndex)) return 'full';
  state = ConnectFour.playerMove(state, columnIndex);
  if (state.over) {
    report(c4Event(state.over));
    message.textContent = c4Line(state.over);
    draw();
    return 'ok';
  }
  if (ConnectFour.winningColumn(state.board, 'user') >= 0) report('threat');
  message.textContent = pick('thinking');
  thinking = true;
  draw();
  const turn = ++turnId;
  // The same short pause as tic-tac-toe: Capri looks at the grid before answering.
  thinkTimer = setTimeout(() => {
    thinkTimer = null;
    if (gameClosing || turn !== turnId || !thinking || id !== 'connect-four') return;
    state = ConnectFour.capriMove(state);
    thinking = false;
    if (state.over) {
      report(c4Event(state.over));
      message.textContent = c4Line(state.over);
    } else message.textContent = t.c4your;
    draw();
  }, 420 + Math.floor(Math.random() * 220));
  return 'ok';
}

const rpsRoundLine = ({ user, capri, outcome }) => outcome === 'user'
  ? t.rpsWin(t[user], t[capri])
  : outcome === 'capri' ? t.rpsLoss(t[user], t[capri]) : t.rpsDraw(t[user], t[capri]);
const rpsMatchLine = (winner) => (winner === 'user' ? t.rpsMatchWin : t.rpsMatchLoss);

// One click is one round. Capri answers at once (there is nothing to think about), but both hands
// shake on the table for a beat before the two moves are shown together; the point is counted then,
// and only a match reaching three points ends the game.
function playRockPaperScissors(move) {
  if (gameClosing || id !== 'rock-paper-scissors' || state.over || rpsPhase === 'shaking') return;
  const round = RockPaperScissors.play(state, move);
  if (!round.outcome) return;
  rpsShown = { user: move, capri: round.capri };
  rpsPhase = 'shaking';
  message.textContent = t.rpsShaking;
  draw();
  const turn = ++turnId;
  thinkTimer = setTimeout(() => {
    thinkTimer = null;
    if (gameClosing || turn !== turnId || rpsPhase !== 'shaking' || id !== 'rock-paper-scissors') return;
    state = round.state;
    rpsPhase = 'reveal';
    const line = rpsRoundLine(round.last);
    if (state.over) {
      report(state.over === 'user' ? 'user-win' : 'capri-win');
      message.textContent = `${line} ${rpsMatchLine(state.over)}`;
    } else {
      report(round.outcome === 'user' ? 'round-win' : round.outcome === 'capri' ? 'round-loss' : 'round-draw');
      if (round.outcome !== 'draw' && round.streak === RockPaperScissors.TARGET) report('streak');
      message.textContent = line;
    }
    draw();
  }, 900);
}

function play2048(direction) {
  if (id !== '2048' || ended2048) return;
  const before = state;
  const result = Game2048.move(state, direction);
  if (!result.changed) {
    if (result.gameOver && !ended2048) { ended2048 = true; report('game-over'); draw(); }
    return;
  }
  state = result.board;
  if (result.won && !winAnnounced) {
    winAnnounced = true;
    report('win');
    if (result.gameOver) ended2048 = true;
    message.textContent = `${t.won2048} ${result.gameOver ? t.gameOver : t.canContinue}`;
  } else if (result.gameOver) {
    ended2048 = true;
    report('game-over');
    message.textContent = t.gameOver;
  } else if (result.merges.some((value) => value >= 128)) {
    report('big-merge');
    message.textContent = t.bigMerge;
  } else if (result.maxTile >= 512 && Math.max(...before) < result.maxTile) {
    report('high-tile');
    message.textContent = t.highTile;
  } else {
    message.textContent = t.keyHelp;
  }
  draw();
}

// Pong: the table is drawn once on a canvas, and a frame loop moves the ball and the paddles.
// Nothing in a rally touches the DOM, so a long exchange stays smooth.
let pongState = null;
let pongCanvas = null;
let pongFrame = null;
let pongPointer = null;
let pongLast = 0;
const pongKeys = { up: false, down: false };

function drawPong() {
  const context = pongCanvas?.getContext?.('2d');
  if (!context || !pongState) return;
  const { WIDTH, HEIGHT, PADDLE_WIDTH, PADDLE_HEIGHT, BALL_SIZE } = Pong;
  context.fillStyle = '#0c0d12';
  context.fillRect(0, 0, WIDTH, HEIGHT);
  context.strokeStyle = '#53e9ff55';
  context.lineWidth = 2;
  context.setLineDash([8, 10]);
  context.beginPath();
  context.moveTo(WIDTH / 2, 0);
  context.lineTo(WIDTH / 2, HEIGHT);
  context.stroke();
  context.setLineDash([]);
  context.fillStyle = '#53e9ff';
  context.fillRect(14, pongState.user.y - PADDLE_HEIGHT / 2, PADDLE_WIDTH, PADDLE_HEIGHT);
  context.fillStyle = '#ff2e78';
  context.fillRect(WIDTH - 14 - PADDLE_WIDTH, pongState.capri.y - PADDLE_HEIGHT / 2, PADDLE_WIDTH, PADDLE_HEIGHT);
  context.beginPath();
  context.arc(pongState.ball.x, pongState.ball.y, BALL_SIZE / 2, 0, Math.PI * 2);
  context.fillStyle = '#f4f7fb';
  context.fill();
  context.font = 'bold 22px system-ui, sans-serif';
  context.textAlign = 'center';
  context.fillStyle = '#53e9ff';
  context.fillText(String(pongState.score.user), WIDTH / 2 - 46, 32);
  context.fillStyle = '#ff2e78';
  context.fillText(String(pongState.score.capri), WIDTH / 2 + 46, 32);
}

function pongTick(time) {
  pongFrame = null;
  if (id !== 'pong' || gameClosing || !pongState) return;
  const seconds = pongLast ? (time - pongLast) / 1000 : 0;
  pongLast = time;
  pongState = Pong.step(pongState, seconds, { up: pongKeys.up, down: pongKeys.down, target: pongPointer });
  drawPong();
  if (pongState.over) {
    report(pongState.over === 'user' ? 'user-win' : 'capri-win');
    message.textContent = pongState.over === 'user' ? t.pongUserWin : t.pongCapriWin;
    return;
  }
  message.textContent = pongState.serve > 0 ? t.pongServe : t.pongScore(pongState.score.user, pongState.score.capri);
  pongFrame = requestAnimationFrame(pongTick);
}

function startPong() {
  if (pongFrame) cancelAnimationFrame(pongFrame);
  pongFrame = null;
  pongLast = 0;
  pongPointer = null;
  pongKeys.up = false;
  pongKeys.down = false;
  pongState = Pong.fresh();
  if (!pongCanvas) {
    pongCanvas = document.createElement('canvas');
    pongCanvas.className = 'pong__table';
    pongCanvas.width = Pong.WIDTH;
    pongCanvas.height = Pong.HEIGHT;
    pongCanvas.setAttribute('aria-label', t.pongTable);
    pongCanvas.addEventListener('pointermove', (event) => {
      const box = pongCanvas.getBoundingClientRect();
      if (!box.height) return;
      pongPointer = ((event.clientY - box.top) / box.height) * Pong.HEIGHT;
    });
    pongCanvas.addEventListener('pointerleave', () => { pongPointer = null; });
  }
  boardEl.replaceChildren(pongCanvas);
  boardEl.className = 'pong';
  drawPong();
  message.textContent = t.pongYour;
  pongFrame = requestAnimationFrame(pongTick);
}

function restart() {
  turnId += 1;
  clearTimeout(thinkTimer);
  thinkTimer = null;
  gameClosing = false;
  thinking = false;
  ended2048 = false;
  winAnnounced = false;
  lastQuip = '';
  rpsPhase = 'idle';
  rpsShown = { user: null, capri: null };
  if (id === 'pong') { pongCanvas = null; startPong(); return; }
  state = id === 'tic-tac-toe' ? TicTacToe.fresh()
    : id === 'connect-four' ? ConnectFour.fresh()
      : id === 'rock-paper-scissors' ? RockPaperScissors.fresh()
        : Game2048.initial();
  message.textContent = '';
  draw();
}

function closeGame() {
  gameClosing = true;
  turnId += 1;
  clearTimeout(thinkTimer);
  thinkTimer = null;
  if (pongFrame) cancelAnimationFrame(pongFrame);
  pongFrame = null;
  pongState = null;
  pongCanvas = null;
  window.gameWindow.close();
}

title.textContent = id === 'tic-tac-toe' ? t.ttt : id === 'connect-four' ? t.c4 : id === 'rock-paper-scissors' ? t.rps : id === 'pong' ? t.pong : '2048';
document.documentElement.lang = lang;
document.getElementById('restart').textContent = t.restart;
document.getElementById('close').setAttribute('aria-label', t.close);
document.getElementById('close').addEventListener('click', closeGame);
document.getElementById('restart').addEventListener('click', restart);
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') { closeGame(); return; }
  if (id === 'pong') {
    if (event.key === 'ArrowUp' || event.key === 'w' || event.key === 'W') { pongKeys.up = true; event.preventDefault(); return; }
    if (event.key === 'ArrowDown' || event.key === 's' || event.key === 'S') { pongKeys.down = true; event.preventDefault(); }
    return;
  }
  if (id !== '2048' || event.repeat) return;
  const direction = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down' }[event.key];
  if (!direction) return;
  event.preventDefault();
  play2048(direction);
});
window.addEventListener('keyup', (event) => {
  if (event.key === 'ArrowUp' || event.key === 'w' || event.key === 'W') pongKeys.up = false;
  if (event.key === 'ArrowDown' || event.key === 's' || event.key === 'S') pongKeys.down = false;
});
let touchX = 0;
let touchY = 0;
boardEl.addEventListener('touchstart', (event) => {
  touchX = event.changedTouches[0].clientX;
  touchY = event.changedTouches[0].clientY;
}, { passive: true });
boardEl.addEventListener('touchend', (event) => {
  if (id !== '2048') return;
  const dx = event.changedTouches[0].clientX - touchX;
  const dy = event.changedTouches[0].clientY - touchY;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 24) return;
  play2048(Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up'));
}, { passive: true });
// A move, a reset or a stop asked in chat or during a call, forwarded by Main to this open window
// only. The window stays the owner of its game: it applies it (or refuses it) and reports back.
window.gameWindow.onCommand?.((command) => {
  if (!command || command.game !== id) return;
  const reply = (ok, error) => window.gameWindow.moveResult?.({ id: command.id, ok, error });
  const action = String(command.action || '');
  if (action === 'reset') { restart(); reply(true); return; }
  if (action === 'stop') { reply(true); closeGame(); return; }
  if (action !== 'move') return;
  if (id === 'connect-four') {
    const outcome = playConnect4(command.column);
    reply(outcome === 'ok', outcome);
    return;
  }
  if (id === 'tic-tac-toe') {
    const cell = Number(command.cell);
    const outcome = playTicTacToe(Number.isInteger(cell) ? cell - 1 : -1);
    reply(outcome === 'ok', outcome);
  }
});
window.addEventListener('pagehide', () => {
  gameClosing = true;
  turnId += 1;
  clearTimeout(thinkTimer);
  thinkTimer = null;
  if (pongFrame) cancelAnimationFrame(pongFrame);
  pongFrame = null;
});
restart();
