'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Pong = require('../src/renderer/games/pong');

const random = (value) => () => value;
const advance = (state, seconds, input = {}) => Pong.step(state, seconds, input, random(0.5));
const served = () => {
  let state = Pong.fresh();
  for (let frame = 0; frame < 20; frame += 1) state = advance(state, 0.05);
  return state;
};

test('a serve leaves the middle toward the player who lost the point', () => {
  const state = served();
  assert.equal(state.serve, 0);
  assert.ok(state.ball.vx < 0, 'the first serve goes to the listener');
  assert.equal(state.ball.vx, -Pong.SERVE_SPEED);

  const scored = advance({ ...state, score: { user: 4, capri: 0 }, ball: { x: Pong.WIDTH + 4, y: 150, vx: 200, vy: 0 }, capri: { y: 20 } }, 0.05);
  assert.equal(scored.score.user, 5);
  assert.equal(scored.over, 'user');
});

test('the ball bounces off the table edges instead of leaving them', () => {
  const state = { ...Pong.fresh(), serve: 0, ball: { x: 200, y: 6, vx: 0, vy: -200 } };
  const bounced = advance(state, 0.05);
  assert.equal(bounced.ball.y, Pong.BALL_SIZE / 2);
  assert.ok(bounced.ball.vy > 0);
});

test('a paddle sends the ball back and a miss gives the other player a point', () => {
  const state = { ...Pong.fresh(), serve: 0, user: { y: 150 }, capri: { y: 150 }, ball: { x: 24, y: 150, vx: -100, vy: 0 } };
  const back = advance(state, 0.05);
  assert.ok(back.ball.vx > 0, 'the listener paddle sends the ball back');
  assert.ok(Math.abs(back.ball.vx) > 100, 'a hit speeds the ball up');

  const missed = advance({ ...state, user: { y: 20 }, ball: { x: -4, y: 150, vx: -100, vy: 0 } }, 0.05);
  assert.equal(missed.score.capri, 1);
  assert.equal(missed.to, -1, 'the next serve goes to the listener');
  assert.equal(missed.serve, 0.9);
});

test('Capri follows the ball at her own speed and the pointer sets the listener paddle', () => {
  const state = { ...Pong.fresh(), serve: 0, capri: { y: 280 }, ball: { x: 200, y: 20, vx: 100, vy: 0 } };
  const chased = advance(state, 0.05);
  assert.ok(chased.capri.y < 280 && chased.capri.y >= 280 - 245 * 0.05 - 0.01, 'Capri never teleports');

  const pointed = advance(state, 0.05, { target: 150 });
  assert.equal(pointed.user.y, 150, 'the pointer places the paddle directly');
  const edge = advance(state, 0.05, { target: 0 });
  assert.equal(edge.user.y, Pong.PADDLE_HEIGHT / 2, 'the paddle never leaves the table');
});
