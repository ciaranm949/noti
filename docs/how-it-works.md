# How it works

| Row | Source |
|---|---|
| Teams, Outlook | Noti for Chrome reads the number and dot badges on each Teams app bar section and the unread count of the Outlook inbox, watches Teams for the incoming call popup, and reports which tabs are open. It posts to Noti on `127.0.0.1:47821`, and keeps a socket open to it so clicks in the widget reach Chrome at once. Nothing leaves your computer. Without the extension, Teams desktop notifications that mention a call are used instead. |
| Agents (herdr TUI) | Only when herdr TUI is your multiplexer (Settings, Agents). `herdr agent list` and `herdr workspace list`, refreshed when herdr reports an event. Machines saved with `herdr machine add` are checked every 10 seconds through `herdr --machine`, and one that does not answer within 8 seconds shows as offline. Disabled machines are skipped. Waiting and done agents count as needing attention. |
| Agents (other multiplexers) | Only the one you picked in Settings, Agents, or that Noti detected; no command runs for the others. Every 5 seconds: `hc connect` with herdr-core's `terminal.list`, and `hc events` for changes at once; `orca worktree ps --json`; `agent-deck list --cached --json`; `cmux sessions --json`; and for Rex `rex ls`, `rex block ls` and each block's `program_status`. A program that is not installed or not running adds nothing. Changing the choice stops the old program and starts the new one at once. |
| Claude, Codex, ChatGPT, Gemini, Copilot, Cursor, opencode, Grok | Hooks that each agent runs on its events, posting to `127.0.0.1:47821/hook/APP`. Codex hooks are filed under Codex or ChatGPT by the first line of the session's rollout file (`originator`). |
| Ollama | `GET http://127.0.0.1:11434/api/ps` every 10 seconds. Each loaded model is working. The row shows only while Ollama answers. |

Microsoft changes the Teams and Outlook pages often. If a count or a call looks wrong, open DevTools on that tab and look for `[noti]` lines in the console, which say how each reading was made. For Teams they also list the app bar buttons found, with the sections that have a badge. Turn on the Verbose level to see them.
