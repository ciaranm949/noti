#!/usr/bin/env python3
"""Builds the README, site and Chrome Web Store images from a capture.

Input: the folder that `noti --capture=FOLDER` wrote (stills/ and seq/), made
by scripts/capture-media.sh. Every input is an image of one of Noti's own
windows showing sample data, so nothing here can contain the real screen.

Output:
  docs/media/   images and GIFs for the README
  site/img/     the site's recordings and layouts picture, on its light and dark
                page colours (site_media)
  store/chrome/ screenshots (1280x800), the small promo tile (440x280) and the icon

The widget windows are transparent with rounded corners, so each is placed on
a calm backdrop with padding and a soft shadow. GIFs are built with ffmpeg and
a generated palette, at 12.5 frames a second.
Usage: python3 scripts/media.py CAPTURE_FOLDER
"""
import json
import pathlib
import shutil
import subprocess
import sys
import tempfile

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

root = pathlib.Path(__file__).resolve().parent.parent
MEDIA = root / 'docs' / 'media'
SITE = root / 'site' / 'img'
STORE = root / 'store' / 'chrome'

DARK = ((44, 46, 58), (26, 27, 35))
LIGHT = ((238, 236, 231), (216, 214, 207))
FLAT_DARK = (34, 36, 46)
ACCENT = (255, 159, 67)
TICK_MS = 80  # 12.5 frames a second
GIF_LIMIT = 1_900_000


# ---- drawing helpers -------------------------------------------------------

def font(size, bold=False):
    names = ['Arial Bold.ttf', 'DejaVuSans-Bold.ttf'] if bold else ['Arial.ttf', 'DejaVuSans.ttf']
    for folder in ('/System/Library/Fonts/Supplemental', '/Library/Fonts', '/usr/share/fonts/truetype/dejavu',
                   'C:/Windows/Fonts'):
        for name in names:
            path = pathlib.Path(folder) / name
            if path.exists():
                return ImageFont.truetype(str(path), size)
    return ImageFont.load_default()


def backdrop(size, colors=DARK, flat=False):
    """A soft vertical gradient, or a flat colour for GIFs (fewer palette colours)."""
    w, h = size
    if flat:
        return Image.new('RGBA', size, colors if isinstance(colors[0], int) else colors[0])
    top, bottom = colors
    column = Image.new('RGB', (1, h))
    for y in range(h):
        t = y / max(1, h - 1)
        column.putpixel((0, y), tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return column.resize(size).convert('RGBA')


def rounded(image, radius):
    """Opaque window images get rounded corners."""
    image = image.convert('RGBA')
    mask = Image.new('L', image.size, 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, image.width - 1, image.height - 1], radius, fill=255)
    image.putalpha(ImageChops.multiply(image.getchannel('A'), mask))
    return image


def place(canvas, image, xy, shadow=0.45, blur=22, drop=12):
    """Pastes an RGBA image with a soft shadow under it."""
    x, y = xy
    if shadow:
        alpha = Image.new('L', canvas.size, 0)
        alpha.paste(image.getchannel('A').point(lambda v: int(v * shadow)), (x, y + drop))
        alpha = alpha.filter(ImageFilter.GaussianBlur(blur))
        black = Image.new('RGBA', canvas.size, (0, 0, 0, 255))
        black.putalpha(alpha)
        canvas.alpha_composite(black)
    canvas.alpha_composite(image, (x, y))


def scaled(image, factor):
    if factor == 1:
        return image
    return image.resize((max(1, round(image.width * factor)), max(1, round(image.height * factor))), Image.LANCZOS)


def fit(image, width=None, height=None):
    factors = []
    if width:
        factors.append(width / image.width)
    if height:
        factors.append(height / image.height)
    return scaled(image, min(factors))


def card(image, pad=72, colors=DARK, factor=1.0):
    """One image centred on a backdrop with padding."""
    image = scaled(image, factor)
    canvas = backdrop((image.width + 2 * pad, image.height + 2 * pad), colors)
    place(canvas, image, (pad, pad))
    return canvas.convert('RGB')


def save(image, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    image.save(path, optimize=True)
    print(f'{path.relative_to(root)}  {image.width}x{image.height}  {path.stat().st_size // 1024} KB')


# ---- GIFs ------------------------------------------------------------------

def load_sequence(folder):
    frames = json.loads((folder / 'frames.json').read_text())
    return [(f['t'], Image.open(folder / f['file']).convert('RGBA')) for f in frames]


def resample(frames):
    """One frame every TICK_MS, taking the latest capture at or before each tick."""
    out = []
    end = frames[-1][0]
    index = 0
    for tick in range(0, end + 1, TICK_MS):
        while index + 1 < len(frames) and frames[index + 1][0] <= tick:
            index += 1
        out.append(frames[index][1])
    return out


def run(*args):
    subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', *map(str, args)], check=True)


def write_gif(images, path, exact=None):
    """ffmpeg with a palette made from the frames themselves. exact is a
    colour, such as the page's, that the palette must hold exactly: its
    nearest palette entries are set to it."""
    with tempfile.TemporaryDirectory() as tmp:
        tmp = pathlib.Path(tmp)
        for n, image in enumerate(images):
            image.convert('RGB').save(tmp / f'f{n:04d}.png')
        run('-framerate', '12.5', '-i', tmp / 'f%04d.png', '-vf', 'palettegen=stats_mode=diff', tmp / 'p.png')
        if exact:
            palette = Image.open(tmp / 'p.png').convert('RGB')
            spots = [(x, y) for y in range(palette.height) for x in range(palette.width)]
            distance = lambda xy: sum((a - b) ** 2 for a, b in zip(palette.getpixel(xy), exact))
            # Entries a shade or two away would be dithered in with it, so they become it too.
            for xy in [min(spots, key=distance)] + [xy for xy in spots if distance(xy) <= 12]:
                palette.putpixel(xy, tuple(exact))
            palette.save(tmp / 'p.png')
        path.parent.mkdir(parents=True, exist_ok=True)
        run('-framerate', '12.5', '-i', tmp / 'f%04d.png', '-i', tmp / 'p.png', '-lavfi',
            'paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle', '-loop', '0', path)
    print(f'{path.relative_to(root)}  {images[0].width}x{images[0].height}  {len(images)} frames  {path.stat().st_size // 1024} KB')


def widget_gif(parts, path, factor=0.9, pad=64, caption=None, size=None, bg=FLAT_DARK):
    """Frames of the widget on a flat backdrop, bottom right corner fixed.

    parts is a list of frame lists; they play one after another. caption, if
    given, is a function from a frame's part number to text drawn at the left;
    size forces the canvas size (the widget is then centred in the right half).
    """
    flat = [frame for part in parts for frame in part]
    width = max(f.width for f in flat)
    height = max(f.height for f in flat)
    for attempt in (factor, factor * 0.85, factor * 0.7):
        ww, hh = round(width * attempt), round(height * attempt)
        cw, ch = size if size else (ww + 2 * pad, hh + 2 * pad)
        left = cw - pad - ww if not size else (cw // 2 + (cw // 2 - ww) // 2)
        top = ch - pad - hh if not size else (ch - hh) // 2
        images = []
        for number, part in enumerate(parts):
            for frame in part:
                canvas = backdrop((cw, ch), bg, flat=True)
                shown = scaled(frame, attempt)
                place(canvas, shown, (left + ww - shown.width, top + hh - shown.height), blur=16, drop=8)
                if caption:
                    draw = ImageDraw.Draw(canvas)
                    draw.text((56, ch // 2), caption(number), font=font(34, True), fill=(240, 240, 245), anchor='lm')
                images.append(canvas)
        write_gif(images, path, exact=bg)
        if path.stat().st_size <= GIF_LIMIT:
            return
        print('  over 2 MB, trying smaller')
    raise SystemExit(f'{path} is still over {GIF_LIMIT} bytes')


# ---- site ------------------------------------------------------------------

# The website's page colours, light and dark (site/style.css --paper).
PAPER = {'': (243, 240, 232), '-dark': (24, 23, 20)}


def corner_gif(frames, path, bg, factor=1.0, pad=56):
    """The widget held in the bottom right corner, as on a screen, while its
    size changes from one layout to another."""
    shown = [scaled(f, factor) for f in frames]
    cw = max(f.width for f in shown) + 2 * pad
    ch = max(f.height for f in shown) + 2 * pad
    images = []
    for frame in shown:
        canvas = Image.new('RGBA', (cw, ch), bg)
        place(canvas, frame, (cw - pad - frame.width, ch - pad - frame.height), blur=14, drop=7)
        images.append(canvas)
    write_gif(images, path, exact=bg)


def site_media(capture):
    """The GIFs and the layouts picture for the website, on each of its page
    colours, so they sit on the page instead of showing as dark tiles."""
    stills = capture / 'stills'
    still = lambda name: Image.open(stills / f'{name}.png').convert('RGBA')
    sequences = {name: resample(load_sequence(capture / 'seq' / name)) for name in ('call', 'list', 'themes', 'weather', 'click-through')}
    for suffix, colour in PAPER.items():
        corner_gif(resample(load_sequence(capture / 'seq' / 'hero')), SITE / f'hero{suffix}.gif', colour)
        for name, frames in sequences.items():
            widget_gif([frames], SITE / f'{name}{suffix}.gif', factor=0.8 if name == 'weather' else 0.9, bg=colour)
        # Standard on the left, compact and strip stacked on the right.
        std = scaled(still('widget-standard'), 0.5)
        small = [scaled(still(n), 0.5) for n in ('widget-compact', 'widget-strip')]
        pad, gap = 56, 44
        right = sum(p.height for p in small) + gap
        height = max(std.height, right)
        width = std.width + gap + max(p.width for p in small)
        canvas = Image.new('RGBA', (width + 2 * pad, height + 2 * pad), colour)
        place(canvas, std, (pad, pad + (height - std.height) // 2), blur=14, drop=8)
        y = pad + (height - right) // 2
        for part in small:
            place(canvas, part, (pad + std.width + gap, y), blur=14, drop=8)
            y += part.height + gap
        save(canvas.convert('RGB'), SITE / f'layouts{suffix}.png')

        # Pictures for the cards that were text only.
        def on_paper(image, name, pad=40, blur=14, drop=8):
            canvas = Image.new('RGBA', (image.width + 2 * pad, image.height + 2 * pad), colour)
            place(canvas, image, (pad, pad), blur=blur, drop=drop)
            save(canvas.convert('RGB'), SITE / f'{name}{suffix}.png')

        on_paper(typing_scene(still('widget-standard'), colour), 'typing')
        on_paper(scaled(still('widget-list-agents'), 1.0), 'multiplexer')
        on_paper(rounded(fit(still('settings-alerts'), width=900), 14), 'quiet')
        on_paper(rounded(fit(still('settings-system'), width=900), 14), 'sync')


def typing_scene(widget, paper):
    """A text editor with the widget faded over the line being typed."""
    light = sum(paper) > 450
    bg, fg, dim = ((250, 249, 246), (60, 62, 72), (190, 190, 196)) if light else ((30, 31, 40), (205, 208, 220), (80, 82, 96))
    w, h = 900, 560
    scene = Image.new('RGBA', (w, h), bg)
    draw = ImageDraw.Draw(scene)
    lines = [(0.55, 0.0), (0.9, 0.0), (0.4, 0.0), (0.7, 0.0), (0.62, 0.0), (0.3, 0.0), (0.5, 0.0)]
    y = 60
    for frac, _ in lines:
        draw.rounded_rectangle([60, y, 60 + int((w - 120) * frac), y + 14], 7, fill=dim)
        y += 44
    caret_x, caret_y = 60 + int((w - 120) * 0.9) + 8, 60 + 44 - 6
    draw.rectangle([caret_x, caret_y, caret_x + 3, caret_y + 26], fill=ACCENT)
    faded = scaled(widget, 0.5)
    faded.putalpha(faded.getchannel('A').point(lambda v: int(v * 0.4)))
    scene.alpha_composite(faded, (w - faded.width - 50, 50))
    return rounded(scene, 14)


# ---- main ------------------------------------------------------------------

def main(capture):
    stills = capture / 'stills'
    seq = capture / 'seq'
    still = lambda name: Image.open(stills / f'{name}.png').convert('RGBA')

    # Widget stills, one per file.
    for name in ('widget-standard', 'widget-call', 'widget-list-prs', 'widget-list-claude', 'widget-list-agents',
                 'widget-list-meeting', 'widget-click-through', 'widget-tray'):
        save(card(still(name)), MEDIA / f'{name}.png')
    save(card(still('widget-light'), colors=LIGHT), MEDIA / 'widget-light.png')

    # The two small layouts on one image, each at half size (they are captured at 2x).
    parts = [scaled(still(n), 0.5) for n in ('widget-compact', 'widget-strip')]
    pad, gap = 56, 44
    canvas = backdrop((max(p.width for p in parts) + 2 * pad, sum(p.height for p in parts) + gap * (len(parts) - 1) + 2 * pad))
    y = pad
    for part in parts:
        place(canvas, part, ((canvas.width - part.width) // 2, y), blur=14, drop=8)
        y += part.height + gap
    save(canvas.convert('RGB'), MEDIA / 'layouts.png')

    # Settings windows and the welcome window.
    settings = {}
    for name in ('integrations', 'appearance', 'weather', 'agents', 'setup', 'alerts', 'system'):
        settings[name] = rounded(fit(still(f'settings-{name}'), width=1400), 18)
        save(card(settings[name], pad=56), MEDIA / f'settings-{name}.png')
    save(card(rounded(fit(still('welcome'), height=800), 18), pad=56), MEDIA / 'welcome.png')

    # Themes in one picture: one frame from each steady stretch of the theme hover sequence.
    frames = load_sequence(seq / 'themes')
    picks, last = [], None
    for index, (t, image) in enumerate(frames):
        colour = image.getpixel((image.width // 2, image.height - 30))
        if last is None or sum(abs(a - b) for a, b in zip(colour, last)) > 24:
            picks.append([])
        picks[-1].append(image)
        last = colour
    shots = [group[len(group) // 2] for group in picks if len(group) >= 3][:6]
    w, h = shots[0].size
    pad, gap = 56, 36
    canvas = backdrop((len(shots) * w + (len(shots) - 1) * gap + 2 * pad, h + 2 * pad))
    for n, image in enumerate(shots):
        place(canvas, image, (pad + n * (w + gap), pad))
    save(fit(canvas, width=1800).convert('RGB'), MEDIA / 'themes.png')

    # GIFs.
    sequences = {name: resample(load_sequence(seq / name)) for name in ('call', 'list', 'themes', 'weather', 'click-through')}
    for name, frames in sequences.items():
        widget_gif([frames], MEDIA / f'{name}.gif', factor=0.8 if name == 'weather' else 0.9)

    # The README's first picture: the settings window with the widget in front.
    canvas = backdrop((1280, 720))
    big = fit(settings['integrations'], width=860)
    place(canvas, big, (70, 84), blur=30, drop=18)
    widget = fit(still('widget-standard'), height=600)
    place(canvas, widget, (1280 - widget.width - 80, 60), blur=30, drop=18)
    save(canvas.convert('RGB'), MEDIA / 'hero.png')

    store(stills, seq)


# ---- Chrome Web Store ------------------------------------------------------

def store(stills, seq):
    still = lambda name: Image.open(stills / f'{name}.png').convert('RGBA')
    size = (1280, 800)
    STORE.mkdir(parents=True, exist_ok=True)
    shutil.copy(root / 'chrome-extension' / 'icons' / 'noti-128.png', STORE / 'icon-128.png')

    def slide(name, headline, lines, widget):
        canvas = backdrop(size)
        draw = ImageDraw.Draw(canvas)
        draw.text((90, 250), headline, font=font(58, True), fill=(255, 255, 255), anchor='lm')
        y = 340
        for line in lines:
            draw.text((90, y), line, font=font(30), fill=(196, 198, 210), anchor='lm')
            y += 46
        draw.rectangle([90, 190, 150, 196], fill=ACCENT)
        shown = fit(widget, width=440, height=620)
        place(canvas, shown, (size[0] - shown.width - 110, (size[1] - shown.height) // 2), blur=30, drop=16)
        save(canvas.convert('RGB'), STORE / name)

    slide('screenshot-1.png', 'Unread counts', ['Teams, Outlook and Gmail,', 'in the Noti widget.'], still('store-counts'))
    slide('screenshot-2.png', 'Incoming Teams calls', ['The caller\'s name appears', 'when the call rings.'], still('store-call'))
    slide('screenshot-3.png', 'Jump to what is new', ['Click Teams to see which', 'sections have something.'], still('store-teams'))
    slide('screenshot-4.png', 'Your next meeting', ['From Outlook on the web,', 'with a countdown.'], still('store-meeting'))

    # Screenshot 5 explains the extension's role: a page, the extension, the Noti app.
    canvas = backdrop(size)
    draw = ImageDraw.Draw(canvas)
    draw.text((640, 150), 'Stays on your computer', font=font(58, True), fill=(255, 255, 255), anchor='mm')
    draw.text((640, 225), 'The extension reads counts from open tabs and gives them to the Noti app.',
              font=font(28), fill=(196, 198, 210), anchor='mm')
    boxes = [('Chrome tab', 'Teams, Outlook, Gmail'), ('Noti for Chrome', 'unread counts, calls'), ('Noti app', '127.0.0.1, this computer')]
    bw, bh, gap = 300, 170, 90
    x0 = (1280 - (3 * bw + 2 * gap)) // 2
    for n, (title, sub) in enumerate(boxes):
        x = x0 + n * (bw + gap)
        draw.rounded_rectangle([x, 330, x + bw, 330 + bh], 22, fill=(52, 54, 68), outline=ACCENT if n == 1 else (84, 86, 104), width=3)
        draw.text((x + bw / 2, 330 + 62), title, font=font(32, True), fill=(255, 255, 255), anchor='mm')
        draw.text((x + bw / 2, 330 + 114), sub, font=font(22), fill=(196, 198, 210), anchor='mm')
        if n < 2:
            ax = x + bw + 14
            draw.line([ax, 415, ax + gap - 28, 415], fill=ACCENT, width=5)
            draw.polygon([(ax + gap - 28, 400), (ax + gap - 28, 430), (ax + gap - 6, 415)], fill=ACCENT)
    draw.text((640, 620), 'Nothing is sent to any server.', font=font(34, True), fill=ACCENT, anchor='mm')
    save(canvas.convert('RGB'), STORE / 'screenshot-5.png')

    # The small promo tile is laid out in HTML, with the site's fonts, and
    # rendered by store/chrome/promo/render.sh from the store-counts still.
    shutil.copy(capture / 'stills' / 'store-counts.png', STORE / 'promo' / 'widget.png')
    subprocess.run(['sh', str(STORE / 'promo' / 'render.sh')], check=True)


if __name__ == '__main__':
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    main(pathlib.Path(sys.argv[1]))
    site_media(pathlib.Path(sys.argv[1]))
