<p align="center"><img src="docs/logo/noti.svg" width="96" alt="Noti logo"></p>

<h1 align="center">Noti</h1>

Noti is a small floating widget for GNOME on Linux that keeps you up to date at a glance:

- **Teams**: activity, unread chats, missed calls and incoming calls
- **Outlook**: unread mail in the inbox
- **Agents**: [herdr](https://herdr.dev) coding agents that are running, waiting for input or done, on this computer and on your saved remote machines

It sits in a corner of the screen above your windows. Drag it anywhere, switch it to click through mode so it never gets in the way, or hide it. Everything else lives in a tray icon in the top bar.

<p>
  <img src="docs/screenshots/widget-big.png" alt="Noti showing Teams, Outlook and Agents rows with unread counts">
  <img src="docs/screenshots/widget-call.png" alt="Noti showing an incoming Teams call from Jordan Lee">
</p>

## Screenshots

| | |
|---|---|
| **Incoming call.** The Teams row shows the caller and the widget border pulses green while a call rings. Click the row to jump to the call. | <img src="docs/screenshots/widget-call.png" alt="Incoming call"> |
| **Teams list.** Click the Teams row to see which Teams sections have something new, such as Activity, Chat, or Calls after a missed call. Click one to open it in Teams. | <img src="docs/screenshots/widget-teams.png" alt="Teams list"> |
| **Agent list.** Click the Agents row to see each herdr workspace and its status, grouped by machine. The blue chip counts running agents, the red badge counts agents waiting for you or done. | <img src="docs/screenshots/widget-agents.png" alt="Agent list"> |
| **Small mode.** A compact strip, with the same agent list and call alert. | <img src="docs/screenshots/widget-small-agents.png" alt="Small mode with agent list"> |
| **No tab open.** Outlook is struck through because no Outlook tab is open in Chrome. | <img src="docs/screenshots/widget-tab-closed.png" alt="Outlook row struck through"> |
| **Click through mode.** A blue border shows that clicks pass through to the window underneath. | <img src="docs/screenshots/widget-click-through.png" alt="Widget with blue click through border"> |
| **Tray icon.** The Noti logo in the top bar, with the total unread count beside it. | <img src="docs/screenshots/tray-icon.png" alt="Tray icon"> |
| **Tray menu.** All options live here, so the widget stays uncluttered. Open **Keyboard shortcuts** to see and change every shortcut. | <img src="docs/screenshots/tray-shortcuts.png" alt="Tray menu with keyboard shortcuts"> |

### Themes

![All 16 themes](docs/screenshots/themes.png)

## Features

- Incoming Teams calls: the caller's name, a phone icon and a pulsing green border while the call rings, even when the widget is hidden. Click the row to switch to the ringing Teams tab.
- Teams list: every Teams app bar section with a number or a dot, such as a missed call, and a click opens that section in Chrome.
- Event driven: herdr agent changes arrive over herdr's event socket, and Teams and Outlook changes are pushed by the companion Chrome extension, Noti for Chrome, as the pages change.
- Strikes through Teams or Outlook when no tab for it is open.
- Agent list with each agent's herdr workspace and status, grouped by machine when you have saved herdr remote machines. Click one to focus it in herdr.
- Click through mode: clicks pass to the window underneath, and the widget fades out while the pointer is over it.
- Big or Small layout, 16 colour themes, and badge text that always contrasts with its badge.
- Drag to move. Dropping near a corner snaps it there.
- Installs its Chrome extension for you, and keeps it updated.
- Updates itself from GitHub releases, and new versions start running without logging out.

## Requirements

- GNOME Shell 46 (Ubuntu 24.04), Wayland or X11
- Google Chrome or Chromium, for Teams and Outlook
- [herdr](https://herdr.dev), for the Agents row (the installer offers to install it)
- `python3` and `openssl`, which Ubuntu includes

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

### Moving from Ash Notify Widget

Noti was called Ash Notify Widget before version 2.0.0. Running `./install.sh` replaces it and keeps your settings, then asks you to log out once, because the extension's ID changed. If you loaded the old Ash Notify Bridge extension by hand, remove it at `chrome://extensions` and install Noti for Chrome from the tray menu instead.

## Updates

Noti checks the latest GitHub release every 6 hours, and the tray menu shows the installed version with **Check for updates**. When a newer release exists you get a notification, and the menu offers **Install update**, which downloads the release, installs it and reloads Noti. No logout is needed.

Because the repository is private, update checks go through the GitHub CLI using your login. Run `gh auth login` once if the menu says update checks need the GitHub CLI.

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
| Show agents | `Super+Shift+A`, or click the Agents row, then click an agent to focus it |
| Move | Drag the widget; drop near a corner to snap |

In click through mode the widget ignores the mouse, so use the shortcut or the tray menu to leave it. The Teams and Agents shortcuts still open their lists in click through mode, and show the widget if it is hidden. Press the same shortcut again to close the list. **Show for incoming calls** in the tray menu controls whether a hidden widget appears while a call rings.

## How it works

| Row | Source |
|---|---|
| Teams, Outlook | Noti for Chrome reads the number and dot badges on each Teams app bar section and the unread count of the Outlook inbox, watches Teams for the incoming call popup, and reports which tabs are open. It posts to Noti on `127.0.0.1:47821`, and keeps a socket open to it so clicks in the widget reach Chrome at once. Nothing leaves your computer. Without the extension, Teams desktop notifications that mention a call are used instead. |
| Agents | `herdr agent list` and `herdr workspace list`, refreshed when herdr reports an event. Machines saved with `herdr machine add` are checked every 10 seconds through `herdr --machine`, and one that does not answer within 8 seconds shows as offline. Disabled machines are skipped. Waiting and done agents count as needing attention. |

Microsoft changes the Teams and Outlook pages often. If a count or a call looks wrong, open DevTools on that tab and look for `[noti]` lines in the console, which say how each reading was made. For Teams they also list the app bar buttons found, with the sections that have a badge. Turn on the Verbose level to see them.

## Configuration

Everything is in the tray menu. To change a shortcut, open **Keyboard shortcuts**, click the shortcut and press the new keys. Esc cancels and Backspace turns the shortcut off. The settings live under `/org/gnome/shell/extensions/noti/` and can also be changed with `dconf-editor`, including the edge margin.

## Troubleshooting

- **Nothing appears after installing:** on Wayland, log out and back in once. Check `gnome-extensions info noti@ciaranm949.github.io` reports `ACTIVE`.
- **Chrome extension does not install:** make sure Noti is running, then restart Chrome. `chrome://policy` should list `ExtensionInstallForcelist`, and `chrome://extensions` should show Noti for Chrome.
- **Update check failed:** run `gh auth status`, and `gh auth login` if needed.
- **Errors:** `journalctl --user -b -o cat | grep noti:`
- **Agents row is empty:** make sure herdr is running (`herdr status`).

## Development

```
gnome-extension/    GNOME Shell extension: extension.js (stable loader), widget.js (Noti itself),
                    styles, icons, settings schema, Chrome packer and policy helper
chrome-extension/   Noti for Chrome
docs/logo/          the logo; scripts/render-icons.py renders the Chrome extension icons from it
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

## Releasing

1. Bump `version-name` in `gnome-extension/metadata.json`, `version` in `chrome-extension/manifest.json` (they must match) and the integer `version` in `gnome-extension/metadata.json`.
2. Commit, then tag and push, for example `git tag v2.0.1 && git push origin v2.0.1`.

The Release workflow checks the tag matches the version, runs the checks, builds both zips and publishes a GitHub release with them.
