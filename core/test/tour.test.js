import assert from 'node:assert/strict';
import test from 'node:test';
import {TOUR_LISTS, TOUR_ROWS, TOUR_STEPS, shortcutLabel, stepText, tourTried} from '../tour.js';

test('shortcuts are written the way each system writes them', () => {
    assert.equal(shortcutLabel('Control+Alt+H', 'darwin'), '⌃⌥H');
    assert.equal(shortcutLabel('Control+Alt+H', 'win32'), 'Ctrl+Alt+H');
    assert.equal(shortcutLabel('CommandOrControl+Alt+H', 'darwin'), '⌘⌥H');
    assert.equal(shortcutLabel('CmdOrCtrl+Shift+H', 'darwin'), '⌘⇧H');
    assert.equal(shortcutLabel('CommandOrControl+Alt+H', 'win32'), 'Ctrl+Alt+H');
    assert.equal(shortcutLabel('CmdOrCtrl+Alt+H', 'linux'), 'Ctrl+Alt+H');
    assert.equal(shortcutLabel('', 'linux'), 'its shortcut (none is set)');
});

test('step text fills in shortcuts and the menu', () => {
    const step = TOUR_STEPS.find(s => s.try === 'hidden');
    assert.equal(stepText(step, {'toggle-hidden': 'Control+Alt+H'}, 'linux'),
        'Press Ctrl+Alt+H to hide the widget, then press it again to bring it back.');
    const menu = TOUR_STEPS.find(s => s.title === 'The menu');
    assert.match(stepText(menu, {}, 'gnome'), /icon in the top bar/);
    for (const s of TOUR_STEPS)
        assert.doesNotMatch(stepText(s, {}, 'darwin'), /\{/);
});

test('every sample row has a list', () => {
    for (const key of Object.keys(TOUR_ROWS))
        assert.ok(TOUR_LISTS[key]?.length > 0, key);
});

test('a step is tried once the user does it', () => {
    const start = {openList: null, corner: 3, x: -1, y: -1, hidden: false, ghost: false};
    assert.equal(tourTried('list', start, {...start, openList: 'teams'}, {}), true);
    assert.equal(tourTried('list', start, {...start, openList: 'quick'}, {}), false);
    assert.equal(tourTried('quick', start, {...start, openList: 'quick'}, {}), true);
    assert.equal(tourTried('moved', start, {...start, x: 300, y: 200}, {}), true);
    assert.equal(tourTried('moved', start, start, {}), false);
    // Hidden, then shown again.
    assert.equal(tourTried('hidden', start, {...start, hidden: true}, {hidden: true}), false);
    assert.equal(tourTried('hidden', start, start, {hidden: true}), true);
    assert.equal(tourTried('ghost', start, start, {}), false);
});
