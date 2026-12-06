# Noti on Linux

There are two builds, and the right one depends on your desktop.

## Which build to use

| Your desktop | Build | Why |
|---|---|---|
| GNOME (the default on Ubuntu, Fedora Workstation and Debian) | GNOME extension | GNOME only lets code inside the shell keep a widget above windows, place it exactly, hide it at an edge and read system notifications. |
| KDE Plasma, XFCE, Cinnamon, MATE, LXQt, Budgie, or a window manager such as i3, Openbox or Sway | Linux app | These desktops let an ordinary window stay on top, and have a system tray. |

If you are not sure which desktop you have, run `echo $XDG_CURRENT_DESKTOP`.

## What differs

| | GNOME extension | Linux app |
|---|---|---|
| Stays above windows | Yes | Yes, through X11 or XWayland |
| Auto hide and edge glow | Yes | Yes |
| Out of the way of typing | Yes | X11 only |
| Tray icon and menu | Top bar | System tray, which the desktop must provide |
| Global shortcuts | `Super+Shift` keys | `Ctrl+Alt` keys, which can fail on pure Wayland |
| Teams calls without Chrome | From desktop notifications | Chrome extension only |
| Badges of other desktop apps (Apps row) | Yes | No |
| Updates | Installed from the menu, no logout | AppImage replaces itself; a `.deb` opens the releases page |
| Tested | GNOME Shell 46 in CI | A headless GNOME session in CI; real KDE, XFCE and Sway sessions are untested |

GNOME Shell 47 and 48 are listed as supported by the extension but are untested.

## Installing the app

**Debian, Ubuntu and derivatives**

```sh
sudo apt install ./Noti-VERSION-linux-amd64.deb
```

**Any other distribution**

```sh
chmod +x Noti-VERSION-linux-x86_64.AppImage
./Noti-VERSION-linux-x86_64.AppImage
```

Use the `arm64` files on ARM computers. On Ubuntu 24.04 and later, AppArmor stops an AppImage's sandbox from starting; run it with `--no-sandbox`, or use the `.deb`. Noti adds that flag to the login entry it writes.

## The app on Linux

- **Start at login** writes `~/.config/autostart/noti.desktop`.
- **Install noti command** links `noti` into `~/.local/bin`, with no password. The setup assistant adds that folder to your shell's path if needed.
- **Chrome extension:** **Set up Chrome extension** opens `chrome://extensions` in Chrome or Chromium. Turn on Developer mode, choose **Load unpacked** and pick the folder Noti shows.
- **Wayland:** Noti runs through XWayland (when `DISPLAY` is set) so that it can place itself and stay on top. Without XWayland it starts on native Wayland, where compositors ignore a window's requested position and layer, so dragging, corner snapping, auto hide and the edge glow may not work, and global shortcuts may not register.
- **No tray icon:** your desktop has no system tray. Install one (for example the AppIndicator extension on GNOME) or use the extension build.
