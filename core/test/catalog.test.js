import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {CATALOG, CATEGORIES, catalogFor, rowAvailable, searchCatalog, statusKind} from '../catalog.js';
import {PROVIDER_LIST} from '../providers.js';
import {WEB_APPS} from '../webapps.js';

test('every service and mail or chat app is in the catalogue', () => {
    const keys = new Set(CATALOG.map(i => i.key));
    for (const key of [...PROVIDER_LIST.map(p => p.key), ...Object.keys(WEB_APPS)])
        assert.ok(keys.has(key), key);
    assert.equal(keys.size, CATALOG.length, 'keys are unique');
});

test('each integration has a category, a line about it and an icon that exists', () => {
    const categories = new Set(CATEGORIES.map(c => c.key));
    for (const item of CATALOG) {
        assert.ok(categories.has(item.category), item.key);
        assert.ok(item.about.length > 10, item.key);
        assert.ok(fs.existsSync(new URL(`../../gnome-extension/icons/${item.icon}-symbolic.svg`, import.meta.url)), item.icon);
    }
});

test('search matches names, descriptions, categories and search words', () => {
    const names = query => searchCatalog(CATALOG, query).map(i => i.key);
    assert.deepEqual(names('slack'), ['slack']);
    assert.ok(names('email').includes('gmail') && names('email').includes('outlook'));
    assert.ok(names('developer').includes('github') && names('developer').includes('sentry'));
    assert.deepEqual(names('JIRA'), ['jira']);
    assert.deepEqual(names('merge pipelines'), ['gitlab']);
    assert.deepEqual(names('nothing like this'), []);
    assert.equal(names('  ').length, CATALOG.length);
});

test('Apple Reminders is only offered on a Mac', () => {
    assert.ok(catalogFor('darwin').some(i => i.key === 'reminders'));
    assert.ok(!catalogFor('win32').some(i => i.key === 'reminders'));
    assert.ok(!catalogFor('gnome').some(i => i.key === 'reminders'));
});

test('status texts sort into on, todo, off, missing and problem', () => {
    for (const text of ['connected', 'ready', '3 pull requests', '0 issues', 'checking…', 'all fine', 'Outlook + 2 links', 'none due'])
        assert.equal(statusKind(text), 'on', text);
    for (const text of ['set up', 'add a token', 'sign in', 'connect', ''])
        assert.equal(statusKind(text), 'todo', text);
    assert.equal(statusKind('off'), 'off');
    assert.equal(statusKind('not installed'), 'missing');
    for (const text of ['token rejected', 'cannot connect', 'link failed', 'sign in again', 'Sentry said 401'])
        assert.equal(statusKind(text), 'problem', text);
});

test('the Chrome extension fits the Chrome Web Store limits', async () => {
    const {readFileSync} = await import('node:fs');
    const manifest = JSON.parse(readFileSync(new URL('../../chrome-extension/manifest.json', import.meta.url), 'utf8'));
    assert.ok(manifest.description.length <= 132, `description is ${manifest.description.length} characters`);
    assert.ok(manifest.name.length <= 75);
});

test('App badges and Apple-only rows are offered only where they can be read', () => {
    assert.ok(!catalogFor('linux').some(i => i.key === 'apps'));
    for (const platform of ['darwin', 'win32', 'gnome'])
        assert.ok(catalogFor(platform).some(i => i.key === 'apps'), platform);
    assert.equal(rowAvailable('apps', 'linux'), false);
    assert.equal(rowAvailable('apps', 'darwin'), true);
    assert.equal(rowAvailable('imessage', 'win32'), false);
    assert.equal(rowAvailable('reminders', 'linux'), false);
    assert.equal(rowAvailable('claude', 'linux'), true);
    assert.equal(rowAvailable('meeting', 'linux'), true);
});

test('Noti for Firefox opens from its Firefox Add-ons page', async () => {
    const {FIREFOX_STORE_URL} = await import('../common.js');
    assert.equal(FIREFOX_STORE_URL, 'https://addons.mozilla.org/en-US/firefox/addon/noti-for-firefox/');
});

test('Noti for Chrome opens from its Chrome Web Store page', async () => {
    const {CHROME_EXTENSION_ID, CHROME_STORE_URL} = await import('../common.js');
    assert.match(CHROME_EXTENSION_ID, /^[a-p]{32}$/);
    assert.equal(CHROME_STORE_URL, `https://chromewebstore.google.com/detail/noti-for-chrome/${CHROME_EXTENSION_ID}`);
});

test('the README integration list names every catalogue entry and nothing else', () => {
    const readme = fs.readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
    const section = readme.slice(readme.indexOf('## Integrations'), readme.indexOf('## Privacy'));
    // "- Name (platforms): what it shows"; the platform note is not part of the name.
    const listed = section.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2).split(':')[0].replace(/ \([^)]*\)$/, ''));
    const named = CATALOG.map(item => item.name);
    assert.deepEqual(named.filter(name => !listed.includes(name)), [], 'missing from the README');
    assert.deepEqual(listed.filter(name => !named.includes(name)), [], 'in the README but not the catalogue');
});
