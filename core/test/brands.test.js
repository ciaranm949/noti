import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {BRANDS, iconFor, brandColor, tintFor} from '../brands.js';
import {contrastRatio, validHex} from '../themes.js';
import {CATALOG} from '../catalog.js';
import {SOURCES} from '../common.js';

test('every brand icon file exists and has a valid colour', () => {
    for (const [key, brand] of Object.entries(BRANDS)) {
        const file = new URL(`../../gnome-extension/icons/${brand.icon}-symbolic.svg`, import.meta.url);
        assert.ok(fs.existsSync(file), `${key}: ${brand.icon}`);
        assert.ok(validHex(brand.color), `${key}: ${brand.color}`);
    }
});

test('every brand key is a row or an integration', () => {
    for (const key of Object.keys(BRANDS))
        assert.ok(key in SOURCES || CATALOG.some(c => c.key === key), key);
});

test('iconFor falls back and brandColor is null without a brand', () => {
    assert.equal(iconFor('gitlab', 'prs'), 'brand-gitlab');
    assert.equal(iconFor('teams', 'teams'), 'teams');
    assert.equal(iconFor('nothing', 'chat'), 'chat');
    assert.equal(brandColor('gitlab'), '#fc6d26');
    assert.equal(brandColor('teams'), null);
});

test('contrastRatio is 21 for black on white and 1 for equal colours', () => {
    assert.ok(Math.abs(contrastRatio('#000000', '#ffffff') - 21) < 0.001);
    assert.equal(contrastRatio('#808080', '#808080'), 1);
});

test('tintFor uses the text colour when the brand is hard to see', () => {
    assert.equal(tintFor('github', '#16161c', '#ffffff'), '#ffffff');
    assert.equal(tintFor('github', '#f6f6f8', '#1c1c22'), '#181717');
    assert.equal(tintFor('discord', '#16161c', '#ffffff'), '#5865f2');
    assert.equal(tintFor('teams', '#16161c', '#ffffff'), '#ffffff');
});
