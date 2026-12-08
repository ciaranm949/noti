# Install Noti

## One line install

**macOS and Linux**

```sh
curl -fsSL https://ciaranm949.github.io/noti/install.sh | sh
```

**Windows**, in PowerShell:

```powershell
irm https://ciaranm949.github.io/noti/install.ps1 | iex
```

Both scripts read the latest release from the GitHub API, download the right file for your system, check it against the release's `SHA256SUMS`, and install it. If the checksum does not match, nothing is installed.

### What the shell script does

| System | Result |
|---|---|
| macOS (Apple silicon or Intel) | Downloads the `.zip`, unzips it with `ditto`, puts `Noti.app` in `/Applications` (or `~/Applications` if that is not writable), removes the quarantine flag from that app only, and opens it. |
| Linux with GNOME 46 to 50 as the running desktop | Installs the GNOME extension with `gnome-extensions install --force` and enables it. On Wayland, log out and back in once. |
| Linux on Debian or Ubuntu, other desktops | Installs the `.deb` with `sudo apt-get install`. It says so first. It never uses sudo for anything else. |
| Linux, elsewhere | Puts the AppImage at `~/.local/bin/Noti.AppImage` and adds `~/.local/share/applications/noti.desktop`. |

Options go after `sh -s --`:

```sh
curl -fsSL https://ciaranm949.github.io/noti/install.sh | sh -s -- --app --dry-run
```

- `--app`: install the desktop app, even on GNOME.
- `--extension`: install the GNOME extension, even where GNOME is not detected. On Wayland, log out and back in once.
- `--version vX.Y.Z`: install that release instead of the latest.
- `--dry-run`: print what would happen. It reads the release list but downloads and installs nothing.

x86_64 and arm64 are supported on Linux; Apple silicon and Intel on macOS.

### What the PowerShell script does

It downloads `Noti-VERSION-win-x64.exe`, compares its hash with `SHA256SUMS` using `Get-FileHash`, and runs it with `/S` (silent). The installer is per user, so it needs no administrator rights. It works in Windows PowerShell 5.1 and in PowerShell 7. To pick a version or preview, save the script first:

```powershell
irm https://ciaranm949.github.io/noti/install.ps1 -OutFile install.ps1
.\install.ps1 -Version v0.5.16
.\install.ps1 -DryRun
```

Noti is not signed or notarised yet. The scripts avoid the warnings that appear when you open a downloaded file by hand.

## Manual downloads

Everything is on the [releases page](https://github.com/ciaranm949/noti/releases). Unversioned names also work with `latest/download`, for example `https://github.com/ciaranm949/noti/releases/latest/download/noti@ciaranm949.github.io.shell-extension.zip`.

| File | Use |
|---|---|
| `Noti-VERSION-win-x64.exe` | Windows installer |
| `Noti-VERSION-mac-arm64.dmg`, `.zip` | macOS, Apple silicon |
| `Noti-VERSION-mac-x64.dmg`, `.zip` | macOS, Intel |
| `Noti-VERSION-linux-x86_64.AppImage`, `Noti-VERSION-linux-arm64.AppImage` | Linux app, any distribution |
| `Noti-VERSION-linux-amd64.deb`, `Noti-VERSION-linux-arm64.deb` | Linux app, Debian and Ubuntu |
| `noti@ciaranm949.github.io.shell-extension.zip` | GNOME extension |
| `noti-chrome-extension.zip` | Chrome extension, to load unpacked (Chrome users should add it from the Chrome Web Store) |
| `SHA256SUMS` | Checksums for the files above |

To verify a file by hand: `sha256sum -c --ignore-missing SHA256SUMS` on Linux, or `shasum -a 256 -c --ignore-missing SHA256SUMS` on macOS, in the folder with the download.

## The website

The page at `https://ciaranm949.github.io/noti/` is built from `site/` by `scripts/build-site.sh`, which writes `dist/site/` and copies `scripts/get.sh` and `scripts/get.ps1` to `install.sh` and `install.ps1`. Its images in `site/img/` are made by `make media` (scripts/media.py).
