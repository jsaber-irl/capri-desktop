#!/usr/bin/env node
'use strict';

// Adds (or removes) the Capri hooks in Freebuff Desktop's ~/.agents/hooks.json.
// Freebuff reads Claude Code's hooks format and runs PreToolUse and PostToolUse; a new or changed
// hook there stays inert until you switch it on in Freebuff's Settings → Hooks.
//
//   node scripts/install-freebuff-hooks.js            install
//   node scripts/install-freebuff-hooks.js --uninstall
//   node scripts/install-freebuff-hooks.js --status

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

// The two events Freebuff runs today; the others in its file are read and ignored.
const EVENTS = ['PreToolUse', 'PostToolUse'];
const MARK = 'capri-freebuff-hook.js';

function settingsPath() {
  return path.join(process.env.FREEBUFF_AGENTS_HOME || path.join(os.homedir(), '.agents'), 'hooks.json');
}

function hasCapri(group) {
  return Array.isArray(group?.hooks) && group.hooks.some((h) => String(h?.command || '').includes(MARK));
}

function status() {
  const file = settingsPath();
  try {
    const settings = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const events = Object.entries(settings.hooks || {}).filter(([, groups]) =>
      Array.isArray(groups) && groups.some(hasCapri))
      .map(([event]) => event);
    return { file, installed: EVENTS.every((event) => events.includes(event)), events };
  } catch (err) {
    return { file, installed: false, events: [], error: err.message };
  }
}

function command() {
  const script = path.resolve(__dirname, '..', 'hooks', MARK)
    .replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`).replace(/\\/g, '/');
  // (`node` when it is on the PATH; else the one she found or fetched, by its path)
  return `${require('../src/main/node-check').nodeCommand() || 'node'} "${script}"`;
}

function configure(uninstall = false) {
  const file = settingsPath();
  const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
  const settings = before.trim() ? JSON.parse(before) : {};
  const original = JSON.stringify(settings);
  if (!settings || typeof settings !== 'object' || Array.isArray(settings)
      || (settings.hooks !== undefined && (!settings.hooks || typeof settings.hooks !== 'object' || Array.isArray(settings.hooks)))) {
    throw new Error(`Invalid hooks configuration in ${file}; nothing changed.`);
  }
  settings.hooks ||= {};
  for (const [event, groups] of Object.entries(settings.hooks)) {
    if (!Array.isArray(groups) || groups.some((g) => !g || !Array.isArray(g.hooks))) {
      throw new Error(`Invalid hook groups in ${file}; nothing changed.`);
    }
    // Remove only our command, even if it shares a group with another hook.
    settings.hooks[event] = groups.flatMap((g) => {
      const hooks = g.hooks.filter((h) => !String(h?.command || '').includes(MARK));
      if (hooks.length === g.hooks.length) return [g];
      return hooks.length ? [{ ...g, hooks }] : [];
    });
    if (!settings.hooks[event].length) delete settings.hooks[event];
  }
  const cmd = command();
  if (!uninstall) {
    for (const event of EVENTS) {
      settings.hooks[event] ||= [];
      // Synchronous, bounded delivery keeps activity and completion in order.
      settings.hooks[event].push({ hooks: [{ type: 'command', command: cmd, timeout: 3 }] });
    }
  }
  const after = JSON.stringify(settings, null, 2) + '\n';
  if ((!uninstall || before) && JSON.stringify(settings) !== original) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (before) fs.copyFileSync(file, `${file}.capri-backup-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    fs.writeFileSync(file, after);
  }
  return { file, command: cmd };
}

module.exports = { configure, EVENTS, status, settingsPath, install: () => configure(), uninstall: () => configure(true) };
if (require.main === module) {
  const arg = process.argv[2];
  try {
    if (arg === '--uninstall') {
      const { file } = configure(true);
      console.log(`Capri Freebuff hooks removed from ${file}`);
    } else if (arg === '--status') {
      const r = status();
      console.log(r.installed ? `Installed (${r.events.join(', ')}) in ${r.file}` : `Not installed (${r.file})`);
    } else {
      const { file } = configure();
      console.log(`Capri Freebuff hooks installed in ${file}`);
      console.log('Switch them on in Freebuff: Settings → Hooks, then approve the command it shows.');
    }
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
