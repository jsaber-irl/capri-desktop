'use strict';
(function (root) {
  const COLS = 7;
  const ROWS = 6;
  const index = (row, col) => row * COLS + col;
  const columnFull = (board, col) => board[index(0, col)] !== null;
  function landingRow(board, col) {
    for (let row = ROWS - 1; row >= 0; row -= 1) if (board[index(row, col)] === null) return row;
    return -1;
  }
  function fresh() {
    return { board: Array(COLS * ROWS).fill(null), over: null, last: null };
  }
  function winner(board) {
    for (let row = 0; row < ROWS; row += 1) {
      for (let col = 0; col < COLS; col += 1) {
        const mark = board[index(row, col)];
        if (!mark) continue;
        for (const [dr, dc] of [[0, 1], [1, 0], [1, 1], [1, -1]]) {
          let line = true;
          for (let step = 1; step < 4 && line; step += 1) {
            const r = row + dr * step;
            const c = col + dc * step;
            line = r >= 0 && r < ROWS && c >= 0 && c < COLS && board[index(r, c)] === mark;
          }
          if (line) return mark;
        }
      }
    }
    return board.every(Boolean) ? 'draw' : null;
  }
  function drop(state, col, mark) {
    if (state.over || !Number.isInteger(col) || col < 0 || col >= COLS) return state;
    const row = landingRow(state.board, col);
    if (row < 0) return state;
    const board = [...state.board];
    board[index(row, col)] = mark;
    return { board, over: winner(board), last: { row, col } };
  }
  const playerMove = (state, col) => drop(state, col, 'user');
  // The column where `mark` completes four right now, or -1.
  function winningColumn(board, mark) {
    for (let col = 0; col < COLS; col += 1) {
      if (columnFull(board, col)) continue;
      if (drop({ board, over: null, last: null }, col, mark).over === mark) return col;
    }
    return -1;
  }
  function capriMove(state, random = Math.random) {
    if (state.over) return state;
    const open = [];
    for (let col = 0; col < COLS; col += 1) if (!columnFull(state.board, col)) open.push(col);
    if (!open.length) return state;
    const win = winningColumn(state.board, 'capri');
    if (win >= 0) return drop(state, win, 'capri');
    const block = winningColumn(state.board, 'user');
    if (block >= 0) return drop(state, block, 'capri');
    // A column that hands the user four in a row on top of this token is not a safe answer.
    const safe = open.filter((col) => winningColumn(drop({ board: state.board, over: null, last: null }, col, 'capri').board, 'user') < 0);
    const choices = safe.length ? safe : open;
    const centred = [3, 2, 4, 1, 5, 0, 6].filter((col) => choices.includes(col));
    const ranked = centred.length ? centred : choices;
    const roll = random();
    const rank = roll < 0.55 ? 0 : roll < 0.8 ? 1 : 2; // the middle answers most often, the edges sometimes
    return drop(state, ranked[Math.min(ranked.length - 1, rank)], 'capri');
  }
  const api = { COLS, ROWS, index, fresh, winner, playerMove, capriMove, winningColumn, columnFull };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.ConnectFour = api;
})(typeof window !== 'undefined' ? window : globalThis);
