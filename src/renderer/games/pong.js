'use strict';
(function (root) {
  // A small table: two paddles, one ball, first to five points. The rules stay here, in field
  // units, so a test plays a whole match without a window, and the window only draws the state
  // a frame returned.
  const WIDTH = 480;
  const HEIGHT = 300;
  const PADDLE_WIDTH = 10;
  const PADDLE_HEIGHT = 64;
  const PADDLE_MARGIN = 14;
  const PADDLE_SPEED = 340;
  const BALL_SIZE = 10;
  const SERVE_SPEED = 250;
  const MAX_SPEED = 520;
  const SERVE_DELAY = 0.9;
  const TARGET = 5;
  // Capri follows the ball a little behind it and off-centre: a perfect paddle would never lose
  // a point, and `random` is injectable so a test can make her chase exactly.
  const CAPRI_SPEED = 245;
  const CAPRI_ERROR = 18;

  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const lowY = PADDLE_HEIGHT / 2;
  const highY = HEIGHT - PADDLE_HEIGHT / 2;
  const userX = PADDLE_MARGIN + PADDLE_WIDTH / 2;
  const capriX = WIDTH - PADDLE_MARGIN - PADDLE_WIDTH / 2;
  const halfBall = BALL_SIZE / 2;

  function fresh() {
    return {
      ball: { x: WIDTH / 2, y: HEIGHT / 2, vx: 0, vy: 0 },
      user: { y: HEIGHT / 2 },
      capri: { y: HEIGHT / 2 },
      score: { user: 0, capri: 0 },
      serve: SERVE_DELAY,
      to: -1,
      over: null,
    };
  }

  function serve(state, random) {
    const angle = (Number(random()) - 0.5) * 0.85;
    state.ball.x = WIDTH / 2;
    state.ball.y = HEIGHT / 2;
    state.ball.vx = state.to * SERVE_SPEED;
    state.ball.vy = Math.sin(angle) * SERVE_SPEED;
    state.serve = 0;
  }

  function score(state, who, random) {
    state.score[who] += 1;
    state.ball.x = WIDTH / 2;
    state.ball.y = HEIGHT / 2;
    state.ball.vx = 0;
    state.ball.vy = 0;
    state.serve = SERVE_DELAY;
    // The next serve goes to the player who lost the point: toward the side the ball then
    // left, which is the loser's paddle.
    state.to = who === 'user' ? 1 : -1;
    state.over = state.score.user >= TARGET ? 'user' : state.score.capri >= TARGET ? 'capri' : null;
  }

  // One paddle sends the ball back with the angle it was hit at, a little faster each time.
  function bounce(state, paddleX, paddle, direction) {
    const near = Math.abs(state.ball.x - paddleX) <= PADDLE_WIDTH / 2 + halfBall;
    const within = Math.abs(state.ball.y - paddle.y) <= PADDLE_HEIGHT / 2 + halfBall;
    if (!near || !within) return false;
    state.ball.x = paddleX + direction * (PADDLE_WIDTH / 2 + halfBall);
    const offset = clamp((state.ball.y - paddle.y) / (PADDLE_HEIGHT / 2), -1, 1);
    const speed = Math.min(MAX_SPEED, Math.hypot(state.ball.vx, state.ball.vy) * 1.06);
    state.ball.vx = direction * Math.abs(Math.cos(offset * 0.9)) * speed;
    state.ball.vy = Math.sin(offset * 0.9) * speed;
    return true;
  }

  // One frame: the listener's paddle follows the pointer or the keys, Capri's chases the ball,
  // then the ball moves, bounces off the table's edges and the paddles, and a ball that passes
  // a paddle gives the other player a point.
  function step(state, dt, input = {}, random = Math.random) {
    const seconds = clamp(Number(dt) || 0, 0, 0.05);
    const next = {
      ...state,
      ball: { ...state.ball },
      user: { ...state.user },
      capri: { ...state.capri },
      score: { ...state.score },
    };
    if (next.over) return next;

    const target = Number.isFinite(Number(input.target)) ? Number(input.target) : null;
    if (target !== null) next.user.y = clamp(target, lowY, highY);
    else {
      const direction = (input.down ? 1 : 0) - (input.up ? 1 : 0);
      next.user.y = clamp(next.user.y + direction * PADDLE_SPEED * seconds, lowY, highY);
    }
    const chase = next.ball.vx > 0 ? next.ball.y + (Number(random()) - 0.5) * CAPRI_ERROR : HEIGHT / 2;
    next.capri.y = clamp(next.capri.y + clamp(chase - next.capri.y, -CAPRI_SPEED * seconds, CAPRI_SPEED * seconds), lowY, highY);

    if (next.serve > 0) {
      next.serve = Math.max(0, next.serve - seconds);
      if (next.serve === 0) serve(next, random);
      return next;
    }

    next.ball.x += next.ball.vx * seconds;
    next.ball.y += next.ball.vy * seconds;
    if (next.ball.y < halfBall) {
      next.ball.y = halfBall;
      next.ball.vy = Math.abs(next.ball.vy);
    }
    if (next.ball.y > HEIGHT - halfBall) {
      next.ball.y = HEIGHT - halfBall;
      next.ball.vy = -Math.abs(next.ball.vy);
    }
    if (next.ball.vx < 0) bounce(next, userX, next.user, 1);
    else bounce(next, capriX, next.capri, -1);

    if (next.ball.x < -halfBall) score(next, 'capri', random);
    else if (next.ball.x > WIDTH + halfBall) score(next, 'user', random);
    return next;
  }

  const api = { WIDTH, HEIGHT, PADDLE_WIDTH, PADDLE_HEIGHT, BALL_SIZE, SERVE_SPEED, TARGET, fresh, step };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.Pong = api;
})(typeof window !== 'undefined' ? window : globalThis);
