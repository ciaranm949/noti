#!/usr/bin/env bash
# Builds the GNOME Shell extension zip (with the Chrome extension bundled
# inside it) and a separate Chrome extension zip into dist/.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
uuid="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["uuid"])' "$root/gnome-extension/metadata.json")"
dist="$root/dist"
stage="$(mktemp -d)"
trap 'rm -rf "${stage:?}"' EXIT

rm -rf "${dist:?}"
mkdir -p "$dist"

cp -r "$root/gnome-extension/." "$stage/"
rm -f "$stage/schemas/gschemas.compiled"
find "$stage" -name __pycache__ -type d -prune -exec rm -rf {} +
find "$stage" -name '*.pyc' -delete
cp -r "$root/chrome-extension" "$stage/chrome-extension"
python3 "$root/scripts/inline-core.py" "$root" "$stage/widget.js"
python3 "$root/scripts/inline-core.py" "$root" "$stage/prefs.js"
glib-compile-schemas --strict "$stage/schemas"

(cd "$stage" && zip -qr "$dist/$uuid.shell-extension.zip" .)
(cd "$root/chrome-extension" && zip -qr "$dist/noti-chrome-extension.zip" .)

echo "Built:"
ls -1 "$dist"
