#!/bin/sh
# Installs Noti on macOS or Linux from the latest GitHub release.
#
#   curl -fsSL https://ciaranm949.github.io/noti/install.sh | sh
#   curl -fsSL https://ciaranm949.github.io/noti/install.sh | sh -s -- --app
#
# Options:
#   --app            install the desktop app, even on GNOME
#   --extension      install the GNOME extension, even where it is not detected
#   --version vX.Y.Z install that release instead of the latest
#   --dry-run        print what would happen; download and install nothing
#   -h, --help       show this help
#
# macOS: the app goes to /Applications (or ~/Applications if that is not writable).
# Linux: on GNOME 46 to 50 the GNOME extension, which is the only way to keep a
# widget above other windows there. On other desktops the .deb on Debian and
# Ubuntu, and the AppImage elsewhere. sudo is used only for apt, and only if you
# are not root.
set -eu

repo="ciaranm949/noti"
api="${NOTI_API:-https://api.github.com/repos/$repo/releases}"
uuid="noti@ciaranm949.github.io"

mode=""        # app or extension; empty means choose from the desktop
version=""
dry=0

if [ -t 2 ]; then
    b="$(printf '\033[1m')"; y="$(printf '\033[33m')"; r="$(printf '\033[31m')"; n="$(printf '\033[0m')"
else
    b=""; y=""; r=""; n=""
fi
say() { printf '%s==>%s %s\n' "$b" "$n" "$*"; }
warn() { printf '%swarning:%s %s\n' "$y" "$n" "$*" >&2; }
die() { printf '%serror:%s %s\n' "$r" "$n" "$*" >&2; exit 1; }
have() { command -v "$1" > /dev/null 2>&1; }

usage() { sed -n '2,17p' "$0" 2> /dev/null | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
    case "$1" in
        --app) mode="app" ;;
        --extension) mode="extension" ;;
        --dry-run) dry=1 ;;
        --version)
            [ $# -ge 2 ] || die "--version needs a value, for example --version v0.5.16"
            version="$2"; shift ;;
        --version=*) version="${1#--version=}" ;;
        -h|--help) usage; exit 0 ;;
        *) die "unknown option: $1 (try --help)" ;;
    esac
    shift
done

if [ -n "$version" ]; then
    case "$version" in v*) ;; *) version="v$version" ;; esac
fi

if have curl; then
    fetch() { curl -fsSL "$1"; }
    download() { curl -fL --progress-bar -o "$2" "$1"; }
elif have wget; then
    fetch() { wget -qO- "$1"; }
    download() { wget -q -O "$2" "$1"; }
else
    die "curl or wget is needed to download Noti"
fi

# Runs a command, or only prints it with --dry-run.
run() {
    if [ "$dry" -eq 1 ]; then
        printf '    would run: %s\n' "$*"
    else
        "$@"
    fi
}

tmp=""
cleanup() { [ "$dry" -eq 1 ] || [ -z "$tmp" ] || rm -rf "$tmp"; }
trap cleanup EXIT
trap 'exit 130' INT TERM

os="$(uname -s)"
machine="$(uname -m)"
case "$machine" in
    arm64|aarch64) arch="arm64" ;;
    x86_64|amd64) arch="x64" ;;
    *) die "unsupported processor: $machine. Noti is built for x86_64 and arm64." ;;
esac

case "$os" in
    Darwin|Linux) ;;
    MINGW*|MSYS*|CYGWIN*)
        die "this is Windows. In PowerShell run: irm https://ciaranm949.github.io/noti/install.ps1 | iex" ;;
    *) die "unsupported system: $os. Noti supports macOS, Linux and Windows." ;;
esac

# Finds the release and lists its asset URLs.
if [ -n "$version" ]; then
    url="$api/tags/$version"
else
    url="$api/latest"
fi
say "Looking up the release ($url)"
if ! json="$(fetch "$url" 2> /dev/null)"; then
    die "could not read the release from GitHub. Possible causes: no network, GitHub's rate limit, the version does not exist, or the repository is private or has no published release. Releases: https://github.com/$repo/releases"
fi
tag="$(printf '%s\n' "$json" | grep -o '"tag_name": *"[^"]*"' | head -n 1 | sed 's/.*: *"\(.*\)"/\1/')"
[ -n "$tag" ] || die "GitHub's answer did not contain a release. See https://github.com/$repo/releases"
assets="$(printf '%s\n' "$json" | grep -o '"browser_download_url": *"[^"]*"' | sed 's/.*: *"\(.*\)"/\1/')"
say "Release $tag"

# asset_url SUFFIX prints the download URL of the asset whose name ends in SUFFIX.
asset_url() {
    printf '%s\n' "$assets" | grep -- "$1\$" | head -n 1
}

sha_of() {
    if have sha256sum; then
        sha256sum "$1" | awk '{print $1}'
    elif have shasum; then
        shasum -a 256 "$1" | awk '{print $1}'
    else
        return 1
    fi
}

sums_url="$(asset_url '/SHA256SUMS')"

# get_asset URL: downloads into $tmp and checks it against SHA256SUMS.
# Sets $file to the local path.
get_asset() {
    # Download links escape @ as %40; the file and SHA256SUMS use the real name.
    name="$(printf '%s' "${1##*/}" | sed 's/%40/@/g')"
    file="$tmp/$name"
    if [ "$dry" -eq 1 ]; then
        say "Would download $name"
        printf '    from %s\n' "$1"
        if [ -n "$sums_url" ]; then
            printf '    and verify it against SHA256SUMS\n'
        else
            printf '    (this release has no SHA256SUMS, so no verification)\n'
        fi
        return 0
    fi
    say "Downloading $name"
    download "$1" "$file" || die "download failed: $1"
    if [ -n "$sums_url" ]; then
        fetch "$sums_url" > "$tmp/SHA256SUMS" || die "could not download SHA256SUMS"
        want="$(awk -v n="$name" '{f=$2; sub(/^\*/, "", f)} f == n {print $1; exit}' "$tmp/SHA256SUMS")"
        [ -n "$want" ] || die "$name is not listed in SHA256SUMS"
        have_sum="$(sha_of "$file")" || die "no sha256sum or shasum found to verify the download"
        [ "$want" = "$have_sum" ] || die "checksum mismatch for $name (expected $want, got $have_sum). Nothing was installed."
        say "Checksum OK"
    else
        warn "this release has no SHA256SUMS, so the download was not verified"
    fi
}

need_asset() {
    u="$(asset_url "$1")"
    [ -n "$u" ] || die "release $tag has no file ending in '$1' for this system. See https://github.com/$repo/releases/tag/$tag"
    printf '%s\n' "$u"
}

mk_tmp() {
    if [ "$dry" -eq 1 ]; then
        tmp="${TMPDIR:-/tmp}/noti-install-dry-run"
    else
        tmp="$(mktemp -d "${TMPDIR:-/tmp}/noti-install.XXXXXX")"
    fi
}

install_mac() {
    [ "$os" = "Darwin" ] || return 1
    have ditto || die "ditto is missing; this does not look like a normal macOS"
    u="$(need_asset "-mac-$arch.zip")"
    mk_tmp
    get_asset "$u"
    if [ -w /Applications ]; then
        dest="/Applications"
    else
        dest="$HOME/Applications"
        warn "/Applications is not writable by you, so Noti goes to ~/Applications. No sudo is used."
    fi
    say "Installing Noti.app to $dest"
    if [ "$dry" -eq 1 ]; then
        printf '    would unzip with ditto, replace %s/Noti.app, clear the quarantine flag on it, and open it\n' "$dest"
        return 0
    fi
    mkdir -p "$dest"
    ditto -x -k "$file" "$tmp/unzipped"
    [ -d "$tmp/unzipped/Noti.app" ] || die "the download did not contain Noti.app"
    # Ask a running Noti to quit so the files can be replaced.
    if pgrep -x Noti > /dev/null 2>&1; then
        osascript -e 'tell application "Noti" to quit' > /dev/null 2>&1 || true
        sleep 2
    fi
    rm -rf "$dest/Noti.app"
    mv "$tmp/unzipped/Noti.app" "$dest/Noti.app"
    # Only the app installed here. The build is not notarised yet.
    xattr -dr com.apple.quarantine "$dest/Noti.app" 2> /dev/null || true
    say "Opening Noti"
    open "$dest/Noti.app"
    say "Installed $tag. Noti needs Accessibility to read Teams and Outlook badges; its welcome window has a button for that."
}

install_extension() {
    have gnome-extensions || die "gnome-extensions is not installed, so the GNOME extension cannot be installed here. Use --app for the desktop app."
    # GitHub writes the @ in the extension's name as %40 in download links,
    # so match on what follows it.
    u="$(need_asset "${uuid#*@}.shell-extension.zip")"
    mk_tmp
    get_asset "$u"
    say "Installing the GNOME extension"
    run gnome-extensions install --force "$file"
    if [ "$dry" -eq 1 ]; then
        printf '    would run: gnome-extensions enable %s\n' "$uuid"
        return 0
    fi
    if gnome-extensions enable "$uuid" 2> /dev/null; then
        say "Installed $tag and enabled."
    else
        say "Installed $tag."
    fi
    if [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; then
        say "You are on Wayland: log out and back in once. GNOME only finds new extensions at login. Later updates install from the Noti menu without a logout."
    else
        say "If Noti does not appear, restart GNOME Shell (Alt+F2, r, Enter) or log out and back in."
    fi
}

install_deb() {
    u="$(need_asset "-linux-$deb_arch.deb")"
    mk_tmp
    chmod 755 "$tmp" 2> /dev/null || true
    get_asset "$u"
    if [ "$(id -u)" -eq 0 ]; then
        say "Installing the .deb with apt"
        run apt-get install -y "$file"
    else
        have sudo || die "installing a .deb needs root and sudo is not installed. Run as root, or download the AppImage from https://github.com/$repo/releases/tag/$tag"
        say "Installing the .deb with apt. This uses sudo and may ask for your password."
        run sudo apt-get install -y "$file"
    fi
    [ "$dry" -eq 1 ] || say "Installed $tag. Start Noti from your app menu."
}

install_appimage() {
    u="$(need_asset "-linux-$appimage_arch.AppImage")"
    mk_tmp
    get_asset "$u"
    bin="$HOME/.local/bin"
    apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
    say "Installing the AppImage to $bin/Noti.AppImage and a menu entry to $apps/noti.desktop"
    if [ "$dry" -eq 1 ]; then
        printf '    would copy it, make it executable, and write the desktop entry\n'
        return 0
    fi
    mkdir -p "$bin" "$apps"
    cp "$file" "$bin/Noti.AppImage.new"
    chmod +x "$bin/Noti.AppImage.new"
    mv -f "$bin/Noti.AppImage.new" "$bin/Noti.AppImage"
    flags=""
    if [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2> /dev/null || echo 0)" = "1" ]; then
        flags=" --no-sandbox"
        warn "this system restricts unprivileged user namespaces (Ubuntu 24.04 and later), so the menu entry starts Noti with --no-sandbox. The .deb avoids this."
    fi
    cat > "$apps/noti.desktop" <<DESKTOP
[Desktop Entry]
Type=Application
Name=Noti
Comment=Floating notification widget
Exec=$bin/Noti.AppImage$flags
Icon=noti
Terminal=false
Categories=Utility;
DESKTOP
    case ":$PATH:" in
        *":$bin:"*) ;;
        *) warn "$bin is not on your PATH. Run Noti from the app menu or as $bin/Noti.AppImage." ;;
    esac
    say "Installed $tag. Start Noti from your app menu."
}

if [ "$os" = "Darwin" ]; then
    [ "$mode" != "extension" ] || die "the GNOME extension is for Linux. On a Mac, run without --extension."
    install_mac
    exit 0
fi

# Linux.
case "$arch" in
    x64) appimage_arch="x86_64"; deb_arch="amd64" ;;
    *) appimage_arch="arm64"; deb_arch="arm64" ;;
esac

is_gnome=0
case ":${XDG_CURRENT_DESKTOP:-}:" in
    *GNOME*|*gnome*) have gnome-shell && is_gnome=1 ;;
esac

# The extension loads on GNOME Shell 46 to 50, as its metadata.json lists.
gnome_ok=0
if [ "$is_gnome" -eq 1 ] && have gnome-extensions; then
    shell_major="$(gnome-shell --version 2> /dev/null | sed -n 's/[^0-9]*\([0-9][0-9]*\).*/\1/p' | head -n 1)"
    case "$shell_major" in
        46|47|48|49|50) gnome_ok=1 ;;
    esac
fi

if [ -z "$mode" ]; then
    if [ "$gnome_ok" -eq 1 ]; then
        mode="extension"
        say "GNOME detected. Installing the GNOME extension, the only way to keep the widget above other windows there. Use --app for the desktop app instead."
    else
        mode="app"
    fi
fi

if [ "$mode" = "extension" ]; then
    if [ "$is_gnome" -ne 1 ] && [ "$dry" -eq 0 ]; then
        warn "GNOME Shell was not detected in this session; installing the extension anyway because you asked for it."
    fi
    install_extension
    exit 0
fi

if [ "$is_gnome" -eq 1 ]; then
    if [ "$gnome_ok" -eq 1 ]; then
        warn "On GNOME the app cannot stay above other windows or be placed exactly; the extension is the better choice. Continuing because of --app."
    else
        say "GNOME $shell_major is not one the extension supports, so Noti runs as an app through XWayland. Its tray icon needs the AppIndicator extension, which Ubuntu has on by default."
    fi
    if have gnome-extensions && gnome-extensions list 2> /dev/null | grep -qx "$uuid"; then
        warn "The older Noti GNOME extension is installed too, so you would see two widgets. Remove it with: gnome-extensions uninstall $uuid"
    fi
fi
if have apt-get && [ -f /etc/debian_version ]; then
    install_deb
else
    install_appimage
fi
