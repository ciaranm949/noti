import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../chrome-extension/content.js', import.meta.url), 'utf8');

// Runs the real content script on a fake Outlook page.
function runOutlookPage({tokens = [], page = {}}) {
    const logs = [];
    const reports = [];
    const timers = [];
    const store = entries => ({
        get length() { return entries.length; },
        key: i => entries[i][0],
        getItem: key => entries.find(e => e[0] === key)?.[1] ?? null,
    });
    const context = {
        console: {debug: (...args) => logs.push(args.join(' ')), log() {}},
        location: {hostname: 'outlook.cloud.microsoft', origin: 'https://outlook.cloud.microsoft'},
        document: {title: 'Calendar', cookie: '', documentElement: {}, querySelectorAll: () => [], ...page},
        localStorage: store(tokens),
        sessionStorage: store([]),
        MutationObserver: class { observe() {} },
        chrome: {runtime: {sendMessage: async message => reports.push(message), onMessage: {addListener() {}}}},
        setTimeout: (fn, ms) => timers.push({fn, ms}) && timers.length,
        setInterval: () => 0,
        clearTimeout() {},
    };
    context.globalThis = context;
    vm.runInNewContext(source, context);
    return {logs, reports, timers};
}

// A fake element with attributes and, for an unread badge, one leaf number.
function element(attributes, badge = null) {
    const leaves = badge === null ? [] : [{children: [], textContent: badge}];
    return {
        getAttribute: name => attributes[name] ?? null,
        querySelector: () => null,
        querySelectorAll: () => leaves,
    };
}

test('A German Outlook inbox is found by its folder name and its badge read', () => {
    const inbox = element({'data-folder-name': 'inbox', 'aria-label': 'Posteingang 7 ungelesen', title: 'Posteingang'}, '7');
    const page = runOutlookPage({tokens: [], page: {
        title: 'E-Mail - Outlook', documentElement: {lang: 'de-DE'},
        querySelectorAll: selector => (selector === '[role="treeitem"]' ? [element({title: 'Entwürfe'}), inbox] : []),
    }});
    assert.equal(page.reports.at(-1).count, 7);
});

test('A page with no inbox and no title count reports an unknown count, not 0', () => {
    const page = runOutlookPage({tokens: [], page: {
        title: 'E-Mail - Outlook', documentElement: {lang: 'de-DE'},
        querySelectorAll: selector => (selector.includes('option') ? [element({'aria-label': 'Ungelesen Sam Hallo'})] : []),
    }});
    assert.equal(page.reports.at(-1).count, null);
});
