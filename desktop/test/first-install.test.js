import assert from 'node:assert/strict';
import test from 'node:test';

import {Settings} from '../lib/settings.js';
import {TOUR_STEPS} from '../shared/core/tour.js';
import {tmpDir} from './model-fakes.js';

test('only a start with no settings file counts as a new install', () => {
    const dir = tmpDir();
    const first = new Settings(dir);
    assert.equal(first.isNew, true);
    first.set('layout', 'compact');
    assert.equal(new Settings(dir).isNew, false);
});

test('the tour offers the browser extension before it ends', () => {
    const index = TOUR_STEPS.findIndex(step => step.action === 'browser');
    assert.ok(index > 0 && index < TOUR_STEPS.length - 1);
    assert.match(TOUR_STEPS[index].text, /Chrome Web Store/);
});
