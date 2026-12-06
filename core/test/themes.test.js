import test from 'node:test';
import assert from 'node:assert/strict';
import {OPACITY_MIN, THEMES, contrastOn, contrastRatio, paletteFor, parseHex, rgba, validHex} from '../themes.js';

test('every theme has a name, a hex colour for each role and an opacity between the minimum and 1', () => {
    for (const [id, t] of Object.entries(THEMES)) {
        assert.ok(t.name, id);
        for (const role of ['bg', 'text', 'accent', 'urgent', 'ok', 'ghost', 'ui'])
            assert.ok(validHex(t[role]), `${id}.${role} is ${t[role]}`);
        assert.ok(t.alpha >= OPACITY_MIN && t.alpha <= 1, id);
    }
});

test('body text is readable on every theme background', () => {
    for (const [id, t] of Object.entries(THEMES))
        assert.ok(contrastRatio(t.text, t.bg) >= 4.5, `${id} text contrast ${contrastRatio(t.text, t.bg).toFixed(2)}`);
});

test('text on an accent, urgent, ok or ghost colour is readable on every theme', () => {
    for (const [id, t] of Object.entries(THEMES)) {
        const p = paletteFor(id);
        for (const [fill, on] of [[t.accent, p.accentText], [t.urgent, p.urgentText], [t.ok, p.okText], [t.ghost, p.ghostText], [t.ui, p.uiText]])
            assert.ok(contrastRatio(fill, on) >= 3, `${id}: ${on} on ${fill} is ${contrastRatio(fill, on).toFixed(2)}`);
    }
});

// Regression: the settings window and the open list's heading were the
// orange accent on every neutral theme. Controls and headings now take ui,
// which belongs to the theme and shows on its background.
test('every theme has its own control colour, readable on its background, and the neutral themes do not use the orange accent for it', () => {
    for (const [id, t] of Object.entries(THEMES)) {
        assert.ok(contrastRatio(t.ui, t.bg) >= 3, `${id} ui contrast ${contrastRatio(t.ui, t.bg).toFixed(2)}`);
        assert.equal(paletteFor(id).ui, t.ui);
    }
    for (const id of ['dark', 'light', 'glass'])
        assert.notEqual(THEMES[id].ui, THEMES[id].accent, id);
});

test('parseHex and rgba read #rrggbb colours', () => {
    assert.deepEqual(parseHex('#ff9f43'), [255, 159, 67]);
    assert.deepEqual(parseHex('#000000'), [0, 0, 0]);
    assert.equal(rgba('#102030', 0.5), 'rgba(16, 32, 48, 0.5)');
});

test('contrast ratio runs from 1 for equal colours to 21 for black on white, in either order', () => {
    assert.equal(contrastRatio('#336699', '#336699'), 1);
    assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 1e-9);
    assert.equal(contrastRatio('#000000', '#ffffff'), contrastRatio('#ffffff', '#000000'));
});

test('contrastOn picks white on dark colours and near black on light ones', () => {
    assert.equal(contrastOn('#000000'), '#ffffff');
    assert.equal(contrastOn('#16161c'), '#ffffff');
    assert.equal(contrastOn('#ffffff'), '#111111');
    assert.equal(contrastOn('#ffff00'), '#111111');
});

test('validHex accepts only #rrggbb strings', () => {
    assert.equal(validHex('#AbCdEf'), true);
    for (const bad of ['#fff', 'ffffff', '#ggggggg', '#12345', '#1234567', '', null, undefined, 123, {}])
        assert.equal(validHex(bad), false, String(bad));
});

test('an unknown theme falls back to dark', () => {
    assert.deepEqual(paletteFor('no-such-theme'), paletteFor('dark'));
    assert.deepEqual(paletteFor(undefined), paletteFor('dark'));
});

test('the palette uses the theme background opacity unless the look sets a valid one', () => {
    assert.equal(paletteFor('dark').bg, rgba(THEMES.dark.bg, THEMES.dark.alpha));
    assert.equal(paletteFor('dark', {opacity: 0.5}).bg, rgba(THEMES.dark.bg, 0.5));
    assert.equal(paletteFor('dark', {opacity: 1}).bg, rgba(THEMES.dark.bg, 1));
    assert.equal(paletteFor('dark', {opacity: OPACITY_MIN}).bg, rgba(THEMES.dark.bg, OPACITY_MIN));
    for (const bad of [0.19, 0, -1, 1.5, '0.5', null, NaN])
        assert.equal(paletteFor('dark', {opacity: bad}).bg, rgba(THEMES.dark.bg, THEMES.dark.alpha), String(bad));
});

test('the palette border and locked border use the look colours when they are valid hex', () => {
    const base = paletteFor('nord');
    assert.equal(base.border, rgba(THEMES.nord.text, 0.14));
    assert.equal(base.lockedBorder, THEMES.nord.ghost);
    const custom = paletteFor('nord', {border: '#123456', lockedBorder: '#abcdef'});
    assert.equal(custom.border, '#123456');
    assert.equal(custom.lockedBorder, '#abcdef');
    const bad = paletteFor('nord', {border: 'red', lockedBorder: ''});
    assert.equal(bad.border, base.border);
    assert.equal(bad.lockedBorder, base.lockedBorder);
});

test('the palette derives dim and faint text from the theme text colour', () => {
    const p = paletteFor('light');
    assert.equal(p.dim, rgba(THEMES.light.text, 0.62));
    assert.equal(p.faint, rgba(THEMES.light.text, 0.34));
    assert.equal(p.bgHex, THEMES.light.bg);
});
