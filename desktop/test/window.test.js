// The widget's window: where it is saved, status wording, stopping, program lookup.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {Settings} from '../lib/settings.js';
import {PLACEMENT_SETTINGS, which, widgetBounds} from '../lib/util.js';
import {fakeBin, sandbox} from './support.js';
import {makeModel} from './model-fakes.js';

const LEFT = {x: -1920, y: 0, width: 1920, height: 1080};
const MAIN = {x: 0, y: 0, width: 1440, height: 900};
const areaAt = point => (point.x < 0 ? LEFT : MAIN);
const size = {width: 180, height: 120};

test('a spot dropped on a display left of the main one is kept', () => {
    // Regression: negative saved coordinates were treated as "not saved", so a resize sent the widget to its corner.
    const bounds = widgetBounds({x: -1300, y: 350, size, area: MAIN, areaAt});
    assert.deepEqual(bounds, {x: -1300, y: 350, ...size});
});

test('a spot above the main display is kept too, and one past an edge is pulled back inside', () => {
    const ABOVE = {x: 0, y: -1080, width: 1920, height: 1080};
    const above = point => (point.y < 0 ? ABOVE : MAIN);
    assert.deepEqual(widgetBounds({x: 100, y: -500, size, area: MAIN, areaAt: above}), {x: 100, y: -500, ...size});
    assert.equal(widgetBounds({x: -5000, y: 10, size, area: MAIN, areaAt}).x, -1920);
});

test('no saved spot means the corner of the chosen display', () => {
    assert.deepEqual(widgetBounds({x: null, y: null, size, area: LEFT, margin: 8, corner: 3, areaAt}), {x: -1920 + 1920 - 180 - 8, y: 1080 - 120 - 8, ...size});
    assert.deepEqual(widgetBounds({x: undefined, y: 5, size, area: MAIN, margin: 8, corner: 0, areaAt}), {x: 8, y: 8, ...size});
});

test('settings keep negative positions and read the old -1, -1 as unset', () => {
    const {data, restore} = sandbox();
    try {
        const a = new Settings(data);
        assert.equal(a.get('x'), null);
        a.set('x', -1300);
        a.set('y', 350);
        assert.equal(new Settings(data).get('x'), -1300);
        fs.writeFileSync(path.join(data, 'settings.json'), JSON.stringify({x: -1, y: -1}));
        const old = new Settings(data);
        assert.deepEqual([old.get('x'), old.get('y')], [null, null]);
    } finally {
        restore();
    }
});

test('Model.stop clears pending saves, the merged refresh, the alert flash and the To Do sign in', t => {
    // Regression: stop() left these timers to fire, so a save could happen after it.
    t.mock.timers.enable({apis: ['setTimeout']});
    const ctx = makeModel();
    const {model, dir} = ctx;
    model.saveLater('sessions.json', new Map([['a', {id: 'a'}]]));
    model.changed();
    model.pulse('prs');
    model.mstodoTimer = setTimeout(() => {
        throw new Error('sign in timer fired');
    }, 20);
    let refreshed = 0;
    model.refresh = () => refreshed++;
    model.stop();
    const file = path.join(dir, 'sessions.json');
    fs.rmSync(file, {force: true});
    let flashed = 0;
    model.on('view', () => flashed++);
    t.mock.timers.tick(2200);
    assert.equal(fs.existsSync(file), false);
    assert.equal(refreshed, 0);
    assert.equal(flashed, 0);
});

test('the GitHub and Jenkins status say 1 pull request and 1 job', () => {
    // Regression: "1 pull requests".
    const {model} = makeModel({config: {github: {token: 't'}, jenkins: {url: 'http://j'}}});
    model.prs = {items: [{}]};
    assert.equal(model.integrationStatus('github')[0], '1 pull request');
    model.prs = {items: [{}, {}]};
    assert.equal(model.integrationStatus('github')[0], '2 pull requests');
    model.prs = {items: []};
    assert.equal(model.integrationStatus('github')[0], '0 pull requests');
    model.jenkins = {items: [{}]};
    assert.equal(model.integrationStatus('jenkins')[0], '1 job');
    model.jenkins = {items: [{}, {}]};
    assert.equal(model.integrationStatus('jenkins')[0], '2 jobs');
    model.stop();
});

test('which finds programs in ~/.cargo/bin and ~/bin, which a Dock launch lacks', {skip: process.platform === 'win32'}, () => {
    // Regression: only ~/.local/bin and the system folders were searched.
    const {home, restore} = sandbox();
    try {
        for (const dir of ['.cargo/bin', 'bin']) {
            fs.mkdirSync(path.join(home, dir), {recursive: true});
            fakeBin(path.join(home, dir), `tool-${dir.replace(/\W/g, '')}`, 'exit 0');
        }
        assert.equal(which('tool-cargobin'), path.join(home, '.cargo', 'bin', 'tool-cargobin'));
        assert.equal(which('tool-bin'), path.join(home, 'bin', 'tool-bin'));
    } finally {
        restore();
    }
});

test('a change to the corner, margin, spot or display moves the widget', () => {
    // Regression: choosing a corner in Settings saved it but left the widget where it was.
    assert.deepEqual([...PLACEMENT_SETTINGS].sort(), ['corner', 'display', 'margin', 'placement', 'x', 'y']);
    const main = fs.readFileSync(path.join(import.meta.dirname, '..', 'main.js'), 'utf8');
    const handler = main.slice(main.indexOf("this.settings.on('changed'"), main.indexOf('this.model.start();'));
    assert.match(handler, /PLACEMENT_SETTINGS\.includes\(key\)\)\s*this\.repositionSoon\(\)/);
});
