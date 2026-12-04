#!/bin/sh
# Runs the desktop app's self-test on Linux inside a headless GNOME Shell,
# with a throwaway HOME and session bus, so nothing shows on your screen.
# Usage: scripts/linux-self-test.sh OUTPUT_FOLDER
# NOTI_ELECTRON_ARGS adds flags, such as --no-sandbox where AppArmor blocks the sandbox.
# NOTI_APPIMAGE=path tests a built AppImage instead of the source tree.
set -eu
here="$(cd "$(dirname "$0")/.." && pwd)"
out="$(mkdir -p "$1" && cd "$1" && pwd)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -m 700 "$work/run"
node "$here/scripts/prepare.js"
# The inner script expands its own variables inside the new session.
# shellcheck disable=SC2016
HOME="$work" XDG_RUNTIME_DIR="$work/run" XDG_CONFIG_HOME="$work/config" dbus-run-session -- sh -c '
    gnome-shell --headless --wayland --virtual-monitor 1280x800 > "$0/shell.log" 2>&1 &
    shell=$!
    i=0
    while [ ! -S "$XDG_RUNTIME_DIR/wayland-0" ] && [ $i -lt 60 ]; do sleep 0.5; i=$((i + 1)); done
    sleep 2
    status=0
    if [ -n "${NOTI_APPIMAGE:-}" ]; then
        WAYLAND_DISPLAY=wayland-0 "$NOTI_APPIMAGE" --ozone-platform=wayland --disable-gpu ${NOTI_ELECTRON_ARGS:-} --self-test="$0" || status=$?
    else
        WAYLAND_DISPLAY=wayland-0 "$1/node_modules/.bin/electron" --ozone-platform=wayland --disable-gpu ${NOTI_ELECTRON_ARGS:-} "$1" --self-test="$0" || status=$?
    fi
    kill "$shell" 2>/dev/null || true
    wait "$shell" 2>/dev/null || true
    exit $status
' "$out" "$here"
