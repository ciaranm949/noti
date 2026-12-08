import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {setupRun, hookFile} from '../cli.js';
import {Model} from '../lib/model.js';
import {atMidday} from './model-fakes.js';
import {readSysfsBattery} from '../lib/localread.js';
import {Multiplexer} from '../lib/multiplexers.js';
import {sampleFlag} from '../lib/util.js';
import {HOOK_APPS} from '../shared/core/hooks.js';
import {MULTIPLEXERS} from '../shared/core/multiplexers.js';

function tmp(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

// A model with only what the digest and meeting code reads.
function bareModel(values, host) {
    const model = Object.create(Model.prototype);
    model.settings = {
        values,
        get: key => values[key],
        set: (key, value) => {
            values[key] = value;
        },
    };
    model.host = host;
    model.tally = {claude: 2};
    model.reminded = new Set();
    model.pulses = {};
    model.alertTimer = null;
    model.emit = () => {};
    return model;
}

const everyDay = {on: false, schedule: false, from: '22:00', to: '07:00'};

test('the daily summary waits out do not disturb and keeps its tally', () => {
    const sent = [];
    const values = {digest: {on: true, hour: 0, last: ''}, dnd: {...everyDay, on: true}, quiet: {on: false, from: '22:00', to: '07:00'}};
    const model = bareModel(values, {notify: (title, body) => sent.push([title, body])});
    model.dailyDigest();
    assert.equal(sent.length, 0);
    assert.equal(values.digest.last, '');
    assert.deepEqual(model.tally, {claude: 2});
    values.dnd = everyDay;
    model.dailyDigest();
    assert.equal(sent.length, 1);
    assert.notEqual(values.digest.last, '');
    assert.deepEqual(model.tally, {});
    clearTimeout(model.alertTimer);
});

test('the meeting reminder pulse follows do not disturb and the alert rule', t => {
    atMidday(t);
    const soon = {title: 'Standup', start: Date.now() + 3 * 60000, location: ''};
    const run = (dnd, rules) => {
        const sent = [];
        const model = bareModel({dnd, alertRules: rules, quiet: {on: false, from: '22:00', to: '07:00'}}, {notify: t => sent.push(t)});
        model.upcoming = () => [soon];
        model.meetingRow();
        clearTimeout(model.alertTimer);
        return {sent, pulsed: 'meeting' in model.pulses};
    };
    assert.deepEqual(run(everyDay, {}), {sent: ['Standup in 3 min'], pulsed: true});
    assert.equal(run({...everyDay, on: true}, {}).pulsed, false);
    assert.equal(run(everyDay, {meeting: 'none'}).pulsed, false);
    assert.equal(run({...everyDay, on: true}, {}).sent.length, 1);
});

test('setup run connects installed agents once and adds no terminal hook', async () => {
    const home = tmp('noti-setup-');
    fs.mkdirSync(path.join(home, ...HOOK_APPS.claude.dir), {recursive: true});
    const done = await setupRun({home, platform: 'linux'});
    assert.ok(done.includes('connected claude'), done.join());
    assert.ok(!done.some(line => /terminal hook/.test(line)), done.join());
    assert.ok(!done.includes('connected codex'));
    assert.ok(fs.existsSync(hookFile('claude', home)));
    assert.deepEqual(await setupRun({home, platform: 'linux'}), []);
    fs.rmSync(home, {recursive: true});
});

test('the Linux battery reader goes on past a broken first battery', () => {
    const base = tmp('noti-bat-');
    fs.mkdirSync(path.join(base, 'BAT0'));
    fs.writeFileSync(path.join(base, 'BAT0', 'capacity'), 'garbage');
    fs.mkdirSync(path.join(base, 'BAT1'));
    fs.writeFileSync(path.join(base, 'BAT1', 'capacity'), '8\n');
    fs.writeFileSync(path.join(base, 'BAT1', 'status'), 'Discharging\n');
    assert.deepEqual(readSysfsBattery(base), {percent: 8, charging: false});
    fs.rmSync(path.join(base, 'BAT0', 'capacity'));
    assert.deepEqual(readSysfsBattery(base), {percent: 8, charging: false});
    fs.rmSync(path.join(base, 'BAT1'), {recursive: true});
    assert.equal(readSysfsBattery(base), null);
    fs.rmSync(base, {recursive: true});
});

test('clicking a herdr desktop agent without its focus command does not mark it seen', async () => {
    const dir = tmp('noti-mux-');
    const spec = {...MULTIPLEXERS.find(m => m.key === 'herdr-core'), bins: {[process.platform]: ['noti-test-no-such-bin']}};
    spec.focus = () => [{bins: ['noti-test-no-such-bin'], args: []}];
    const mux = new Multiplexer(spec, dir);
    const agent = {source: 'herdr-core', pane: 'p1', completion: 5, status: 'done'};
    assert.equal(mux.focusAvailable(), false);
    await mux.focus(agent);
    assert.equal(mux.seen.size, 0);
    assert.equal(agent.status, 'done');
    spec.focus = () => [{bins: [process.execPath], args: ['-e', '0']}];
    assert.equal(mux.focusAvailable(), true);
    await mux.focus(agent);
    assert.equal(mux.seen.size, 1);
    assert.equal(agent.status, 'idle');
    fs.rmSync(dir, {recursive: true});
});

test('the installers leave out the self-test and capture code, and a packaged app ignores their flags', () => {
    // Regression: both shipped in every installer, and --self-test= saved a full-screen screenshot from a packaged app.
    const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'package.json'), 'utf8'));
    for (const file of ['lib/selftest.js', 'lib/capture.js'])
        assert.ok(pkg.build.files.includes(`!${file}`), file);
    const argv = ['electron', '.', '--self-test=/tmp/out', '--capture=/tmp/shots'];
    assert.equal(sampleFlag(argv, false, 'self-test'), '/tmp/out');
    assert.equal(sampleFlag(argv, false, 'capture'), '/tmp/shots');
    assert.equal(sampleFlag(['electron', '.'], false, 'self-test'), null);
    assert.equal(sampleFlag(argv, true, 'self-test'), null);
    assert.equal(sampleFlag(argv, true, 'capture'), null);
});
