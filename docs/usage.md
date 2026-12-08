# Using Noti

## Shortcuts

| Action | Linux | Windows and macOS |
|---|---|---|
| Show or hide the widget (not while auto hide is on) | `Super+Shift+H` | `Ctrl+Alt+H` (`Control+Option+H`) |
| Toggle click through | `Super+Shift+N` | `Ctrl+Alt+N` |
| Teams list | `Super+Shift+T` | `Ctrl+Alt+T` |
| Agent list | `Super+Shift+A` | `Ctrl+Alt+A` |
| Everything waiting (quick list) | `Super+Shift+Q` | `Ctrl+Alt+Q` |
| Do not disturb | `Super+Shift+D` | `Ctrl+Alt+D` |
| Auto hide at the screen edge | `Super+Shift+S` | `Ctrl+Alt+S` |

More can be set, with no keys at first: **Next layout**, **Colour icons**, **Open Settings**, and one for every row that opens its list, as a click on the row does (GitHub, Calendar, Weather and so on).

In the quick list, Enter jumps to the first item and Escape closes it. To change a shortcut, open **Keyboard shortcuts** on the General page of Settings, click it and press the new keys. On GNOME they are in the tray menu, under **Keyboard shortcuts** and **Shortcuts for rows**. Escape cancels and Backspace turns it off. Keys already used by another shortcut move to the new one.

You can also click a row to open its list, click an item to open it, and drag the widget anywhere. Dropping near a corner snaps it there.

## Click through

In click through mode the widget ignores the mouse and looks as usual with a coloured border, and fades away while the pointer is over it, so you can see what is under it. Use the shortcut to leave it, or the tray menu outside the System tray layout. The Teams and agent shortcuts still open their lists, and show the widget if it is hidden. **Show for incoming calls** in Settings controls whether a hidden widget appears while a call rings.

## Fullscreen

While a video, game or slideshow fills the screen the widget is on, the widget stays out of the way and comes back when you leave fullscreen. An incoming call still shows it, if **Show for incoming calls** is on. On the Mac this goes for every app in fullscreen, as each has its own Space. On Linux outside GNOME it needs an X11 session.

## Layouts

- **Standard** lists every row.
- **Compact** is a row of icons.
- **Strip** is a slim bar of icons and counts.
- **Dot** is one circle, coloured by the most urgent thing and showing the total. Click it to open the rows.
- **System tray** keeps Noti in the tray, or the top bar on GNOME, with no widget on screen. The icon blinks when something new arrives. Click it to open the rows under it, and right click for the menu (on Linux outside GNOME, choose **Show the rows** in the menu). An incoming call opens the rows by itself until it stops ringing.

An opened dot, compact or strip widget, or the rows under the tray icon, close again once the pointer has been away for a moment.

There are 16 colour themes, with badge text that always contrasts with its badge.

## Auto hide, alerts and quiet time

- **Auto hide** slides the widget to the nearest side edge, leaving a thin sliver, and brings it back when the pointer touches it. It stays out while a call rings, something needs you or you are dragging it, and hides again after an open list loses the pointer. When something new arrives while it is tucked away, that edge glows softly, in red for urgent things.
- **Out of the way of typing** fades the widget while the text cursor you are typing with is behind it, and lets clicks through to the app underneath. It comes back half a second after the cursor moves on, or at once when you move the pointer, until your next key. A call, an open list or a drag keeps it in view. It is off by default; turn it on in Appearance. It needs the app to say where its text cursor is:
  - macOS, through the Accessibility permission Noti already has: Mac apps, Safari, Chrome, and apps built on Electron such as Teams and Slack. Code editors built on Electron, such as VS Code and Cursor, are not asked, because asking switches them to their screen reader mode; they work if their accessibility support is already on. Terminals such as kitty do not say where their cursor is.
  - Windows: apps with a system caret, such as Notepad and Office, and Chrome, Edge and Electron apps, which offer it to screen magnifiers.
  - GNOME: GTK and Qt apps. Chrome and Electron apps only with accessibility on.
  - The Linux app: the same apps as GNOME, under X11 only, as a Wayland app cannot know where its window is on screen.
- **Do not disturb** stops flashes, the edge glow and notifications. Turn it on from the tray menu, the shortcut or a schedule such as 12:00 to 13:00. Rows still update, and a call still shows on the Teams row.
- **Quiet hours** (for example 18:00 to 08:00) show new things on the widget but hold notifications back. On Windows and macOS they arrive silently. GNOME cannot silence a single notification, so none is shown.
- **Snooze** a row from the tray menu for an hour or until 08:00 tomorrow.
- **Alerts** are set per row on the Rows page: everything new, only urgent things (a call, a blocked agent, a failed build, an overdue task) or nothing.
- **Daily summary** is one notification a day, after the hour you choose.

## Rows

Rows appear once they have something to show. **Hide when empty** is set for each row on the Rows page. Teams, Outlook and the other chat apps show only while their app or tab is open, even when they are set to show while empty. Reorder rows by dragging on Windows and macOS, or with the arrows on GNOME. Pick the monitor in Display settings, or drag the widget onto another one.

Rows with a list, such as GitHub, Jenkins and System, count only what is new. Once you open a row's list, what it shows stays there without a count, until it changes: a pull request that passes and later fails counts again. A row with only seen things still shows, so its list stays in reach. To do lists (TickTick, Microsoft To Do, Apple Reminders, Todoist, Asana and Notion) are different: a task that is due or overdue keeps its count until you finish it.

Teams and Outlook prefer the desktop app when both it and a browser tab are open. Clicking a row brings the existing app or tab forward instead of opening a new one.

## Updates

Noti checks for a new release every 6 hours. The tray menu shows the installed version with **Check for updates**, and offers **Install update** when there is one. On GNOME a new version runs without logging out. On Windows and macOS the app replaces itself and restarts.

Each release lists a SHA256 checksum for every file in `SHA256SUMS`. Before it installs an update, Noti checks the download against it and refuses to install on a mismatch. Older releases without the file install as before.

## Export and import

**Settings, Export and import** saves how the widget looks and which integrations are set up, and loads it again, for example on a new computer.

The file is always encrypted. Type a password twice, optionally turn on **Include passwords and tokens**, and click **Export**. The file is named `noti-settings.notibackup`. With that option off, tokens, client secrets and calendar links are left out, and an import keeps the ones already on that computer. With it on, the file also holds every token and client secret in your integration settings, your calendar links and your saved Microsoft To Do and TickTick sign ins, so a new computer needs no setup. Anyone with the file and its password can use those credentials, so keep both safe. Noti cannot recover a lost password.

To import, type the file's password, click **Import** and choose the file. Noti shows what it holds (settings, integrations and whether passwords and tokens are inside) and applies it when you click **Restore**. Older plain `.json` exports still import, with no password.

The format is the same on macOS, Windows and GNOME, so a file made on one imports on the others. It is what `openssl enc -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -salt` writes, so you can also open it by hand with `openssl enc -d -aes-256-cbc -pbkdf2 -iter 600000 -md sha256 -in noti-settings.notibackup`. On GNOME the extension runs the `openssl` command (OpenSSL 1.1.1 or newer, which current Ubuntu and Fedora have) and says so if it is missing.

## Uninstall

**Settings, Setup, Remove Noti from this computer** disconnects every coding agent, removes the old terminal hook an earlier Noti added, and the noti command, turns off start at login, deletes Noti's settings and data and quits. It asks you to confirm first. Noti cannot delete its own program: afterwards move it to the Bin on macOS, uninstall it from Settings > Apps on Windows, or delete the AppImage or run `sudo apt remove noti` on Linux. The Windows uninstaller does the same cleanup for you, through `noti uninstall-cleanup`, which also removes the hooks and terminal hook without any window. The Linux package removes only its own files, because a package cannot safely change files in your home folder: use the button first. On GNOME, `./install.sh --uninstall` already removes the hooks and the terminal hook.
