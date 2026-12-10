'use strict';

// The provider-first brain registry (src/main/brain-picker.js): the five modes, one entry per service
// she can answer with, the presets a picker offers, and what she answers with for a given config.
//   node --test tests/brain-picker.test.js

const test = require('node:test');
const assert = require('node:assert/strict');

const picker = require('../src/main/brain-picker.js');
const { PROVIDERS } = require('../src/main/llm.js');

test('every provider of llm.js has a mode, and every mode has something in it', () => {
  for (const id of Object.keys(PROVIDERS)) {
    assert.ok(picker.MODES.includes(picker.modeOf(id)), `${id} belongs to a mode`);
  }
  for (const mode of picker.MODES) assert.ok(picker.choicesIn(mode).length > 0, `${mode} is not an empty page`);
  assert.deepEqual(picker.MODES, ['local', 'free', 'paid', 'custom', 'none']);
  assert.equal(picker.modeOf('not-a-provider'), '');
});

test('an entry has one id, one provider and a mode that exists', () => {
  const ids = new Set();
  const providers = new Set();
  for (const choice of picker.CHOICES) {
    assert.equal(typeof choice.id, 'string');
    assert.ok(!ids.has(choice.id), `${choice.id} appears once`);
    ids.add(choice.id);
    assert.ok(picker.MODES.includes(choice.mode), `${choice.id} is in a real mode`);
    if (choice.provider) {
      assert.ok(!providers.has(choice.provider), `${choice.provider} appears once`);
      providers.add(choice.provider);
      assert.ok(PROVIDERS[choice.provider], `${choice.id} names a provider llm.js knows`);
    }
    if (choice.model) assert.equal(typeof choice.model, 'string');
    if (typeof choice.url === 'string') assert.match(choice.url, /^https?:\/\//, `${choice.id} has a real address`);
  }
  assert.equal(picker.get('custom').needsUrl, true, 'your own address is asked for, not guessed');
});

test('the free tier is free: NVIDIA Build offers a key without paying, and the paid tier bills', () => {
  const free = picker.choicesIn('free').map((c) => c.id);
  assert.ok(free.includes('nvidia'), 'NVIDIA Build is in the free tier');
  const nvidia = picker.get('nvidia');
  assert.equal(nvidia.freeKey, true);
  assert.ok(nvidia.key, 'it still takes a key');
  assert.ok(nvidia.model, 'with a model to start on');
  for (const choice of picker.CHOICES) {
    assert.equal(Boolean(choice.freeKey), choice.mode === 'free' && choice.id === 'nvidia', `${choice.id}: freeKey tells the truth`);
    assert.equal(choice.mode === 'paid', !choice.keyless && choice.mode === 'paid' && Boolean(choice.key), `${choice.id}: a paid service takes a key`);
  }
  assert.deepEqual(picker.choicesIn('paid').map((c) => c.id), ['anthropic', 'openai', 'mistral', 'deepseek']);
  assert.equal(picker.get('pollinations').keyless, true, 'Pollinations chats without a key');
});

test('what she answers with now: no AI wins, then the stored provider', () => {
  assert.deepEqual(
    [picker.current({ provider: 'ollama' }).mode, picker.current({ provider: 'nvidia' }).mode, picker.current({ provider: 'custom' }).mode],
    ['local', 'free', 'custom'],
  );
  assert.equal(picker.current({ provider: 'deepseek' }).id, 'deepseek');
  assert.equal(picker.current({ provider: 'ollama', noMind: true }).mode, 'none', 'no AI wins over the stored service');
  assert.equal(picker.current({ provider: 'ollama', noMind: true }).id, 'none');
  assert.deepEqual([picker.current({}).mode, picker.current({}).id], ['', '']);
  assert.deepEqual([picker.current({ provider: 'something-else' }).mode], ['']);
  assert.equal(picker.get('none').noMind, true);
  assert.equal(picker.get('none').provider, '', 'no AI names no provider');
});

test('a picker can show it all without repeating the registry', () => {
  const st = picker.state({ provider: 'groq', noMind: false });
  assert.deepEqual(st.modes, picker.MODES);
  assert.equal(st.choices.length, picker.CHOICES.length);
  assert.deepEqual([st.current.mode, st.current.id], ['free', 'groq']);
  st.choices[0].mode = 'changed'; // a copy, so a page cannot edit the registry
  assert.equal(picker.CHOICES[0].mode, 'local');
  assert.equal(picker.state({ provider: 'claude' }).current.mode, 'local', 'Claude Code answers on this PC');
});
