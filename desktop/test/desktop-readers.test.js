import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';

import {DesktopReader, badgeCount, emptyState, rowFor} from '../lib/desktop/base.js';
import {desktopReader} from '../lib/desktop/index.js';
import {MacReader, parseDock} from '../lib/desktop/mac.js';
import {WindowsReader, parseBadge, parseCallToast, copyFolder} from '../lib/desktop/windows.js';
import {sandbox} from './support.js';

test('each system gets its reader, and Linux gets one that says it is not supported', () => {
    assert.ok(desktopReader('win32') instanceof WindowsReader);
    assert.ok(desktopReader('darwin') instanceof MacReader);
    const other = desktopReader('linux');
    assert.equal(other.supported, false);
    assert.deepEqual(other.status(), ['not on this system', null]);
    other.start();
    other.stop();
});

test('the reader announces a change only when the state or the error changed', () => {
    const reader = new DesktopReader();
    let changed = 0;
    reader.on('changed', () => changed++);
    reader.setState(emptyState());
    assert.equal(changed, 0);
    const state = emptyState();
    state.teams = {running: true, count: 2, call: null};
    reader.setState(state);
    reader.setState(JSON.parse(JSON.stringify(state)));
    assert.equal(changed, 1);
    reader.setState(state, 'permission');
    assert.equal(changed, 2);
});

test('badge text edge cases', () => {
    assert.equal(badgeCount(null), 0);
    assert.equal(badgeCount('0'), 0);
    assert.equal(badgeCount('None'), 0);
    assert.equal(badgeCount('•'), 1);
    assert.equal(badgeCount(' 5 '), 5);
    assert.equal(rowFor(undefined), null);
    assert.equal(rowFor('Microsoft Outlook'), 'outlook');
});

test('Windows badge payloads: attribute order, case, missing value', () => {
    assert.equal(parseBadge('<badge version="1" value="12"/>'), 12);
    assert.equal(parseBadge('<BADGE VALUE="3"/>'), 3);
    assert.equal(parseBadge('<badge value="Attention"/>'), 1);
    assert.equal(parseBadge('<badge/>'), 0);
    assert.equal(parseBadge(''), 0);
    assert.equal(parseBadge('<badge value="away"/>'), 0);
});

test('Windows call toasts: a caller name is cut to 80 characters, and a toast with no text has an empty caller', () => {
    const long = 'A'.repeat(200);
    assert.equal(parseCallToast(`<toast scenario="incomingCall"><text>${long}</text></toast>`).caller.length, 80);
    assert.deepEqual(parseCallToast('<toast scenario="incomingCall"></toast>'), {caller: ''});
    assert.equal(parseCallToast(''), null);
});

test('Mac Dock output with nothing running gives empty rows, not errors', () => {
    const state = parseDock(JSON.stringify({running: [], dock: [], windows: []}));
    assert.deepEqual(state.teams, {running: false, count: 0, call: null});
    assert.deepEqual(state.apps, []);
});

test('a Teams call window counts only while Teams runs', () => {
    const windows = ['Ann Smith is calling'];
    assert.equal(parseDock(JSON.stringify({running: ['Finder'], dock: [], windows})).teams.call, null);
    assert.deepEqual(parseDock(JSON.stringify({running: ['Microsoft Teams'], dock: [], windows})).teams.call, {caller: 'Ann Smith'});
});

test('Dock badges that are zero or blank add no app, and the largest badge for a row wins', () => {
    const state = parseDock(JSON.stringify({
        running: [], windows: [],
        dock: [{name: 'Notes', label: '0'}, {name: 'Mail', label: ''}, {name: 'Microsoft Teams', label: '2'}, {name: 'Microsoft Teams (work or school)', label: '7'}],
    }));
    assert.deepEqual(state.apps, []);
    assert.equal(state.teams.count, 7);
});

test('Mac reader: a good osascript answer fills the state', async () => {
    const answers = [JSON.stringify({running: ['Microsoft Teams'], dock: [{name: 'Microsoft Teams', label: '3'}], windows: []})];
    const calls = [];
    const reader = new MacReader(async (file, args, options) => {
        calls.push([file, args[0], options.timeout]);
        return answers[0];
    });
    let changed = 0;
    reader.on('changed', () => changed++);
    await reader.poll();
    assert.equal(reader.state.teams.count, 3);
    assert.equal(reader.error, null);
    assert.equal(changed, 1);
    assert.deepEqual(calls, [['/usr/bin/osascript', '-l', 15]]);
    assert.deepEqual(reader.status(), ['Teams running', null]);
});

test('Mac reader: missing Accessibility permission is reported as permission, with a button that opens Settings', async () => {
    const opened = [];
    for (const message of ['osascript: execution error: Not authorised to send Apple events (-1743)', 'assistive access (-25211)', 'osascript is not allowed assistive access']) {
        const reader = new MacReader(async (file, args) => {
            if (file === '/usr/bin/open') {
                opened.push(args[0]);
                return '';
            }
            throw new Error(message);
        });
        await reader.poll();
        assert.equal(reader.error, 'permission', message);
        const [text, action] = reader.status();
        assert.equal(text, 'allow Accessibility');
        action();
        assert.match(opened.at(-1), /^x-apple\.systempreferences:.*Accessibility/);
    }
});

test('Mac reader: any other failure shows empty rows and a plain message; garbage output too; the next poll recovers', async () => {
    let answer = () => {
        throw new Error('osascript: something broke');
    };
    const reader = new MacReader(async () => answer());
    await reader.poll();
    assert.equal(reader.error, 'osascript: something broke');
    assert.deepEqual(reader.status(), ['cannot read the Dock', null]);
    answer = () => 'not json';
    await reader.poll();
    assert.ok(reader.error);
    answer = () => JSON.stringify({running: [], dock: [], windows: []});
    await reader.poll();
    assert.equal(reader.error, null);
});

test('Mac reader: a slow poll is not started twice', async () => {
    let calls = 0;
    let release;
    const reader = new MacReader(() => {
        calls++;
        return new Promise(resolve => {
            release = () => resolve(JSON.stringify({running: [], dock: [], windows: []}));
        });
    });
    const first = reader.poll();
    await reader.poll();
    release();
    await first;
    assert.equal(calls, 1);
});

test('Mac reader: open starts the right app, and unknown rows do nothing', async () => {
    const calls = [];
    const reader = new MacReader(async (file, args) => {
        calls.push(args.join(' '));
        return '';
    });
    reader.open('teams');
    reader.open('facetime');
    reader.open('nothing');
    assert.deepEqual(calls, ['-a Microsoft Teams', '-a FaceTime']);
});

// A copy of the notification database Windows keeps, with the two tables Noti reads.
function notificationDb(file, rows) {
    fs.mkdirSync(path.dirname(file), {recursive: true});
    const db = new DatabaseSync(file);
    db.exec('CREATE TABLE NotificationHandler (RecordId INTEGER PRIMARY KEY, PrimaryId TEXT)');
    db.exec('CREATE TABLE Notification (Id INTEGER PRIMARY KEY, HandlerId INTEGER, Type TEXT, Payload BLOB, ArrivalTime INTEGER)');
    const handlers = new Map();
    for (const row of rows) {
        if (!handlers.has(row.app)) {
            handlers.set(row.app, handlers.size + 1);
            db.prepare('INSERT INTO NotificationHandler VALUES (?, ?)').run(handlers.size, row.app);
        }
        db.prepare('INSERT INTO Notification (HandlerId, Type, Payload, ArrivalTime) VALUES (?, ?, ?, ?)')
            .run(handlers.get(row.app), row.type, Buffer.from(row.payload, 'utf8'), BigInt(row.arrival ?? 0));
    }
    db.close();
}

const filetime = ms => (BigInt(ms) + 11644473600000n) * 10000n;

test('Windows reader: badges, running state and fresh call toasts come from the notification database', async () => {
    const box = sandbox();
    try {
        const reader = new WindowsReader();
        reader.db = path.join(box.root, 'Notifications', 'wpndatabase.db');
        const now = Date.now();
        notificationDb(reader.db, [
            {app: 'MSTeams_8wekyb3d8bbwe!MSTeams', type: 'badge', payload: '<badge value="4"/>'},
            {app: 'MSTeams_8wekyb3d8bbwe!MSTeams', type: 'toast', payload: '<toast scenario="incomingCall"><text>Ann Smith</text></toast>', arrival: filetime(now - 5000)},
            {app: 'Microsoft.OutlookForWindows_8wekyb3d8bbwe!Microsoft.OutlookforWindows', type: 'badge', payload: '<badge value="9"/>'},
            {app: 'WhatsAppDesktop!App', type: 'toast', payload: '<toast><text>Mum</text><text>Incoming call</text></toast>', arrival: filetime(now - 1000)},
            {app: 'SlackTechnologies.Slack!Slack', type: 'badge', payload: '<badge value="2"/>'},
            {app: 'Contoso.Game!App', type: 'badge', payload: '<badge value="busy"/>'},
        ]);
        reader.running = new Set(['ms-teams.exe', 'olk.exe']);
        reader.classicUnread = 0;
        await reader.poll();
        assert.equal(reader.error, null);
        assert.deepEqual(reader.state.teams, {running: true, count: 4, call: {caller: 'Ann Smith'}});
        assert.deepEqual(reader.state.outlook, {running: true, count: 9, call: null});
        // WhatsApp is not running, so its toast is not a call.
        assert.deepEqual(reader.state.whatsapp, {running: false, count: 0, call: null});
        assert.deepEqual(reader.state.apps.map(a => [a.id, a.count]), [['SlackTechnologies.Slack!Slack', 2]]);
        // Regression: an app id without a package hash showed as "Slack!Slack".
        assert.equal(reader.state.apps[0].name, 'Slack');
        assert.deepEqual(reader.status(), ['Teams + Outlook running', null]);
        // No copy of the database is left in the temp folder.
        assert.deepEqual(fs.readdirSync(box.root).filter(n => n.startsWith('noti-')), []);
    } finally {
        box.restore();
    }
});

test('Windows reader: an old call toast no longer rings, and a closed app shows no badge', async () => {
    const box = sandbox();
    try {
        const reader = new WindowsReader();
        reader.db = path.join(box.root, 'wpn.db');
        notificationDb(reader.db, [
            {app: 'MSTeams_8wekyb3d8bbwe!MSTeams', type: 'toast', payload: '<toast scenario="incomingCall"><text>Ann</text></toast>', arrival: filetime(Date.now() - 10 * 60000)},
            {app: 'MSTeams_8wekyb3d8bbwe!MSTeams', type: 'badge', payload: '<badge value="4"/>'},
        ]);
        reader.running = new Set(['ms-teams.exe']);
        await reader.poll();
        assert.equal(reader.state.teams.call, null);
        reader.running = new Set();
        reader.lastStamp = '';
        await reader.poll();
        assert.deepEqual(reader.state.teams, {running: false, count: 0, call: null});
        assert.deepEqual(reader.status(), ['Teams and Outlook closed', null]);
    } finally {
        box.restore();
    }
});

test('Windows reader: classic Outlook unread count raises the Outlook count only while Outlook runs', async () => {
    const box = sandbox();
    try {
        const reader = new WindowsReader();
        reader.db = path.join(box.root, 'wpn.db');
        notificationDb(reader.db, []);
        reader.running = new Set(['outlook.exe']);
        reader.classicUnread = 6;
        await reader.poll();
        assert.deepEqual(reader.state.outlook, {running: true, count: 6, call: null});
        reader.running = new Set();
        reader.lastStamp = '';
        await reader.poll();
        assert.equal(reader.state.outlook.count, 0);
    } finally {
        box.restore();
    }
});

test('Windows reader: a missing or broken notification database is an error state, not a crash, and it recovers', async () => {
    const box = sandbox();
    try {
        const reader = new WindowsReader();
        reader.db = path.join(box.root, 'missing.db');
        await reader.poll();
        assert.match(reader.error, /cannot read notifications/);
        assert.deepEqual(reader.status(), ['cannot read notifications', null]);
        assert.equal(reader.state.teams, null);
        fs.writeFileSync(reader.db, 'this is not a database');
        await reader.poll();
        assert.match(reader.error, /cannot read notifications/);
        fs.rmSync(reader.db);
        notificationDb(reader.db, []);
        await reader.poll();
        assert.equal(reader.error, null);
    } finally {
        box.restore();
    }
});

test('Windows reader: an unchanged database is not read again', async () => {
    const box = sandbox();
    try {
        const reader = new WindowsReader();
        reader.db = path.join(box.root, 'wpn.db');
        notificationDb(reader.db, []);
        const first = await reader.readDatabase();
        assert.equal(await reader.readDatabase(), first, 'the same rows come back without a new copy');
    } finally {
        box.restore();
    }
});

test('Windows reader: the notification database is read off the main thread', async () => {
    // Regression: copying and querying it on the main thread stalled animation, dragging and IPC.
    const box = sandbox();
    try {
        const reader = new WindowsReader();
        reader.db = path.join(box.root, 'wpn.db');
        notificationDb(reader.db, [{app: 'MSTeams_8wekyb3d8bbwe!MSTeams', type: 'badge', payload: '<badge value="3"/>'}]);
        let ticked = false;
        setImmediate(() => {
            ticked = true;
        });
        const rows = await reader.readDatabase();
        assert.ok(ticked, 'the event loop ran while the database was read');
        assert.deepEqual(rows.map(r => [r.app, r.type]), [['MSTeams_8wekyb3d8bbwe!MSTeams', 'badge']]);
        assert.equal(fs.existsSync(copyFolder()), false, 'the copy is removed');
    } finally {
        box.restore();
    }
});

test('Windows reader: a slow poll is not started again until it finishes', async t => {
    // Regression: process polls had no busy guard, so slow runs overlapped and landed out of order.
    t.mock.timers.enable({apis: ['setInterval']});
    const reader = new WindowsReader();
    reader.poll = reader.loadStartApps = reader.pollClassicOutlook = async () => {};
    let calls = 0;
    let finish;
    reader.pollProcesses = () => {
        calls++;
        return new Promise(resolve => {
            finish = resolve;
        });
    };
    reader.start();
    try {
        t.mock.timers.tick(35000);
        assert.equal(calls, 1);
        finish();
        await new Promise(resolve => setImmediate(resolve));
        t.mock.timers.tick(10000);
        assert.equal(calls, 2);
    } finally {
        reader.stop();
    }
});

test('Windows reader: app names come from the Start menu list, or from the id when not listed; Teams is found by its package', () => {
    const reader = new WindowsReader();
    reader.startApps = [{Name: 'Microsoft Teams', AppID: 'MSTeams_8wekyb3d8bbwe!MSTeams'}, {Name: 'Classic Teams', AppID: 'com.squirrel.Teams.Teams'}, {Name: 'Outlook (new)', AppID: 'Microsoft.OutlookForWindows_8wekyb3d8bbwe!Microsoft.OutlookforWindows'}];
    assert.equal(reader.appFor('teams').Name, 'Microsoft Teams');
    assert.equal(reader.appFor('outlook').Name, 'Outlook (new)');
    assert.equal(reader.appFor('whatsapp'), null);
    assert.equal(reader.appFor('imessage'), null);
    assert.equal(reader.nameFor('msteams_8wekyb3d8bbwe!msteams'), 'Microsoft Teams');
    assert.equal(reader.nameFor('Contoso.Notes_8wekyb3d8bbwe!App'), 'Notes');
});

test('Windows reader: the newest call toast wins whatever order the rows come in', async () => {
    // Regression: the last matching row won, so a newer caller listed first was replaced by an older one.
    for (const order of [0, 1]) {
        const box = sandbox();
        try {
            const reader = new WindowsReader();
            reader.db = path.join(box.root, 'wpn.db');
            const now = Date.now();
            const rows = [
                {app: 'MSTeams_8wekyb3d8bbwe!MSTeams', type: 'toast', payload: '<toast scenario="incomingCall"><text>Old Caller</text></toast>', arrival: filetime(now - 30000)},
                {app: 'MSTeams_8wekyb3d8bbwe!MSTeams', type: 'toast', payload: '<toast scenario="incomingCall"><text>New Caller</text></toast>', arrival: filetime(now - 2000)},
            ];
            notificationDb(reader.db, order ? rows.reverse() : rows);
            reader.running = new Set(['ms-teams.exe']);
            await reader.poll();
            assert.deepEqual(reader.state.teams.call, {caller: 'New Caller'}, `order ${order}`);
        } finally {
            box.restore();
        }
    }
});

test('Windows caller names have their XML entities decoded', () => {
    // Regression: "Research &amp; Development" showed with a literal &amp;.
    assert.deepEqual(parseCallToast('<toast scenario="incomingCall"><text>Research &amp; Development</text></toast>'), {caller: 'Research & Development'});
    assert.deepEqual(parseCallToast('<toast scenario="incomingCall"><text>Zo&#235; &#x26; Jo &lt;3 &quot;x&quot; &apos;y&apos;</text></toast>'), {caller: 'Zo\u00eb & Jo <3 "x" \'y\''});
    assert.deepEqual(parseCallToast('<toast><text>A &amp; B is calling</text></toast>'), {caller: 'A & B'});
    assert.deepEqual(parseCallToast('<toast scenario="incomingCall"><text>&amp;lt;</text></toast>'), {caller: '&lt;'}, 'decoded once');
});

test('Windows reader: a notification copy left by a killed Noti is removed at start and on stop', () => {
    // Regression: the copy sat in a random temp folder, so a Noti killed after copying left message text on disk for good.
    const box = sandbox();
    try {
        const reader = new WindowsReader();
        reader.db = path.join(box.root, 'wpn.db');
        notificationDb(reader.db, []);
        reader.poll = () => {};
        reader.loadStartApps = reader.pollProcesses = reader.pollClassicOutlook = async () => {};
        const leave = () => {
            fs.mkdirSync(copyFolder(), {recursive: true});
            fs.writeFileSync(path.join(copyFolder(), 'wpndatabase.db'), 'secret');
        };
        leave();
        reader.start();
        assert.equal(fs.existsSync(copyFolder()), false, 'removed at start');
        leave();
        reader.stop();
        assert.equal(fs.existsSync(copyFolder()), false, 'removed at stop');
    } finally {
        box.restore();
    }
});
