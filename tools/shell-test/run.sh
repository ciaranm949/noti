#!/usr/bin/env bash
# Renders the documentation screenshots in a headless GNOME Shell with sample data.
# Uses a throwaway HOME, settings store and session bus, so the desktop you
# are logged in to is not touched.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
out="$root/docs/screenshots"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT

"$root/scripts/build.sh" > /dev/null

home="$work/home"
extensions="$home/.local/share/gnome-shell/extensions"
mkdir -p "$extensions/noti@ciaranm949.github.io" "$home/.local/bin" "$work/runtime" "$work/shots"
chmod 700 "$work/runtime"
unzip -q "$root/dist/noti@ciaranm949.github.io.shell-extension.zip" -d "$extensions/noti@ciaranm949.github.io"
python3 - "$root/dist/noti@ciaranm949.github.io.shell-extension.zip" "$work/shots/update.zip" <<'PY'
import json
import sys
import zipfile

with zipfile.ZipFile(sys.argv[1]) as source, zipfile.ZipFile(sys.argv[2], 'w', zipfile.ZIP_DEFLATED) as update:
    for entry in source.namelist():
        data = source.read(entry)
        if entry == 'metadata.json':
            metadata = json.loads(data)
            metadata['version'] += 1
            metadata['version-name'] = '9.9.9'
            data = json.dumps(metadata).encode()
        elif entry == 'widget.js':
            data += b'\nglobalThis.notiReloadMarker = true;\n'
        update.writestr(entry, data)
PY
cp -r "$here/driver" "$extensions/noti-test@dev"
cp "$here/fake-herdr" "$home/.local/bin/herdr"
cp "$here/fake-hc" "$home/.local/bin/hc"
cp "$here/fake-herdr-app" "$home/.local/bin/herdr-app"
# A settings file, as every user who has opened Settings has. Regression:
# 0.5.20 read it before it could record errors and never loaded with one.
mkdir -p "$home/.config/noti"
printf '{"_about": "shell test"}\n' > "$home/.config/noti/config.json"
# Claude Code is installed, so the welcome test can check the first run
# offers to connect it instead of editing its settings.
mkdir -p "$home/.claude"
# Two sample apps for the app badges row.
mkdir -p "$home/.local/share/applications"
printf '[Desktop Entry]\nType=Application\nName=Chat\nExec=true\nIcon=user-available\n' > "$home/.local/share/applications/noti-sample-chat.desktop"
printf '[Desktop Entry]\nType=Application\nName=Mail\nExec=true\nIcon=mail-unread\n' > "$home/.local/share/applications/noti-sample-mail.desktop"

env -i HOME="$home" PATH=/usr/bin:/bin LANG=C.UTF-8 \
    XDG_CONFIG_HOME="$home/.config" XDG_DATA_HOME="$home/.local/share" \
    XDG_CACHE_HOME="$home/.cache" XDG_RUNTIME_DIR="$work/runtime" \
    NOTI_TEST_DIR="$work/shots" NOTI_TEST_TOOLS="$here" \
    dbus-run-session -- "$here/session.sh"

cat "$work/shots/report.txt" 2>/dev/null || { tail -20 "$work/shots/shell.log"; exit 1; }
# The socket test needs port 47821, which a running Noti holds on a desktop,
# so it may be skipped locally but must pass in CI.
required='rows|placement|welcome|click|teams|media|shortcut|call|menu|seen|tray layout|chat|reload|multiplexer|cover|terminal sessions|row move|update check'
if [ -n "${CI:-}" ]; then
    required="$required|socket|endpoints"
fi
# Every name in the list must pass once.
count="$(printf '%s\n' "$required" | tr '|' '\n' | wc -l | tr -d ' ')"
passes="$(grep -c -E "^($required) test: PASS" "$work/shots/report.txt" || true)"
if grep -q -E '^(ERROR|[a-z ]+ test: FAIL)' "$work/shots/report.txt" || [ "$passes" != "$count" ]; then
    echo "Widget check failed. Shell log:" >&2
    grep -i -E -A6 'noti:|JS ERROR|Error' "$work/shots/shell.log" | tail -40 >&2 || true
    exit 1
fi

mkdir -p "$out"
find "$out" -maxdepth 1 -name '*.png' -delete
cp "$work/shots"/*.png "$out/"
python3 "$here/gallery.py" "$out"
echo "Screenshots written to $out"
