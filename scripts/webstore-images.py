#!/usr/bin/env python3
"""Draws the Chrome Web Store images from the widget screenshots.

Run after updating docs/screenshots: python3 scripts/webstore-images.py
Writes docs/webstore/screenshot-*.png (1280x800) and promo-small.png (440x280).
"""
import pathlib

from PIL import Image, ImageDraw, ImageFont

root = pathlib.Path(__file__).resolve().parent.parent
shots = root / 'docs' / 'screenshots'
out = root / 'docs' / 'webstore'
out.mkdir(parents=True, exist_ok=True)
BG_TOP, BG_BOTTOM = (34, 34, 46), (14, 14, 20)
ACCENT = (255, 159, 67)


def font(size, bold=False):
    for name in ('DejaVuSans-Bold.ttf' if bold else 'DejaVuSans.ttf',):
        for folder in ('/usr/share/fonts/truetype/dejavu',):
            path = pathlib.Path(folder) / name
            if path.exists():
                return ImageFont.truetype(str(path), size)
    return ImageFont.load_default()


def background(size):
    w, h = size
    image = Image.new('RGB', size)
    draw = ImageDraw.Draw(image)
    for y in range(h):
        t = y / max(1, h - 1)
        draw.line([(0, y), (w, y)], fill=tuple(round(a + (b - a) * t) for a, b in zip(BG_TOP, BG_BOTTOM)))
    return image


def widget(name, height):
    """A widget screenshot without the desktop around it, scaled to a height."""
    image = Image.open(shots / f'{name}.png').convert('RGBA')
    corner = image.getpixel((0, 0))
    mask = Image.new('L', image.size, 0)
    mask.putdata([0 if abs(p[0] - corner[0]) + abs(p[1] - corner[1]) + abs(p[2] - corner[2]) < 24 else 255 for p in image.getdata()])
    image.putalpha(mask)
    image = image.crop(mask.getbbox())
    return image.resize((round(image.width * height / image.height), height), Image.LANCZOS)


def logo(size):
    path = root / 'chrome-extension' / 'icons' / 'noti-128.png'
    return Image.open(path).convert('RGBA').resize((size, size), Image.LANCZOS)


def screenshot(name, title, lines, widgets):
    image = background((1280, 800))
    draw = ImageDraw.Draw(image)
    image.paste(logo(72), (80, 90), logo(72))
    draw.text((170, 100), 'Noti for Chrome', font=font(40, True), fill=(255, 255, 255))
    draw.text((80, 210), title, font=font(34, True), fill=ACCENT)
    y = 280
    for line in lines:
        draw.text((80, y), line, font=font(24), fill=(220, 220, 230))
        y += 40
    x = 1200
    for shot, height in reversed(widgets):
        w = widget(shot, height)
        x -= w.width
        image.paste(w, (x, (800 - w.height) // 2), w)
        x -= 40
    image.save(out / name)
    print(out / name)


screenshot('screenshot-1.png', 'Teams and Outlook at a glance', [
    'Unread Teams chats and Outlook mail,',
    'missed calls and activity, in a small',
    'widget that floats over your desktop.',
], [('widget-all', 600)])
screenshot('screenshot-2.png', 'Never miss a Teams call', [
    'The widget rings with the caller\'s name',
    'and shows even when hidden. One click',
    'brings the call\'s tab forward.',
], [('widget-call', 460)])
screenshot('screenshot-3.png', 'Teams activity in one click', [
    'Chats, activity and missed calls are',
    'listed under Teams. Click one to open',
    'it in your Teams tab.',
], [('widget-teams', 600)])

promo = background((440, 280))
draw = ImageDraw.Draw(promo)
promo.paste(logo(96), (40, 92), logo(96))
draw.text((160, 100), 'Noti', font=font(44, True), fill=(255, 255, 255))
draw.text((160, 160), 'Teams and Outlook', font=font(20), fill=(220, 220, 230))
draw.text((160, 188), 'on your desktop', font=font(20), fill=(220, 220, 230))
promo.save(out / 'promo-small.png')
print(out / 'promo-small.png')
