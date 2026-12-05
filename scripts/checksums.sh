#!/usr/bin/env bash
# Writes SHA256SUMS for every file in a folder of release assets, in the
# plain "sha256sum" format: "<hex>  <file name>" per line.
#
# Usage: scripts/checksums.sh FOLDER
set -euo pipefail

dir="${1:-}"
[ -d "$dir" ] || { echo "Usage: $0 FOLDER" >&2; exit 2; }

if command -v sha256sum > /dev/null; then
    sum() { sha256sum "$1"; }
else
    sum() { shasum -a 256 "$1"; }
fi

cd "$dir"
out="$(mktemp)"
trap 'rm -f "$out"' EXIT
# The shell sorts the names, so the file is the same every time. An old SHA256SUMS is not listed in itself.
export LC_ALL=C
for name in *; do
    [ -f "$name" ] || continue
    [ "$name" = SHA256SUMS ] && continue
    sum "$name" >> "$out"
done
[ -s "$out" ] || { echo "No files in $dir" >&2; exit 1; }
cp "$out" SHA256SUMS
echo "Wrote $dir/SHA256SUMS ($(wc -l < SHA256SUMS | tr -d ' ') files)"
