'use strict';

// The provider-first brain picker: where her answers come from is asked before which service, so the
// settings window first offers a mode — on this PC, a free tier, a paid one, your own address, or no
// AI at all — and then lists only the services that belong to it.
//
// This is the one list of services: `provider` is a key of llm.js PROVIDERS (the same id her config
// keeps), `model` is a preset a picker may offer, and `tag` how the menu tells it apart (the page a
// key is taken from stays in setup.js KEY_PAGES). A service
// marked `freeKey` can be tried without paying, which is why NVIDIA Build is in the free tier rather
// than the paid one. hub.js builds what its page lists from this registry rather than keeping a
// second copy of the services.
// Nothing here talks to a service, reads a key or writes a file: the network test stays in main.js
// (useProvider) and the config patch in hub.js (patchFor).

const MODES = ['local', 'free', 'paid', 'custom', 'none'];

const CHOICES = [
  // On this PC: no key, no account, and nothing typed leaves the computer.
  { id: 'ollama', mode: 'local', provider: 'ollama', local: true, install: true },
  { id: 'lmstudio', mode: 'local', provider: 'lmstudio', local: true, url: 'http://127.0.0.1:1234/v1' },
  { id: 'llamacpp', mode: 'local', provider: 'llamacpp', local: true, url: 'http://127.0.0.1:8080/v1' },
  // Claude Code answers as her from the terminal agent, on a subscription rather than a key.
  { id: 'claude', mode: 'local', provider: 'claude', local: true, agent: true },
  // A free tier: a key is needed for most, none is paid for.
  { id: 'groq', mode: 'free', provider: 'groq', tag: 'free', key: true, model: 'llama-3.3-70b-versatile' },
  { id: 'gemini', mode: 'free', provider: 'gemini', tag: 'free', key: true, model: 'gemini-2.0-flash' },
  { id: 'openrouter', mode: 'free', provider: 'openrouter', tag: 'free-some', key: true, model: 'google/gemini-2.0-flash-exp:free' },
  { id: 'nvidia', mode: 'free', provider: 'nvidia', tag: 'free-some', key: true, freeKey: true, model: 'nvidia/nemotron-3.5-lightning-30b-a3b' },
  { id: 'pollinations', mode: 'free', provider: 'pollinations', tag: 'nokey', keyless: true, optionalKey: true },
  // Paid: a key is billed by the service.
  { id: 'anthropic', mode: 'paid', provider: 'anthropic', tag: 'best', key: true },
  { id: 'openai', mode: 'paid', provider: 'openai', tag: 'paid', key: true, model: 'gpt-4o-mini' },
  { id: 'mistral', mode: 'paid', provider: 'mistral', tag: 'paid', key: true },
  { id: 'deepseek', mode: 'paid', provider: 'deepseek', tag: 'paid', key: true, model: 'deepseek-chat' },
  // Your own OpenAI-compatible address (LM Studio elsewhere on the network, vLLM, a gateway).
  { id: 'custom', mode: 'custom', provider: 'custom', tag: 'own', needsUrl: true },
  // No AI at all: she answers from her own lines and sends nothing anywhere.
  { id: 'none', mode: 'none', provider: '', noMind: true },
];

const byId = new Map(CHOICES.map((choice) => [choice.id, choice]));
const byProvider = new Map(CHOICES.filter((choice) => choice.provider).map((choice) => [choice.provider, choice]));

/** One entry by its own id ('nvidia', 'none'), or null. */
function get(id) {
  return byId.get(String(id || '')) || null;
}

/** The services of one mode, in the order the page shows them. */
function choicesIn(mode) {
  return CHOICES.filter((choice) => choice.mode === mode);
}

/** The mode a provider of llm.js PROVIDERS belongs to, or '' when this registry does not know it. */
function modeOf(provider) {
  return byProvider.get(String(provider || ''))?.mode || '';
}

/** What she answers with now: { mode, id, choice }. "No AI" wins over whatever provider is stored. */
function current(cfg = {}) {
  if (cfg.noMind === true) return { mode: 'none', id: 'none', choice: get('none') };
  const choice = byProvider.get(String(cfg.provider || '')) || null;
  return { mode: choice?.mode || '', id: choice?.id || '', choice };
}

/** Something a picker can show without repeating the registry: the modes, all choices, and what is on. */
function state(cfg = {}) {
  return { modes: MODES.slice(), choices: CHOICES.map((choice) => ({ ...choice })), current: current(cfg) };
}

module.exports = { MODES, CHOICES, get, choicesIn, modeOf, current, state };
