# Development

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
docs/media/         README images and GIFs, drawn by make media from sample data
store/chrome/       Chrome Web Store listing text and images (the privacy policy is site/privacy.html)
scripts/build.sh    builds dist/*.zip
scripts/lint.sh     syntax, JSON, schema and shell checks
tools/shell-test/   headless GNOME Shell test that clicks the widget, rings a call, reloads it,
                    and renders the documentation screenshots
install.sh          user installer
```

```sh
make lint        # static checks
make build       # dist/noti@ciaranm949.github.io.shell-extension.zip and dist/noti-chrome-extension.zip
make install     # build and install for the current user
make shell-test  # headless GNOME Shell tests, and refresh docs/screenshots
make media       # redraw docs/media, site/img and store/chrome from sample data (needs ffmpeg and Pillow)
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
npx electron . --capture=capture           # the image captures that make media uses (desktop/lib/capture.js)
scripts/linux-self-test.sh self-test       # the same on Linux, inside a headless GNOME Shell
npm run dist                               # installer for this system, in desktop/dist
```

The self-test uses a throwaway data folder and port, so it does not disturb a running Noti. The **Desktop app** workflow runs it and builds the installers on Windows and macOS for every change to `desktop/` or `core/`.

## Releasing

1. Bump `version-name` in `gnome-extension/metadata.json`, `version` in `chrome-extension/manifest.json` and `version` in `desktop/package.json` (they must match), and the integer `version` in `gnome-extension/metadata.json`. Run `npm install --package-lock-only` in `desktop/` to update its lock file.
2. Commit, then tag and push, for example `git tag v2.0.1 && git push origin v2.0.1`.

The Release workflow checks the tag matches the version, runs the checks, builds the GNOME and Chrome zips and the Windows and Mac apps, and publishes a GitHub release with all of them.

## The Linux app

```sh
cd desktop
npm ci
NOTI_APPIMAGE=dist/Noti-VERSION-linux-x86_64.AppImage sh scripts/linux-self-test.sh out   # test a built AppImage
npx electron-builder --linux AppImage deb --x64 --publish never                           # build both packages
```

CI builds the AppImage and `.deb` for x64 and arm64 on every change to `desktop/`, and attaches them to each release.
