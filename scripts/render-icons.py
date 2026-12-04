#!/usr/bin/env python3
"""Renders the Chrome extension and desktop app icons from the logo.

Run after changing the logo: python3 scripts/render-icons.py
Needs librsvg's GObject bindings and pycairo, which Ubuntu includes.
"""
import pathlib

import cairo
import gi

gi.require_version('Rsvg', '2.0')
from gi.repository import Rsvg  # noqa: E402

root = pathlib.Path(__file__).resolve().parent.parent


def render(svg, size, path):
    """Renders an SVG file, or SVG text, to a square PNG."""
    handle = Rsvg.Handle.new_from_data(svg.encode()) if svg.lstrip().startswith('<') else Rsvg.Handle.new_from_file(svg)
    surface = cairo.ImageSurface(cairo.FORMAT_ARGB32, size, size)
    area = Rsvg.Rectangle()
    area.x, area.y, area.width, area.height = 0, 0, size, size
    handle.render_document(cairo.Context(surface), area)
    path.parent.mkdir(parents=True, exist_ok=True)
    surface.write_to_png(str(path))
    print(path)


logo = str(root / 'docs' / 'logo' / 'noti.svg')
for size in (16, 32, 48, 128):
    render(logo, size, root / 'chrome-extension' / 'icons' / f'noti-{size}.png')

# The desktop app: its icon, a colour tray icon for Windows, and a black
# template tray icon for the Mac menu bar, which macOS recolours.
desktop = root / 'desktop'
render(logo, 1024, desktop / 'build' / 'icon.png')
for size, name in ((16, 'tray.png'), (32, 'tray@2x.png')):
    render(logo, size, desktop / 'assets' / name)
template = (root / 'gnome-extension' / 'icons' / 'noti-symbolic.svg').read_text().replace('#bebebe', '#000000')
for size, name in ((16, 'trayTemplate.png'), (32, 'trayTemplate@2x.png')):
    render(template, size, desktop / 'assets' / name)
