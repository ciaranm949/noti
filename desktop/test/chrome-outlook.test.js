import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../../chrome-extension/content.js', import.meta.url), 'utf8');

// Runs the real content script on a fake Outlook page whose calendar service
// answers 401 to a request without a bearer token, as Outlook does.
function runOutlookPage({tokens, preview = '', page = {}}) {
    const logs = [];
    const reports = [];
    const timers = [];
    const requests = [];
    const store = entries => ({
        get length() { return entries.length; },
        key: i => entries[i][0],
        getItem: key => entries.find(e => e[0] === key)?.[1] ?? null,
    });
    const soon = Date.now() + 40 * 60000;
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
        fetch: async (url, init) => {
            requests.push({url, headers: init.headers});
            const ok = /^Bearer \S+$/.test(init.headers.authorization ?? '');
            return {
                ok,
                status: ok ? 200 : 401,
                json: async () => ({Body: {Items: [{
                    Subject: 'Standup', Start: new Date(soon).toISOString().replace('Z', ''),
                    End: new Date(soon + 1800000).toISOString().replace('Z', ''),
                    Location: {DisplayName: 'Microsoft Teams Meeting'}, IsAllDayEvent: false, Preview: preview,
                }]}}),
            };
        },
    };
    context.globalThis = context;
    vm.runInNewContext(source, context);
    return {logs, reports, timers, requests};
}

const msal = (target, secret, minutes) => [
    `msal.1|account|accesstoken-${target.length}`,
    JSON.stringify({credentialType: 'AccessToken', secret, target, expiresOn: String(Math.floor(Date.now() / 1000) + minutes * 60)}),
];
const calendar = 'https://outlook.office.com/Calendars.ReadWrite https://outlook.office.com/Calendars.Read';

test('Outlook meetings are read with the page\'s own bearer token', async () => {
    const page = runOutlookPage({
        tokens: [msal('https://graph.microsoft.com/Mail.Read', 'wrong-audience', 900), msal(calendar, 'calendar-token', 60), msal(calendar + ' x', 'expired', -5)],
        preview: 'Join: https://teams.microsoft.com/meet/123456?p=abc  Meeting ID: 1',
    });
    const refresh = page.timers.find(t => t.ms === 5000);
    await refresh.fn();
    assert.equal(page.requests.length, 1);
    assert.equal(page.requests[0].headers.authorization, 'Bearer calendar-token');
    assert.ok(page.logs.some(line => /calendar: 1 events/.test(line)), page.logs.join('\n'));
    const meeting = page.reports.at(-1).meetings[0];
    assert.equal(meeting.title, 'Standup');
    assert.equal(meeting.joinUrl, 'https://teams.microsoft.com/meet/123456?p=abc');
    // The token is used for the request only.
    assert.ok(!JSON.stringify(page.reports).includes('calendar-token'));
    assert.ok(!page.logs.join('\n').includes('calendar-token'));
});

test('A page with no usable token says so instead of sending a bare request', async () => {
    const page = runOutlookPage({tokens: [msal('https://graph.microsoft.com/Mail.Read', 'other', 60)]});
    await page.timers.find(t => t.ms === 5000).fn();
    assert.ok(page.logs.some(line => /Outlook answered 401 \(no Outlook sign-in token found\)/.test(line)), page.logs.join('\n'));
});

test('A cut-off Teams link in the preview is not used', async () => {
    const page = runOutlookPage({tokens: [msal(calendar, 'calendar-token', 60)], preview: 'Join https://teams.microsoft.com/meet/12'});
    await page.timers.find(t => t.ms === 5000).fn();
    assert.equal(page.reports.at(-1).meetings[0].joinUrl, '');
});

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

test('Meetings are dropped after the calendar fails three times in a row', async () => {
    const tokens = [msal(calendar, 'calendar-token', 60)];
    const page = runOutlookPage({tokens});
    const refresh = page.timers.find(t => t.ms === 5000).fn;
    await refresh();
    assert.equal(page.reports.at(-1).meetings.length, 1);
    // Signed out: the token is gone and Outlook answers 401.
    tokens.length = 0;
    await refresh();
    await refresh();
    assert.equal(page.reports.at(-1).meetings.length, 1);
    await refresh();
    assert.equal(page.reports.at(-1).meetings, null);
});
