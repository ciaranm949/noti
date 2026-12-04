# Ash Notify Widget

A small floating widget for GNOME on Linux that shows, at a glance:

- **Teams**: unread chats and activity
- **Outlook**: unread mail in the inbox
- **Agents**: [herdr](https://herdr.dev) coding agents that are running, waiting for input or done

It sits in a corner of the screen above your windows. It can be dragged anywhere, switched to click through mode so it never gets in the way, or hidden. Everything else lives in a tray icon in the top bar.

## Features

- Event driven: herdr agent changes arrive over herdr's event socket, and Teams and Outlook counts are pushed by a companion Chrome extension as the pages change.
- Strikes through Teams or Outlook when no tab for it is open.
- Agent list: click the Agents row to see every agent with its herdr workspace name and status (running, waiting, done, idle). Click one to focus it in herdr.
- Click through mode: clicks pass to the window underneath, and the widget fades out while the pointer is over it. A coloured border marks the mode.
- Big or Small layout, 16 colour themes, and badge text that always contrasts with its badge.
- Drag to move. Dropping near a corner snaps it there.
- A pulse when a count goes up.
- Tray menu: show or hide, click through, size, theme, which rows to show, move to a corner, and setup for herdr and the Chrome extension.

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

The installer builds the extension, installs and enables it, and offers to install herdr if it is missing. On Wayland, log out and back in to start it. Run `./install.sh` again to update.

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
| Agents | `herdr agent list` and `herdr workspace list`, refreshed when herdr reports an event. Waiting and done agents count as needing attention. |

Microsoft changes the Teams and Outlook pages often. If a count looks wrong, open DevTools on that tab and look for `[ash-notify]` lines in the console, which say how the count was read.

## Configuration

Everything is in the tray menu. The settings live under `/org/gnome/shell/extensions/ash-notify-widget/` and can also be changed with `dconf-editor`, including the keyboard shortcuts and the edge margin.

## Troubleshooting

- **Nothing appears after installing:** on Wayland, log out and back in. Check `gnome-extensions info ash-notify-widget@ash` reports `ACTIVE`.
- **Errors:** `journalctl --user -b -o cat | grep ash-notify`
- **Agents row is empty:** make sure herdr is running (`herdr status`).
- **Chrome extension not connected:** reload it at `chrome://extensions` and refresh the Teams and Outlook tabs.

## Development

```
extension/          GNOME Shell extension (metadata, code, styles, icons, settings schema)
chrome-extension/   Ash Notify Bridge Chrome extension
scripts/build.sh    builds dist/*.zip
scripts/lint.sh     syntax, JSON, schema and shell checks
install.sh          user installer
```

```sh
make lint     # static checks
make build    # dist/ash-notify-widget@ash.shell-extension.zip and dist/ash-notify-bridge-chrome.zip
make install  # build and install for the current user
```

GNOME Shell on Wayland caches extension code, so log out and back in after each install to test a change.

## Releasing

1. Bump `version-name` in `extension/metadata.json`, `version` in `chrome-extension/manifest.json` (they must match) and the integer `version` in `extension/metadata.json`.
2. Commit, then tag and push: `git tag v1.0.1 && git push origin v1.0.1`.

The Release workflow checks the tag matches the version, runs the checks, builds both zips and publishes a GitHub release with them.
