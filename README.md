<p align="center"><img src="docs/logo/noti.svg" width="96" alt="Noti logo"></p>

<h1 align="center">Noti</h1>

<p align="center">A small floating widget that shows what needs you: Teams, Outlook, meetings, AI coding agents, builds, pull requests and tasks.<br>For Windows, macOS and GNOME on Linux.</p>

<p align="center">
  <img src="docs/screenshots/widget-standard.png" alt="Noti showing Teams, Outlook, a meeting and several agent, build and task rows">
  <img src="docs/screenshots/widget-call.png" alt="Noti showing an incoming Teams call">
</p>

Noti sits above your windows in a corner of the screen. Rows appear when they have something to show, and each can be turned off. Everything else is in a tray icon: the top bar, the Windows notification area or the Mac menu bar.

## Features

- **Teams and Outlook:** unread counts, missed calls, and incoming calls with the caller's name and a pulsing border. Works with the desktop apps or the web apps in Chrome.
- **Meetings:** the next meeting with a countdown, a reminder and a Join button.
- **Coding agents:** Claude Code, Codex, the ChatGPT app, Gemini CLI, Copilot CLI, Cursor, opencode and Grok each get a row showing whether each session is running, waiting for you or done, with no extra tool needed. Ollama shows the models it has loaded. If you use herdr, an Agents row lists its agents too.
- **Developer services:** GitHub pull requests, checks and failed Actions runs, Jenkins, GitLab, Sentry, Jira, Linear, PagerDuty, Vercel and Netlify.
- **Tasks:** TickTick, Todoist, Asana, Notion, Microsoft To Do and Apple Reminders.
- **Mail and chat:** Gmail, Slack, Discord, WhatsApp Web and Telegram Web, plus badges from other desktop apps.
- **Weather:** the temperature and today's forecast for a place you choose, at the top of the widget.
- **Your own jobs:** the `noti` command reports any script or long running terminal command.
- **Calm by design:** four layouts, 16 themes, auto hide with an edge glow, click through mode, do not disturb, quiet hours and snooze.
- **Sets itself up:** Noti connects the coding agents it finds, the terminal hook and GitHub sign in for you on first run, then shows what it did, what is left for you, and a short tour you can skip.
- **One widget everywhere:** the same rows, lists and settings on Windows, macOS and Linux.

## Install

Choose the build for your system. On Linux the choice depends on your desktop, because GNOME does not let an ordinary app stay above other windows or hide at a screen edge.

| System | Use | Download |
|---|---|---|
| Windows 10 or 11 | The Windows app | `Noti-VERSION-win-x64.exe` |
| macOS 12 or later | The Mac app | `Noti-VERSION-mac-arm64.dmg` (Apple silicon) or `mac-x64.dmg` (Intel) |
| Linux with **GNOME** (Ubuntu, Fedora Workstation, Debian, Arch with GNOME) | The **GNOME extension** | `noti@ciaranm949.github.io.shell-extension.zip` |
| Linux with **KDE Plasma, XFCE, Cinnamon, MATE, LXQt, i3 or another desktop** | The **Linux app** | `Noti-VERSION-linux-x86_64.AppImage`, `Noti-VERSION-linux-amd64.deb`, or the `arm64` versions |

All downloads are on the [releases page](https://github.com/ciaranm949/noti/releases). More detail for Linux is in [Linux](docs/linux.md).

### Windows

Run the installer. It installs for your user, starts Noti and starts it at login. The app is not signed yet, so Windows SmartScreen may warn: choose **More info**, then **Run anyway**. If PowerShell scripts are turned off, as they are by default in Windows PowerShell, the welcome window offers to allow them for your user so the terminal hook can run.

### macOS

Open the `.dmg` and drag **Noti** to Applications. The app is not notarised yet, so macOS stops it the first time. Open it once, then go to System Settings › Privacy & Security, scroll down and click **Open Anyway** beside Noti. On macOS 14 and earlier you can instead right click Noti and choose **Open**.

To show Teams and Outlook counts, Noti reads their badges from the Dock, which needs Accessibility. The welcome window has an **Allow** button that opens the right settings page: turn Noti on there. macOS asks separately the first time Noti reads Reminders.

### Linux with GNOME: the extension

```sh
gnome-extensions install --force noti@ciaranm949.github.io.shell-extension.zip
```

Log out and back in once. Later updates install from the tray menu without a logout. GNOME Shell 46 (Ubuntu 24.04) is tested. GNOME 47 and 48 are listed as supported but have not been tested yet. Needs `python3`, `openssl` and `curl`, which GNOME distributions include.

To build from source instead, run `./install.sh` in a clone of this repository. It also offers to install herdr and Noti for Chrome, and `./install.sh --uninstall` removes everything.

### Linux with any other desktop: the app

- **Debian, Ubuntu and derivatives:** `sudo apt install ./Noti-VERSION-linux-amd64.deb`
- **Any other distribution:** make the AppImage executable and run it: `chmod +x Noti-*.AppImage && ./Noti-*.AppImage`. Fedora, openSUSE and Arch users can use this directly. On first run Noti adds itself to your app menu, so keep the AppImage where it is, or run it once more after moving it.

The app needs a system tray (KDE, XFCE, Cinnamon, MATE and most others have one) and an X11 session or XWayland, which Wayland desktops provide. It shows the widget above your windows, starts at login if you choose, and updates itself when installed as an AppImage. If you run it on GNOME it tells you to use the extension instead. On Ubuntu 24.04 and later an AppImage needs `--no-sandbox` because of an AppArmor restriction; use the `.deb` there to avoid that.

## Getting started

1. Start Noti. It sets up what needs no decision from you and tells you what it did: Coding agent hooks, a terminal hook, the `noti` command and GitHub sign in through the GitHub CLI if you use it.
2. Open **Settings** from the tray icon. **Setup** lists every step with a button for anything left, and each service has its own page with a guide, masked fields and a **Test** button.
3. For Teams, Outlook and other mail and chat tabs in Chrome, open the Chrome extension's page in Settings, under **Integrations**. Without it Noti still reads the Teams and Outlook desktop apps.

<p>
  <img src="docs/screenshots/prefs-setup.png" width="48%" alt="The Setup page of Settings">
  <img src="docs/screenshots/prefs-rows.png" width="48%" alt="The Rows page of Settings">
</p>

## Screenshots

| | |
|---|---|
| **Claude sessions.** Click the Claude or Codex row to see each session: waiting for permission, running or done. | <img src="docs/screenshots/widget-claude.png" alt="Claude sessions"> |
| **GitHub.** Your pull requests with their checks, and reviews asked of you. | <img src="docs/screenshots/widget-prs.png" alt="Pull requests"> |
| **Meetings.** The next meeting counts down and turns orange ten minutes before. | <img src="docs/screenshots/widget-meeting.png" alt="Meetings"> |
| **Teams list.** Which Teams sections have something new. Click one to open it. | <img src="docs/screenshots/widget-teams.png" alt="Teams list"> |
| **Agents.** If you use herdr: each workspace and its status, grouped by machine. | <img src="docs/screenshots/widget-agents.png" alt="Agent list"> |
| **Compact.** A row of icons, with the same lists and call alert. | <img src="docs/screenshots/widget-compact-agents.png" alt="Compact layout"> |
| **Strip and dot.** Even smaller layouts. | <img src="docs/screenshots/widget-strip.png" alt="Strip layout"> <img src="docs/screenshots/widget-dot.png" alt="Dot layout"> |
| **Click through.** A coloured border shows that clicks pass to the window underneath. | <img src="docs/screenshots/widget-click-through.png" alt="Click through mode"> |
| **Tray menu.** What you change often: do not disturb, snooze and updates, and, outside the System tray layout, show or hide and click through. Everything else is in Settings. | <img src="docs/screenshots/tray-shortcuts.png" alt="Tray menu"> |

![All 16 themes](docs/screenshots/themes.png)

## Documentation

- [Linux](docs/linux.md): which build to use, and what differs between them
- [Using Noti](docs/usage.md): shortcuts, layouts, auto hide, alerts and updates
- [Integrations](docs/integrations.md): every service, with setup steps
- [How it works](docs/how-it-works.md): where each row gets its data
- [Development](docs/development.md): building, testing and releasing
- [Testing](docs/testing.md): what has been tested on which system
- [Security](SECURITY.md): reporting a problem, and what Noti protects

## Privacy

Noti runs on your computer and talks to the services you set up, directly. The Chrome extension sends what it reads only to Noti on `127.0.0.1`. Credentials are kept in a file only you can read, and are never exported. See the [privacy policy](docs/webstore/privacy.md).

## Troubleshooting

- **Nothing appears after installing on Linux:** log out and back in once, then check that `gnome-extensions info noti@ciaranm949.github.io` reports `ACTIVE`.
- **Chrome extension does not install:** make sure Noti is running and restart Chrome. `chrome://policy` should list `ExtensionInstallForcelist`.
- **A Teams or Outlook count looks wrong:** open DevTools on that tab and look for `[noti]` console lines, which say how each reading was made.
- **A service shows an error:** open its page in Settings and press **Test**.
- **Linux logs:** `journalctl --user -b -o cat | grep noti:`
- **The Agents row is missing:** it is only for agents running in herdr, an optional tool. Without herdr your agents have their own rows once they are connected (Settings, Agents). If you do use herdr, make sure it is running (`herdr status`).

To remove Noti, first run `noti disconnect APP` for each agent you connected (`claude`, `codex`, `gemini`, `copilot`, `cursor`, `opencode`, `grok`) to take out its hooks. Then:

- **Windows:** **Settings > Apps**. This also removes the `noti` command and start at login. The terminal hook block in your PowerShell profile stays and does nothing without `noti`.
- **macOS:** delete Noti.app, and `/usr/local/bin/noti` if you installed the command.
- **GNOME extension:** `./install.sh --uninstall` removes the extension, the Chrome policy and Noti's data, and keeps `~/.config/noti/config.json` (your saved credentials) until you delete it.
- **Linux app:** `sudo apt remove noti` for the `.deb`, or delete the AppImage. Also delete `~/.config/autostart/noti.desktop`, `~/.local/share/applications/noti.desktop` and `~/.local/bin/noti`.

On every system, remove the `# >>> noti shell hook >>>` block from your shell startup file if you no longer want it, or run `noti setup no-shell` first.

## Contributing and licence

See [CONTRIBUTING.md](CONTRIBUTING.md). Noti is released under the [MIT licence](LICENSE). The desktop app includes Electron and Chromium, whose licences are shown in the app's `LICENSES.chromium.html`.
