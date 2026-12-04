import test from 'node:test';
import assert from 'node:assert/strict';
import {makeBundle, readBundle} from '../transfer.js';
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
    assert.equal(skipped, 7);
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
    assert.equal(back.config.jenkins.url, 'https://j');
});
