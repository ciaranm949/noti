<p align="center"><img src="docs/logo/noti.svg" width="96" alt="Noti logo"></p>

<h1 align="center">Noti</h1>

<p align="center">A small floating widget that shows what needs you: Teams and Outlook, meetings, coding agents, builds, pull requests and tasks.<br>For Windows, macOS and Linux, with a Chrome extension for the web apps.</p>

<p align="center"><img src="docs/media/hero.png" alt="The Noti widget next to its Settings window" width="860"></p>

Noti sits above your other windows in a corner of the screen. Each row shows a count or a state, such as unread mail, a session waiting for permission or a build that failed, and a click opens the list behind it. Every row can be turned off, and the rest of the controls are in a tray icon.

- [Features](#features)
- [Install](#install)
- [Platforms](#platforms)
- [Integrations](#integrations)
- [Privacy](#privacy)
- [Documentation](#documentation)
- [Building from source](#building-from-source)
- [Troubleshooting and uninstalling](#troubleshooting-and-uninstalling)

## Features

### Rows and integrations

Each integration is a row: a name, an icon and a count. The count is orange when something is new, red when it needs you, and blue while work is running. Click a row to open its list, and click an item in the list to open it. [Integrations](#integrations) lists everything Noti can show.

<p align="center">
  <img src="docs/media/widget-standard.png" alt="The Noti widget with weather, Teams, Outlook, a meeting, agent, GitHub, Jenkins and task rows" width="300">
  <img src="docs/media/settings-integrations.png" alt="The Integrations page of Settings, with a card for each service" width="560">
</p>

Settings has a card for each service, with a short guide, masked fields for tokens and a **Test** button. Noti sets up what needs no decision from you on first run and shows what it did.

<p align="center"><img src="docs/media/list.gif" alt="Clicking the Claude row opens a list of sessions, and clicking again closes it" width="360"></p>

### Layouts

Four layouts: **Standard** lists every row, **Compact** is a row of icons, **Strip** is a slim bar of icons and counts, and **Dot** is one circle in the colour of the most urgent thing. **System tray** keeps Noti in the tray, opens the rows under the icon when you click it, and opens them by itself for a call.

<p align="center">
  <img src="docs/media/layouts.png" alt="The compact, strip and dot layouts" width="560">
  <img src="docs/media/widget-tray.png" alt="The widget opened under the tray icon" width="240">
</p>

### Calls

An incoming Teams call takes over its row with the caller's name and a pulsing border, even when the widget is hidden. One click brings the call forward. WhatsApp and FaceTime calls work the same way. Without the Chrome extension, Noti still reads the Teams and Outlook desktop apps.

<p align="center"><img src="docs/media/call.gif" alt="A call from Jordan Lee rings on the Teams row, then is answered" width="360"></p>

### Agents

Claude Code, Codex, the ChatGPT app, Gemini CLI, Copilot CLI, Cursor, opencode and Grok each get a row that shows whether each session is running, waiting for you or done. Noti connects them with hooks and needs no extra tool. If you run your agents in a multiplexer such as herdr, Orca or cmux, pick it in Settings, Agents (or let Noti detect it) and an Agents row lists its agents too. Noti uses one multiplexer at a time.

<p align="center">
  <img src="docs/media/widget-list-claude.png" alt="The list of Claude sessions: waiting, done and running" width="280">
  <img src="docs/media/settings-agents.png" alt="The Agents page of Settings, with each coding agent connected" width="520">
</p>

### Pull requests and builds

The GitHub row lists your pull requests with their checks, reviews asked of you and failed Actions runs. Jenkins, GitLab, Sentry, Jira, Linear, PagerDuty, Vercel and Netlify have rows too.

<p align="center"><img src="docs/media/widget-list-prs.png" alt="The GitHub list: pull requests with failing, waiting, running and approved checks" width="300"></p>

### Meetings

The next meeting counts down and turns orange ten minutes before it starts, with a reminder and a Join button for Teams, Zoom, Google Meet and Webex links. Meetings come from Outlook, or from calendar links (ICS) such as Google Calendar, or from `.ics` files and folders on your computer.

<p align="center"><img src="docs/media/widget-list-meeting.png" alt="The meeting list, with a Join button" width="300"></p>

### Weather

The temperature and today's forecast for a place you choose appear at the top of the widget. A small detail beside it, such as the chance of rain, the high or the low, changes every few seconds. The place name you type goes to Open-Meteo's search to find it, and after that only its coordinates are sent.

<p align="center">
  <img src="docs/media/weather.gif" alt="The weather row for Dublin rotating through rain, high and low" width="300">
  <img src="docs/media/settings-weather.png" alt="The Weather page of Settings" width="520">
</p>

### Themes

Sixteen themes, from light and dark to Nord, Dracula, Solarized, Gruvbox, Catppuccin, Tokyo Night, Rosé Pine, Monokai and high contrast. Point at a theme in Settings to preview it on the widget, and click to keep it. Opacity and the border colour can be set too.

<p align="center">
  <img src="docs/media/themes.gif" alt="Pointing at themes in Settings recolours the widget" width="360">
</p>

![Six of the themes](docs/media/themes.png)

<p align="center"><img src="docs/media/settings-appearance.png" alt="The Appearance page of Settings, with the theme picker" width="640"></p>

### Click through and auto hide

**Click through** lets clicks pass to the window underneath. A coloured border shows it is on, and the widget fades while the pointer is over it. **Auto hide** slides the widget to the nearest screen edge, leaves a thin sliver, glows when something new arrives, and brings the widget back when the pointer touches it. It stays out while a call rings. Turning one on turns the other off.

<p align="center">
  <img src="docs/media/click-through.gif" alt="With click through on, the widget fades under the pointer" width="360">
  <img src="docs/media/widget-light.png" alt="The light theme" width="260">
</p>

### Alerts and quiet hours

Alerts are set for each row: everything new, only urgent things (a call, a blocked agent, a failed build, an overdue task) or nothing. **Quiet hours**, such as 18:00 to 08:00, show new things on the widget but hold notifications back. **Do not disturb** stops flashes, the edge glow and notifications, and **Snooze** hides a row for an hour or until 08:00 tomorrow. Both are in the tray menu. A daily summary is one notification a day.

<p align="center"><img src="docs/media/settings-alerts.png" alt="The Alerts page of Settings" width="640"></p>

### Backups

**Settings, Export and import** saves how the widget looks and which integrations are set up to an encrypted file, and loads it again, for example on a new computer. Tokens are left out unless you choose to include them.

### Setup

A welcome window shows what Noti set up, what is left for you, and a short tour you can skip.

<p align="center"><img src="docs/media/welcome.png" alt="The welcome window" width="300"></p>

## Install

### macOS and Linux

```sh
curl -fsSL https://ciaranm949.github.io/noti/install.sh | sh
```

On macOS it installs the app. On GNOME 46 to 50 it installs the GNOME extension. On other Linux desktops it installs the app, as a `.deb` on Debian and Ubuntu and an AppImage elsewhere. Add `-s -- --app` after `sh` to install the app on GNOME, or `--dry-run` to see what it would do.

### Windows

```powershell
irm https://ciaranm949.github.io/noti/install.ps1 | iex
```

### GNOME extension

The one line command above installs this on GNOME. To do it by hand, download `noti@ciaranm949.github.io.shell-extension.zip` from the [releases page](https://github.com/ciaranm949/noti/releases) and run:

```sh
gnome-extensions install --force noti@ciaranm949.github.io.shell-extension.zip
```

Log out and back in once. Later updates install from the tray menu without a logout. It needs `python3`, `openssl` and `curl`, which GNOME distributions include.

### Manual downloads

Every file is on the [releases page](https://github.com/ciaranm949/noti/releases), with a `SHA256SUMS` file.

| System | File |
|---|---|
| Windows 10 or 11 | `Noti-VERSION-win-x64.exe` |
| macOS 12 or later | `Noti-VERSION-mac-arm64.dmg` (Apple silicon) or `Noti-VERSION-mac-x64.dmg` (Intel) |
| Linux with GNOME | `noti@ciaranm949.github.io.shell-extension.zip` |
| Linux with another desktop | `Noti-VERSION-linux-x86_64.AppImage`, `Noti-VERSION-linux-amd64.deb`, or the `arm64` versions |

The apps are not signed yet. On Windows, SmartScreen may warn: choose **More info**, then **Run anyway**. On macOS, open Noti once, then go to System Settings, Privacy & Security and click **Open Anyway** beside Noti. To show Teams and Outlook counts, macOS needs Accessibility turned on for Noti, and the welcome window has an **Allow** button that opens the right page. On Linux, `sudo apt install ./Noti-VERSION-linux-amd64.deb` installs the `.deb`. For the AppImage, run `chmod +x Noti-*.AppImage && ./Noti-*.AppImage`; on Ubuntu 24.04 and later it needs `--no-sandbox` because of an AppArmor restriction, so use the `.deb` there.

More detail is in [Install](docs/install.md) and [Linux](docs/linux.md).

### Noti for Chrome

The extension reads Teams and Outlook on the web, and Gmail, Slack, Discord, WhatsApp Web and Telegram Web, and passes unread counts, calls and meetings to Noti. Without it, Noti still reads the Teams and Outlook desktop apps.

- **Chrome Web Store:** [Noti for Chrome](https://chromewebstore.google.com/detail/noti-for-chrome/ollnjdlhjbpblgkdhgmbcjlnglibhpnj). Choose **Add to Chrome**; Chrome keeps it up to date. In Noti, **Settings**, **Integrations**, the Chrome page, or **Set up Chrome extension** in the welcome window, opens the same page.
- **Load it yourself:** download `noti-chrome-extension.zip` from the releases page, unzip it, open `chrome://extensions`, turn on **Developer mode** and choose **Load unpacked**. A copy loaded this way does not update by itself.

## Platforms

| | Windows 10 and 11 | macOS 12 and later | Linux with GNOME | Linux with another desktop |
|---|---|---|---|---|
| Build | App | App | App (or the GNOME extension) | App |
| Stays above windows, auto hide, click through | Yes | Yes | Yes | Yes, through X11 or XWayland |
| Tray icon | Notification area | Menu bar | System tray (Ubuntu has it on); top bar for the extension | System tray |
| Teams and Outlook desktop apps | Yes | Yes | Notifications only | No |
| Chrome extension | Yes | Yes | Yes | Yes |
| Tested | Real hardware and CI | Real hardware and CI | GNOME Shell 46 in CI for the extension; 47 to 50 not tested | Headless GNOME session in CI; KDE, XFCE and Sway not tested |

[Testing](docs/testing.md) says what has been checked on which system.

## Integrations

Checked against `core/catalog.js` by a test. Each one has its own page in Settings with a guide, and [Integrations](docs/integrations.md) has the steps.

**Chat and mail**

- Microsoft Teams: Unread chats and mentions, and incoming calls with the caller's name.
- Outlook: Unread mail in Outlook, and your Outlook calendar for meetings.
- Gmail: Unread mail in a Gmail tab. Through the Chrome extension.
- Slack: Unread messages in a Slack tab. Through the Chrome extension.
- Discord: Unread messages in a Discord tab. Through the Chrome extension.
- WhatsApp: Unread chats and incoming calls, from WhatsApp Web in Chrome or the WhatsApp app.
- Telegram: Unread chats in Telegram Web. Through the Chrome extension.
- Messages (macOS only): Unread iMessages and texts, from the Messages app.
- FaceTime (macOS only): Incoming FaceTime and iPhone calls with the caller's name, and missed calls.
- App badges: The unread badge of any other app, such as Signal or a mail app.

**Meetings**

- Calendar: A countdown to your next meeting, and a reminder five minutes before.

**Developer tools**

- GitHub: Pull requests with failing checks, reviews asked of you and failed Actions runs.
- GitLab: Merge requests that need your review, and ones with conflicts.
- Jenkins: Failed and running builds.
- Sentry: New and unresolved errors in your projects.
- Vercel: Failed and running deployments.
- Netlify: Failed and running deploys.
- PagerDuty: Open incidents assigned to you.

**AI agents and terminal**

- Claude Code: Whether each session is working, waiting for you or done.
- Codex: Whether each Codex session in the terminal or an editor is working, waiting for you or done.
- ChatGPT app: Codex sessions started in the ChatGPT desktop app, kept apart from Codex in the terminal. Connected with Codex.
- Gemini CLI: Whether each Gemini CLI session is working, waiting for you or done.
- Copilot CLI: Whether each GitHub Copilot CLI session is working, waiting for you or done.
- Cursor CLI: Whether each Cursor agent session is working or done. Cursor's hooks are less complete in the terminal.
- opencode: Whether each opencode session is working, waiting for you or done, through a small plugin.
- Grok: Whether each Grok Build session is working or done.
- Ollama: The models Ollama has loaded. The row shows only while Ollama is running.
- herdr TUI: If you use herdr in the terminal: the coding agents in its panes, on this computer and your other machines.
- herdr desktop: If you use herdr's desktop app: the coding agents in its spaces, on this computer and your other machines.
- Orca: If you use Orca: the coding agents in its worktrees, while Orca is open.
- agent-deck (macOS, Linux): If you use agent-deck: the coding agents in its sessions.
- cmux (macOS): If you use cmux: the coding agents its hooks report, and which need you.
- Rex (macOS, Windows): If you use Rex: the coding agents that report their status in its terminals.
- Jobs: Commands you start on purpose with `noti run`, and anything a script reports with the noti command, then whether they passed.

**Tasks and projects**

- TickTick: Tasks due today, and overdue ones.
- Todoist: Tasks due today, and overdue ones.
- Microsoft To Do: Tasks due today, and overdue ones.
- Apple Reminders (macOS only): Reminders due today, and overdue ones.
- Asana: Tasks assigned to you that are due.
- Linear: Issues assigned to you.
- Jira: Issues assigned to you.
- Notion: Tasks from a Notion database that are due.

**This computer**

- System: Low battery, a nearly full disk and a dropped VPN.

**Everyday**

- Weather: The temperature and today's forecast where you are, at the top of the widget.
- Media: See what is playing and control it from the widget.

## Privacy

Noti runs on your computer and talks directly to the services you set up. The only other call it makes is to Open-Meteo for weather, which receives the name of the place you type to find it and then its coordinates. The desktop app also checks GitHub for new releases of itself, which needs a GitHub token set in Settings. The Chrome extension sends what it reads, such as unread counts, meeting titles and times and a caller's name, only to Noti on `127.0.0.1`, and nothing to any server. Credentials are kept in a file only you can read, and are never exported unless you choose to include them in an encrypted backup. Read the [privacy policy](https://ciaranm949.github.io/noti/privacy.html) and [Security](SECURITY.md).

## Documentation

- [Using Noti](docs/usage.md): shortcuts, layouts, auto hide, alerts and updates
- [Integrations](docs/integrations.md): every service, with setup steps
- [Install](docs/install.md): one line commands, manual downloads and what the scripts do
- [Linux](docs/linux.md): which build to use, and what differs between them
- [How it works](docs/how-it-works.md): where each row gets its data
- [Testing](docs/testing.md): what has been tested on which system
- [Development](docs/development.md): building, testing and releasing
- [Security](SECURITY.md): reporting a problem, and what Noti protects

## Building from source

You need Node.js and, for the GNOME extension, Python 3.

```sh
make lint         # static checks and unit tests
make build        # dist/: the GNOME extension and Chrome extension zips
make install      # build and install the GNOME extension and Chrome extension for this user
make shell-test   # headless GNOME Shell test (needs GNOME Shell)
make media        # redraw the images in docs/media from sample data (needs ffmpeg and Pillow)

cd desktop
npm ci
npm test                                  # unit tests
npm start                                 # run the Windows, macOS or Linux app
npx electron . --self-test=self-test      # checks against sample data, with screenshots
npm run dist                              # an installer for this system, in desktop/dist
```

See [Development](docs/development.md) and [CONTRIBUTING.md](CONTRIBUTING.md). The images in this file come from `make media`, which runs the app on sample data and never captures your screen.

## Troubleshooting and uninstalling

- **Nothing appears after installing on GNOME:** log out and back in once, then check that `gnome-extensions info noti@ciaranm949.github.io` reports `ACTIVE`.
- **The Chrome extension does not show anything:** make sure Noti is running, then reload the extension in `chrome://extensions` and the tab.
- **A Teams or Outlook count looks wrong:** open DevTools on that tab and look for `[noti]` console lines, which say how each reading was made.
- **A service shows an error:** open its page in Settings and press **Test**.
- **Linux logs:** `journalctl --user -b -o cat | grep noti:`
- **The Agents row is missing:** it is only for agents running in the agent multiplexer you picked in Settings, Agents (or that Noti detected), such as herdr, Orca or cmux. With none, your agents have their own rows once they are connected (Settings, Agents).

To remove Noti, first run `noti disconnect APP` for each agent you connected (`claude`, `codex`, `gemini`, `copilot`, `cursor`, `opencode`, `grok`) to take out its hooks. Then:

- **Windows:** **Settings > Apps**. This also removes the `noti` command and start at login.
- **macOS:** delete Noti.app, and `/usr/local/bin/noti` if you installed the command.
- **GNOME extension:** `./install.sh --uninstall` removes the extension, the Chrome policy and Noti's data, and keeps `~/.config/noti/config.json` until you delete it.
- **Linux app:** `sudo apt remove noti` for the `.deb`, or delete the AppImage, `~/.config/autostart/noti.desktop`, `~/.local/share/applications/noti.desktop` and `~/.local/bin/noti`.

On every system, if an older Noti added a `# >>> noti shell hook >>>` block to your shell startup file, remove it, or run `noti setup no-shell` first.

## Licence

Noti is released under the [MIT licence](LICENSE). The desktop app includes Electron and Chromium, whose licences are shown in the app's `LICENSES.chromium.html`.
