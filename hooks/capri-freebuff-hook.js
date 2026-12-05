#!/usr/bin/env node
'use strict';

// Freebuff Desktop hook -> Capri.
// Freebuff reads ~/.agents/hooks.json in Claude Code's format and runs PreToolUse and PostToolUse.
// Observe only: never answer the approval prompt, never block a step. No output, exit 0, fast.
const { run } = require('./capri-hook');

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
  if (!evt || typeof evt !== 'object' || typeof evt.hook_event_name !== 'string') return null;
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
  return out;
}

module.exports = { adapt, TOOL_NAMES };
if (require.main === module) run(adapt);
