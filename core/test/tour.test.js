import assert from 'node:assert/strict';
import test from 'node:test';
import {TOUR_LISTS, TOUR_ROWS, TOUR_STEPS, shortcutLabel, stepText} from '../tour.js';

test('shortcuts are written the way each system writes them', () => {
    assert.equal(shortcutLabel('Control+Alt+H', 'darwin'), '⌃⌥H');
    assert.equal(shortcutLabel('Control+Alt+H', 'win32'), 'Ctrl+Alt+H');
    assert.equal(shortcutLabel('', 'linux'), 'its shortcut (none is set)');
});

test('step text fills in shortcuts and the menu', () => {
    const step = TOUR_STEPS.find(s => s.try === 'hidden');
    assert.equal(stepText(step, {'toggle-hidden': 'Control+Alt+H'}, 'linux'),
        'Press Ctrl+Alt+H to hide the widget, then press it again to bring it back.');
    for (const s of TOUR_STEPS)
        assert.doesNotMatch(stepText(s, {}, 'darwin'), /\{/);
});

test('every sample row has a list', () => {
    for (const key of Object.keys(TOUR_ROWS))
        assert.ok(TOUR_LISTS[key]?.length > 0, key);
});
