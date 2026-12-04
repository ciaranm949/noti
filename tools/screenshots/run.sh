#!/usr/bin/env bash
# Renders the README screenshots in a headless GNOME Shell with sample data.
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
mkdir -p "$extensions/ash-notify-widget@ash" "$home/.local/bin" "$work/runtime" "$work/shots"
chmod 700 "$work/runtime"
unzip -q "$root/dist/ash-notify-widget@ash.shell-extension.zip" -d "$extensions/ash-notify-widget@ash"
cp -r "$here/driver" "$extensions/ash-notify-shots@dev"
cp "$here/fake-herdr" "$home/.local/bin/herdr"

env -i HOME="$home" PATH=/usr/bin:/bin LANG=C.UTF-8 \
    XDG_CONFIG_HOME="$home/.config" XDG_DATA_HOME="$home/.local/share" \
    XDG_CACHE_HOME="$home/.cache" XDG_RUNTIME_DIR="$work/runtime" \
    ASH_SHOTS_DIR="$work/shots" \
    dbus-run-session -- "$here/session.sh"

cat "$work/shots/report.txt" 2>/dev/null || { tail -20 "$work/shots/shell.log"; exit 1; }
if grep -q -E '^(ERROR|click test: FAIL|reload test: FAIL)' "$work/shots/report.txt" ||
    ! grep -q '^reload test: PASS' "$work/shots/report.txt"; then
    echo "Widget check failed. Shell log:" >&2
    grep -i -E -A6 'ash-notify|JS ERROR|Error' "$work/shots/shell.log" | tail -40 >&2 || true
    exit 1
fi

mkdir -p "$out"
find "$out" -maxdepth 1 -name '*.png' -delete
cp "$work/shots"/*.png "$out/"
python3 "$here/gallery.py" "$out"
echo "Screenshots written to $out"
