### Assistant monitoring
- Freebuff Desktop joins Claude Code, Codex, Antigravity and OpenCode: `hooks/capri-freebuff-hook.js` forwards its tool activity to Capri, observe-only, and maps Freebuff tool names to the vocabulary Capri already shows.
- Capri can watch several assistants at once: tick each one under **Watch**, and install each one's hooks from the new **Hooks…** submenu. Each assistant's status and settings file stay independent.
- Every installer says how to accept its hook: Claude Code (`/hooks`, in a trusted folder), Codex (`/hooks` trust, or **Review hooks**), Antigravity (a new conversation), OpenCode (a restart), Freebuff (**Settings → Hooks**, then approve the command).

### Mission report and completion
- A hook that reports no prompt or end of turn (Freebuff for both, Antigravity for prompts) now opens a task at its first completed tool, so prompts, projects and the report card fill again.
- The action line keeps showing the tool that is running (a Read ends in a second, the turn does not), and the turn is closed after 20 seconds of quiet: the mission is counted, she announces it, and the report card no longer comes up empty when there are only actions.
- A tool finishing just after a turn closed belongs to that turn: it no longer reopens it or makes her say “done” again.
- Freebuff approves its two entries separately: both `PreToolUse` and `PostToolUse` must be switched on, or actions start and never finish. If no completion ever arrives, Capri's fallback still closes the turn.
- Click the action line (**▸ Modifies README.md**) to bring the assistant's own window on that project forward — Freebuff, Antigravity, Codex or OpenCode — with her Files window as the fallback.

### Documentation
- New `HOOKS.md`: what each installer writes, where, the exact acceptance step and what to check when nothing arrives.
- README, SECURITY, SECURITY_AUDIT, STRUCTURE and the roadmap updated to match.

### Rock paper scissors
- Both choices are now drawn with emoji in a dedicated arena: the two fists shake for 900 ms, then your move and Capri's appear together; the score and her reaction wait for the reveal.
- The game window is slightly taller (540×570) to fit the arena.

### Tests
- Freebuff adapter against the real bridge, installer/uninstaller (backups, idempotence, invalid files), per-application acceptance lines, multi-assistant following, and the quiet-turn accounting that feeds the mission report.
- `npm test`: 862 tests, 853 passing, 9 skipped.
