import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../chrome-extension/background.js', import.meta.url), 'utf8');

// Runs the real background script with fake Chrome APIs. tabs maps a URL
// pattern's host to the open tabs, and readings are the stored readings.
function runBackground({tabs = {}, readings = {}}) {
    const listeners = {};
    const posted = [];
    const injected = [];
    const on = name => ({addListener: fn => (listeners[name] = fn)});
    const session = {readings, mediaClient: 'client'};
    const chrome = {
        action: {onClicked: on('action')},
        storage: {
            session: {get: async key => ({[key]: session[key]}), set: async values => Object.assign(session, values)},
            local: {get: async () => ({}), set: async () => {}},
        },
        tabs: {
            query: async ({url}) => (url ?? []).flatMap(pattern => tabs[new URL(pattern.replace('/*', '/')).hostname] ?? []),
            onRemoved: on('removed'), onCreated: on('created'), onUpdated: on('updated'),
        },
        scripting: {executeScript: async ({target, files}) => injected.push(`${target.tabId}:${files[0]}`)},
        runtime: {
            getManifest: () => ({version: '1.0.0'}),
            onUpdateAvailable: on('updateAvailable'), onMessage: on('message'), onStartup: on('startup'), onInstalled: on('installed'),
        },
        alarms: {create() {}, onAlarm: on('alarm')},
    };
    const context = {
        chrome, URL, crypto: {randomUUID: () => 'id'}, console,
        WebSocket: class { constructor() { throw new Error('no socket'); } },
        fetch: async (_url, init) => {
            posted.push(JSON.parse(init.body));
            throw new Error('widget not running');
        },
    };
    context.globalThis = context;
    vm.runInNewContext(source, context);
    return {listeners, posted, injected};
}

test('an open Teams tab with no fresh reading reports an unknown count, not 0', async () => {
    const now = Date.now();
    const page = runBackground({
        tabs: {'teams.microsoft.com': [{id: 1}], 'outlook.office.com': [{id: 2}]},
        readings: {
            1: {app: 'teams', count: 4, callAt: now - 10 * 60 * 1000, sections: []},
            2: {app: 'outlook', count: 3, callAt: now, sections: []},
        },
    });
    await page.listeners.startup();
    const state = page.posted.at(-1);
    assert.equal(state.teams.open, true);
    assert.equal(state.teams.count, null);
    assert.equal(state.outlook.count, 3);
    assert.equal(state.gmail.open, false);
});

test('content scripts are started again in tabs open before an update', async () => {
    const page = runBackground({tabs: {'outlook.office.com': [{id: 2}], 'mail.google.com': [{id: 5}]}});
    await page.listeners.installed();
    assert.deepEqual(page.injected, ['2:content.js', '5:webapps.js']);
});
