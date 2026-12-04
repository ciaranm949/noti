#!/bin/sh
# Runs inside dbus-run-session with a throwaway HOME, so every setting below
# lands in a temporary dconf database, never the user's own.
set -eu
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "['ash-notify-widget@ash', 'ash-notify-shots@dev']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
gnome-shell --headless --virtual-monitor 1280x800 > "$ASH_SHOTS_DIR/shell.log" 2>&1 &
shell=$!
i=0
while [ ! -e "$ASH_SHOTS_DIR/done" ] && [ $i -lt 180 ]; do
    sleep 0.5
    i=$((i + 1))
done
kill "$shell" 2>/dev/null || true
wait "$shell" 2>/dev/null || true
