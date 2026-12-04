# Ash Notify Widget

A small floating widget for GNOME on Linux that shows, at a glance:

- **Teams**: unread chats and activity
- **Outlook**: unread mail in the inbox
- **Agents**: [herdr](https://herdr.dev) coding agents that are running, waiting for input or done

It sits in a corner of the screen above your windows. It can be dragged anywhere, switched to click through mode so it never gets in the way, or hidden. Everything else lives in a tray icon in the top bar.

<p>
  <img src="docs/screenshots/widget-big.png" alt="Widget showing Teams, Outlook and Agents rows with unread counts">
  <img src="docs/screenshots/widget-agents.png" alt="Agents row expanded to list each herdr workspace and its status">
</p>

## Screenshots

| | |
|---|---|
| **Agent list.** Click the Agents row to see each herdr workspace and its status. The blue chip counts running agents, the red badge counts agents waiting for you or done. | <img src="docs/screenshots/widget-agents.png" alt="Agent list"> |
| **Small mode.** A compact strip, with the same agent list. | <img src="docs/screenshots/widget-small-agents.png" alt="Small mode with agent list"> |
| **No tab open.** Outlook is struck through because no Outlook tab is open in Chrome. | <img src="docs/screenshots/widget-tab-closed.png" alt="Outlook row struck through"> |
| **Click through mode.** A blue border shows that clicks pass through to the window underneath. | <img src="docs/screenshots/widget-click-through.png" alt="Widget with blue click through border"> |
| **Tray menu.** All options live here, so the widget stays uncluttered. | <img src="docs/screenshots/tray-menu.png" alt="Tray menu"> |

### Themes

![All 16 themes](docs/screenshots/themes.png)

## Features

- Event driven: herdr agent changes arrive over herdr's event socket, and Teams and Outlook counts are pushed by a companion Chrome extension as the pages change.
- Strikes through Teams or Outlook when no tab for it is open.
- Agent list: click the Agents row to see every agent with its herdr workspace name and status (running, waiting, done, idle), grouped by machine when you have saved herdr remote machines. Click one to focus it in herdr.
- Click through mode: clicks pass to the window underneath, and the widget fades out while the pointer is over it. A coloured border marks the mode.
- Big or Small layout, 16 colour themes, and badge text that always contrasts with its badge.
- Drag to move. Dropping near a corner snaps it there.
- A pulse when a count goes up.
- Tray menu: show or hide, click through, size, theme, which rows to show, move to a corner, and setup for herdr and the Chrome extension.
- Updates itself from GitHub releases, and new versions start running without logging out.

## Requirements

- GNOME Shell 46 (Ubuntu 24.04), Wayland or X11
- Google Chrome or Chromium, for the Teams and Outlook counts
- [herdr](https://herdr.dev), for the Agents row (the installer offers to install it)

## Install

```sh
git clone https://github.com/ciaranm949/ash-notify-widget.git
cd ash-notify-widget
./install.sh
```

The installer builds the extension, installs and enables it, and offers to install herdr if it is missing. On Wayland, log out and back in once to start it. After that, running `./install.sh` again reloads the widget in place.

Options:

| Command | What it does |
|---|---|
| `./install.sh` | Install or update, asking before installing herdr |
| `./install.sh --yes` | Install without questions, installing herdr if missing |
| `./install.sh --uninstall` | Remove the GNOME Shell extension |

You can also install a release build: download `ash-notify-widget@ash.shell-extension.zip` from the [releases page](https://github.com/ciaranm949/ash-notify-widget/releases) and run `gnome-extensions install --force` on it.

### Chrome extension

Teams and Outlook run in the browser, so the widget needs a small Chrome extension, Ash Notify Bridge, to read their unread counts. Chrome only accepts unlisted extensions loaded by hand:

1. Click the tray icon and choose **Set up Chrome extension…**. This opens `chrome://extensions` and copies the extension folder path.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked**, press Ctrl+L, paste the path and confirm.

The tray menu shows whether the extension is connected. Without it, the widget falls back to browser window titles and desktop notifications, which only see the active tab.

## Updates

The widget checks the latest GitHub release every 6 hours, and the tray menu shows the installed version with **Check for updates**. When a newer release exists you get a notification, and the menu offers **Install update**, which downloads the release, installs it and reloads the widget. No logout is needed.

Because the repository is private, update checks go through the GitHub CLI using your login. Run `gh auth login` once if the menu says update checks need the GitHub CLI.

The Chrome extension updates too: it ships inside the widget, and reloads itself when it sees the widget's version has changed. This works when Chrome loaded it from the folder that **Set up Chrome extension…** gives you. If it was loaded from somewhere else, the tray menu says it is outdated.

### Why the first install needs a logout

GNOME Shell on Wayland loads each extension's `extension.js` once per login and keeps it cached. So `extension.js` here is a small loader that rarely changes, and the widget itself lives in `widget.js`. The loader imports a copy of `widget.js` named after its content hash. A new version gets a new name, so reloading the extension runs the new code. A logout is only needed for the first install, or for the rare release that changes the loader itself.

## Usage

| Action | How |
|---|---|
| Show or hide the widget | `Super+Shift+H`, or the tray menu |
| Toggle click through | `Super+Shift+N`, right click the widget, or the tray menu |
| Open Teams or Outlook | Click its row |
| Show agents | Click the Agents row, then click an agent to focus it |
| Move | Drag the widget; drop near a corner to snap |

In click through mode the widget ignores the mouse, so use the shortcut or the tray menu to leave it.

## How it works

| Row | Source |
|---|---|
| Teams, Outlook | Ash Notify Bridge reads the unread badges in the Teams app bar and the Outlook inbox, and reports which tabs are open. It posts to the widget on `127.0.0.1:47821`. Nothing leaves your machine. |
| Agents | `herdr agent list` and `herdr workspace list`, refreshed when herdr reports an event. Machines saved with `herdr machine add` are checked every 10 seconds through `herdr --machine`, and one that does not answer within 8 seconds shows as offline. Disabled machines are skipped. Waiting and done agents count as needing attention. |

Microsoft changes the Teams and Outlook pages often. If a count looks wrong, open DevTools on that tab and look for `[ash-notify]` lines in the console, which say how the count was read.

## Configuration

Everything is in the tray menu. The settings live under `/org/gnome/shell/extensions/ash-notify-widget/` and can also be changed with `dconf-editor`, including the keyboard shortcuts and the edge margin.

## Troubleshooting

- **Nothing appears after installing:** on Wayland, log out and back in once. Check `gnome-extensions info ash-notify-widget@ash` reports `ACTIVE`.
- **Update check failed:** run `gh auth status`, and `gh auth login` if needed.
- **Errors:** `journalctl --user -b -o cat | grep ash-notify`
- **Agents row is empty:** make sure herdr is running (`herdr status`).
- **Chrome extension not connected:** reload it at `chrome://extensions` and refresh the Teams and Outlook tabs.

## Development

```
extension/          GNOME Shell extension: extension.js (stable loader), widget.js (the widget),
                    styles, icons and settings schema
chrome-extension/   Ash Notify Bridge Chrome extension
scripts/build.sh    builds dist/*.zip
scripts/lint.sh     syntax, JSON, schema and shell checks
tools/screenshots/  headless GNOME Shell test that clicks the widget and renders the README screenshots
install.sh          user installer
```

```sh
make lint     # static checks
make build    # dist/ash-notify-widget@ash.shell-extension.zip and dist/ash-notify-bridge-chrome.zip
make install  # build and install for the current user
make shell-test  # headless GNOME Shell: test a real click and a live reload, refresh docs/screenshots
```

`make shell-test` uses a throwaway home folder, settings store and session bus with sample data, so it never touches your desktop or shows your real workspaces. CI runs it on every push.

`make install` reloads the running widget, so changes to `widget.js` show up straight away. Changes to `extension.js` need a logout.

## Releasing

1. Bump `version-name` in `extension/metadata.json`, `version` in `chrome-extension/manifest.json` (they must match) and the integer `version` in `extension/metadata.json`.
2. Commit, then tag and push, for example `git tag v1.0.1 && git push origin v1.0.1`.

The Release workflow checks the tag matches the version, runs the checks, builds both zips and publishes a GitHub release with them.
