#!/bin/sh
# Assembles the GitHub Pages site into dist/site/: the static page, fonts and
# images from site/, plus the install scripts as install.sh and install.ps1.
# Pages can serve either dist/site or the site folder after this has run.
#
# Usage: scripts/build-site.sh
set -eu

root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/dist/site"

sh -n "$root/scripts/get.sh"

rm -rf "$out"
mkdir -p "$out"
cp -R "$root/site/." "$out/"
rm -f "$out/img/.gitkeep" "$out/install.sh" "$out/install.ps1"
cp "$root/scripts/get.sh" "$out/install.sh"
cp "$root/scripts/get.ps1" "$out/install.ps1"
# Without this file Pages would run its Jekyll step over the output.
: > "$out/.nojekyll"

# The site folder itself also needs the scripts if it is served directly.
cp "$root/scripts/get.sh" "$root/site/install.sh"
cp "$root/scripts/get.ps1" "$root/site/install.ps1"

for f in hero.gif hero-dark.gif layouts.png call.gif click-through.gif list.gif themes.gif weather.gif; do
    [ -f "$out/img/$f" ] || echo "note: site/img/$f is missing; the page shows a placeholder" >&2
done
echo "Built $out"
