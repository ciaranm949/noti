#!/usr/bin/env bash
# Static checks that need no running GNOME Shell.
set -euo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
tmp="$(mktemp -d)"
trap 'rm -rf "${tmp:?}"' EXIT

# The slow test suites run side by side; finish waits for each and shows the
# output of any that failed.
pids=()
names=()
background() {
    local name=$1
    shift
    "$@" > "$tmp/$name.txt" 2>&1 &
    pids+=($!)
    names+=("$name")
}
finish() {
    local failed=0 i
    for i in "${!pids[@]}"; do
        if ! wait "${pids[$i]}"; then
            echo "${names[$i]} failed:"
            cat "$tmp/${names[$i]}.txt"
            failed=1
        fi
    done
    [ "$failed" = 0 ] || exit 1
}

echo "JavaScript syntax"
for file in extension widget prefs; do
    cp "$root/gnome-extension/$file.js" "$tmp/$file.mjs"
    node --check "$tmp/$file.mjs"
done
cp "$root/tools/shell-test/driver/extension.js" "$tmp/driver.mjs"
node --check "$tmp/driver.mjs"
for file in "$root"/chrome-extension/*.js; do
    node --check "$file"
done

echo "Shared core and its tests"
for file in "$root"/core/*.js; do
    node --check "$file"
done
node --test "$root"/core/test/*.test.js > "$tmp/core-tests.txt" || { cat "$tmp/core-tests.txt"; exit 1; }
# The GNOME widget with the core inlined, as the build makes it.
cp "$root/gnome-extension/widget.js" "$tmp/widget-built.js"
python3 "$root/scripts/inline-core.py" "$root" "$tmp/widget-built.js"
cp "$tmp/widget-built.js" "$tmp/widget-built.mjs"
node --check "$tmp/widget-built.mjs"
cp "$root/gnome-extension/prefs.js" "$tmp/prefs-built.js"
python3 "$root/scripts/inline-core.py" "$root" "$tmp/prefs-built.js"
cp "$tmp/prefs-built.js" "$tmp/prefs-built.mjs"
node --check "$tmp/prefs-built.mjs"

echo "Setup items match the self test"
# The desktop self test checks the exact list of Setup items, but it runs only
# in the slow app builds. This catches a new item missing from it right away.
python3 - "$root" <<'PY'
import re, sys
root = sys.argv[1]
main = open(f"{root}/desktop/main.js").read()
body = main.split("setupItems() {", 1)[1].split("// One step, on or off.", 1)[0]
# The Mac and AppImage steps are added to the self test's list separately.
keys = [k for k in re.findall(r"\bitem\('([a-z]+)'", body) if k not in ("accessibility", "menu")]
expected = "`" + ",".join(keys) + "${extra}`"
if expected not in open(f"{root}/desktop/lib/selftest.js").read():
    sys.exit("The Setup items in desktop/main.js are " + ",".join(keys) + ", which the setup test in desktop/lib/selftest.js does not expect. Update its list.")
PY

echo "Desktop app"
node "$root/desktop/scripts/prepare.js" > /dev/null
for file in "$root"/desktop/*.js "$root"/desktop/lib/*.js "$root"/desktop/lib/desktop/*.js "$root"/desktop/renderer/*.js "$root"/desktop/scripts/*.js; do
    node --check "$file"
done
background "Desktop tests" node --test "$root"/desktop/test/*.test.js

echo "Website matches the app"
node --check "$root/site/app.js"
node "$root/scripts/site-data.mjs" --check

echo "Python"
for file in "$root/gnome-extension/noti-cli.py" "$root/tools/shell-test/gallery.py" \
    "$root/scripts/inline-core.py" "$root/scripts/test-cli.py" "$root/scripts/test-cli-more.py" "$root/scripts/render-icons.py" \
    "$root/tools/firefox-test/run.py" "$root/scripts/chrome-store-token.py" "$root/scripts/firefox-store-upload.py"; do
    python3 -c 'import ast, sys; ast.parse(open(sys.argv[1]).read())' "$file"
done
background "Python CLI tests" python3 -I "$root/scripts/test-cli.py"
background "More Python CLI tests" python3 -I "$root/scripts/test-cli-more.py"

echo "JSON"
for file in "$root/gnome-extension/metadata.json" "$root/chrome-extension/manifest.json" "$root/desktop/package.json"; do
    python3 -m json.tool "$file" > /dev/null
done

echo "Versions match"
python3 - "$root" <<'PY'
import json, sys
root = sys.argv[1]
shell = json.load(open(f"{root}/gnome-extension/metadata.json"))["version-name"]
chrome = json.load(open(f"{root}/chrome-extension/manifest.json"))["version"]
desktop = json.load(open(f"{root}/desktop/package.json"))["version"]
# The Chrome extension's version moves only when the extension itself changes, because
# each new version goes to the stores for review. It may be older than the app, never newer.
def parts(v):
    return tuple(int(x) for x in v.split("."))
if shell != desktop:
    sys.exit(f"version mismatch: GNOME extension {shell}, desktop app {desktop}")
if parts(chrome) > parts(desktop):
    sys.exit(f"the Chrome extension {chrome} is newer than the desktop app {desktop}")
PY

echo "GSettings schema"
cp -r "$root/gnome-extension/schemas" "$tmp/schemas"
glib-compile-schemas --strict --dry-run "$tmp/schemas"

if command -v shellcheck > /dev/null; then
    echo "Shell scripts"
    shellcheck "$root/install.sh" "$root"/scripts/*.sh "$root"/desktop/scripts/*.sh "$root"/tools/shell-test/*.sh "$root/tools/shell-test/fake-herdr" "$root/gnome-extension/chrome-policy.sh"
else
    echo "shellcheck not installed, skipping shell script checks"
fi

echo "Waiting for the tests"
finish
echo "All checks passed"
