# Integrations

Open **Settings…** in the tray menu. Each integration has a page with a short setup guide, masked fields for credentials and a **Test** button, so you never edit a file by hand. **Integrations** lists them in categories with a search, shows which are on, and opens each one's page.

The settings are saved in `~/.config/noti/config.json` (on the desktop app, in the app data folder), as in this example:

```json
{
  "github": {"enabled": true},
  "jenkins": {"url": "http://jenkins.example:8080", "user": "me", "token": "API token", "jobs": ["team/app"]},
  "calendar": {"outlook": true, "ics": ["https://outlook.office365.com/owa/calendar/.../calendar.ics"]},
  "ticktick": {"clientId": "", "clientSecret": ""},
  "appBadges": {"enabled": true, "ignore": ["org.example.App.desktop"]}
}
```

Noti reloads the file when you save it. It is readable only by you, as it can hold tokens.

## Setup

Noti sets up what it can on its own, the first time it runs, wherever nothing needs a decision from you:

- connects the coding agents it finds (Claude Code, Codex, Gemini CLI and others) when they are installed (your own hooks are left alone, and a backup is kept),
- adds the terminal hook to your shell's startup file (zsh, bash, fish or PowerShell, where it reports commands that took over ten seconds when they finish) inside a marked block, and puts its own `noti` command on the path without a password,
- takes the GitHub token from the GitHub CLI when it is signed in (`gh auth login`), so you do not make one.

It tells you what it did. **Settings, Setup** lists each step with Undo, and a **Set up everything** button for anything you skipped. Steps that need a browser or a password, such as the Chrome extension, stay one click away there.

## System and Reminders

- **System** appears only when something needs a look: a low battery that is not charging, a nearly full disk, or a VPN that was connected and dropped (it fades after 15 minutes, so an intended disconnect does not nag). Nothing to set up; the thresholds are in Settings.
- **Reminders** (Mac only) shows Apple Reminders due today or overdue. macOS asks once to let Noti control Reminders; choose Allow.
- **GitHub Actions:** failed runs from the repositories you pushed to lately appear in the GitHub list, until a newer run of that workflow passes. Switch it off in the GitHub settings.

## Weather

The **Weather** row shows the temperature and a word for the sky, such as "12° Partly cloudy". It sits at the top of the widget by default and moves like any other row. Click it for today's high, low and chance of rain, and a link to the forecast.

Open **Integrations, Weather** in Settings, search for your city, choose the match and pick Celsius or Fahrenheit. The row shows once a place is set, and **Show Weather** hides it again. Noti has no location lookup: you choose the place.

Where other rows show a count, the Weather row shows one small detail with a mini icon: the chance of rain, the high or the low, and optionally what it feels like and the wind. It changes every 3, 5 or 10 seconds, or stays on the first detail with **Do not rotate**. The same page chooses what the row's text shows (temperature, condition, place name) and which details rotate. Compact and strip layouts show only the temperature.

The data comes from [Open-Meteo](https://open-meteo.com), which is free and needs no key or account. Only the coordinates of the place you choose are sent, and what you type in the search box to find it. Nothing else about you or your computer is sent. Noti refreshes every 15 minutes. The row never shows an alert badge.

## Microsoft To Do

Tasks due today and overdue, from a personal or work Microsoft account. The Settings page walks you through registering a small app once (about two minutes, and free) and pasting its client ID. After that, **Sign in** shows a short code, opens Microsoft's page and copies the code for you; there is no password in Noti and no secret.

Google Tasks is not included: Google only allows apps in testing to sign in for seven days at a time, and a published app needs Google's review. For Google Calendar use its secret iCal link. Todoist, TickTick, Asana and Microsoft To Do cover tasks.

## Export and import

**Settings, Export and import** saves how the widget looks and which integrations are set up to a file, and loads it again, for example on a new computer. Tokens, client secrets and calendar links are never exported, and an import keeps the credentials already on that computer.

## Layouts, alerts and auto hide

- **Layout** replaces Size. Standard lists every row. Compact is a row of icons. Strip is a slim bar of icons and counts. Dot is one circle, coloured by the most urgent thing and showing the total; click it to open the rows, and click the bar at the top to fold it back. An old Small setting becomes Compact.
- **Auto hide** slides the widget to the nearest side edge, leaving a thin sliver, and brings it back when the pointer touches it. When something new arrives while it is tucked away, that edge glows softly, in red for urgent things.
- **Do not disturb** stops flashes, the edge glow and notifications, from the tray menu, the shortcut or a schedule such as 12:00 to 13:00. Rows still update. A call still shows on the Teams row.
- **Quiet hours** (for example 18:00 to 08:00) show new things on the widget but hold notifications back. On Windows and Mac they arrive silently. GNOME cannot silence a single notification, so they are not shown.
- **Snooze** a row from the tray menu for an hour or until 08:00 tomorrow. It disappears and stops alerting until then.
- **Alerts** for each row on the Rows page: everything new, only urgent things (a call, a blocked agent, a failed build, an overdue task) or nothing.
- **Row order:** drag rows on the Rows page on Windows and Mac, or use the arrows on GNOME.
- **Daily summary:** one notification a day, after the hour you choose, counting what came in.

Do not disturb does not follow TickTick focus sessions yet, because TickTick's open API does not expose the running timer.

## Appearance and rows

Settings also covers how the widget looks and where it sits:

- **Hide when empty** for each row separately, on the Rows page in Settings.
- **Display:** pick the monitor, or drag the widget onto another one and it stays there.
- **Border colour** (normal and click through) and **opacity**.
- The open list's app is underlined, with a heading, so you can tell what it belongs to.
- Teams and Outlook prefer the desktop app when both it and the browser tab are open, and clicking a row brings the existing app or tab forward instead of opening a new one.

## Coding agents

Every agent gets one row, whether or not you use herdr: running while it works, waiting when it asks for permission, and done when it finishes, until you click the session in its list. Settings, Agents has a Connect button for each agent that is installed, and `noti connect APP` does the same from a terminal (`noti disconnect APP` removes it). Your other hooks are kept, and the first change to a settings file keeps a `.noti-backup` copy. Start a new session after connecting; sessions already running are not reported.

| Row | Connect with | What Noti writes | How the hooks were checked |
|---|---|---|---|
| Claude | `noti connect claude` | hooks in `~/.claude/settings.json` | Claude Code docs |
| Codex | `noti connect codex` | hooks in `~/.codex/hooks.json`, and `hooks = true` under `[features]` in `config.toml` | Codex docs and its hook payload fields (`session_id`, `transcript_path`, `hook_event_name`) |
| ChatGPT | `noti connect codex` | nothing more: it uses the Codex hooks | Rollout files and the ChatGPT app itself, see below |
| Gemini | `noti connect gemini` | hooks in `~/.gemini/settings.json` (events `SessionStart`, `BeforeAgent`, `BeforeTool`, `AfterTool`, `AfterAgent`, `Notification`, `SessionEnd`) | Gemini CLI hooks docs |
| Copilot | `noti connect copilot` | `~/.copilot/hooks/noti.json` (version 1, camelCase events; the event name goes in the URL because the payload has none) | GitHub Copilot CLI hooks docs |
| Cursor | `noti connect cursor` | hooks in `~/.cursor/hooks.json` (`sessionStart`, `beforeSubmitPrompt`, `postToolUse`, `stop`, `sessionEnd`) | Cursor docs. Its terminal agent has run hooks only partly in some versions, so the row can stay quiet there. |
| opencode | `noti connect opencode` | a plugin, `~/.config/opencode/plugins/noti.js`, that posts session events | The plugin folder is from the opencode docs. The event names (`session.status`, `session.idle`, `permission.asked`, `session.deleted`) are from memory and not checked against a running opencode. |
| Grok | `noti connect grok` | `~/.grok/hooks/noti.json` (Claude style events, camelCase payload) | Grok Build hooks docs. Grok also reads `~/.claude/settings.json`, so with Claude connected a Grok session may show in both rows. |

Each hook is one `curl` that posts the event to Noti and never holds the agent up, so a closed Noti does not break anything.

**Codex and ChatGPT.** The Codex CLI and the ChatGPT desktop app both run Codex and use the same hooks, so both report to `/hook/codex`. Noti tells them apart per session by reading the first line of the session's rollout file (`~/.codex/sessions/YYYY/MM/DD/rollout-...jsonl`, found from the hook's `transcript_path` or the session id). Its `originator` is `Codex Desktop` for the ChatGPT app (its bundle `com.openai.codex`, found in the app's code), `codex-tui` for the terminal and `codex_vscode` for the editor extension. The `source` field is not used, as the app and the extension both write `vscode`. Terminal and editor sessions show in the Codex row, app sessions in the ChatGPT row, which appears with its first session. If the file cannot be found yet, a session counts as Codex until its next event.

**Without hooks.** For tools with no hooks, such as Aider and Amp, wrap the command: `noti run aider -- aider` shows it in Jobs while it runs, then done or failed. Aider can also report each time it waits for you: `aider --notifications-command "noti set aider --title Aider --status done"` (not tried with Aider here).

**Ollama.** Ollama is a model server, not an agent, so it has no hooks and nothing to connect. Noti asks `http://127.0.0.1:11434/api/ps` every 10 seconds, and the Ollama row lists the models loaded in memory as working. It shows only while Ollama answers.

**Your multiplexer.** Noti uses one agent multiplexer at a time, picked in Settings, Agents, under Your multiplexer: Detect automatically (the default), None, or one program. Detecting takes the first one that is installed, in this order: herdr desktop, herdr TUI, Orca, cmux, agent-deck, Rex. Only that program is polled and watched; Noti runs no command for the others. Changing the choice takes effect at once. Without one, the Agents row never shows and nothing else changes.

**herdr TUI.** If it is your multiplexer, the Agents row lists the agents in its panes, on this computer and your saved machines, and a session open in a herdr pane shows there instead of in its own row.

**Other agent multiplexers.** The Agents row can list the agents of herdr's desktop app, Orca, agent-deck, cmux and Rex, one group per machine, when that program is the one you use and it is running. There is nothing else to set up. Clicking an agent shows it in its program: herdr desktop, Orca, cmux and Rex switch to it, and agent-deck opens a terminal attached to its session. A finished agent counts as done until you see it there or click it in Noti. As with herdr, a Claude, Codex or other connected session open in your multiplexer on this computer shows in the Agents row instead of its own row, unless the Agents row is hidden or snoozed.

- **herdr desktop** is read through herdr-core's `hc` command, and needs `herdr-app` to switch to an agent.
- **Orca** must be open, with its command installed (Settings, General, Orca CLI). On Linux the command is `orca-ide`.
- **cmux** is read from the files its agent hooks write, so its socket needs no change. To switch to an agent from Noti, set cmux's socket control to Automation in its settings; otherwise Noti only brings cmux forward.
- **Rex** support follows Rex's documentation and has not been tried against a real install.

## The noti command

The installer adds `noti` to `~/.local/bin`. Any script can add a row to the Jobs list:

```sh
noti run -- make release                  # any command: shown while it runs, then done or failed
noti run build -- make release            # the same, with your own job ID
noti set deploy --title "Deploy staging" --status working
noti set deploy --status done --url https://ci.example/deploy/42
noti list
noti clear deploy
noti clear --finished                     # every done and failed job
```

`noti run` follows any command you give it, whether or not Noti knows it as a build, so `noti run -- npm run dev` works too, and it shows at once, with no waiting. A finished job notifies you and stays in the list until you click it, or for a day (Settings, Jobs, changes both). Statuses are `working`, `waiting`, `done`, `failed` and `idle`. Scripts can also post the same JSON to `http://127.0.0.1:47821/jobs` with the header `X-Noti: 1`.

## Meetings

Noti for Chrome reads today's meetings from Outlook on the web while an Outlook tab is open, with nothing to set up. You can also add calendar links (ICS), for example from Outlook (Settings, Calendar, Shared calendars, Publish a calendar) or Google Calendar (Settings, Integrate calendar, Secret address in iCal format). Repeating meetings, time zones and cancellations are handled. Teams, Zoom, Google Meet and Webex links become the Join button.

## GitHub and Jenkins

The GitHub row uses a personal access token (scopes `repo` and `read:user`), created from the link in Settings, GitHub, and checked every 2 minutes. Toggle your own PRs, drafts and review requests there; turn drafts off to show only open PRs. For Jenkins, set the server URL, your user name and an API token (your Jenkins user page, Configure, API Token), and optionally the jobs to watch as `folder/job` paths. Without jobs, every top level job is watched. Jenkins is checked every minute.

## More services

Each of these has its own page in Settings with a setup guide, masked credentials and a **Test** button. A row shows only once its service is set up.

| Service | What the row shows | Credential |
|---|---|---|
| GitLab | Your merge requests, ones assigned to you and review requests | Access token (`read_api`) |
| Sentry | Unresolved issues | Auth token and organisation |
| Linear | Issues assigned to you | API key |
| Jira Cloud | Issues assigned to you | Site, email and API token |
| Todoist | Tasks due today and overdue | API token |
| Asana | Tasks due today and overdue | Access token and workspace |
| Notion | Not done pages in a database | Integration token and database |
| PagerDuty | Triggered and acknowledged incidents | Read only API key |
| Vercel | The latest deployment of each project | Token |
| Netlify | The state of each site's live deploy | Token |

## Mail and chat tabs

Noti for Chrome also reads the unread count from open Gmail, Slack, Discord, WhatsApp Web and Telegram Web tabs, with nothing to set up. The row appears while the tab is open, and clicking it brings the tab forward. The extension asks for access to those sites when it updates. The desktop apps of the same services show in the Apps row through their badges.

## Jobs from the terminal

With the shell hook, builds, tests, installs and Python scripts you start in a terminal show in the Jobs list while they run, then turn done or failed, with how long they took. Setup adds the hook, or turn it on in Settings, Jobs. By hand:

```sh
eval "$(noti shell-hook zsh)"    # in ~/.zshrc; use bash in ~/.bashrc
noti shell-hook fish | source    # in ~/.config/fish/config.fish
```

Noti knows the common build, test and install commands of most languages: npm, pnpm, yarn and bun scripts such as `build`, `test` and `lint`, `tsc`, `vite build`, `next build`, `jest`, `vitest run`, `playwright test`; `pytest`, `pip install`, `uv sync`, `poetry install`, `tox`, `mypy`; `cargo build` and `test`, `go build` and `test`, `zig build`; `make`, `cmake --build`, `ninja`, `meson`, `bazel`; `gradle`, `mvn`, `dotnet build`; `swift build`, `xcodebuild`, `pod install`; `bundle install`, `rake`, `rspec`, `composer install`, `mix test`, `flutter build`; `docker build`, `terraform apply` and more. `python script.py` counts as a Python script. Wrappers such as `sudo`, `time`, `npx`, `uv run` and `cd app &&` are looked through.

Commands that run an app are never tracked: `npm run dev`, `npm start`, `cargo run`, `go run`, `docker compose up`, `rails server`, `manage.py runserver`, `uvicorn` and the like, and neither is anything else, such as `sleep` or `ssh`.

Settings, Jobs (on GNOME, the Jobs page in the extension's settings) has:

- **Builds, tests and installs** and **Python scripts**: turn either off.
- **Show after**: how many seconds a command runs before it shows (5). Quicker ones are left out.
- **Builds other programs start**: VS Code tasks, Qt Creator, an IDE's Gradle and the like. The hook only sees what you type in a terminal, so Noti also looks at the running programs every few seconds, and a known build that has run for the **Show after** time becomes a job, the outermost one only (not each `make` under a `make`). Noti cannot see how such a build ended, so it shows as "ended", not done or failed. Builds in a terminal with the hook are left to the hook, and Python scripts and watch mode (`--watch`) are never picked up this way.
- **Always track** (allow list) and **Never track** (block list): your own commands, such as `deploy.sh`, or ones to leave out, such as `make clean`. Each is a name or the start of a command line, and Never track wins. Both apply to the terminal and to other programs' builds.
- **Notify when a job finishes**: always, only when it fails, or never.
- **Clear finished jobs after**: hours (24).

Double click the Jobs row, or click **Clear finished** at the end of its list, to clear every done and failed job. **Clear finished jobs** can have a keyboard shortcut too.

The hook reports a command once it has run 2 seconds, and Noti decides the rest. `NOTI_SHELL_MIN` changes the 2 seconds, and `NOTI_SHELL_IGNORE` lists programs the hook never reports at all (editors, `ssh` and `less` by default).

## TickTick

TickTick needs an app registration, once:

1. Go to [developer.ticktick.com](https://developer.ticktick.com), sign in and create an app.
2. Set its redirect URL to `http://127.0.0.1:47821/ticktick/callback`.
3. Enter its client ID and secret in Settings, TickTick.
4. Click **Sign in** on the same page and approve access in the browser.

Noti only asks to read tasks, and checks every 5 minutes.

## App badges

Apps that show a count on their dock icon, such as Slack, Discord, Signal or Telegram, publish it over the same system interface docks use. Noti lists every app with a count above zero. Add an app's `.desktop` name to `ignore` to leave it out.

## Messages, FaceTime and WhatsApp

On a Mac, the **Messages** row shows unread iMessages and texts from the badge on the Messages Dock icon, and **FaceTime** shows missed calls. Incoming FaceTime and iPhone calls take over the FaceTime row with the caller's name, read from the call banner, so keep FaceTime's notifications on as banners or alerts. Both are on by default and need Accessibility, which Noti asks for once.

**WhatsApp** is off until you switch it on in its Settings page. It reads the WhatsApp app (its Dock or taskbar badge, and its incoming call banners or notifications) or WhatsApp Web in Chrome, and an incoming call takes over its row as Teams calls do.

