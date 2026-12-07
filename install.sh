#!/usr/bin/env bash
# Installs Noti for the current user.
#
#   ./install.sh              install or update
#   ./install.sh --yes        install without questions (herdr is never installed this way)
#   ./install.sh --uninstall  remove Noti, its Chrome policy and its data
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
uuid="noti@ciaranm949.github.io"
target="$HOME/.local/share/gnome-shell/extensions/$uuid"
herdr_install='curl -fsSL https://herdr.dev/install.sh | sh'
# Versions before 2.0.0 were called Ash Notify Widget.
old_uuid="ash-notify-widget@ash"
old_target="$HOME/.local/share/gnome-shell/extensions/$old_uuid"
data_dir="${XDG_DATA_HOME:-$HOME/.local/share}/noti"
# Versions before 0.5.27 installed Noti for Chrome through this policy.
chrome_policy="/etc/opt/chrome/policies/managed/noti.json"
chrome_store="https://chromewebstore.google.com/detail/noti-for-chrome/ollnjdlhjbpblgkdhgmbcjlnglibhpnj"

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
    local want="$1"
    for _ in $(seq 1 50); do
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

cli_bin="$HOME/.local/bin/noti"

# The coding agents Noti connects to, and the folder and hooks file of each.
agents="claude codex gemini copilot cursor opencode grok"

hook_dir() {
    case "$1" in
        claude) echo "$HOME/.claude" ;;
        codex) echo "$HOME/.codex" ;;
        gemini) echo "$HOME/.gemini" ;;
        copilot) echo "$HOME/.copilot" ;;
        cursor) echo "$HOME/.cursor" ;;
        opencode) echo "$HOME/.config/opencode" ;;
        grok) echo "$HOME/.grok" ;;
    esac
}

hook_file() {
    case "$1" in
        claude) echo "$HOME/.claude/settings.json" ;;
        codex) echo "$HOME/.codex/hooks.json" ;;
        gemini) echo "$HOME/.gemini/settings.json" ;;
        copilot) echo "$HOME/.copilot/hooks/noti.json" ;;
        cursor) echo "$HOME/.cursor/hooks.json" ;;
        opencode) echo "$HOME/.config/opencode/plugins/noti.js" ;;
        grok) echo "$HOME/.grok/hooks/noti.json" ;;
    esac
}

if $uninstall; then
    say "Removing $uuid"
    gnome-extensions disable "$uuid" 2>/dev/null || true
    if [ -L "$target" ]; then
        rm "$target"
    else
        gnome-extensions uninstall "$uuid" 2>/dev/null || rm -rf "${target:?}"
    fi
    if [ -f "$chrome_policy" ]; then
        say "Removing the Chrome policy, which uninstalls Noti for Chrome (needs sudo)"
        sudo sh "$root/gnome-extension/chrome-policy.sh" remove
    fi
    for app in $agents; do
        if grep -qs "127.0.0.1:47821/hook/$app" "$(hook_file "$app")"; then
            say "Disconnecting $app from Noti"
            python3 "$root/gnome-extension/noti-cli.py" disconnect "$app" > /dev/null
        fi
    done
    # The terminal hook that "noti setup shell" adds, only the marked block.
    python3 - "$HOME" "${ZDOTDIR:-$HOME}" <<'PY'
import os
import sys

home, zdot = sys.argv[1], sys.argv[2]
START = "# >>> noti shell hook >>>"
END = "# <<< noti shell hook <<<"


def without_block(text):
    # The first start that has an end after it, as core/shellsetup.js finds it.
    pos = 0
    while True:
        start = text.find(START, pos)
        if start < 0:
            return text
        end = text.find(END, start + len(START))
        if end < 0:
            return text
        nxt = text.find(START, start + len(START))
        if 0 <= nxt < end:
            pos = nxt
            continue
        break
    after = end + len(END)
    if text[after:after + 1] == "\n":
        after += 1
    before = text[:start]
    if before.endswith("\n\n"):
        before = before[:-1]
    return before + text[after:]


files = [os.path.join(zdot, ".zshrc"), os.path.join(home, ".zshrc")]
files += [os.path.join(home, n) for n in (".bashrc", ".bash_profile", ".bash_login", ".profile")]
for path in dict.fromkeys(files):
    try:
        with open(path, encoding="utf-8") as f:
            text = f.read()
    except (OSError, UnicodeDecodeError):
        continue
    updated = without_block(text)
    if updated != text:
        print("Removing the terminal hook from " + path)
        with open(path, "w", encoding="utf-8") as f:
            f.write(updated)

# fish reads every file in conf.d, so the hook there is a file of Noti's own.
fish = os.path.join(home, ".config", "fish", "conf.d", "noti.fish")
try:
    with open(fish, encoding="utf-8") as f:
        if START in f.read():
            print("Removing " + fish)
            os.remove(fish)
except (OSError, UnicodeDecodeError):
    pass
PY
    if [ -f "$cli_bin" ] && grep -qs "noti-cli.py" "$cli_bin"; then
        rm "$cli_bin"
    fi
    rm -rf "${data_dir:?}" "${XDG_CACHE_HOME:-$HOME/.cache}/noti"
    say "Removed. Your settings file at ${XDG_CONFIG_HOME:-$HOME/.config}/noti/config.json is kept."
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
marker="${XDG_CACHE_HOME:-$HOME/.cache}/noti/loader-pid"
shell_pid="$(pgrep -u "$(id -u)" -x gnome-shell | head -n1 || true)"
if [ -n "$shell_pid" ] && [ -f "$marker" ] && [ "$(cat "$marker")" = "$shell_pid" ]; then
    can_reload=true
fi

# Moves an Ash Notify Widget install over to Noti, keeping its settings.
if [ -e "$old_target" ]; then
    say "Replacing Ash Notify Widget with Noti"
    if command -v dconf > /dev/null && [ -z "$(dconf dump /org/gnome/shell/extensions/noti/)" ]; then
        dconf dump /org/gnome/shell/extensions/ash-notify-widget/ | dconf load /org/gnome/shell/extensions/noti/
    fi
    gnome-extensions disable "$old_uuid" 2>/dev/null || true
    if [ -L "$old_target" ]; then
        rm "$old_target"
    else
        gnome-extensions uninstall "$old_uuid" 2>/dev/null || rm -rf "${old_target:?}"
    fi
    rm -rf "${XDG_CACHE_HOME:-$HOME/.cache}/ash-notify-widget"
    # GNOME only discovers an extension with a new ID at login.
    can_reload=false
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

say "Installing the noti command at $cli_bin"
mkdir -p "$(dirname "$cli_bin")"
# Remove first: if the Noti app linked the command here, writing through the link would overwrite the app's launcher.
rm -f "$cli_bin"
printf '#!/bin/sh\nexec python3 "%s/noti-cli.py" "$@"\n' "$target" > "$cli_bin"
chmod +x "$cli_bin"
case ":$PATH:" in
    *":$HOME/.local/bin:"*) ;;
    *) warn "$HOME/.local/bin is not on your PATH, so run it as $cli_bin" ;;
esac

for app in $agents; do
    name="$app"
    [ "$app" = claude ] && name="Claude Code"
    [ "$app" = codex ] && name="Codex"
    if [ ! -d "$(hook_dir "$app")" ]; then
        continue
    elif grep -qs "127.0.0.1:47821/hook/$app" "$(hook_file "$app")"; then
        say "$name reports to Noti"
    elif ask "Show $name sessions in Noti? This adds hooks to $(hook_file "$app")."; then
        python3 "$target/noti-cli.py" connect "$app"
    else
        say "Skipped. Connect it later from the tray menu: Integrations, $name"
    fi
done

if [ -n "$(find_herdr)" ]; then
    say "herdr found at $(find_herdr): its agents show in the Agents row"
elif ! $assume_yes && [ -t 0 ]; then
    say "herdr is optional. If you use it, an Agents row lists its agents across your machines."
    if ask "Install herdr now with: $herdr_install ?"; then
        sh -c "$herdr_install"
    else
        say "Skipped. Install it later from the tray menu or with: $herdr_install"
    fi
fi

if [ -f "$chrome_policy" ]; then
    # The policy would keep installing the old copy, which Noti no longer serves.
    if ask "An older Noti set up Chrome through a Chrome policy, which the Chrome Web Store version replaces. Remove it? It needs sudo."; then
        sudo sh "$root/gnome-extension/chrome-policy.sh" remove
        say "Removed. Add Noti for Chrome from the Chrome Web Store: $chrome_store"
    else
        say "Left in place. Remove it later with: sudo sh $root/gnome-extension/chrome-policy.sh remove"
    fi
elif command -v google-chrome > /dev/null || command -v chromium > /dev/null || command -v chromium-browser > /dev/null; then
    say "Noti for Chrome, for Teams and Outlook, is in the Chrome Web Store: $chrome_store"
else
    warn "Chrome or Chromium not found, so the Teams and Outlook rows will use window titles only."
fi

if $can_reload; then
    say "Done. The new version is running."
elif [ "${XDG_SESSION_TYPE:-}" = "wayland" ]; then
    say "Done. Log out and back in once to start it. Later updates load without logging out."
else
    say "Done. Press Alt+F2, type r and press Enter to restart GNOME Shell."
fi
