#!/usr/bin/env python3
"""Prints where the text cursor of the focused app is on screen, so Noti can
step out of the way while you type behind it. One line whenever it changes:
  x y width height   screen pixels
  none               no text cursor, or the app does not say where it is
It listens to the accessibility bus (AT-SPI) for the text cursor moving and
focus changing. Screen positions are only known on X11: under Wayland an app
does not know where its window is, so this prints none there. It exits when
its input closes.
"""
import os
import sys
import threading

import gi

gi.require_version('Atspi', '2.0')
from gi.repository import Atspi, GLib  # noqa: E402

last = None
focused = None


def say(line):
    global last
    if line != last:
        last = line
        print(line, flush=True)


def report(source):
    try:
        text = source.get_text_iface()
        if text is None:
            say('none')
            return
        offset = text.get_caret_offset()
        box = text.get_character_extents(offset, Atspi.CoordType.SCREEN)
        if box.height <= 0 or box.height > 400 or (box.x == 0 and box.y == 0):
            # At the end of the text there is no character: use the one before.
            if offset > 0:
                box = text.get_character_extents(offset - 1, Atspi.CoordType.SCREEN)
                if box.height > 0 and (box.x or box.y):
                    say(f'{box.x + box.width} {box.y} 1 {box.height}')
                    return
            say('none')
            return
        say(f'{box.x} {box.y} {max(box.width, 1)} {box.height}')
    except GLib.Error:
        say('none')


def editable(source):
    try:
        return source.get_state_set().contains(Atspi.StateType.EDITABLE)
    except GLib.Error:
        return False


def focused_state(source):
    try:
        return source.get_state_set().contains(Atspi.StateType.FOCUSED)
    except GLib.Error:
        return False


def on_event(event):
    global focused
    if event.type.startswith('object:state-changed:focused'):
        if event.detail1:
            focused = event.source if editable(event.source) else None
            if focused is None:
                say('none')
            else:
                report(focused)
        elif event.source == focused:
            focused = None
            say('none')
    elif event.type.startswith('window:deactivate'):
        # Focus may have gone to an app that says nothing, so forget the cursor.
        focused = None
        say('none')
    elif event.type.startswith('object:text-caret-moved') and editable(event.source):
        # A field in the background can move its cursor too: only the focused one counts.
        if event.source == focused or focused_state(event.source):
            focused = event.source
            report(event.source)


def watch_input(loop):
    sys.stdin.read()
    loop.quit()


def main():
    if os.environ.get('WAYLAND_DISPLAY') and not os.environ.get('DISPLAY'):
        say('none')
    Atspi.init()
    listener = Atspi.EventListener.new(on_event)
    listener.register('object:text-caret-moved')
    listener.register('object:state-changed:focused')
    listener.register('window:deactivate')
    loop = GLib.MainLoop()
    threading.Thread(target=watch_input, args=(loop,), daemon=True).start()
    say('none')
    loop.run()
    os._exit(0)


main()
