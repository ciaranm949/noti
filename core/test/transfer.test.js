import test from 'node:test';
import assert from 'node:assert/strict';
import {describeImport, isEncryptedExport, joinSalted, makeBundle, passwordProblem, readBundle, readExport, restoredSettings, splitSalted, SETTING_NAMES} from '../transfer.js';
import {MULTIPLEXER_CHOICES} from '../multiplexers.js';
import {mergeConfig} from '../common.js';

test('an export leaves credentials out', () => {
    const config = mergeConfig({
        github: {token: 'ghp_secret', drafts: false}, ticktick: {clientId: 'id', clientSecret: 'shh'},
        calendar: {ics: ['https://secret/link.ics'], outlook: false}, sentry: {token: 't', organization: 'acme'},
    });
    const bundle = makeBundle({theme: 'nord', hiddenRows: ['jobs'], opacity: null, port: 1, size: 'huge'}, config, '2.7.0');
    const text = JSON.stringify(bundle);
    for (const secret of ['ghp_secret', 'shh', 'secret/link', '"t"'])
        assert.ok(!text.includes(secret), secret);
    assert.deepEqual(bundle.settings, {theme: 'nord', hiddenRows: ['jobs'], opacity: null});
    assert.equal(bundle.config.github.drafts, false);
    assert.equal(bundle.config.calendar.outlook, false);
    assert.equal(bundle.config.sentry.organization, 'acme');
    assert.equal(bundle.config.ticktick.clientId, 'id');
});

test('an import keeps only valid, known, non secret values', () => {
    const text = JSON.stringify({kind: 'noti-settings', version: 1, settings: {theme: 'nord', size: 'weird', evil: 1, borderColor: 'red'},
        config: {github: {token: 'stolen', drafts: false, mine: 'yes'}, jenkins: {jobs: ['a'], url: 5}, nonsense: {a: 1}}});
    const {settings, config, skipped} = readBundle(text);
    assert.deepEqual(settings, {theme: 'nord'});
    assert.deepEqual(config, {github: {drafts: false}, jenkins: {jobs: ['a']}});
    assert.equal(skipped, 6);
});

test('an import rejects other files and newer versions', () => {
    assert.throws(() => readBundle('not json'), /not a Noti/);
    assert.throws(() => readBundle('{"kind":"other"}'), /not a Noti/);
    assert.throws(() => readBundle(JSON.stringify({kind: 'noti-settings', version: 99, settings: {}, config: {}})), /newer/);
});

test('an export imports back to the same values', () => {
    const config = mergeConfig({github: {drafts: false}, jenkins: {url: 'https://j', jobs: ['x']}});
    const bundle = makeBundle({theme: 'dracula', margin: 12}, config, '2.7.0');
    const back = readBundle(JSON.stringify(bundle));
    assert.equal(back.skipped, 0);
    assert.equal(back.settings.theme, 'dracula');
    // Server addresses stay put, so saved credentials never follow an imported address.
    assert.equal(back.config.jenkins.url, undefined);
    assert.deepEqual(back.config.jenkins.jobs, ['x']);
});

test('an old size becomes a layout, and the new settings round trip', () => {
    const old = readBundle(JSON.stringify({kind: 'noti-settings', version: 1, settings: {size: 'small'}, config: {}}));
    assert.deepEqual(old.settings, {layout: 'compact'});
    const bundle = makeBundle({layout: 'strip', autoHide: true, dnd: {on: false, schedule: true, from: '12:00', to: '13:00'},
        quiet: {on: true, from: '18:00', to: '08:00'}, alertRules: {jobs: 'urgent'}, rowOrder: ['jobs'], digest: {on: true, hour: 17, last: 'x'},
        snoozed: {jobs: 5}}, mergeConfig({}), '2.8.0');
    assert.equal(bundle.settings.snoozed, undefined);
    const back = readBundle(JSON.stringify(bundle));
    assert.equal(back.skipped, 0);
    assert.equal(back.settings.layout, 'strip');
    assert.deepEqual(back.settings.alertRules, {jobs: 'urgent'});
    const bad = readBundle(JSON.stringify({kind: 'noti-settings', version: 1, settings: {layout: 'huge', dnd: {on: 1}, alertRules: {a: 'nope'}}, config: {}}));
    assert.deepEqual(bad.settings, {});
    assert.equal(bad.skipped, 3);
});

test('an imported Dot layout becomes Standard and retired settings are ignored', () => {
    const read = readBundle(JSON.stringify({kind: 'noti-settings', version: 1, settings: {layout: 'dot', dodgeTyping: true}, config: {}}));
    assert.deepEqual(read.settings, {layout: 'standard'});
    assert.equal(read.skipped, 0);
});

test('an import refuses names that only exist on Object.prototype', () => {
    for (const settings of [{theme: 'constructor'}, {layout: 'toString'}, {layout: ['compact']}, {alertRules: {teams: 'toString'}}]) {
        const text = JSON.stringify({kind: 'noti-settings', version: 1, settings, config: {}});
        const read = readBundle(text);
        assert.deepEqual(read.settings ?? {}, {}, JSON.stringify(settings));
    }
});

const SECRETS = mergeConfig({
    github: {token: 'ghp_secret'}, jenkins: {url: 'https://j', token: 'jtok'}, ticktick: {clientId: 'id', clientSecret: 'shh'},
    calendar: {ics: ['https://secret/link.ics']}, sentry: {token: 'sentrytok', organization: 'acme'},
});
const SIGN_INS = {'mstodo.json': {refresh_token: 'r', access_token: 'a', expires: 5}, 'ticktick.json': {access_token: 't', saved: 1}, 'other.json': {x: 1}};

test('an export has credentials only when asked', () => {
    const plain = JSON.stringify(makeBundle({theme: 'nord'}, SECRETS, '3.0.0'));
    for (const secret of ['ghp_secret', 'jtok', 'shh', 'secret/link', 'sentrytok'])
        assert.ok(!plain.includes(secret), secret);
    assert.ok(!('credentials' in JSON.parse(plain)));
    const bundle = makeBundle({theme: 'nord'}, SECRETS, '3.0.0', SIGN_INS);
    assert.equal(bundle.format, 'noti-export');
    assert.equal(bundle.version, 2);
    const full = JSON.stringify(bundle);
    for (const secret of ['ghp_secret', 'jtok', 'shh', 'secret/link', 'sentrytok'])
        assert.ok(full.includes(secret), secret);
    assert.deepEqual(Object.keys(bundle.credentials.files), ['mstodo.json', 'ticktick.json']);
    // Credentials are kept apart from the plain settings.
    assert.equal(bundle.config.github.token, undefined);
});

test('credentials round trip and describe themselves', () => {
    const back = readBundle(JSON.stringify(makeBundle({theme: 'nord'}, SECRETS, '3.0.0', SIGN_INS)));
    assert.equal(back.hasCredentials, true);
    assert.equal(back.skipped, 0);
    assert.equal(back.config.github.token, 'ghp_secret');
    assert.equal(back.config.ticktick.clientSecret, 'shh');
    assert.deepEqual(back.config.calendar.ics, ['https://secret/link.ics']);
    assert.equal(back.config.sentry.token, 'sentrytok');
    assert.deepEqual(back.files['mstodo.json'], SIGN_INS['mstodo.json']);
    assert.equal(back.config.jenkins.url, undefined);
    assert.match(describeImport(back).join('\n'), /Passwords and tokens: 5 saved in settings and 2 saved sign ins/);
    const without = readBundle(JSON.stringify(makeBundle({theme: 'nord'}, SECRETS, '3.0.0')));
    assert.equal(without.hasCredentials, false);
    assert.equal(without.config.github.token, undefined);
    assert.match(describeImport(without).join('\n'), /No passwords or tokens/);
});

test('bad credentials in a file are dropped', () => {
    const text = JSON.stringify({format: 'noti-export', version: 2, settings: {}, config: {},
        credentials: {config: {github: {token: 5, drafts: false}, nope: {token: 'x'}}, files: {'mstodo.json': {refresh_token: 1}, 'evil.json': {a: 1}}}});
    const back = readBundle(text);
    assert.deepEqual(back.config, {});
    assert.deepEqual(back.files, {});
    assert.equal(back.skipped, 5);
});

test('a version 1 file never brings credentials', () => {
    const back = readBundle(JSON.stringify({kind: 'noti-settings', version: 1, settings: {}, config: {}, credentials: {config: {github: {token: 'x'}}}}));
    assert.equal(back.hasCredentials, false);
    assert.deepEqual(back.config, {});
});

test('text that is not an export reads as a wrong password', () => {
    for (const text of ['\u0001\u0002 garbage', '{"a":1}', '{"kind":"noti-settings","version":1}'])
        assert.throws(() => readExport(text), /Wrong password or not a Noti export/);
    assert.ok(readExport(JSON.stringify(makeBundle({}, SECRETS, '3.0.0'))));
});

test('the encrypted container is told apart and split', () => {
    const file = joinSalted(new Uint8Array(8).fill(7), new Uint8Array(16).fill(9));
    assert.equal(isEncryptedExport(file), true);
    assert.equal(isEncryptedExport(new TextEncoder().encode('{"kind":"noti-settings"}      ')), false);
    const {salt, data} = splitSalted(file);
    assert.deepEqual([...salt], Array(8).fill(7));
    assert.equal(data.length, 16);
    assert.throws(() => splitSalted(new Uint8Array(40)), /Wrong password/);
});

test('a password needs length and a match', () => {
    assert.match(passwordProblem('short', 'short'), /at least 8/);
    assert.match(passwordProblem('longenough', 'different1'), /not the same/);
    assert.equal(passwordProblem('longenough', 'longenough'), '');
});

test('an import ignores setting and credential names from Object.prototype', () => {
    const text = '{"kind":"noti-settings","version":1,"settings":{"toString":true,"constructor":{}},"config":{}}';
    assert.deepEqual(readBundle(text).settings ?? {}, {});
});

test('a restore keeps the summary history and clears a dragged position', () => {
    const current = {digest: {on: false, hour: 9, last: '2026-12-05'}, x: 300, y: 80};
    const out = restoredSettings({digest: {on: true, hour: 18, last: '2020-01-01'}, corner: 2, theme: 'dark'}, current);
    assert.deepEqual(out.digest, {on: true, hour: 18, last: '2026-12-05'});
    // Regression: -1 is a real position now, so "not dragged" is null.
    assert.equal(out.x, null);
    assert.equal(out.y, null);
    assert.equal(out.theme, 'dark');
    assert.deepEqual(restoredSettings({theme: 'dark'}, current), {theme: 'dark'});
});

test('the multiplexer setting takes auto, none and each program, and nothing else', () => {
    for (const value of ['auto', 'none', ...MULTIPLEXER_CHOICES]) {
        const back = readBundle(JSON.stringify(makeBundle({multiplexer: value}, mergeConfig({}), '2.7.0')));
        assert.deepEqual(back.settings, {multiplexer: value}, value);
    }
    for (const value of ['orca ', 'AUTO', 'toString', '', null, true, ['orca']]) {
        const text = JSON.stringify({kind: 'noti-settings', version: 1, settings: {multiplexer: value}, config: {}});
        const read = readBundle(text);
        assert.deepEqual(read.settings ?? {}, {}, JSON.stringify(value));
        assert.equal(read.skipped, 1, JSON.stringify(value));
    }
    assert.ok(SETTING_NAMES.includes('multiplexer'));
});

test('the import summary says 1 setting and 1 integration, not "1 settings"', () => {
    // Regression: counts were always plural.
    const text = describeImport({settings: {theme: 'nord'}, config: {github: {drafts: false}}, files: {}, hasCredentials: false}).join('\n');
    assert.match(text, /^1 setting for how/);
    assert.match(text, /1 integration with changed settings/);
});
