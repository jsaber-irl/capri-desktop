# Hooks: letting Capri watch your coding assistant

Capri never asks an assistant to open a socket or a plugin port: every assistant writes a small
command into its own configuration, and that command posts what happens to Capri on
`127.0.0.1:47823`. Nothing leaves your computer, and Capri only observes — she never answers a
permission prompt, never approves a command, never blocks a step.

Two things are always true, whichever assistant you use:

1. **Capri has to be running.** If she is closed, the hook exits in silence and your assistant keeps
   working normally.
2. **Writing the hook is not the same as enabling it.** Each application has its own approval step,
   and a new or changed hook stays inert until you do it. That step is below, per assistant.

## Watching several assistants at once

Capri can follow more than one assistant at the same time. In her circular menu (right-click her),
open **Watch** and tick each assistant you use; **Hooks…** in the same menu then offers each one's
hooks on its own. Each assistant keeps its own approval: Codex can be trusted while Freebuff is still
switched off, and Capri follows whichever ones actually send her events. The first ticked assistant is
the one she names when she talks about your work.

Unticking everyone is the same as **Nothing, just keep me company**: she stops talking about code
and just lives on your desktop.

## At a glance

| Assistant | Hook file Capri writes | Events Capri receives | How you accept it there |
| --- | --- | --- | --- |
| Claude Code | `~/.claude/settings.json` | sessions, prompts, tools, permissions, end of turn | `/hooks` → review Capri's hooks; the folder must be trusted |
| Codex | `~/.codex/hooks.json` | sessions, prompts, tools, permissions, end of turn | `/hooks` (or **Review hooks**) → trust Capri's hooks |
| Antigravity | `~/.gemini/config/hooks.json` | sessions, invocations, tools, end of turn | start a new conversation |
| OpenCode | `~/.config/opencode/plugins/capri-opencode-plugin.js` | sessions, prompts, tools, permissions, failures, shutdown | restart OpenCode or reload its plugins |
| Freebuff | `~/.agents/hooks.json` | tool activity and completion only | **Settings → Hooks** → switch on and approve |

Every installer keeps the other hooks in the file, writes a timestamped backup of an existing file
before changing it, and can be run again safely. Removing Capri's hooks never touches the rest of the file. When Capri is installed
as an application, the same scripts run from its own folder (`app.asar.unpacked`) and the command
written in the file points there.

You can also run the installers yourself, from the project folder:

```bash
npm run hooks:install              # Claude Code
npm run hooks:codex:install        # Codex
npm run hooks:agy:install          # Antigravity
npm run hooks:opencode:install     # OpenCode
npm run hooks:freebuff:install     # Freebuff

# the same with :uninstall, or --status on the script directly:
node scripts/install-codex-hooks.js --status
```

Node.js 18 or newer runs the Codex, Antigravity and Freebuff hooks (Capri carries its own when
installed; running from the sources is `npm start`). The Claude Code and OpenCode hooks use the same
`node` command.

## Claude Code

**Install.** Capri's menu → **Hooks… → Claude Code → Install Claude Code hooks**, or
`npm run hooks:install`. Capri adds one command to twelve events in `~/.claude/settings.json`
(`SessionStart`, `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`,
`Notification`, `Stop`, `StopFailure`, `SubagentStart`, `SubagentStop`, `PreCompact`, `SessionEnd`).

**Accept.** Claude Code refuses to run hooks it has not shown you, and it holds back hooks from
`~/.claude/settings.json` until the folder is trusted:

1. Open Claude Code in a folder and accept its workspace-trust dialog if it appears.
2. Type `/hooks` and find Capri's command (it is labelled with the file it comes from:
   `~/.claude/settings.json`). Review it once.
3. Claude Code reloads settings files as they change, so a running session usually picks the hooks
   up without a restart. If nothing happens, restart Claude Code.

**Note.** `-p` and SDK sessions never show the trust dialog and treat the folder as trusted, so
hooks run there without a review.

## Codex

**Install.** Capri's menu → **Hooks… → Codex → Install Codex hooks**, or
`npm run hooks:codex:install`. Capri writes one command to eleven events in
`~/.codex/hooks.json` (or `$CODEX_HOME/hooks.json`): `SessionStart`, `UserPromptSubmit`,
`PreToolUse`, `PermissionRequest`, `PostToolUse`, `Stop`, `SessionEnd`, `Interrupt`, `PreCompact`,
`SubagentStart`, `SubagentStop`.

**Accept.** Codex records trust against the exact hook definition, so a new or edited hook is skipped
until you review it again:

1. Restart Codex (or start a new session).
2. Codex prints a warning that hooks need review. Open `/hooks` in the CLI — or **Review hooks** in
   its desktop app / **Settings → Hooks** — and trust Capri's hooks.
3. Until you do, Capri sees nothing; afterwards the next tool call reaches her.

`--dangerously-bypass-hook-trust` skips the review for one invocation, for automation that already
vets its hooks.

## Antigravity

**Install.** Capri's menu → **Hooks… → Antigravity → Install Antigravity hooks**, or
`npm run hooks:agy:install`. Capri adds one named hook (`capri-agy`, `enabled: true`) to
`~/.gemini/config/hooks.json` (or `$AGY_CONFIG_DIR/hooks.json`), with `SessionStart`, `PreInvocation`,
`PreToolUse`, `PostToolUse` and `Stop`, each with a five-second timeout.

**Accept.** Antigravity loads hooks when a conversation starts and asks nothing else of you: open a
new conversation in Antigravity, and Capri sees its first prompt. It has no prompt event, so the
report counts a task from its first tool; its `Stop` hook still marks the end of each turn. The hook can also be disabled or
removed from Antigravity's own customizations if you ever want that.

## OpenCode

**Install.** Capri's menu → **Hooks… → OpenCode → Install OpenCode hooks**, or
`npm run hooks:opencode:install`. Capri writes a plugin to OpenCode's global plugin directory:
`~/.config/opencode/plugins/capri-opencode-plugin.js` (`$OPENCODE_CONFIG_DIR` or
`$XDG_CONFIG_HOME/opencode` when set). An existing Capri plugin is upgraded with a backup; a plugin
that is not Capri's is never replaced.

**Accept.** OpenCode loads plugins at start-up: restart OpenCode, or reload its plugins. No approval
dialog. OpenCode 1.18.29 or later is recommended (V2 plugin API).

## Freebuff

**Install.** Capri's menu → **Hooks… → Freebuff → Install Freebuff hooks**, or
`npm run hooks:freebuff:install`. Capri adds one command to `PreToolUse` and `PostToolUse` in
`~/.agents/hooks.json`, the file Freebuff Desktop reads in Claude Code's format. Freebuff runs only
those two events, so Capri sees tool activity there — not prompts, not permission requests. It
sends no end-of-turn event either: the action line keeps showing the tool that is running (a Read
ends in a second, the turn does not), and Capri treats the turn as finished once the last tool has
been quiet for about 20 seconds. She then counts the turn (and its actions) in the mission report.
A turn that pauses that long mid-task shows as two, which is the price of a hook that cannot say
"done"; a tool that finishes just after a turn closed belongs to that turn and does not start
another one.

Click the floating action line (**▸ Modifies README.md**) to bring the assistant's own window on
that project to the front — Freebuff, Antigravity, Codex or OpenCode, whichever sent the event.
Claude Code runs in a terminal and has no window of its own, so there the click opens Capri's Files
window on the project folder instead.

**Accept.** A hook in that file does not run until you switch it on in Freebuff, and Freebuff binds
the approval to the exact command bytes (so editing the command or moving the project asks again):

1. Open Freebuff → **Settings → Hooks**.
2. Capri's two entries are listed as new: **PreToolUse** (before a tool) and **PostToolUse**
   (after it). Freebuff approves each event separately — switch **both** on, and approve both
   commands. With only the first one on, Capri sees actions start and never sees them finish:
   they stay **RUNNING** and the turn is only closed by her fallback.
3. Approve the command in the native window Freebuff shows.

There is nothing to restart: Freebuff reads the hooks file and the approvals on every tool call. If
**Settings → Hooks** is empty while `~/.agents/hooks.json` has the two entries, check that you are in
Freebuff Desktop (not a cloud session) and that the file is readable.

**Diagnose.** Freebuff runs the hook in its own process, so Capri's log cannot show a hook that never
started. Every call appends one line to `capri-freebuff-hook.log` in the system temp folder
(`node -e "console.log(require('os').tmpdir())"` prints it): the event and tool names, the session,
and the delivery status — never a prompt, a path or tool output. The file is bounded and safe to
delete. No line at all means Freebuff never ran the hook (not switched on, not approved, or the
command changed); `response {"status":200}` means Capri received it; `failed` means Capri was not
listening (closed, or the port was taken). Started with `--dev`, Capri also logs each Freebuff event
it receives, forwards and hands to her (`[freebuff:bridge]`, `[freebuff:renderer]`,
`[freebuff:brain]`), including the quiet timer and the "done" line.

## If Capri sees nothing

- **Is she running?** `curl http://127.0.0.1:47823/health` answers
  `{"ok":true,"name":"capri",...}`. Closed Capri means silent hooks, by design.
- **Is the assistant the one she watches?** Her menu → **Watch**: tick it, and tick others too if you
  use several.
- **Do actions start but never finish?** In Freebuff, `PreToolUse` was switched on and
  `PostToolUse` was not: they are approved separately. Turn the second entry on in **Settings →
  Hooks**; until then Capri never receives a completion, so the turn only closes on her longer
  fallback instead of the 20-second one.
- **Read `capri-freebuff-hook.log`** (Freebuff only): it tells whether the hook ran, what it sent and
  whether Capri answered. No line at all is the proof Freebuff never ran it, so the approval is the
  thing to fix, not Capri.
- **Did you accept the hook in that application?** This is the usual reason: the file is right and
  the app has not approved it. Codex: `/hooks`. Freebuff: **Settings → Hooks**. Claude Code:
  `/hooks` and a trusted folder. Antigravity: a new conversation. OpenCode: a restart.
- **Did the file change since you approved it?** Any edit to the command (a moved project, a new
  version of Capri) counts as a new hook for Codex and Freebuff; trust or switch it on again.
- **Check the file itself:** `node scripts/install-<assistant>-hooks.js --status` prints whether
  Capri's hook is installed and where.
- **Start from scratch:** remove the hooks from Capri's menu, install again, and accept them once
  more. The backup files (`*.capri-backup-*`) next to the settings file are yours to delete.

## What the hooks send

Only the fields Capri needs: the event name, the session id, the working folder, the tool name and a
trimmed tool input, the duration, an error, and the assistant's final message (capped at 6000
characters). File contents, command output and edit payloads stay on your machine — edit payloads are
reduced to their size. Capri's bridge listens on the loopback interface only and refuses requests
that carry a browser `Origin` header.
