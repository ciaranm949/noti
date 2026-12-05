#!/usr/bin/env python3
"""Development only: a window with a text field that types into itself, for
the shell test's check that the widget sees a real text cursor move."""
import gi

gi.require_version('Gtk', '3.0')
from gi.repository import GLib, Gtk  # noqa: E402

window = Gtk.Window(title='Noti typing test')
window.set_default_size(500, 120)
entry = Gtk.Entry()
window.add(entry)
window.connect('destroy', Gtk.main_quit)
window.show_all()
entry.grab_focus()
words = iter('typing behind the widget, one letter at a time')


def type_one():
    letter = next(words, None)
    if letter is None:
        Gtk.main_quit()
        return False
    entry.insert_text(letter, -1)
    entry.set_position(-1)
    return True


GLib.timeout_add(1500, lambda: GLib.timeout_add(250, type_one) and False)
Gtk.main()
