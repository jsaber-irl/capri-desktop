'use strict';

// Brings the coding assistant's own window forward when you click what it is doing.
// It only activates an application or focuses a window by name: it never types, clicks, resizes or
// closes anything, and it reads no file. Where the application is not installed or the window is
// gone, the overlay falls back to her own Files window on the project.

const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const run = promisify(execFile);

const APPS = {
  freebuff: { darwin: 'Freebuff', win32: 'freebuff', linux: 'freebuff' },
  agy: { darwin: 'Antigravity', win32: 'antigravity', linux: 'antigravity' },
  opencode: { darwin: 'OpenCode', win32: 'opencode', linux: 'opencode' },
  // Codex may have its own app. Claude Code runs in a terminal, so activating the Claude chat app
  // would be the wrong window: it has none, and the click falls back to her Files window.
  codex: { darwin: 'Codex', win32: 'codex', linux: 'codex' },
};

// The application name for an assistant on this system, or '' when she has none to bring forward.
function appFor(assistant, platform = process.platform) {
  const entry = APPS[String(assistant || '')];
  if (!entry) return '';
  return entry[platform] || '';
}

async function focus({ assistant, project = '' } = {}, { platform = process.platform, exec = run } = {}) {
  const app = appFor(assistant, platform);
  if (!app) return { ok: false, reason: 'unknown' };
  const word = String(project || '').trim().slice(0, 60);
  try {
    if (platform === 'darwin') {
      // `open -a` activates the application without asking automation rights; macOS brings its own
      // window(s) forward, so the project you were working in is the one in front again.
      await exec('open', ['-a', app], { timeout: 5000 });
      return { ok: true, app };
    }
    if (platform === 'win32') {
      const control = require('./control');
      for (const target of word ? [word, app] : [app]) {
        try {
          if (await control.windowOp('focus', target)) return { ok: true, app, target };
        } catch {
          // no window by that name: try the application itself
        }
      }
      return { ok: false, reason: 'nowindow', app };
    }
    if (platform === 'linux') {
      await exec('wmctrl', ['-a', word || app], { timeout: 4000 });
      return { ok: true, app };
    }
  } catch {
    return { ok: false, reason: 'notfound', app };
  }
  return { ok: false, reason: 'unsupported', app };
}

module.exports = { APPS, appFor, focus };
