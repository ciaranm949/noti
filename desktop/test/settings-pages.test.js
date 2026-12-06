import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

const source = readFileSync(new URL('../renderer/settings.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const section = key => source.slice(source.indexOf(`\n    ${key}: {`), source.indexOf('\n    },', source.indexOf(`\n    ${key}: {`)));

// Keyboard shortcuts and Start at login moved from Appearance to a General page.
test('the General page has Start at login and Keyboard shortcuts, and Appearance does not', () => {
    assert.match(section('general'), /'Start at login'/);
    assert.match(section('general'), /'Keyboard shortcuts'/);
    assert.doesNotMatch(section('appearance'), /'Keyboard shortcuts'|'Start at login'/);
    assert.match(source, /\['Widget', \['setup', 'general', 'appearance',/);
});
