#!/usr/bin/env python3
"""A window for the GNOME cover test."""
import gi

gi.require_version('Gtk', '3.0')
from gi.repository import Gtk  # noqa: E402

window = Gtk.Window(title='Noti cover test')
window.set_default_size(500, 120)
window.connect('destroy', Gtk.main_quit)
window.show_all()
Gtk.main()
