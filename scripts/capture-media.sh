#!/bin/sh
# Rebuilds the README and site images from Noti's own windows and sample data.
#
#   1. Runs the desktop app in capture mode (desktop/lib/capture.js). It seeds
#      sample rows and saves each of its own windows with capturePage. The
#      screen is never captured, and the app runs with an empty home folder and
#      a throwaway data folder, so nothing from this computer can appear.
#   2. scripts/media.py puts the captures on a soft backdrop and builds the
#      GIFs with ffmpeg, writing docs/media/, site/img/ and store/chrome/.
#
# Needs node, Python 3 with Pillow, and ffmpeg. Run it on a desktop session
# (macOS or Windows is best): Electron opens its windows briefly.
# Usage: scripts/capture-media.sh   (or: make media)
set -eu

root="$(cd "$(dirname "$0")/.." && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT

command -v ffmpeg > /dev/null || { echo "ffmpeg is needed" >&2; exit 1; }
python3 -I -c 'import PIL' || { echo "Pillow is needed: pip3 install Pillow" >&2; exit 1; }

# An empty home with the folders of each coding agent, so the Agents page
# shows them as installed.
home="$work/home"
for dir in .claude .codex .gemini .grok .cursor .copilot .config/opencode; do
    mkdir -p "$home/$dir"
done

node "$root/desktop/scripts/prepare.js" > /dev/null
(cd "$root/desktop" && HOME="$home" USERPROFILE="$home" npx electron . --capture="$work/capture")
python3 "$root/scripts/media.py" "$work/capture"
