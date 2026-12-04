#!/usr/bin/env bash
# Static checks that need no running GNOME Shell.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp:?}"' EXIT

echo "JavaScript syntax"
for file in extension widget; do
    cp "$root/gnome-extension/$file.js" "$tmp/$file.mjs"
    node --check "$tmp/$file.mjs"
done
cp "$root/tools/shell-test/driver/extension.js" "$tmp/driver.mjs"
node --check "$tmp/driver.mjs"
for file in "$root"/chrome-extension/*.js; do
    node --check "$file"
done

echo "Python"
for file in "$root/gnome-extension/chrome-pack.py" "$root/tools/shell-test/gallery.py"; do
    python3 -c 'import ast, sys; ast.parse(open(sys.argv[1]).read())' "$file"
done

echo "JSON"
for file in "$root/gnome-extension/metadata.json" "$root/chrome-extension/manifest.json"; do
    python3 -m json.tool "$file" > /dev/null
done

echo "Versions match"
python3 - "$root" <<'PY'
import json, sys
root = sys.argv[1]
shell = json.load(open(f"{root}/gnome-extension/metadata.json"))["version-name"]
chrome = json.load(open(f"{root}/chrome-extension/manifest.json"))["version"]
if shell != chrome:
    sys.exit(f"version mismatch: extension {shell}, chrome extension {chrome}")
PY

echo "GSettings schema"
cp -r "$root/gnome-extension/schemas" "$tmp/schemas"
glib-compile-schemas --strict --dry-run "$tmp/schemas"

if command -v shellcheck > /dev/null; then
    echo "Shell scripts"
    shellcheck "$root/install.sh" "$root"/scripts/*.sh "$root"/tools/shell-test/*.sh "$root/tools/shell-test/fake-herdr" "$root/gnome-extension/chrome-policy.sh"
else
    echo "shellcheck not installed, skipping shell script checks"
fi

echo "All checks passed"
