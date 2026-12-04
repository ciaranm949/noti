#!/usr/bin/env python3
"""Renders the Chrome extension icons from docs/logo/noti.svg.

Run after changing the logo: python3 scripts/render-icons.py
Needs librsvg's GObject bindings and pycairo, which Ubuntu includes.
"""
import pathlib

import cairo
import gi

gi.require_version('Rsvg', '2.0')
from gi.repository import Rsvg  # noqa: E402

root = pathlib.Path(__file__).resolve().parent.parent
logo = Rsvg.Handle.new_from_file(str(root / 'docs' / 'logo' / 'noti.svg'))
out = root / 'chrome-extension' / 'icons'
out.mkdir(exist_ok=True)
for size in (16, 32, 48, 128):
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    area = Rsvg.Rectangle()
    area.x, area.y, area.width, area.height = 0, 0, size, size
    logo.render_document(cairo.Context(surface), area)
    surface.write_to_png(str(out / f'noti-{size}.png'))
    print(out / f'noti-{size}.png')
