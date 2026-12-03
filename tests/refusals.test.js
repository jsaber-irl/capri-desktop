'use strict';

// One refusal vocabulary for the guard, the click gate, the window mover and the PC adapters.
//   node --test tests/refusals.test.js

const test = require('node:test');
const assert = require('node:assert/strict');
const { REFUSALS, REASONS, LANGS, MOVER_REASONS, isReason, refusal, moverRefusal } = require('../src/main/refusals');
const { refusalMessage } = require('../src/main/action-guard');
const { act } = require('../src/main/system');

test('every reason exists in every supported language, and two rules never share a sentence', () => {
  assert.deepEqual([...LANGS], ['fr', 'en', 'ru']);
  for (const lang of LANGS) {
    assert.deepEqual(Object.keys(REFUSALS[lang]).sort(), [...REASONS].sort(), `${lang} covers every reason`);
    for (const code of REASONS) {
      assert.equal(typeof REFUSALS[lang][code], 'string');
      assert.ok(REFUSALS[lang][code].length > 20, `${lang}/${code} says something`);
    }
    assert.equal(new Set(REASONS.map((code) => REFUSALS[lang][code])).size, REASONS.length, `${lang} has no duplicate`);
  }
});

test('an unknown reason or language falls back instead of throwing', () => {
  assert.equal(refusal('what-is-this', 'fr'), REFUSALS.fr.unknown);
  assert.equal(refusal('', 'fr'), REFUSALS.fr.unknown);
  assert.equal(refusal('stopped', 'klingon'), REFUSALS.fr.stopped);
  assert.equal(refusal('stopped', 'en'), REFUSALS.en.stopped);
  assert.equal(isReason('excluded'), true);
  assert.equal(isReason('nope'), false);
  assert.equal(isReason(undefined), false);
});

test('the guard, the click gate and the typing refusal read one sentence per rule', () => {
  for (const code of ['stopped', 'locked', 'rate-limited', 'excluded', 'session-expired']) {
    assert.equal(refusalMessage(code), refusal(code, 'fr'));
  }
  assert.match(refusalMessage('excluded'), /zone exclue/i, 'the click gate no longer words it differently');
  assert.match(refusalMessage('stopped'), /Reprenez-les depuis le menu Actions/);
  assert.match(refusalMessage('something-else'), /garde-fou/i);
});

test('mover codes map onto the shared vocabulary, in every language', () => {
  assert.equal(moverRefusal('nowin'), refusal('unsupported-platform'));
  assert.equal(moverRefusal('off'), refusal('disabled'));
  assert.equal(moverRefusal('unknown'), refusal('not-found'));
  assert.equal(moverRefusal('denied'), refusal('permission'));
  assert.equal(moverRefusal('maximised'), refusal('maximised'));
  assert.equal(moverRefusal('late'), refusal('busy'));
  assert.equal(moverRefusal('something-else'), refusal('unknown'));
  assert.equal(moverRefusal('nowin', 'en'), refusal('unsupported-platform', 'en'));
  for (const [why, code] of Object.entries(MOVER_REASONS)) assert.equal(isReason(code), true, `${why} -> ${code}`);
});

test('an action with no adapter on this system is refused with its sentence, never a silent false', async (t) => {
  if (process.platform === 'win32') {
    t.skip('this check is about the platforms without the adapter');
    return;
  }
  const tidy = await act({ action: 'tidy' });
  assert.deepEqual(tidy, {
    ok: false,
    code: 'unsupported-platform',
    message: refusal('unsupported-platform', 'fr'),
  });
  assert.equal((await act({ action: 'theme', dark: true })).code, 'unsupported-platform');
  assert.equal((await act({ action: 'power', what: 'lock' })).code, 'unsupported-platform');
  assert.equal((await act({ action: 'arrange', name: 'Chrome', side: 'left' })).code, 'unsupported-platform');
  assert.match((await act({ action: 'tidy' }, { lang: 'en' })).message, /no adapter on this system/i);
  assert.match((await act({ action: 'tidy' }, { lang: 'ru' })).message, /нет адаптера/i);
  // an action that does have an adapter still reaches it
  const ram = await act({ action: 'info', what: 'ram' });
  assert.equal(ram.code, undefined);
  assert.ok(ram.total > 0);
});
