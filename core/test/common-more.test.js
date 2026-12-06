import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CHIP_ROWS, DEFAULT_CONFIG, SOURCES, byStatus, callerFrom, mergeConfig, newerThan, parseAgents,
    parseSections, parseWebEntry, parseWebMeetings, rowIsEmpty, statusIcon,
} from '../common.js';

test('every chip row and every source has a name and an icon', () => {
    for (const [key, s] of Object.entries(SOURCES))
        assert.ok(s.name && s.icon, key);
    for (const key of CHIP_ROWS)
        assert.ok(SOURCES[key], `chip row ${key} is a source`);
});

test('mergeConfig fills missing sections and ignores sections that are not objects', () => {
    const merged = mergeConfig({github: {token: 't'}, jenkins: 'oops', weather: [1, 2], system: null});
    assert.equal(merged.github.token, 't');
    assert.deepEqual(merged.jenkins, DEFAULT_CONFIG.jenkins);
    assert.deepEqual(merged.weather, DEFAULT_CONFIG.weather);
    assert.deepEqual(merged.system, DEFAULT_CONFIG.system);
    assert.deepEqual(Object.keys(merged), Object.keys(DEFAULT_CONFIG));
    assert.deepEqual(mergeConfig(undefined), mergeConfig({}));
    assert.deepEqual(mergeConfig(null), mergeConfig({}));
});

test('mergeConfig does not let a settings file add sections or change the defaults', () => {
    // Regression: merged sections shared their lists with DEFAULT_CONFIG, so editing one changed the defaults for every later load.
    const before = JSON.stringify(DEFAULT_CONFIG);
    const merged = mergeConfig({unknown: {a: 1}, jenkins: {url: 'u'}});
    assert.equal('unknown' in merged, false);
    merged.jenkins.jobs.push('x');
    assert.equal(JSON.stringify(DEFAULT_CONFIG), before);
});

test('newerThan compares dotted versions by number, not by text', () => {
    assert.equal(newerThan('0.5.21', '0.5.3'), true);
    assert.equal(newerThan('0.5.3', '0.5.21'), false);
    assert.equal(newerThan('1.0', '0.9.9'), true);
    assert.equal(newerThan('1.0', '1.0.0'), false);
    assert.equal(newerThan('1.0.1', '1.0'), true);
    assert.equal(newerThan('0.5.21', '0.5.21'), false);
    assert.equal(newerThan('10.0.0', '9.9.9'), true);
});

test('byStatus puts blocked first, then done, working, idle, unknown, and unfamiliar statuses last', () => {
    const list = ['idle', 'weird', 'working', 'unknown', 'done', 'blocked'].map(status => ({status}));
    assert.deepEqual(list.sort(byStatus).map(i => i.status), ['blocked', 'done', 'working', 'idle', 'unknown', 'weird']);
});

test('statusIcon names waiting as blocked, failed as failed and unknown as idle', () => {
    assert.equal(statusIcon('waiting'), 'status-blocked');
    assert.equal(statusIcon('failed'), 'status-failed');
    assert.equal(statusIcon('unknown'), 'status-idle');
    assert.equal(statusIcon('working'), 'status-working');
    assert.equal(statusIcon('done'), 'status-done');
});

test('callerFrom finds the caller in a call notification, from the first text that names one', () => {
    assert.equal(callerFrom('Jane Doe is calling'), 'Jane Doe');
    assert.equal(callerFrom('Incoming call from John Smith'), 'John Smith');
    assert.equal(callerFrom(undefined, null, 'Ann is calling you'), 'Ann');
    assert.equal(callerFrom('Meeting starts soon', ''), '');
    assert.equal(callerFrom(), '');
});

const agentJson = list => JSON.stringify({result: {agents: list}});

test('parseAgents names an agent by its workspace label, then its folder, then its pane', () => {
    const workspaces = JSON.stringify({result: {workspaces: [{workspace_id: 'w1', label: 'Backend'}]}});
    const agents = parseAgents(agentJson([
        {pane_id: 'p1', workspace_id: 'w1', agent: 'claude', agent_status: 'working', cwd: '/x/y', completion_seq: 4, focused: 1},
        {pane_id: 'p2', workspace_id: 'w9', agent: 'codex', agent_status: 'idle', cwd: 'C:\\Users\\me\\proj\\'},
        {pane_id: 'p3', agent_status: 'idle'},
    ]), workspaces, 'box');
    assert.deepEqual(agents.map(a => a.workspace), ['Backend', 'proj', 'p3']);
    assert.equal(agents[0].machine, 'box');
    assert.equal(agents[0].completion, 4);
    assert.equal(agents[0].focused, true);
    assert.equal(agents[1].completion, null);
    assert.equal(agents[2].agent, '');
    assert.equal(agents[2].cwd, '');
});

test('parseAgents still lists agents when the workspace list is broken, and throws on a broken agent list', () => {
    const list = agentJson([{pane_id: 'p', cwd: '/a/b', agent_status: 'idle'}]);
    assert.equal(parseAgents(list, 'not json', null)[0].workspace, 'b');
    assert.equal(parseAgents(list, '{}', null)[0].workspace, 'b');
    assert.deepEqual(parseAgents(JSON.stringify({result: {}}), '{}', null), []);
    assert.throws(() => parseAgents('nope', '{}', null));
});

test('parseWebMeetings keeps valid meetings and drops broken ones', () => {
    const out = parseWebMeetings([
        {title: 'Standup', start: '2026-01-01T09:00:00Z', end: '2026-01-01T09:15:00Z', joinUrl: 'https://teams.microsoft.com/l/x', location: 'Room'},
        {title: 'No end', start: '2026-01-01T09:00:00Z'},
        {title: 5, start: '2026-01-01T09:00:00Z', end: '2026-01-01T10:00:00Z'},
        {title: '', start: '2026-01-01T09:00:00Z', end: '2026-01-01T10:00:00Z', joinUrl: 'http://insecure', declined: true, allDay: true},
        null,
        {start: '2026-01-01T09:00:00Z', end: '2026-01-01T10:00:00Z'},
    ].filter(m => m !== null));
    assert.equal(out.length, 2);
    assert.equal(out[0].joinUrl, 'https://teams.microsoft.com/l/x');
    assert.equal(out[0].location, 'Room');
    assert.equal(out[1].title, 'Busy');
    assert.equal(out[1].joinUrl, '');
    assert.equal(out[1].cancelled, true);
    assert.equal(out[1].allDay, true);
});

test('parseWebMeetings reads at most 50 meetings and trims long titles', () => {
    const one = {title: 'x'.repeat(500), start: '2026-01-01T09:00:00Z', end: '2026-01-01T10:00:00Z', location: 'y'.repeat(500)};
    const out = parseWebMeetings(Array.from({length: 80}, () => one));
    assert.equal(out.length, 50);
    assert.equal(out[0].title.length, 120);
    assert.equal(out[0].location.length, 200);
});

test('parseSections keeps up to 12 named sections that have a count or a dot', () => {
    assert.deepEqual(parseSections('x'), []);
    assert.deepEqual(parseSections(undefined), []);
    assert.deepEqual(parseSections([
        {name: ' Chat ', count: 3},
        {name: 'Dot', dot: true},
        {name: 'Empty', count: 0},
        {name: 'Neg', count: -2},
        {name: 'Frac', count: 1.5},
        {name: '  '},
        {count: 4},
        null,
    ]), [{name: 'Chat', count: 3, dot: false}, {name: 'Dot', count: 0, dot: true}]);
    assert.equal(parseSections(Array.from({length: 30}, (_, i) => ({name: `s${i}`, count: 1}))).length, 12);
    assert.equal(parseSections([{name: 'n'.repeat(100), count: 1}])[0].name.length, 30);
});

test('parseWebEntry reads open, count, a call and sections, and survives junk', () => {
    assert.deepEqual(parseWebEntry(undefined), {open: false, count: 0, call: null, sections: []});
    assert.deepEqual(parseWebEntry('x'), {open: false, count: 0, call: null, sections: []});
    const entry = parseWebEntry({open: true, count: 7, call: {caller: 'c'.repeat(200)}, sections: [{name: 'Chat', count: 1}]});
    assert.equal(entry.open, true);
    assert.equal(entry.count, 7);
    assert.equal(entry.call.caller.length, 80);
    assert.equal(entry.sections.length, 1);
    assert.equal(parseWebEntry({open: 'yes', count: '5'}).open, false);
    assert.equal(parseWebEntry({count: '5'}).count, 0);
    assert.equal(parseWebEntry({call: {}}).call, null);
});

test('rowIsEmpty is false for a badge, a count, running or seen items, or a ringing call', () => {
    const empty = {badge: '', count: 0, running: 0, seen: 0, kind: ''};
    assert.equal(rowIsEmpty(empty), true);
    assert.equal(rowIsEmpty({...empty, badge: '!'}), false);
    assert.equal(rowIsEmpty({...empty, count: 1}), false);
    assert.equal(rowIsEmpty({...empty, running: 2}), false);
    assert.equal(rowIsEmpty({...empty, seen: 1}), false);
    assert.equal(rowIsEmpty({...empty, kind: 'ringing'}), false);
    assert.equal(rowIsEmpty({count: 0}), true);
});
