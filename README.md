<p align="center"><img src="docs/logo/noti.svg" width="96" alt="Noti logo"></p>

<h1 align="center">Noti</h1>

Noti is a small floating widget for Windows, macOS and GNOME on Linux that keeps you up to date at a glance:

- **Teams**: activity, unread chats, missed calls and incoming calls
- **Outlook**: unread mail in the inbox
- **Meetings**: your next meeting with a countdown, a reminder and a join button
- **Claude** and **Codex**: whether they are working, waiting for you or done
- **Herdr**: [herdr](https://herdr.dev) agents on this computer and your remote machines, if you use herdr
- **Jobs**: anything a script reports with the `noti` command, such as a long build
- **GitHub**: failing checks on your pull requests, and reviews asked of you
- **Jenkins**: failed and running builds
- **Tasks**: TickTick tasks due today or overdue
- **Apps**: unread badges from other apps, such as Slack or Signal

Rows only appear once they have something to show, and each can be turned off.

It sits in a corner of the screen above your windows. Drag it anywhere, switch it to click through mode so it never gets in the way, or hide it. Everything else lives in a tray icon in the top bar, the Windows notification area or the Mac menu bar.

Teams and Outlook can be the desktop apps or the web apps in Chrome. On Linux, Noti is a GNOME Shell extension; on Windows and macOS it is an app.

<p>
  <img src="docs/screenshots/widget-big.png" alt="Noti showing Teams, Outlook, a meeting, Herdr, Claude, Codex and GitHub rows">
  <img src="docs/screenshots/widget-call.png" alt="Noti showing an incoming Teams call from Jordan Lee">
</p>

## Screenshots

| | |
|---|---|
| **Every row.** With every integration set up. | <img src="docs/screenshots/widget-all.png" alt="Every row"> |
| **Claude sessions.** Click the Claude or Codex row to see each session: waiting for permission, running, or done. Clicking a done session clears it. | <img src="docs/screenshots/widget-claude.png" alt="Claude sessions"> |
| **GitHub.** Your open pull requests with their checks, and pull requests waiting for your review. Click one to open it. | <img src="docs/screenshots/widget-prs.png" alt="Pull requests"> |
| **Meetings.** The next meeting counts down, turns orange ten minutes before, and you get a reminder with a Join button five minutes before. Click the row for the rest of today. | <img src="docs/screenshots/widget-meeting.png" alt="Meetings"> |
| **Incoming call.** The Teams row shows the caller and the widget border pulses green while a call rings. Click the row to jump to the call. | <img src="docs/screenshots/widget-call.png" alt="Incoming call"> |
| **Teams list.** Click the Teams row to see which Teams sections have something new, such as Activity, Chat, or Calls after a missed call. Click one to open it in Teams. | <img src="docs/screenshots/widget-teams.png" alt="Teams list"> |
| **Herdr list.** Click the Herdr row to see each herdr workspace and its status, grouped by machine. The blue chip counts running agents, the red badge counts agents waiting for you or done. | <img src="docs/screenshots/widget-agents.png" alt="Herdr list"> |
| **Small mode.** A compact strip, with the same agent list and call alert. | <img src="docs/screenshots/widget-small-agents.png" alt="Small mode with agent list"> |
| **No tab open.** Outlook is struck through because no Outlook tab is open in Chrome. | <img src="docs/screenshots/widget-tab-closed.png" alt="Outlook row struck through"> |
| **Click through mode.** A solid widget with a coloured border shows that clicks pass through to the window underneath. | <img src="docs/screenshots/widget-click-through.png" alt="Widget with blue click through border"> |
| **Tray icon.** The Noti logo in the top bar, with the total unread count beside it. | <img src="docs/screenshots/tray-icon.png" alt="Tray icon"> |
| **Tray menu.** All options live here, so the widget stays uncluttered. Open **Keyboard shortcuts** to see and change every shortcut. | <img src="docs/screenshots/tray-shortcuts.png" alt="Tray menu with keyboard shortcuts"> |

### Themes

![All 16 themes](docs/screenshots/themes.png)

## Features

- Incoming Teams calls: the caller's name, a phone icon and a pulsing green border while the call rings, even when the widget is hidden. Click the row to switch to the ringing Teams tab.
- Teams list: every Teams app bar section with a number or a dot, such as a missed call, and a click opens that section in Chrome.
- Event driven: herdr agent changes arrive over herdr's event socket, and Teams and Outlook changes are pushed by the companion Chrome extension, Noti for Chrome, as the pages change.
- Strikes through Teams or Outlook when no tab for it is open.
- Herdr list with each agent's herdr workspace and status, grouped by machine when you have saved herdr remote machines. Click one to focus it in herdr.
- Click through mode: clicks pass to the window underneath. The widget stays solid with a border, and can optionally fade out while the pointer is over it.
- Four layouts (Standard, Compact, Strip and Dot), 16 colour themes, and badge text that always contrasts with its badge.
- Do not disturb, quiet hours, snooze, per row alert rules, your own row order, auto hide with an edge glow, a quick list and a daily summary.
- Drag to move. Dropping near a corner snaps it there.
- Installs its Chrome extension for you, and keeps it updated.
- Updates itself from GitHub releases, and new versions start running without logging out.

## Requirements

- GNOME Shell 46 (Ubuntu 24.04), Wayland or X11
- Google Chrome or Chromium, for Teams and Outlook
- `python3`, `openssl` and `curl`, which Ubuntu includes
- Optional: [herdr](https://herdr.dev) for the Herdr row, a GitHub token for the GitHub row (entered in Settings)

## Install

```sh
git clone https://github.com/ciaranm949/noti.git
cd noti
./install.sh
```

The installer builds Noti, installs and enables it, offers to install herdr if it is missing, and offers to install Noti for Chrome. On Wayland, log out and back in once to start it. After that, running `./install.sh` again reloads Noti in place.

| Command | What it does |
|---|---|
| `./install.sh` | Install or update, asking before installing herdr or the Chrome extension |
| `./install.sh --yes` | Install without questions |
| `./install.sh --uninstall` | Remove Noti, its Chrome extension and its data |

You can also install a release build: download `noti@ciaranm949.github.io.shell-extension.zip` from the [releases page](https://github.com/ciaranm949/noti/releases) and run `gnome-extensions install --force` on it.

### Noti for Chrome

Teams and Outlook run in the browser, so Noti uses a small Chrome extension, Noti for Chrome, to read unread counts and incoming calls from their pages.

Choose **Install Chrome extension…** in the tray menu, or say yes when `install.sh` offers it. You are asked for your password once, and Chrome installs the extension within a minute. Restart Chrome if it does not appear.

How it works: Chrome only installs extensions from outside its store when a Chrome policy lists them. Noti signs a package of the extension with a key created on your computer, serves it from Noti itself on `127.0.0.1`, and adds a policy file under `/etc/opt/chrome/policies/managed/` that points Chrome at it, which is why it needs your password. Because of that policy, Chrome's menu says the browser is managed by your organisation. Removing Noti with `./install.sh --uninstall` removes the policy too.

The tray menu shows whether the extension is connected. Without it, Noti falls back to browser window titles and desktop notifications, which only see the active tab.

## Windows and macOS

Download the app from the [releases page](https://github.com/ciaranm949/noti/releases), or with the GitHub CLI:

```sh
# Windows (then run the installer)
gh release download --repo ciaranm949/noti --pattern 'Noti-*-win-x64.exe'
# macOS, Apple silicon (use mac-x64 on Intel)
gh release download --repo ciaranm949/noti --pattern 'Noti-*-mac-arm64.zip'
```

- **Windows 10 or 11:** run `Noti-VERSION-win-x64.exe`. It installs for your user only, starts Noti and starts it at login. Windows SmartScreen may warn about an unknown publisher, because the app is not signed: choose **More info**, then **Run anyway**.
- **macOS 12 or later:** unzip and move **Noti.app** to Applications. The app is not notarised, so the first time, right click it and choose **Open**. A download made with `gh` opens without that step.

Noti then sits in the notification area on Windows or the menu bar on macOS, with the same widget, rows, lists, themes and integrations as on Linux. Its shortcuts use Ctrl+Alt (Control+Option on a Mac): H shows or hides the widget, N toggles click through, T opens the Teams list and A the agent list. **Keyboard shortcuts** in the menu changes them.

**Teams and Outlook desktop apps.** Noti reads them without any setup on Windows:

- unread counts from the badges new Teams and new Outlook put on their taskbar icons
- incoming Teams calls from the call notification, with the caller's name
- unread mail in classic Outlook from the running Outlook itself
- badges of other apps for the Apps row

On macOS, Noti reads the badges on Teams, Outlook and other Dock icons, and incoming calls from the Teams call window. macOS asks once to let Noti use Accessibility and control System Events: allow both in System Settings, under Privacy & Security. **Integrations** in the menu shows **allow Accessibility** until you have.

**Teams and Outlook in Chrome.** Choose **Set up Chrome extension…** in the menu. Until Noti for Chrome is in the Chrome Web Store, Chrome loads it from a folder: turn on Developer mode at `chrome://extensions`, click **Load unpacked** and pick the folder Noti shows. Noti keeps that folder up to date, and the extension reloads itself when Noti updates.

**The noti command.** Choose **Install noti command…** in the menu. On Windows it adds the command to your user's Path, so open a new terminal afterwards; on macOS it asks for your password to link it into `/usr/local/bin`.

**Settings and data** live in `%APPDATA%\Noti` on Windows and `~/Library/Application Support/Noti` on macOS: `config.json` is the same integration settings file as on Linux.

**Updates** work as on Linux, through your GitHub token: **Install update** downloads the new version, replaces the app and restarts it.

**Uninstall.** On Windows, remove Noti in **Settings > Apps**; this also takes the noti command off your Path and stops Noti starting at login. On macOS, quit Noti and delete Noti.app, and delete `/usr/local/bin/noti` if you installed the command. To remove Claude Code and Codex hooks first, run `noti disconnect claude` and `noti disconnect codex`.

## Updates

Noti checks the latest GitHub release every 6 hours, and the tray menu shows the installed version with **Check for updates**. When a newer release exists you get a notification, and the menu offers **Install update**, which downloads the release, installs it and reloads Noti. No logout is needed.

Because the repository is private, update checks use the GitHub token from Settings, then GitHub, with the GitHub CLI as a fallback. The menu says so if no token is set.

Noti for Chrome updates with Noti: when it sees Noti's version change, it asks Chrome to fetch the new package from Noti straight away.

### Why the first install needs a logout

GNOME Shell on Wayland loads each extension's `extension.js` once per login and keeps it cached. So `extension.js` here is a small loader that rarely changes, and Noti itself lives in `widget.js`. The loader imports a copy of `widget.js` named after its content hash. A new version gets a new name, so reloading the extension runs the new code. A logout is only needed for the first install, or for the rare release that changes the loader itself.

## Usage

| Action | How |
|---|---|
| Show or hide the widget | `Super+Shift+H`, or the tray menu |
| Toggle click through | `Super+Shift+N`, right click the widget, or the tray menu |
| See what is new in Teams | `Super+Shift+T`, or click the Teams row, then click a section to open it |
| Open Outlook | Click its row |
| Answer a call | Click the Teams row while it rings to switch to the call in Chrome |
| Show Herdr | `Super+Shift+A`, or click the Herdr row, then click an agent to focus it |
| See everything waiting | `Super+Shift+Q` (`Control+Alt+Q` on Windows and Mac), then Enter to jump to the first, or Escape to close |
| Do not disturb | `Super+Shift+D` (`Control+Alt+D` on Windows and Mac), or the tray menu |
| Move | Drag the widget; drop near a corner to snap |

In click through mode the widget ignores the mouse and keeps a solid look with a border, so use the shortcut or the tray menu to leave it. The Teams and Herdr shortcuts still open their lists in click through mode, and show the widget if it is hidden. Press the same shortcut again to close the list. **Show for incoming calls** in the tray menu controls whether a hidden widget appears while a call rings.

## Integrations

Open **Settings…** in the tray menu. Each integration has a page with a short setup guide, masked fields for credentials and a **Test** button, so you never edit a file by hand. **Integrations** in the tray menu shows each one's state and opens the matching page. Claude Code, Codex and TickTick connect from there.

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

### Setup

Noti sets up what it can on its own, the first time it runs, wherever nothing needs a decision from you:

- connects Claude Code and Codex when they are installed (your own hooks are left alone, and a backup is kept),
- adds the terminal hook to your shell's startup file (zsh, bash, fish or PowerShell, where it reports commands that took over ten seconds when they finish) inside a marked block, and puts its own `noti` command on the path without a password,
- takes the GitHub token from the GitHub CLI when it is signed in (`gh auth login`), so you do not make one.

It tells you what it did. **Settings, Setup** lists each step with Undo, and a **Set up everything** button for anything you skipped. Steps that need a browser or a password, such as the Chrome extension, stay one click away there.

### System and Reminders

- **System** appears only when something needs a look: a low battery that is not charging, a nearly full disk, or a VPN that was connected and dropped (it fades after 15 minutes, so an intended disconnect does not nag). Nothing to set up; the thresholds are in Settings.
- **Reminders** (Mac only) shows Apple Reminders due today or overdue. macOS asks once to let Noti control Reminders; choose Allow.
- **GitHub Actions:** failed runs from the repositories you pushed to lately appear in the GitHub list, until a newer run of that workflow passes. Switch it off in the GitHub settings.

### Microsoft To Do

Tasks due today and overdue, from a personal or work Microsoft account. The Settings page walks you through registering a small app once (about two minutes, and free) and pasting its client ID. After that, **Sign in** shows a short code, opens Microsoft's page and copies the code for you; there is no password in Noti and no secret. On GNOME the same sign in is in the tray menu under Integrations.

Google Tasks is not included: Google only allows apps in testing to sign in for seven days at a time, and a published app needs Google's review. For Google Calendar use its secret iCal link, as before. Todoist, TickTick, Asana and Microsoft To Do cover tasks.

### Export and import

**Settings, Export and import** saves how the widget looks and which integrations are set up to a file, and loads it again, for example on a new computer. Tokens, client secrets and calendar links are never exported, and an import keeps the credentials already on that computer.

### Layouts, alerts and auto hide

- **Layout** replaces Size. Standard lists every row. Compact is a row of icons. Strip is a slim bar of icons and counts. Dot is one circle, coloured by the most urgent thing and showing the total; click it to open the rows, and click the bar at the top to fold it back. An old Small setting becomes Compact.
- **Auto hide** slides the widget to the nearest side edge, leaving a thin sliver, and brings it back when the pointer touches it. When something new arrives while it is tucked away, that edge glows softly, in red for urgent things.
- **Do not disturb** stops flashes, the edge glow and notifications, from the tray menu, the shortcut or a schedule such as 12:00 to 13:00. Rows still update. A call still shows on the Teams row.
- **Quiet hours** (for example 18:00 to 08:00) show new things on the widget but hold notifications back. On Windows and Mac they arrive silently. GNOME cannot silence a single notification, so they are not shown.
- **Snooze** a row from the tray menu for an hour or until 08:00 tomorrow. It disappears and stops alerting until then.
- **Alerts** for each row on the Rows page: everything new, only urgent things (a call, a blocked agent, a failed build, an overdue task) or nothing.
- **Row order:** drag rows on the Rows page on Windows and Mac, or use the arrows on GNOME.
- **Daily summary:** one notification a day, after the hour you choose, counting what came in.

Do not disturb does not follow TickTick focus sessions yet, because TickTick's open API does not expose the running timer.

### Appearance and rows

Settings also covers how the widget looks and where it sits:

- **Hide when empty** for each row separately, plus the tray's Rows menu.
- **Display:** pick the monitor, or drag the widget onto another one and it stays there.
- **Border colour** (normal and click through) and **opacity**.
- The open list's app is underlined, with a heading, so you can tell what it belongs to.
- Teams and Outlook prefer the desktop app when both it and the browser tab are open, and clicking a row brings the existing app or tab forward instead of opening a new one.

### Claude Code and Codex

Each gets one row: running while it works, waiting when it asks for permission, and done when it finishes, until you click the session in its list. Connecting adds hooks to `~/.claude/settings.json` or `~/.codex/hooks.json` that send each event to Noti with `curl`. Your other hooks are kept, the first change keeps a `.noti-backup` copy, and `noti disconnect claude` takes them out again. Codex asks you to approve new hooks the next time it starts. herdr is not needed for these rows.

### The noti command

The installer adds `noti` to `~/.local/bin`. Any script can add a row to the Jobs list:

```sh
noti run build -- make release            # running while make runs, then done or failed
noti set deploy --title "Deploy staging" --status working
noti set deploy --status done --url https://ci.example/deploy/42
noti list
noti clear deploy
```

A finished job notifies you and stays in the list until you click it, or for a day. Statuses are `working`, `waiting`, `done`, `failed` and `idle`. Scripts can also post the same JSON to `http://127.0.0.1:47821/jobs` with the header `X-Noti: 1`.

### Meetings

Noti for Chrome reads today's meetings from Outlook on the web while an Outlook tab is open, with nothing to set up. You can also add calendar links (ICS), for example from Outlook (Settings, Calendar, Shared calendars, Publish a calendar) or Google Calendar (Settings, Integrate calendar, Secret address in iCal format). Repeating meetings, time zones and cancellations are handled. Teams, Zoom, Google Meet and Webex links become the Join button.

### GitHub and Jenkins

The GitHub row uses a personal access token (scopes `repo` and `read:user`), created from the link in Settings, GitHub, and checked every 2 minutes. Toggle your own PRs, drafts and review requests there; turn drafts off to show only open PRs. For Jenkins, set the server URL, your user name and an API token (your Jenkins user page, Configure, API Token), and optionally the jobs to watch as `folder/job` paths. Without jobs, every top level job is watched. Jenkins is checked every minute.

### More services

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

### Mail and chat tabs

Noti for Chrome also reads the unread count from open Gmail, Slack, Discord, WhatsApp Web and Telegram Web tabs, with nothing to set up. The row appears while the tab is open, and clicking it brings the tab forward. The extension asks for access to those sites when it updates. The desktop apps of the same services show in the Apps row through their badges.

### Terminal commands

Add one line to your shell startup file and any command that runs longer than 10 seconds shows in the Jobs list, then turns done or failed:

```sh
eval "$(noti shell-hook zsh)"    # in ~/.zshrc; use bash in ~/.bashrc
noti shell-hook fish | source    # in ~/.config/fish/config.fish
```

Set `NOTI_SHELL_MIN` to change the 10 seconds, and `NOTI_SHELL_IGNORE` to list commands that are never reported (editors, `ssh` and `less` are skipped by default).

### TickTick

TickTick needs an app registration, once:

1. Go to [developer.ticktick.com](https://developer.ticktick.com), sign in and create an app.
2. Set its redirect URL to `http://127.0.0.1:47821/ticktick/callback`.
3. Enter its client ID and secret in Settings, TickTick.
4. Choose **Integrations**, **TickTick** in the tray menu and approve access in the browser.

Noti only asks to read tasks, and checks every 5 minutes.

### App badges

Apps that show a count on their dock icon, such as Slack, Discord, Signal or Telegram, publish it over the same system interface docks use. Noti lists every app with a count above zero. Add an app's `.desktop` name to `ignore` to leave it out.

## How it works

| Row | Source |
|---|---|
| Teams, Outlook | Noti for Chrome reads the number and dot badges on each Teams app bar section and the unread count of the Outlook inbox, watches Teams for the incoming call popup, and reports which tabs are open. It posts to Noti on `127.0.0.1:47821`, and keeps a socket open to it so clicks in the widget reach Chrome at once. Nothing leaves your computer. Without the extension, Teams desktop notifications that mention a call are used instead. |
| Herdr | `herdr agent list` and `herdr workspace list`, refreshed when herdr reports an event. Machines saved with `herdr machine add` are checked every 10 seconds through `herdr --machine`, and one that does not answer within 8 seconds shows as offline. Disabled machines are skipped. Waiting and done agents count as needing attention. |

Microsoft changes the Teams and Outlook pages often. If a count or a call looks wrong, open DevTools on that tab and look for `[noti]` lines in the console, which say how each reading was made. For Teams they also list the app bar buttons found, with the sections that have a badge. Turn on the Verbose level to see them.

## Configuration

Everything is in the tray menu. To change a shortcut, open **Keyboard shortcuts**, click the shortcut and press the new keys. Esc cancels and Backspace turns the shortcut off. The settings live under `/org/gnome/shell/extensions/noti/` and can also be changed with `dconf-editor`, including the edge margin.

## Troubleshooting

- **Nothing appears after installing:** on Wayland, log out and back in once. Check `gnome-extensions info noti@ciaranm949.github.io` reports `ACTIVE`.
- **Chrome extension does not install:** make sure Noti is running, then restart Chrome. `chrome://policy` should list `ExtensionInstallForcelist`, and `chrome://extensions` should show Noti for Chrome.
- **Update check failed:** check the GitHub token in Settings, GitHub, and press Test.
- **Errors:** `journalctl --user -b -o cat | grep noti:`
- **Herdr row is empty:** make sure herdr is running (`herdr status`).

## Development

```
gnome-extension/    GNOME Shell extension: extension.js (stable loader), widget.js (Noti itself),
                    styles, icons, settings schema, Chrome packer and policy helper,
                    noti-cli.py (the noti command)
core/               logic shared by the GNOME extension and the Windows and Mac app: rows,
                    sessions, jobs, GitHub, Jenkins, TickTick, calendars, themes and hooks,
                    with unit tests (node --test core/test/*.test.js).
                    The GNOME build inlines it into widget.js.
desktop/            the Windows and Mac app (Electron): main.js (window, tray, shortcuts),
                    lib/model.js (rows and lists), lib/server.js, lib/desktop/ (Teams and
                    Outlook desktop readers), renderer/, cli.js (the noti command)
chrome-extension/   Noti for Chrome
docs/logo/          the logo; scripts/render-icons.py renders the Chrome extension and app icons
docs/webstore/      Chrome Web Store listing text, privacy policy and images
scripts/build.sh    builds dist/*.zip
scripts/lint.sh     syntax, JSON, schema and shell checks
tools/shell-test/   headless GNOME Shell test that clicks the widget, rings a call, reloads it,
                    and renders the README screenshots
install.sh          user installer
```

```sh
make lint        # static checks
make build       # dist/noti@ciaranm949.github.io.shell-extension.zip and dist/noti-chrome-extension.zip
make install     # build and install for the current user
make shell-test  # headless GNOME Shell tests, and refresh docs/screenshots
```

`make shell-test` uses a throwaway home folder, settings store and session bus with sample data, so it never touches your desktop or shows your real workspaces. CI runs it on every push.

`make install` reloads the running widget, so changes to `widget.js` show up straight away. Changes to `extension.js` need a logout.

The desktop app:

```sh
cd desktop
npm ci
npm test                                   # reader unit tests
npm start                                  # run it (Windows or macOS)
npx electron . --self-test=self-test       # checks and screenshots, with sample data
scripts/linux-self-test.sh self-test       # the same on Linux, inside a headless GNOME Shell
npm run dist                               # installer for this system, in desktop/dist
```

The self-test uses a throwaway data folder and port, so it does not disturb a running Noti. The **Desktop app** workflow runs it and builds the installers on Windows and macOS for every change to `desktop/` or `core/`.

## Releasing

1. Bump `version-name` in `gnome-extension/metadata.json`, `version` in `chrome-extension/manifest.json` and `version` in `desktop/package.json` (they must match), and the integer `version` in `gnome-extension/metadata.json`. Run `npm install --package-lock-only` in `desktop/` to update its lock file.
2. Commit, then tag and push, for example `git tag v2.0.1 && git push origin v2.0.1`.

The Release workflow checks the tag matches the version, runs the checks, builds the GNOME and Chrome zips and the Windows and Mac apps, and publishes a GitHub release with all of them.
