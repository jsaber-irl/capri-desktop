'use strict';

// The coding assistants she can watch, each through its own hooks or plugin.

const fs = require('node:fs');
const path = require('node:path');
const claude = require('../../scripts/install-hooks');
const codex = require('../../scripts/install-codex-hooks');
const agy = require('../../scripts/install-hooks-agy');
const opencode = require('../../scripts/install-opencode-hooks');
const freebuff = require('../../scripts/install-freebuff-hooks');

const ASSISTANTS = {
  claude: { name: 'Claude Code', hooks: claude, help: 'https://code.claude.com/docs/en/quickstart' },
  codex: { name: 'Codex', hooks: codex, help: 'https://learn.chatgpt.com/docs/hooks' },
  agy: { name: 'Antigravity', hooks: agy, help: 'https://antigravity.google/docs/hooks' },
  opencode: { name: 'OpenCode', hooks: opencode, help: 'https://opencode.ai/docs/plugins/' },
  freebuff: { name: 'Freebuff', hooks: freebuff, help: 'https://docs.freebuff.page/' },
};

// Which one she watches: the one picked, else the one her hooks are in, else the one that's installed.
function resolveAssistant(preference) {
  if (ASSISTANTS[preference]) return preference;
  const codexHooks = codex.status();
  if (opencode.status().installed) return 'opencode';
  if (freebuff.status().installed) return 'freebuff';
  if (codexHooks.installed) return 'codex';
  if (claude.status().installed) return 'claude';
  if (agy.status().installed) return 'agy';
  return fs.existsSync(path.dirname(codexHooks.file)) ? 'codex' : 'claude';
}

function assistant(preference) {
  const id = resolveAssistant(preference);
  return { id, ...ASSISTANTS[id] };
}

// Every assistant she follows at once: the ones ticked in her menu (unknown ids dropped), else the
// one picked (or found). The first is the one her lines and her tray talk about.
function watching(preference, list) {
  const chosen = Array.isArray(list) ? [...new Set(list.filter((id) => Object.hasOwn(ASSISTANTS, id)))] : [];
  return chosen.length ? chosen : [resolveAssistant(preference)];
}

module.exports = { ASSISTANTS, assistant, resolveAssistant, watching };
