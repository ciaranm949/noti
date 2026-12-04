"""Combines the theme screenshots into one labelled grid image."""
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

THEMES = [
    ('dark', 'Dark'), ('light', 'Light'), ('glass', 'Glass'), ('midnight', 'Midnight'),
    ('nord', 'Nord'), ('dracula', 'Dracula'), ('solarized-dark', 'Solarized Dark'),
    ('solarized-light', 'Solarized Light'), ('gruvbox-dark', 'Gruvbox Dark'),
    ('gruvbox-light', 'Gruvbox Light'), ('catppuccin-mocha', 'Catppuccin Mocha'),
    ('catppuccin-latte', 'Catppuccin Latte'), ('tokyo-night', 'Tokyo Night'),
    ('rose-pine', 'Rosé Pine'), ('monokai', 'Monokai'), ('high-contrast', 'High Contrast'),
]
COLUMNS = 4
LABEL = 22

out = Path(sys.argv[1])
images = [(Image.open(out / f'theme-{key}.png'), name) for key, name in THEMES]
w = max(i.width for i, _ in images)
h = max(i.height for i, _ in images) + LABEL
rows = (len(images) + COLUMNS - 1) // COLUMNS
grid = Image.new('RGB', (w * COLUMNS, h * rows), (36, 36, 40))
draw = ImageDraw.Draw(grid)
try:
    font = ImageFont.truetype('DejaVuSans.ttf', 13)
except OSError:
    font = ImageFont.load_default()
for n, (image, name) in enumerate(images):
    x, y = (n % COLUMNS) * w, (n // COLUMNS) * h
    grid.paste(image, (x + (w - image.width) // 2, y))
    draw.text((x + 10, y + h - LABEL + 3), name, fill=(220, 220, 225), font=font)
grid.save(out / 'themes.png')
for key, _ in THEMES:
    (out / f'theme-{key}.png').unlink()
