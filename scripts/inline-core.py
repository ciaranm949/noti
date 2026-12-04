#!/usr/bin/env python3
"""Inlines shared modules from core/ into the GNOME widget at build time.

widget.js is imported from a content-hashed copy of itself, so it cannot
import sibling files. Each line "// @include core/NAME.js" is replaced by
that file with its import lines dropped and "export " removed.

Usage: inline-core.py ROOT WIDGET_JS
"""
import pathlib
import re
import sys

root = pathlib.Path(sys.argv[1])
target = pathlib.Path(sys.argv[2])
out = []
for line in target.read_text().splitlines():
    match = re.fullmatch(r'\s*// @include (core/[\w/-]+\.js)\s*', line)
    if not match:
        out.append(line)
        continue
    source = (root / match.group(1)).read_text()
    out.append(f'// ---- {match.group(1)} ----')
    for core_line in source.splitlines():
        if re.match(r'import\s', core_line):
            continue
        out.append(re.sub(r'^export ', '', core_line))
    out.append(f'// ---- end of {match.group(1)} ----')
target.write_text('\n'.join(out) + '\n')
