import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {WEB_APPS, parseWebAppEntry, titleCount} from '../webapps.js';
import {SOURCES} from '../common.js';

const read = file => fs.readFileSync(new URL(`../../${file}`, import.meta.url), 'utf8');

test('title counts', () => {
    assert.equal(titleCount('(3) WhatsApp'), 3);
    assert.equal(titleCount('Inbox (12) - me@example.com - Gmail'), 12);
    assert.equal(titleCount('[4] general - Slack'), 4);
    assert.equal(titleCount('3 new items - Acme - Slack'), 3);
    assert.equal(titleCount('• Discord | #general'), 1);
    assert.equal(titleCount('Telegram'), 0);
    assert.equal(titleCount(''), 0);
    assert.equal(titleCount('Q3 (2024) - Slack'), 0);
    assert.equal(titleCount('Roadmap [2] draft - Slack'), 0);
    assert.equal(titleCount('  • (5) Discord'), 5);
});

test('Gmail titles in other languages count', () => {
    assert.equal(titleCount('Posteingang (12) - me@example.com - Gmail'), 12);
    assert.equal(titleCount('Boîte de réception (3) - me@example.com - Gmail'), 3);
    assert.equal(titleCount('Recibidos (1,204) - me@example.com - Gmail'), 1204);
    // A label with a number in it, or no email address after it, is not a count.
    assert.equal(titleCount('Q3 (2024) - me@example.com - Gmail'), 0);
    assert.equal(titleCount('Roadmap (2) draft - Slack'), 0);
});

test('the extension copy of titleCount matches core', () => {
    // A Windows checkout has CRLF line ends.
    const source = read('chrome-extension/webapps.js').replace(/\r\n/g, '\n');
    const start = source.indexOf('function titleCount');
    const end = source.indexOf('\n}\n', start) + 3;
    const copy = new Function(`${source.slice(start, end)}; return titleCount;`)();
    for (const title of ['(3) WhatsApp', 'Inbox (12) - me@example.com - Gmail', '[4] general - Slack', '3 new items - Acme - Slack',
        '• Discord | #general', 'Telegram', '', 'Q3 (2024) - Slack', '  * (5) Discord', '12 unread - Chat',
        'Posteingang (12) - me@example.com - Gmail', 'Boîte de réception (3) - me@example.com - Gmail', 'Roadmap (2) draft - Slack'])
        assert.equal(copy(title), titleCount(title), title);
});

test('entries are sanitised', () => {
    assert.deepEqual(parseWebAppEntry({open: true, count: 4}), {open: true, count: 4, call: null});
    assert.deepEqual(parseWebAppEntry({open: 'yes', count: -1}), {open: false, count: 0, call: null});
    assert.deepEqual(parseWebAppEntry(undefined), {open: false, count: 0, call: null});
    assert.deepEqual(parseWebAppEntry({open: true, count: 0, call: {caller: 'Sam'}}).call, {caller: 'Sam'});
    // An open tab with no fresh reading has an unknown count; a closed one has none.
    assert.equal(parseWebAppEntry({open: true, count: null}).count, null);
    assert.equal(parseWebAppEntry({open: false, count: null}).count, 0);
});

test('the extension repeats the hosts in core/webapps.js', () => {
    const manifest = JSON.parse(read('chrome-extension/manifest.json'));
    const content = read('chrome-extension/webapps.js');
    const background = read('chrome-extension/background.js');
    for (const [key, app] of Object.entries(WEB_APPS)) {
        for (const host of app.hosts) {
            assert.ok(manifest.host_permissions.includes(`https://${host}/*`), `${key} host permission`);
            assert.ok(manifest.content_scripts.some(c => c.js.includes('webapps.js') && c.matches.includes(`https://${host}/*`)), `${key} content script`);
            assert.ok(content.includes(`'${host}': '${key}'`), `${key} in webapps.js`);
            assert.ok(background.includes(`${key}: ['https://${host}/*']`), `${key} in background.js`);
        }
        assert.ok(fs.existsSync(new URL(`../../gnome-extension/icons/${app.icon}-symbolic.svg`, import.meta.url)), `${key} icon`);
        assert.ok(SOURCES[key].webApp);
    }
});

test('counts with thousands separators read whole', () => {
    assert.equal(titleCount('(1,234) Inbox'), 1234);
    assert.equal(titleCount('1,234 new messages'), 1234);
});

// Runs the extension's script on a fake Gmail page and returns the count it reports.
function gmailReport(title, inboxLabel) {
    const reports = [];
    const link = inboxLabel === null ? null : {getAttribute: () => inboxLabel};
    const context = {
        location: {hostname: 'mail.google.com'},
        document: {title, documentElement: {}, querySelector: selector => (selector.includes('#inbox') ? link : null)},
        MutationObserver: class { observe() {} },
        chrome: {runtime: {sendMessage: async message => reports.push(message)}},
        setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0,
    };
    context.globalThis = context;
    vm.runInNewContext(read('chrome-extension/webapps.js'), context);
    return reports.at(-1).count;
}

test('Gmail reads its inbox link in any language, and an unknown count is null', () => {
    assert.equal(gmailReport('Gmail', 'Posteingang 5 ungelesen'), 5);
    assert.equal(gmailReport('Gmail', 'Inbox 1,234 unread'), 1234);
    assert.equal(gmailReport('Gmail', 'Posteingang'), 0);
    assert.equal(gmailReport('Posteingang (4) - me@example.com - Gmail', null), 4);
    assert.equal(gmailReport('Gesendet - me@example.com - Gmail', null), null);
});
