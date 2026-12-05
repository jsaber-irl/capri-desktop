#!/usr/bin/env node
'use strict';

// Freebuff Desktop hook -> Capri.
// Freebuff reads ~/.agents/hooks.json in Claude Code's format and runs PreToolUse and PostToolUse.
// Observe only: never answer the approval prompt, never block a step. No output, exit 0, fast.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { run } = require('./capri-hook');

// Freebuff runs this hook out of process: Capri's own log cannot show a hook that never started.
// Every call leaves one line in a small local file with only the event and tool names, the session
// and the delivery status: never a prompt, a path or tool output. Bounded, and safe to delete.
const DEBUG_LOG = path.join(os.tmpdir(), 'capri-freebuff-hook.log');
const DEBUG_MAX = 256 * 1024;
function debug(stage, data = {}) {
  try {
    if (fs.existsSync(DEBUG_LOG) && fs.statSync(DEBUG_LOG).size > DEBUG_MAX) fs.writeFileSync(DEBUG_LOG, '');
    fs.appendFileSync(DEBUG_LOG, `${new Date().toISOString()} freebuff-hook ${stage} ${JSON.stringify(data)}\n`, { mode: 0o600 });
  } catch { /* diagnostics never get in Freebuff's way */ }
}

// Freebuff's own tool names, told to Capri as the coding-assistant name she already shows.
const TOOL_NAMES = {
  run_terminal_command: 'Bash',
  process_start: 'Bash',
  process_write: 'Bash',
  terminal_write: 'Bash',
  request_elevation: 'Bash',
  write_file: 'Write',
  str_replace: 'Edit',
  apply_patch: 'Edit',
  read_files: 'Read',
  code_search: 'Grep',
  glob: 'Glob',
  list_directory: 'LS',
  web_search: 'WebSearch',
  read_url: 'WebFetch',
  spawn_agents: 'Agent',
  ask_questions: 'AskUserQuestion',
};

function adapt(evt) {
  if (!evt || typeof evt !== 'object' || typeof evt.hook_event_name !== 'string') {
    debug('drop', { reason: 'not a hook event' });
    return null;
  }
  // marked as Freebuff's, so she only follows it when it is the assistant she watches
  const out = { ...evt, session_id: `freebuff:${evt.session_id || 'default'}` };
  const name = evt.tool_name;
  if (typeof name === 'string' && TOOL_NAMES[name]) {
    const input = evt.tool_input && typeof evt.tool_input === 'object' ? evt.tool_input : {};
    out.tool_name = TOOL_NAMES[name];
    if (out.tool_name === 'Bash') {
      out.tool_input = { ...input, command: input.command || input.cmd || input.data || name };
    } else if (['Read', 'Write', 'Edit'].includes(out.tool_name)) {
      out.tool_input = { ...input, file_path: input.file_path || input.filePath || input.path };
    }
  }
  // Freebuff reports a failed step on PostToolUse; Capri has its own event for that.
  if (evt.hook_event_name === 'PostToolUse' && evt.error) out.hook_event_name = 'PostToolUseFailure';
  debug('adapt', {
    from: evt.hook_event_name, to: out.hook_event_name,
    tool: evt.tool_name || null, capriTool: out.tool_name || null,
    session: out.session_id, error: Boolean(evt.error),
  });
  return out;
}

module.exports = { adapt, TOOL_NAMES, DEBUG_LOG };
if (require.main === module) run(adapt, { debug });
