import assert from 'node:assert/strict';
import test from 'node:test';

import {SHOW_DELAY_MS, TypingDodge, parseCaret} from '../lib/caret.js';

const widget = {x: 1000, y: 600, width: 200, height: 300};
const still = {x: 50, y: 50};
const at = x => ({x, y: 700, width: 2, height: 18});

test('helper lines', () => {
    assert.deepEqual(parseCaret('10 20 2 18'), {x: 10, y: 20, width: 2, height: 18});
    assert.equal(parseCaret('none'), null);
    assert.equal(parseCaret('1 2 x 4'), null);
});

test('the widget fades while the cursor is behind it and comes back after it leaves', () => {
    const dodge = new TypingDodge();
    assert.equal(dodge.update(at(500), widget, still, 0), false);
    assert.equal(dodge.update(at(990), widget, still, 100), true, 'just before the edge, inside the margin');
    assert.equal(dodge.update(at(1100), widget, still, 200), true);
    assert.equal(dodge.update(at(1300), widget, still, 300), true, 'stays a moment after leaving');
    assert.equal(dodge.update(at(1300), widget, still, 299 + SHOW_DELAY_MS), true);
    assert.equal(dodge.update(at(1300), widget, still, 300 + SHOW_DELAY_MS), false);
    assert.equal(dodge.update(null, widget, still, 2000), false);
});

test('moving the pointer brings it back until the next key', () => {
    const dodge = new TypingDodge();
    assert.equal(dodge.update(at(1100), widget, still, 0), true);
    assert.equal(dodge.update(at(1100), widget, {x: 52, y: 51}, 100), true, 'a tiny wobble is not a move');
    assert.equal(dodge.update(at(1100), widget, {x: 80, y: 50}, 200), false);
    assert.equal(dodge.update(at(1100), widget, {x: 80, y: 50}, 300), false, 'the cursor has not moved');
    assert.equal(dodge.update(at(1108), widget, {x: 80, y: 50}, 400), true, 'a key moves the cursor');
});

test('a cursor that leaves and returns fades it again', () => {
    const dodge = new TypingDodge();
    dodge.update(at(1100), widget, still, 0);
    dodge.update(at(1100), widget, {x: 90, y: 90}, 100);
    assert.equal(dodge.update(at(200), widget, {x: 90, y: 90}, 200), false);
    assert.equal(dodge.update(at(1100), widget, {x: 90, y: 90}, 300), true);
});
