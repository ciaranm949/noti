#!/bin/sh
# Prints where the focused window is when it is fullscreen, so Noti can step
# aside for a video, game or slideshow. X11 only. One line whenever it
# changes, checked every 500 ms:
#   x y width height   the fullscreen window, in screen pixels
#   none               the focused window is not fullscreen
# It exits when the process given as the first argument ends.
parent=$1
last=
while kill -0 "$parent" 2>/dev/null; do
    line=none
    id=$(xprop -root _NET_ACTIVE_WINDOW 2>/dev/null | sed -n 's/.*# \(0x[0-9a-fA-F]*\).*/\1/p')
    if [ -n "$id" ] && [ "$id" != 0x0 ] && xprop -id "$id" _NET_WM_STATE 2>/dev/null | grep -q _NET_WM_STATE_FULLSCREEN; then
        line=$(xwininfo -id "$id" 2>/dev/null | awk '/Absolute upper-left X/ {x = $4} /Absolute upper-left Y/ {y = $4} /^ *Width:/ {w = $2} /^ *Height:/ {h = $2} END {if (w) print x, y, w, h}')
        [ -n "$line" ] || line=none
    fi
    if [ "$line" != "$last" ]; then
        echo "$line"
        last=$line
    fi
    sleep 0.5
done
