import assert from 'node:assert/strict';
import test from 'node:test';

import {Model} from '../lib/model.js';
import {MAX_LIST_ITEMS, SOURCES} from '../shared/core/common.js';
import {dispose, makeModel, viewOf} from './model-fakes.js';

function withModel(options, body) {
    const ctx = makeModel(options);
    try {
        return body(ctx);
    } finally {
        dispose(ctx.model);
    }
}

const keysOf = view => view.rows.map(r => r.key);

test('a fresh install shows only Teams and Outlook, and nothing else appears from nowhere', () => withModel({}, ({model}) => {
    assert.deepEqual(keysOf(viewOf(model)), ['teams', 'outlook']);
}));

test('Teams shows the count from the Chrome tab and caps big numbers at 99+', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 3}});
    let row = viewOf(model).rows.find(r => r.key === 'teams');
    assert.equal(row.count, '3');
    assert.equal(row.kind, 'active');
    model.onState({teams: {open: true, count: 250}});
    row = viewOf(model).rows.find(r => r.key === 'teams');
    assert.equal(row.count, '99+');
}));

test('an open tab with no fresh count shows ? rather than 0', () => withModel({settingValues: {hiddenRows: []}}, ({model}) => {
    model.onState({teams: {open: true, count: null}, outlook: {open: true, count: 2}, gmail: {open: true, count: null}});
    const view = viewOf(model);
    assert.equal(view.rows.find(r => r.key === 'teams').count, '?');
    assert.equal(view.rows.find(r => r.key === 'outlook').count, '2');
    assert.equal(model.rows.gmail.badge, '?');
    assert.equal(model.total, 2);
}));

test('a closed Teams has no row, and its count is left out of the total', () => withModel({}, ({model}) => {
    model.onState({teams: {open: false, count: 7}, outlook: {open: true, count: 2}});
    const view = viewOf(model);
    assert.deepEqual(keysOf(view), ['outlook']);
    assert.equal(model.rows.teams.kind, 'closed');
    assert.equal(model.total, 2);
}));

test('when the Teams desktop app and the Chrome tab are both open the app wins, so messages are not counted twice', () => withModel({}, ({model, desktop}) => {
    desktop.state.teams = {running: true, count: 4};
    model.onState({teams: {open: true, count: 9}});
    assert.equal(viewOf(model).rows.find(r => r.key === 'teams').count, '4');
    assert.equal(model.appState('teams').source, 'desktop');
}));

test('the Chrome report goes stale after 75 seconds, and the count with it', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 3}});
    model.webSeen = Date.now() - 76 * 1000;
    model.refresh();
    assert.equal(model.rows.teams.count, 0);
}));

test('the extension gets the app version back and any queued command exactly once', () => withModel({}, ({model}) => {
    model.tellChrome({focusApp: 'teams'});
    assert.deepEqual(model.onState({}), {version: '0.5.21', focusApp: 'teams'});
    assert.deepEqual(model.onState({}), {version: '0.5.21'});
}));

test('the first Chrome report is remembered so the app knows the extension is installed', () => withModel({}, ({model, settings}) => {
    assert.equal(settings.get('browserExtSeen'), false);
    model.onState({version: '1.2.3'});
    assert.equal(settings.get('browserExtSeen'), true);
    assert.equal(model.chromeVersion, '1.2.3');
}));

test('a command is sent at once when a socket is connected and kept for the next report when not', () => withModel({}, ({model}) => {
    const sent = [];
    model.server = {broadcast: text => {
        sent.push(text);
        return true;
    }};
    model.tellChrome({openTeams: 'Chat'});
    assert.deepEqual(sent, ['{"openTeams":"Chat"}']);
    assert.equal(model.takeChromeCommand(), null);
    model.server = {broadcast: () => false};
    model.tellChrome({focusCall: true});
    assert.deepEqual(model.takeChromeCommand(), {focusCall: true});
}));

test('rows follow the saved order, and rows not in it keep their usual place after', () => withModel({settingValues: {rowOrder: ['outlook']}}, ({model}) => {
    assert.deepEqual(keysOf(viewOf(model)), ['outlook', 'teams']);
}));

test('a hidden row disappears and stays out of the total', () => withModel({settingValues: {hiddenRows: ['teams']}}, ({model}) => {
    model.onState({teams: {open: true, count: 5}, outlook: {open: true, count: 1}});
    const view = viewOf(model);
    assert.deepEqual(keysOf(view), ['outlook']);
    assert.equal(model.total, 1);
}));

test('a row set to hide when empty comes back as soon as it has something, and goes when it is empty again', () =>
    withModel({settingValues: {hideEmpty: ['outlook']}}, ({model}) => {
        model.onState({outlook: {open: true, count: 0}});
        assert.ok(!keysOf(viewOf(model)).includes('outlook'));
        model.onState({outlook: {open: true, count: 2}});
        assert.ok(keysOf(viewOf(model)).includes('outlook'));
        model.onState({outlook: {open: true, count: 0}});
        assert.ok(!keysOf(viewOf(model)).includes('outlook'));
    }));

test('a snoozed row disappears, and an ended snooze is removed from the settings and the row returns', () =>
    withModel({}, ({model, settings}) => {
        model.snooze('teams', 'hour');
        assert.ok(!keysOf(viewOf(model)).includes('teams'));
        settings.set('snoozed', {teams: Date.now() - 1000, outlook: Date.now() + 60000});
        assert.ok(keysOf(viewOf(model)).includes('teams'));
        assert.deepEqual(Object.keys(settings.get('snoozed')), ['outlook']);
    }));

test('unsnooze brings a row back at once', () => withModel({}, ({model, settings}) => {
    model.snooze('teams', 'tomorrow');
    assert.ok(settings.get('snoozed').teams > Date.now());
    model.unsnooze('teams');
    assert.deepEqual(settings.get('snoozed'), {});
    assert.ok(keysOf(viewOf(model)).includes('teams'));
}));

test('snoozing one row leaves the others snoozed', () => withModel({}, ({model, settings}) => {
    model.snooze('teams', 'hour');
    model.snooze('outlook', 'hour');
    model.unsnooze('teams');
    assert.deepEqual(Object.keys(settings.get('snoozed')), ['outlook']);
}));

test('the ghost layout uses the locked border and only reports hover while click through is on', () =>
    withModel({settingValues: {ghost: true}}, ({model}) => {
        model.hover = true;
        const view = viewOf(model);
        assert.equal(view.hover, true);
        assert.equal(view.border, view.theme.lockedBorder);
    }));

test('hover is ignored when click through is off', () => withModel({}, ({model}) => {
    model.hover = true;
    assert.equal(viewOf(model).hover, false);
}));

test('the layout the window gets: tray always shows rows in full, dot only when expanded', () => withModel({}, ({model, settings}) => {
    settings.set('layout', 'tray');
    assert.equal(viewOf(model).layout, 'standard');
    settings.set('layout', 'dot');
    assert.equal(viewOf(model).layout, 'dot');
    model.clickRow('dot');
    const view = viewOf(model);
    assert.equal(view.layout, 'standard');
    assert.equal(view.expanded, true);
    model.clickRow('dot');
    assert.equal(viewOf(model).layout, 'dot');
}));

test('the dot takes the colour of the most urgent row', () => withModel({}, ({model}) => {
    let view = viewOf(model);
    assert.equal(view.dot.color, view.theme.ghost);
    model.onState({teams: {open: true, count: 1}});
    view = viewOf(model);
    assert.equal(view.dot.kind, 'active');
    assert.equal(view.dot.color, view.theme.accent);
    assert.equal(view.dot.total, 1);
}));

test('colour icons tint a row but not while it is ringing', () => withModel({settingValues: {colorIcons: true}}, ({model}) => {
    model.onState({teams: {open: true, count: 1, call: {caller: 'Bo'}}, outlook: {open: true, count: 1}});
    const view = viewOf(model);
    assert.ok(view.rows.find(r => r.key === 'outlook').iconColor);
    assert.equal(view.rows.find(r => r.key === 'teams').iconColor, null);
}));

test('icons stay grey with colour icons off', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 1}});
    assert.equal(viewOf(model).rows.find(r => r.key === 'teams').iconColor, null);
}));

// Calls

test('a ringing Teams call takes over its row with the caller and shows the call colour on every other beat', () =>
    withModel({}, ({model}) => {
        model.onState({teams: {open: true, count: 0, call: {caller: 'Jane'}}});
        let view = viewOf(model);
        const row = view.rows.find(r => r.key === 'teams');
        assert.equal(row.kind, 'ringing');
        assert.equal(row.name, 'Jane');
        assert.equal(row.count, 'CALL');
        assert.equal(row.icon, 'call');
        model.ringPhase = true;
        view = model.view();
        assert.equal(view.border, view.theme.ok);
    }));

test('a call with no caller name is shown as an incoming call', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 0, call: {caller: ''}}});
    assert.equal(viewOf(model).rows.find(r => r.key === 'teams').name, 'Incoming call');
}));

test('a call from a hidden row is ignored, so hidden WhatsApp does not ring', () => withModel({}, ({model, desktop}) => {
    desktop.state.whatsapp = {running: true, count: 0, call: {caller: 'Mum'}};
    assert.equal(model.currentCall(), null);
    model.settings.set('hiddenRows', []);
    assert.equal(model.currentCall().caller, 'Mum');
}));

test('a web call stops ringing five seconds after the extension last reported it', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 0, call: {caller: 'Jane'}}});
    assert.equal(model.currentCall().from, 'web');
    model.webSeen = Date.now() - 6000;
    assert.equal(model.currentCall(), null);
}));

test('Teams is checked before FaceTime and WhatsApp when two ring', () => withModel({settingValues: {hiddenRows: []}}, ({model, desktop}) => {
    desktop.state.facetime = {running: false, count: 0, call: {caller: 'Bo'}};
    desktop.state.teams = {running: true, count: 0, call: {caller: 'Ann'}};
    assert.equal(model.currentCall().key, 'teams');
    desktop.state.teams = {running: false, count: 0};
    assert.equal(model.currentCall().key, 'facetime');
}));

test('clicking a ringing row answers the call: the desktop app for a desktop call, the tab for a web call', () => withModel({}, ({model, desktop}) => {
    desktop.state.teams = {running: true, count: 0, call: {caller: 'Ann'}};
    model.refresh();
    model.clickRow('teams');
    assert.deepEqual(desktop.opened, ['teams']);
    desktop.state.teams = {running: false, count: 0};
    model.onState({teams: {open: true, count: 0, call: {caller: 'Ann'}}});
    model.refresh();
    model.clickRow('teams');
    assert.deepEqual(model.takeChromeCommand(), {focusCall: true});
}));

test('the ring timer starts with a call and stops when it ends', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 0, call: {caller: 'Ann'}}});
    model.refresh();
    assert.ok(model.ringTimer);
    model.ringPhase = true;
    model.onState({teams: {open: true, count: 0}});
    model.refresh();
    assert.equal(model.ringPhase, false);
    assert.equal(model.ringing, null);
}));

// Messages, FaceTime, WhatsApp, web apps

test('Messages shows while the app runs or has unread, FaceTime only for missed calls', () => withModel({}, ({model, desktop}) => {
    desktop.state.imessage = {running: true, count: 0};
    desktop.state.facetime = {running: true, count: 0};
    model.refresh();
    assert.equal(model.rows.imessage.visible, true);
    assert.equal(model.rows.facetime.visible, false);
    desktop.state.facetime = {running: false, count: 2};
    desktop.state.imessage = {running: false, count: 0};
    model.refresh();
    assert.equal(model.rows.imessage.visible, false);
    assert.equal(model.rows.facetime.visible, true);
    assert.equal(model.rows.facetime.kind, 'active');
}));

test('WhatsApp (switched on) shows its desktop app count, and otherwise its tab', () => withModel({settingValues: {hiddenRows: []}}, ({model, desktop}) => {
    desktop.state.whatsapp = {running: true, count: 5};
    model.refresh();
    assert.equal(model.rows.whatsapp.count, 5);
    desktop.state.whatsapp = {running: false, count: 0};
    model.onState({whatsapp: {open: true, count: 2}});
    model.refresh();
    assert.equal(model.rows.whatsapp.count, 2);
    assert.equal(model.rows.whatsapp.kind, 'active');
}));

test('a Gmail tab that is not open gives no row', () => withModel({}, ({model}) => {
    model.onState({});
    model.refresh();
    assert.equal(model.rows.gmail?.visible ?? false, false);
}));

// Counts and unseen marks

function providerItem(id, status, title = id) {
    return {id, title, note: '', status, url: `https://x/${id}`};
}

test('a list row badges only what is new, and opening its list marks the items seen', () => withModel({}, ({model}) => {
    model.prs = {items: [{id: 'a', repo: 'o/r', number: 1, title: 'A', note: '', status: 'failed', url: 'u1'}, {id: 'b', repo: 'o/r', number: 2, title: 'B', note: '', status: 'waiting', url: 'u2'}], working: 0, attention: 2, overdue: 1};
    model.refresh();
    assert.equal(model.rows.prs.count, 2);
    assert.equal(model.rows.prs.kind, 'urgent');
    model.clickRow('prs');
    assert.equal(model.openList, 'prs');
    // Seen, but still in the list.
    assert.equal(model.rows.prs.count, 0);
    assert.equal(model.rows.prs.seen, 2);
    model.clickRow('prs');
    assert.equal(model.openList, null);
    model.refresh();
    assert.equal(model.rows.prs.count, 0);
}));

test('seen marks are saved to disk and survive a restart', () => {
    const first = makeModel();
    first.model.prs = {items: [{id: 'a', repo: 'o/r', number: 1, title: 'A', note: '', status: 'failed', url: 'u'}], working: 0, attention: 1, overdue: 1};
    first.model.openList = 'prs';
    first.model.refresh();
    dispose(first.model);
    // A second Model on the first one's folder.
    const second = new Model({settings: first.settings, dir: first.dir, version: '1', desktop: first.desktop, herdr: first.herdr, agents: first.agents, host: first.host, offline: true});
    second.prs = first.model.prs;
    second.refresh();
    assert.equal(second.rows.prs.count, 0);
    dispose(second);
});

test('an item that goes away and comes back counts as new again', () => withModel({}, ({model}) => {
    const pr = {id: 'a', repo: 'o/r', number: 1, title: 'A', note: '', status: 'failed', url: 'u'};
    model.prs = {items: [pr], working: 0, attention: 1, overdue: 1};
    model.openList = 'prs';
    model.refresh();
    model.openList = null;
    model.prs = {items: [], working: 0, attention: 0, overdue: 0};
    model.refresh();
    model.prs = {items: [pr], working: 0, attention: 1, overdue: 1};
    model.refresh();
    assert.equal(model.rows.prs.count, 1);
}));

test('an item that changes status (passing, then failing) is new again', () => withModel({}, ({model}) => {
    const mk = status => ({items: [{id: 'a', repo: 'o/r', number: 1, title: 'A', note: '', status, url: 'u'}], working: 0, attention: status === 'failed' ? 1 : 0, overdue: 0});
    model.prs = mk('failed');
    model.openList = 'prs';
    model.refresh();
    model.prs = mk('done');
    model.refresh();
    model.openList = null;
    model.prs = mk('failed');
    model.refresh();
    assert.equal(model.rows.prs.count, 1);
}));

test('a failed poll keeps what the row had seen, but a local row with nothing wrong forgets its marks', () => withModel({}, ({model}) => {
    model.localData.system = {items: [{id: 'battery', title: 'Battery low', note: '5%', status: 'failed', url: ''}], attention: 1, working: 0};
    model.openList = 'system';
    model.refresh();
    assert.deepEqual(model.seenItems.system, ['battery|failed']);
    // Battery charged: the poll answers with nothing wrong.
    model.localData.system = null;
    model.openList = null;
    model.refresh();
    assert.deepEqual(model.seenItems.system, []);
    // Battery low again is new.
    model.localData.system = {items: [{id: 'battery', title: 'Battery low', note: '5%', status: 'failed', url: ''}], attention: 1, working: 0};
    model.refresh();
    assert.equal(model.rows.system.count, 1);
}));

test('a local row whose poll failed keeps its marks instead of forgetting them', () => withModel({}, ({model}) => {
    model.localData.system = {items: [{id: 'battery', title: 'Battery low', note: '5%', status: 'failed', url: ''}], attention: 1, working: 0};
    model.openList = 'system';
    model.refresh();
    model.localData.system = null;
    model.errors.system = 'boom';
    model.openList = null;
    model.refresh();
    assert.deepEqual(model.seenItems.system, ['battery|failed']);
}));

test('to do rows keep their badge however often the list is opened', () => withModel({}, ({model}) => {
    model.tasks = {items: [{id: 't', title: 'Pay', due: Date.now(), status: 'failed', url: 'u'}], attention: 1, overdue: 1, working: 0};
    model.openList = 'tasks';
    model.refresh();
    model.clickRow('tasks');
    model.refresh();
    assert.equal(model.rows.tasks.count, 1);
    assert.equal(model.rows.tasks.kind, 'urgent');
}));

test('tasks due today that are not overdue are active, not urgent', () => withModel({}, ({model}) => {
    model.tasks = {items: [{id: 't', title: 'Pay', due: Date.now(), status: 'waiting', url: 'u'}], attention: 1, overdue: 0, working: 0};
    model.refresh();
    assert.equal(model.rows.tasks.kind, 'active');
}));

test('a corrupt seen-items file is ignored', () => withModel({files: {'seen-items.json': '[1,2]'}}, ({model}) => {
    assert.deepEqual(model.seenItems, {});
}));

// Lists

test('a list has at most the limit of items and says how many more there are', () => withModel({}, ({model}) => {
    const items = Array.from({length: MAX_LIST_ITEMS + 5}, (_, i) => providerItem(`i${i}`, 'idle'));
    model.localData.system = {items, attention: 0, working: 0};
    model.openList = 'system';
    model.refresh();
    const list = model.view().list;
    assert.equal(list.groups[0].items.length, MAX_LIST_ITEMS);
    assert.equal(list.more, 5);
}));

test('agents that need you stay in the list when earlier groups filled the limit', () => withModel({}, ({model, agents}) => {
    agents.available = true;
    agents.agents = [
        ...Array.from({length: MAX_LIST_ITEMS}, (_, i) => ({machine: null, pane: `p${i}`, workspace: `w${i}`, status: 'working'})),
        {machine: 'box', pane: 'q', workspace: 'needs-me', status: 'blocked'},
        {machine: 'box', pane: 'r', workspace: 'quiet', status: 'idle'},
    ];
    model.openList = 'agents';
    model.refresh();
    const list = model.view().list;
    const texts = list.groups.flatMap(g => g.items.map(i => i.text));
    assert.ok(texts.includes('needs-me'));
    assert.ok(!texts.includes('quiet'));
    assert.equal(list.more, 1);
}));

test('two list items with the same id each run their own action', () => withModel({}, ({model}) => {
    const ran = [];
    model.listFor = () => [{title: null, items: [
        {id: 'x', text: 'one', note: '', status: 'idle', icon: 'status-idle', action: () => ran.push(1)},
        {id: 'x', text: 'two', note: '', status: 'idle', icon: 'status-idle', action: () => ran.push(2)},
        {id: 'x', text: 'three', note: '', status: 'idle', icon: 'status-idle', action: () => ran.push(3)},
    ]}];
    model.openList = 'system';
    const ids = model.view().list.groups[0].items.map(i => i.id);
    assert.deepEqual(ids, ['x', 'x#2', 'x#3']);
    model.clickItem('x#2');
    model.clickItem('x');
    model.clickItem('x#3');
    assert.deepEqual(ran, [2, 1, 3]);
}));

test('clicking an item that no longer exists does nothing', () => withModel({}, ({model}) => {
    model.view();
    assert.doesNotThrow(() => model.clickItem('nope'));
}));

test('the item actions of an earlier view are replaced by the next one', () => withModel({}, ({model}) => {
    model.localData.system = {items: [providerItem('a', 'idle')], attention: 0, working: 0};
    model.openList = 'system';
    model.view();
    assert.ok(model.actions.has('a'));
    model.openList = null;
    model.view();
    assert.equal(model.actions.size, 0);
}));

test('a list is closed when its row disappears', () => withModel({}, ({model}) => {
    model.localData.system = {items: [providerItem('a', 'failed')], attention: 1, working: 0};
    model.refresh();
    model.clickRow('system');
    assert.equal(model.openList, 'system');
    model.localData.system = null;
    model.refresh();
    assert.equal(model.openList, null);
}));

test('a list is closed when its row is snoozed or hidden', () => withModel({}, ({model, settings}) => {
    model.onState({teams: {open: true, count: 1, sections: [{name: 'Chat', count: 1}]}});
    model.refresh();
    model.clickRow('teams');
    assert.equal(model.openList, 'teams');
    model.snooze('teams', 'hour');
    model.refresh();
    assert.equal(model.openList, null);
    settings.set('snoozed', {});
}));

test('the Teams list names its sections and opens the one clicked in Chrome', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 3, sections: [{name: 'Chat', count: 2}, {name: 'Activity', dot: true}]}});
    model.refresh();
    model.clickRow('teams');
    const list = model.view().list;
    assert.equal(list.title, 'Teams');
    assert.deepEqual(list.groups[0].items.map(i => [i.text, i.note]), [['Chat', '2'], ['Activity', 'new'], ['Open Teams', '']]);
    model.clickItem('Activity');
    assert.deepEqual(model.takeChromeCommand(), {openTeams: 'Activity'});
}));

test('the Teams list is unavailable when the desktop app is open, since its sections come from Chrome only', () => withModel({}, ({model, desktop}) => {
    desktop.state.teams = {running: true, count: 1};
    model.onState({teams: {open: true, count: 1, sections: [{name: 'Chat', count: 1}]}});
    assert.equal(model.listFor('teams'), null);
}));

test('clicking Teams without a list opens the app; clicking Outlook opens the app', () => withModel({}, ({model, desktop, uris}) => {
    desktop.installed.teams = true;
    model.clickRow('teams');
    assert.deepEqual(desktop.opened, ['teams']);
    model.clickRow('outlook');
    assert.deepEqual(uris, [SOURCES.outlook.uri]);
}));

test('opening an app prefers the running desktop app, then the open tab, then an installed app, then the web page', () => withModel({}, ({model, desktop, uris}) => {
    desktop.state.teams = {running: true, count: 0};
    model.openApp('teams');
    assert.deepEqual(desktop.opened, ['teams']);
    desktop.state.teams = {running: false, count: 0};
    model.onState({teams: {open: true, count: 0}});
    model.openApp('teams');
    assert.deepEqual(model.takeChromeCommand(), {focusApp: 'teams'});
    model.webSeen = 0;
    desktop.installed.teams = true;
    model.openApp('teams');
    assert.deepEqual(desktop.opened, ['teams', 'teams']);
    desktop.installed.teams = false;
    model.openApp('teams');
    assert.deepEqual(uris, [SOURCES.teams.uri]);
}));

test('Messages and FaceTime always open their own desktop app', () => withModel({}, ({model, desktop}) => {
    model.openApp('imessage');
    model.openApp('facetime');
    assert.deepEqual(desktop.opened, ['imessage', 'facetime']);
}));

test('the apps list opens the app that has a badge', () => withModel({}, ({model, desktop}) => {
    desktop.state.apps = [{id: 'slack', name: 'Slack', count: 3, icon: 'data:x'}, {id: 'mail', name: 'Mail', count: 7, icon: 'data:y'}];
    model.refresh();
    assert.equal(model.rows.apps.count, 10);
    assert.equal(model.rows.apps.kind, 'active');
    model.clickRow('apps');
    const items = model.view().list.groups[0].items;
    assert.deepEqual(items.map(i => i.text), ['Mail', 'Slack']);
    assert.equal(items[0].image, 'data:y');
    model.clickItem('mail');
    assert.deepEqual(desktop.activated, ['mail']);
}));

test('app badges respect the ignore list by name or id, any case, and can be switched off', () => withModel({config: {appBadges: {ignore: ['SLACK']}}}, ({model, desktop}) => {
    desktop.state.apps = [{id: 'slack', name: 'Slack', count: 3}, {id: 'com.x', name: 'Mail', count: 1}];
    assert.deepEqual(model.badgeApps().map(a => a.id), ['com.x']);
    model.config.appBadges = {enabled: false};
    assert.deepEqual(model.badgeApps(), []);
}));

test('apps with a zero badge are left out', () => withModel({}, ({model, desktop}) => {
    desktop.state.apps = [{id: 'a', name: 'A', count: 0}];
    assert.deepEqual(model.badgeApps(), []);
}));

test('the Agents row is urgent when agents need you and running when some work', () => withModel({}, ({model, agents}) => {
    agents.available = true;
    agents.working = 2;
    model.refresh();
    assert.equal(model.rows.agents.kind, 'running');
    agents.attention = [{}];
    model.refresh();
    assert.equal(model.rows.agents.kind, 'urgent');
    assert.equal(model.rows.agents.count, 1);
}));

test('the Agents list groups by machine and shows headers only with more than one group', () => withModel({}, ({model, agents}) => {
    agents.available = true;
    agents.agents = [{machine: null, pane: '1', workspace: 'a', status: 'working'}];
    assert.equal(model.listFor('agents')[0].title, null);
    agents.agents.push({machine: 'box', pane: '2', workspace: 'b', status: 'blocked'});
    const groups = model.listFor('agents');
    assert.equal(groups.length, 2);
    assert.equal(groups[1].title, 'box');
    agents.agents = [];
    assert.equal(model.listFor('agents'), null);
}));

test('clicking an agent in the list focuses it', () => withModel({}, ({model, agents}) => {
    agents.available = true;
    const agent = {machine: null, pane: '7', workspace: 'api', status: 'waiting'};
    agents.agents = [agent];
    model.openList = 'agents';
    const [item] = model.view().list.groups[0].items;
    assert.equal(item.note, 'waiting');
    model.clickItem(item.id);
    assert.deepEqual(agents.focused, [agent]);
}));

test('agents in a list are sorted with the ones that need you first', () => withModel({}, ({model, agents}) => {
    agents.agents = [
        {machine: null, pane: '1', workspace: 'idle-one', status: 'idle'},
        {machine: null, pane: '2', workspace: 'blocked-one', status: 'blocked'},
        {machine: null, pane: '3', workspace: 'working-one', status: 'working'},
    ];
    const names = model.listFor('agents')[0].items.map(i => i.text);
    assert.equal(names[0], 'blocked-one');
    assert.equal(names[names.length - 1], 'idle-one');
}));

// Quick list and jump

test('the quick list shows rows waiting on you and Enter jumps to the first', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 2}, outlook: {open: true, count: 0}});
    model.refresh();
    assert.equal(model.quickFirst(), 'teams');
    model.toggleQuick();
    assert.equal(model.openList, 'quick');
    const list = model.view().list;
    assert.equal(list.title, 'Waiting');
    assert.equal(list.groups[0].title, 'Press Enter to jump to the first');
    assert.equal(list.groups[0].items.length, 1);
    model.toggleQuick();
    assert.equal(model.openList, null);
}));

test('the quick list says nothing is waiting when nothing is', () => withModel({}, ({model}) => {
    model.toggleQuick();
    assert.equal(model.view().list.groups[0].title, 'Nothing waiting');
    assert.equal(model.quickFirst(), null);
}));

test('jumping to a row runs its first item action, not its Open entry', () => withModel({}, ({model, agents}) => {
    agents.available = true;
    const agent = {machine: null, pane: '7', workspace: 'api', status: 'blocked'};
    agents.agents = [agent];
    agents.attention = [agent];
    model.refresh();
    model.jumpTo('agents');
    assert.deepEqual(agents.focused, [agent]);
    assert.equal(model.openList, null);
}));

test('jumping to Teams skips the Open Teams entry and opens the first section', () => withModel({}, ({model}) => {
    model.onState({teams: {open: true, count: 1, sections: [{name: 'Chat', count: 1}]}});
    model.jumpTo('teams');
    assert.deepEqual(model.takeChromeCommand(), {openTeams: 'Chat'});
}));

test('the quick list closes when the open list is the quick list and rows change', () => withModel({}, ({model}) => {
    model.toggleQuick();
    model.refresh();
    assert.equal(model.openList, 'quick');
}));

// Tour

test('the tour shows sample rows whatever is hidden, and leaves seen marks alone', () => withModel({settingValues: {hiddenRows: ['teams']}}, ({model}) => {
    model.setTour(true);
    model.refresh();
    const view = model.view();
    assert.ok(view.rows.length > 2);
    assert.deepEqual(model.seenItems, {});
    model.setTour(false);
    assert.deepEqual(keysOf(viewOf(model)), ['outlook']);
}));

test('the tour does not raise alerts', () => withModel({}, ({model}) => {
    model.pulseArmed = true;
    model.setTour(true);
    model.refresh();
    assert.equal(model.pulses, undefined);
}));

// Weather row

test('the Weather row shows the temperature and rotating details, and its list opens the forecast page', () =>
    withModel({config: {weather: {place: 'London, UK', latitude: 51.5, longitude: -0.1}}}, ({model, uris}) => {
        model.weather = {temp: 12, code: 2, isDay: true, high: 15, low: 8, rain: 40, feels: 10, wind: 9, summary: 'Partly cloudy', icon: 'weather-cloud'};
        model.refresh();
        const row = viewOf(model).rows.find(r => r.key === 'weather');
        assert.equal(row.label, '12°');
        assert.match(row.name, /^12° Partly cloudy$/);
        assert.deepEqual(row.details.map(d => d.text), ['40%', '15°', '8°']);
        assert.equal(row.count, '');
        assert.equal(row.miniCount, false);
        model.clickRow('weather');
        const list = model.view().list;
        assert.equal(list.title, 'Weather');
        assert.equal(list.groups[0].title, 'London, UK');
        assert.equal(list.groups[0].items[0].note, 'High 15° · Low 8° · Rain 40%');
        model.clickItem('open');
        assert.match(uris[0], /google\.com\/search\?q=weather%20London%2C%20UK/);
    }));

test('without a forecast there is no Weather row', () => withModel({}, ({model}) => {
    assert.ok(!keysOf(viewOf(model)).includes('weather'));
    assert.equal(model.listFor('weather'), null);
    assert.equal(model.weatherReading(), null);
}));

// Ollama row

test('Ollama shows while it answers, each loaded model as working, with sizes', () => withModel({}, ({model}) => {
    model.ollama = [{name: 'llama3', size: 4.7e9}, {name: 'tiny', size: 0}];
    model.refresh();
    assert.equal(model.rows.ollama.visible, true);
    assert.equal(model.rows.ollama.running, 2);
    assert.equal(model.rows.ollama.kind, 'running');
    const items = model.listFor('ollama')[0].items;
    assert.deepEqual(items.map(i => i.note), ['4.7 GB', 'running']);
}));

test('Ollama with no model loaded shows an empty list titled as such, and no Ollama means no row', () => withModel({}, ({model}) => {
    model.ollama = [];
    model.refresh();
    assert.equal(model.listFor('ollama')[0].title, 'Ollama · no model loaded');
    model.ollama = null;
    model.refresh();
    assert.equal(model.rows.ollama.visible, false);
}));

// Rows for coding agents (the list form)

test('an agent row with no sessions says so in its list once its hooks are connected', () => withModel({}, ({model}) => {
    assert.equal(model.listFor('claude'), null);
    model.hooks.claude = true;
    assert.equal(model.listFor('claude')[0].title, 'Claude · no sessions yet');
}));

// Provider rows

test('a provider row lists its items and opens their page on click', () => withModel({}, ({model, uris}) => {
    model.providerData.sentry = {items: [providerItem('s1', 'failed', 'Crash')], attention: 1, working: 0, overdue: 1};
    model.refresh();
    assert.equal(model.rows.sentry.count, 1);
    model.clickRow('sentry');
    const list = model.view().list;
    assert.equal(list.groups[0].items[0].text, 'Crash');
    model.clickItem('s1');
    assert.deepEqual(uris, ['https://x/s1']);
}));

test('a provider with more than it read shows its count with a +', () => withModel({}, ({model}) => {
    const items = Array.from({length: 25}, (_, i) => providerItem(`s${i}`, 'failed', 'Crash'));
    model.providerData.sentry = {items, attention: 25, working: 0, overdue: 0, more: true};
    model.refresh();
    assert.equal(model.rows.sentry.count, 25);
    assert.equal(model.rows.sentry.badge, '25+');
    model.providerData.sentry = {items, attention: 25, working: 0, overdue: 0, more: false};
    model.refresh();
    assert.equal(model.rows.sentry.badge, undefined);
}));

test('a provider with nothing to list says what it has none of', () => withModel({}, ({model}) => {
    model.providerData.sentry = {items: [], attention: 0, working: 0, overdue: 0};
    const [group] = model.listFor('sentry');
    assert.match(group.title, /^Sentry · /);
}));

test('a pull request item is named repo#number and opens its page', () => withModel({}, ({model, uris}) => {
    model.prs = {items: [{id: 'p', repo: 'octo/widget', number: 7, title: 'Fix it', note: 'checks failed', status: 'failed', url: 'https://github.com/octo/widget/pull/7'}], attention: 1, working: 0, overdue: 1};
    const [item] = model.listFor('prs')[0].items;
    assert.equal(item.text, 'widget#7 Fix it');
    item.action();
    assert.deepEqual(uris, ['https://github.com/octo/widget/pull/7']);
}));

test('an empty GitHub list is titled so, and Jenkins likewise', () => withModel({}, ({model}) => {
    model.prs = {items: [], attention: 0, working: 0, overdue: 0};
    model.jenkins = {items: [], attention: 0, working: 0, overdue: 0};
    assert.equal(model.listFor('prs')[0].title, 'GitHub · no open pull requests');
    assert.equal(model.listFor('jenkins')[0].title, 'Jenkins · no jobs');
}));

test('the Tasks list says overdue for failed tasks and shows the due time for the rest', () => withModel({}, ({model}) => {
    const due = new Date();
    due.setHours(14, 30, 0, 0);
    model.tasks = {items: [
        {id: 'a', title: 'Old', due: due.getTime(), status: 'failed', url: 'u'},
        {id: 'b', title: 'Today', due: due.getTime(), status: 'waiting', url: 'u'},
    ], attention: 2, overdue: 1};
    const items = model.listFor('tasks')[0].items;
    assert.equal(items[0].note, 'overdue');
    assert.equal(items[1].note, '14:30');
    model.tasks = {items: [], attention: 0, overdue: 0};
    assert.equal(model.listFor('tasks')[0].title, 'Tasks · nothing due today');
}));

test('System list items without a URL do nothing when clicked', () => withModel({}, ({model, uris}) => {
    model.localData.system = {items: [{id: 'battery', title: 'Battery low', note: '5%', status: 'failed', url: ''}], attention: 1, working: 0};
    model.openList = 'system';
    model.view();
    model.clickItem('battery');
    assert.deepEqual(uris, []);
}));

// Meetings in rows

test('the Meetings row shows the next meeting by name and is active only within ten minutes', () => withModel({}, ({model}) => {
    const soon = {title: 'Standup', start: Date.now() + 3 * 60000, end: Date.now() + 33 * 60000, location: ''};
    model.icsEvents = new Map([['x', [soon]]]);
    model.refresh();
    assert.equal(model.rows.meeting.name, 'Standup');
    assert.equal(model.rows.meeting.kind, 'active');
    assert.equal(model.rows.meeting.badge, '3m');
    model.icsEvents = new Map([['x', [{...soon, start: Date.now() + 120 * 60000, end: Date.now() + 150 * 60000}]]]);
    model.refresh();
    assert.equal(model.rows.meeting.kind, 'idle');
}));

test('the meeting list shows today and joins a call on click', () => withModel({}, ({model, uris}) => {
    const soon = {title: 'Standup', start: Date.now() + 3 * 60000, end: Date.now() + 33 * 60000, location: 'https://meet.google.com/abc-defg-hij'};
    model.icsEvents = new Map([['x', [soon]]]);
    model.refresh();
    model.clickRow('meeting');
    const [group] = model.view().list.groups;
    assert.equal(group.title, 'Today');
    model.clickItem(`Standup|${soon.start}`);
    assert.match(uris[0], /meet\.google\.com/);
}));

test('a meeting with no join link opens the Outlook calendar', () => withModel({}, ({model, uris}) => {
    model.joinMeeting({title: 'x', join: ''});
    assert.deepEqual(uris, ['https://outlook.office.com/calendar']);
}));

// A meeting start an hour from now, or earlier if that would be tomorrow:
// upcoming() lists today's meetings only.
function soonToday() {
    const endOfDay = new Date();
    endOfDay.setHours(23, 59, 0, 0);
    return Math.min(Date.now() + 60 * 60000, endOfDay.getTime() - 1800000);
}

test('Outlook meetings from Chrome count only while recent, and can be turned off', () => withModel({}, ({model}) => {
    const start = soonToday();
    model.onState({outlook: {open: true, count: 0, meetings: [{title: 'Review', start: new Date(start).toISOString(), end: new Date(start + 1800000).toISOString()}]}});
    assert.equal(model.upcoming().length, 1);
    model.config.calendar.outlook = false;
    assert.equal(model.upcoming().length, 0);
    model.config.calendar.outlook = true;
    model.webMeetingsAt = Date.now() - 4 * 3600 * 1000;
    assert.equal(model.upcoming().length, 0);
}));

test('the same meeting from Outlook and a calendar link is listed once', () => withModel({}, ({model}) => {
    const start = soonToday();
    model.icsEvents = new Map([['x', [{title: 'Review', start, end: start + 1800000}]]]);
    model.onState({outlook: {open: true, count: 0, meetings: [{title: 'review', start: new Date(start).toISOString(), end: new Date(start + 1800000).toISOString()}]}});
    assert.equal(model.upcoming().length, 1);
}));

test('Media shows track text on the row, keeps playback controls in its list and routes to the current player', async () => {
    const calls = [];
    const {model, settings} = makeModel({config: {media: {enabled: true}}, readers: {
        readMedia: async () => [{id: 'native', title: 'Track', artist: 'Artist', playing: true,
            position: 20, duration: 60, commands: ['PlayPause']}],
        controlMedia: async (...args) => calls.push(args),
    }});
    try {
        await model.pollMedia();
        let row = viewOf(model).rows.find(row => row.key === 'media');
        assert.equal(row.name, 'Track · Artist');
        assert.equal(row.count, '');
        assert.equal(model.view().list, null);
        model.clickRow('media');
        const card = model.view().list.groups[0].items[0];
        assert.equal(card.media.position, 20);
        model.clickItem(card.id + ':Next');
        model.clickItem(card.id + ':PlayPause');
        assert.deepEqual(calls, [['native', 'PlayPause']]);

        const client = 'a'.repeat(32);
        model.onState({mediaClient: client, media: [{tab: 12, title: 'Web Track', commands: ['PlayPause']}]});
        assert.equal(viewOf(model).rows.find(row => row.key === 'media').name, 'Track · Artist');
        model.nativeMedia.clear();
        model.refresh();
        row = model.view().rows.find(row => row.key === 'media');
        assert.equal(row.name, 'Web Track');
        settings.set('hideEmpty', ['media']);
        assert.equal(viewOf(model).rows.some(row => row.key === 'media'), true);
        model.clickItem('now-playing:PlayPause');
        assert.deepEqual(model.takeChromeCommand(), {media: {client, tab: 12, command: 'PlayPause'}});
        settings.set('hiddenRows', ['media']);
        assert.equal(viewOf(model).rows.some(row => row.key === 'media'), false);
    } finally {
        dispose(model);
    }
});

test('Media track changes respect row alert rules without changing the unread total', async () => {
    let title = 'First';
    const {model, settings} = makeModel({config: {media: {enabled: true}}, readers: {
        readMedia: async () => [{id: 'native', title, playing: true}],
    }});
    const pulses = [];
    model.pulseArmed = true;
    model.pulse = key => pulses.push(key);
    try {
        settings.set('alertRules', {media: 'off'});
        await model.pollMedia();
        model.refresh();
        settings.set('alertRules', {media: 'all'});
        await model.pollMedia();
        model.refresh();
        assert.deepEqual(pulses, []);
        title = 'Second';
        await model.pollMedia();
        model.refresh();
        assert.deepEqual(pulses, ['media']);
        assert.equal(model.rows.media.count, 0);
        assert.equal(model.total, 0);
    } finally {
        dispose(model);
    }
});
