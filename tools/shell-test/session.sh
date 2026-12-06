#!/bin/sh
# Runs inside dbus-run-session with a throwaway HOME, so every setting below
# lands in a temporary dconf database, never the user's own.
set -eu
gsettings set org.gnome.shell disable-user-extensions false
gsettings set org.gnome.shell enabled-extensions "['noti@ciaranm949.github.io', 'noti-test@dev']"
gsettings set org.gnome.shell welcome-dialog-last-shown-version '999'
gnome-shell --headless --virtual-monitor 1280x800 > "$NOTI_TEST_DIR/shell.log" 2>&1 &
shell=$!
i=0
while [ ! -e "$NOTI_TEST_DIR/done" ] && [ $i -lt 240 ]; do
    sleep 0.5
    i=$((i + 1))
done
kill "$shell" 2>/dev/null || true
wait "$shell" 2>/dev/null || true
