import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {DEFAULT_SETTINGS, SHORTCUTS, Settings} from '../lib/settings.js';
import {layoutFromSize} from '../shared/core/qol.js';
import {sandbox} from './support.js';

test('a first run starts from the defaults and writes nothing until something changes', () => {
    const box = sandbox();
    try {
        const s = new Settings(box.data);
        assert.deepEqual(s.values, DEFAULT_SETTINGS);
        assert.equal(fs.existsSync(path.join(box.data, 'settings.json')), false);
    } finally {
        box.restore();
    }
});

test('every default shortcut is one of the widget\'s actions or a row', () => {
    const names = new Set(SHORTCUTS.map(([name]) => name));
    for (const key of Object.keys(DEFAULT_SETTINGS.shortcuts))
        assert.ok(names.has(key) || key === 'toggle-teams' || key === 'toggle-agents', key);
    for (const key of ['toggle-hidden', 'toggle-ghost', 'quick', 'toggle-dnd', 'toggle-auto-hide'])
        assert.ok(DEFAULT_SETTINGS.shortcuts[key], key);
});

test('a changed setting is saved, announced once, and read back by the next start', () => {
    const box = sandbox();
    try {
        const s = new Settings(box.data);
        const events = [];
        s.on('changed', key => events.push(key));
        s.set('theme', 'light');
        s.set('theme', 'light');
        assert.deepEqual(events, ['theme']);
        assert.equal(new Settings(box.data).get('theme'), 'light');
        assert.deepEqual(fs.readdirSync(box.data), ['settings.json']);
    } finally {
        box.restore();
    }
});

test('setting an equal object or array is not a change', () => {
    const box = sandbox();
    try {
        const s = new Settings(box.data);
        let n = 0;
        s.on('changed', () => n++);
        s.set('dnd', {...DEFAULT_SETTINGS.dnd});
        s.set('hiddenRows', ['whatsapp']);
        assert.equal(n, 0);
        s.set('hiddenRows', []);
        assert.equal(n, 1);
    } finally {
        box.restore();
    }
});

test('toggle flips a switch both ways', () => {
    const box = sandbox();
    try {
        const s = new Settings(box.data);
        s.toggle('ghost');
        assert.equal(s.get('ghost'), true);
        s.toggle('ghost');
        assert.equal(s.get('ghost'), false);
    } finally {
        box.restore();
    }
});

test('a broken, empty or wrong-shaped settings file falls back to the defaults', () => {
    const box = sandbox();
    try {
        for (const text of ['{{{', '', 'null', '[1,2]', '"text"', '42']) {
            fs.writeFileSync(path.join(box.data, 'settings.json'), text);
            assert.deepEqual(new Settings(box.data).values, DEFAULT_SETTINGS, text);
        }
    } finally {
        box.restore();
    }
});

test('a broken settings file is kept as settings.json.bad and reported, so the next save does not overwrite it', () => {
    // Regression: a broken file silently reset to the defaults, and the next save replaced it.
    const box = sandbox();
    const said = [];
    const error = console.error;
    console.error = message => said.push(message);
    try {
        const file = path.join(box.data, 'settings.json');
        fs.writeFileSync(file, '{"theme": "light",');
        const s = new Settings(box.data);
        assert.deepEqual(s.values, DEFAULT_SETTINGS);
        assert.equal(fs.readFileSync(`${file}.bad`, 'utf8'), '{"theme": "light",');
        assert.equal(fs.existsSync(file), false);
        assert.match(said.join('\n'), /settings\.json\.bad/);
        s.set('theme', 'dark-blue');
        assert.equal(fs.readFileSync(`${file}.bad`, 'utf8'), '{"theme": "light",', 'a save leaves the broken file alone');
    } finally {
        console.error = error;
        box.restore();
    }
});

test('settings saved by an older version gain the new keys, and nested ones merge key by key', () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.data, 'settings.json'), JSON.stringify({
            theme: 'light', dnd: {on: true}, quiet: {from: '22:00'}, shortcuts: {quick: 'Control+Alt+W'}, digest: {hour: 9},
        }));
        const s = new Settings(box.data);
        assert.equal(s.get('theme'), 'light');
        assert.deepEqual(s.get('dnd'), {...DEFAULT_SETTINGS.dnd, on: true});
        assert.deepEqual(s.get('quiet'), {...DEFAULT_SETTINGS.quiet, from: '22:00'});
        assert.deepEqual(s.get('digest'), {...DEFAULT_SETTINGS.digest, hour: 9});
        assert.equal(s.get('shortcuts').quick, 'Control+Alt+W');
        assert.equal(s.get('shortcuts')['toggle-dnd'], 'Control+Alt+D');
        assert.equal(s.get('shortcuts')['toggle-auto-hide'], 'Control+Alt+S');
        assert.equal(s.get('multiplexer'), 'auto');
    } finally {
        box.restore();
    }
});

test('the old Size setting becomes the layout, and a saved layout wins over it', () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.data, 'settings.json'), JSON.stringify({size: 'compact'}));
        const migrated = new Settings(box.data);
        assert.equal(migrated.get('size'), 100);
        assert.equal(migrated.get('layout'), layoutFromSize('compact'));
        fs.writeFileSync(path.join(box.data, 'settings.json'), JSON.stringify({size: 'compact', layout: 'minimal'}));
        assert.equal(new Settings(box.data).get('layout'), 'minimal');
    } finally {
        box.restore();
    }
});

test('a saved Dot layout, which was removed, becomes Standard', () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.data, 'settings.json'), JSON.stringify({layout: 'dot'}));
        assert.equal(new Settings(box.data).get('layout'), 'standard');
    } finally {
        box.restore();
    }
});

test('retired settings are dropped', () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.data, 'settings.json'), JSON.stringify({fadeOnHover: true, fadeOnHoverDefault: true, dodgeTyping: true}));
        const s = new Settings(box.data);
        assert.equal(s.get('fadeOnHover'), undefined);
        assert.equal(s.get('fadeOnHoverDefault'), undefined);
        assert.equal(s.get('dodgeTyping'), undefined);
    } finally {
        box.restore();
    }
});

test('a saved row order from before Weather gets Weather first', () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.data, 'settings.json'), JSON.stringify({rowOrder: ['teams', 'agents']}));
        assert.equal(new Settings(box.data).get('rowOrder')[0], 'weather');
    } finally {
        box.restore();
    }
});

test('the first start does not share default objects between instances', () => {
    // Regression: nested defaults (snoozed, hiddenRows) were shared, so an in-place change leaked into every new Settings.
    const a = sandbox();
    try {
        const one = new Settings(a.data);
        one.get('snoozed').teams = 123;
        assert.deepEqual(new Settings(a.data).get('snoozed'), {}, 'the shared defaults are not changed by one instance');
    } finally {
        a.restore();
    }
});

test('a settings file that cannot be written is reported, the value still changes, and Noti keeps running', () => {
    const box = sandbox();
    const errors = [];
    const original = console.error;
    console.error = m => errors.push(m);
    try {
        // The data folder is a file, so nothing can be created in it.
        const blocked = path.join(box.root, 'blocked');
        fs.writeFileSync(blocked, 'x');
        const s = new Settings(path.join(blocked, 'sub'));
        let changed = 0;
        s.on('changed', () => changed++);
        s.set('theme', 'light');
        assert.equal(s.get('theme'), 'light');
        assert.equal(changed, 1);
        assert.match(errors.join('\n'), /cannot save settings/);
    } finally {
        console.error = original;
        box.restore();
    }
});
