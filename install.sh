#!/usr/bin/env bash
# Installs Ash Notify Widget for the current user.
#
#   ./install.sh              install or update
#   ./install.sh --yes        install without questions (also installs herdr if missing)
#   ./install.sh --uninstall  remove the GNOME Shell extension
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
uuid="ash-notify-widget@ash"
target="$HOME/.local/share/gnome-shell/extensions/$uuid"
herdr_install='curl -fsSL https://herdr.dev/install.sh | sh'

assume_yes=false
uninstall=false
for arg in "$@"; do
    case "$arg" in
        --yes|-y) assume_yes=true ;;
        --uninstall) uninstall=true ;;
        -h|--help) sed -n '2,7p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "Unknown option: $arg" >&2; exit 2 ;;
    esac
done

say() { printf '\033[1m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[33mwarning:\033[0m %s\n' "$*" >&2; }
die() { printf '\033[31merror:\033[0m %s\n' "$*" >&2; exit 1; }

ask() {
    if $assume_yes; then
        return 0
    fi
    if [ ! -t 0 ]; then
        return 1
    fi
    local reply
    read -r -p "$1 [Y/n] " reply
    [[ -z "$reply" || "$reply" =~ ^[Yy] ]]
}

find_herdr() {
    if [ -x "$HOME/.local/bin/herdr" ]; then
        echo "$HOME/.local/bin/herdr"
    else
        command -v herdr || true
    fi
}

# Adds the extension to enabled-extensions directly. GNOME on Wayland only
# discovers new extensions at login, so "gnome-extensions enable" can fail.
enable_in_settings() {
    local current
    current="$(gsettings get org.gnome.shell enabled-extensions)"
    gsettings set org.gnome.shell enabled-extensions "$(python3 - "$current" "$uuid" <<'PY'
import ast, sys
raw, uuid = sys.argv[1], sys.argv[2]
raw = raw.removeprefix("@as ")
items = ast.literal_eval(raw) if raw.strip() else []
if uuid not in items:
    items.append(uuid)
print(repr(items))
PY
)"
}

# Waits up to five seconds for the extension to reach the given state.
wait_for_state() {
    local want="$1" i
    for i in $(seq 1 50); do
        if gnome-extensions info "$uuid" 2>/dev/null | grep -q "State: $want\$"; then
            return 0
        fi
        sleep 0.1
    done
    return 1
}

# Turns the extension off and on so the loader imports the new widget.js.
# GNOME 46 no longer supports ReloadExtension over D-Bus, and enabling again
# before the disable has finished is ignored, so wait in between.
reload_widget() {
    gnome-extensions disable "$uuid"
    wait_for_state INACTIVE || true
    gnome-extensions enable "$uuid"
    wait_for_state ACTIVE || return 1
    # The loader names its copy of widget.js after the file's hash.
    local hash
    hash="$(sha256sum "$target/widget.js" | cut -c1-16)"
    for _ in $(seq 1 30); do
        [ -f "$(dirname "$marker")/widget-$hash.js" ] && return 0
        sleep 0.1
    done
    return 1
}

if $uninstall; then
    say "Removing $uuid"
    gnome-extensions disable "$uuid" 2>/dev/null || true
    if [ -L "$target" ]; then
        rm "$target"
    else
        gnome-extensions uninstall "$uuid" 2>/dev/null || rm -rf "$target"
    fi
    say "Removed. Remove the Ash Notify Bridge Chrome extension from chrome://extensions if you added it."
    exit 0
fi

command -v gnome-shell > /dev/null || die "GNOME Shell is required."
for tool in gnome-extensions glib-compile-schemas zip python3 gsettings; do
    command -v "$tool" > /dev/null || die "$tool is required. On Ubuntu: sudo apt install gnome-shell-extension-prefs libglib2.0-bin zip python3"
done

shell_major="$(gnome-shell --version | grep -oE '[0-9]+' | head -n1)"
if [ "$shell_major" != "46" ]; then
    warn "Built and tested for GNOME Shell 46, found $shell_major. It may not load."
fi

say "Building"
"$root/scripts/build.sh" > /dev/null

# The loader in 1.1.0 and later can pick up new code without logging out, but
# only when the running shell started with it.
can_reload=false
marker="${XDG_CACHE_HOME:-$HOME/.cache}/ash-notify-widget/loader-pid"
shell_pid="$(pgrep -u "$(id -u)" -x gnome-shell | head -n1 || true)"
if [ -n "$shell_pid" ] && [ -f "$marker" ] && [ "$(cat "$marker")" = "$shell_pid" ]; then
    can_reload=true
fi

# A development symlink would make gnome-extensions write into the source tree.
if [ -L "$target" ]; then
    say "Replacing development symlink at $target"
    rm "$target"
fi

say "Installing GNOME Shell extension"
gnome-extensions install --force "$root/dist/$uuid.shell-extension.zip"
if $can_reload; then
    say "Reloading the running widget"
    if ! reload_widget; then
        warn "Could not confirm the new version loaded. Log out and back in to be sure."
        can_reload=false
    fi
else
    gnome-extensions enable "$uuid" 2>/dev/null || enable_in_settings
fi

if [ -z "$(find_herdr)" ]; then
    warn "herdr is not installed, so the Agents row will stay empty."
    if ask "Install herdr now with: $herdr_install ?"; then
        sh -c "$herdr_install"
    else
        say "Skipped. Install it later from the tray menu or with: $herdr_install"
    fi
else
    say "herdr found at $(find_herdr)"
fi

chrome_dir="$target/chrome-extension"
say "Chrome extension for Teams and Outlook counts"
cat <<MSG
    Chrome only loads this kind of extension by hand:
      1. Open chrome://extensions and turn on Developer mode.
      2. Click "Load unpacked" and choose:
         $chrome_dir
    The widget tray menu has "Set up Chrome extension…", which does the same.
MSG

if $can_reload; then
    say "Done. The new version is running."
elif [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; then
    say "Done. Log out and back in once to start it. Later updates load without logging out."
else
    say "Done. Press Alt+F2, type r and press Enter to restart GNOME Shell."
fi
