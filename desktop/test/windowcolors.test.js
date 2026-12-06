import assert from 'node:assert/strict';
import test from 'node:test';

import {windowColors} from '../lib/windowcolors.js';
import {THEMES} from '../shared/core/themes.js';

const parse = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
function luminance(hex) {
    const [r, g, b] = parse(hex).map(v => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a, b) {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
}

test('every theme gives readable window colours', () => {
    for (const id of Object.keys(THEMES)) {
        const c = windowColors(id);
        assert.match(c.bg, /^#[0-9a-f]{6}$/, id);
        assert.ok(contrast(c.text, c.bg) >= 4.5, `${id} text`);
        assert.ok(contrast(c.text, c.panel) >= 4.5, `${id} text on panel`);
        assert.ok(contrast(c.dim, c.bg) >= 3, `${id} dim text`);
        assert.ok(contrast(c.ink, c.bg) >= 4, `${id} accent as text`);
        assert.ok(contrast(c.ok, c.bg) >= 4, `${id} ok`);
        assert.ok(contrast(c.bad, c.bg) >= 4, `${id} bad`);
        assert.ok(contrast(c.accentText, c.accent) >= 4.5, `${id} text on accent`);
    }
});

test('light themes get the light colour scheme and dark ones the dark', () => {
    assert.equal(windowColors('light').scheme, 'light');
    assert.equal(windowColors('solarized-light').scheme, 'light');
    assert.equal(windowColors('dark').scheme, 'dark');
    assert.equal(windowColors('glass').scheme, 'dark');
    assert.equal(windowColors('nope').scheme, 'dark');
});

// Regression: the settings window's toggles, buttons and selection were the
// orange status colour on every neutral theme, Glass included.
test('the windows take their control colour from the theme, not the status accent', () => {
    for (const [id, t] of Object.entries(THEMES))
        assert.equal(windowColors(id).accent, t.ui, id);
    assert.equal(windowColors('glass').accent, '#ffffff');
    assert.equal(windowColors('nord').accent, '#88c0d0');
});

test('the widget heading and underline of an open list use the theme colour', async () => {
    const {readFile} = await import('node:fs/promises');
    const source = await readFile(new URL('../renderer/widget.js', import.meta.url), 'utf8');
    assert.match(source, /'heading', \{color: t\.ui, textDecorationColor: t\.ui\}/);
    assert.doesNotMatch(source, /t\.accent/);
});
