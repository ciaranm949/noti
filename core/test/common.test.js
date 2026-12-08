import assert from 'node:assert/strict';
import test from 'node:test';

import {
    DEFAULT_CONFIG, SOURCES, callerFrom, chatAppRow, mergeConfig, newerThan, parseAgents, parseWebEntry, ringingRow, summaryRow, webAppRow,
} from '../common.js';

test('versions compare by number', () => {
    assert.ok(newerThan('2.10.0', '2.9.1'));
    assert.ok(!newerThan('2.4.0', '2.4.0'));
});

test('agents fall back to the folder name, on Windows paths too', () => {
    const out = JSON.stringify({result: {agents: [
        {pane_id: 'p1', agent_status: 'done', cwd: 'C:\\src\\api', completion_seq: 3},
        {pane_id: 'p2', agent_status: 'idle', cwd: ''},
    ]}});
    const [a, b] = parseAgents(out, null, null);
    assert.equal(a.workspace, 'api');
    assert.equal(a.completion, 3);
    assert.equal(b.workspace, 'p2');
});

test('reports and settings are cleaned up', () => {
    assert.deepEqual(parseWebEntry({open: true, count: -2, call: {caller: 'Ann'}, sections: [{name: ' Chat ', count: 2}, {name: 'Calls'}]}),
        {open: true, count: 0, call: {caller: 'Ann'}, sections: [{name: 'Chat', count: 2, dot: false}]});
    assert.equal(parseWebEntry({open: true, count: null}).count, null);
    assert.equal(parseWebEntry({open: false, count: null}).count, 0);
    assert.equal(mergeConfig({jenkins: {url: 'x'}}).jenkins.jobs.length, 0);
    const odd = mergeConfig({jenkins: 'oops', teams: 5});
    assert.deepEqual(odd.jenkins, mergeConfig({}).jenkins);
    assert.deepEqual(odd.teams, mergeConfig({}).teams);
    assert.equal(callerFrom('Jane Doe is calling', ''), 'Jane Doe');
    assert.equal(callerFrom('Teams', 'Incoming call from Bob '), 'Bob');
});

test('Weather is the first row and has its own settings', () => {
    assert.equal(Object.keys(SOURCES)[0], 'weather');
    assert.equal(DEFAULT_CONFIG.weather.units, 'celsius');
    assert.equal(mergeConfig({weather: {place: 'London', latitude: 51.5}}).weather.place, 'London');
});

test('a ringing row keeps its count and shows the caller, or an incoming call without a name', () => {
    assert.deepEqual(ringingRow({caller: 'Ann'}, 4), {available: true, count: 4, kind: 'ringing', badge: 'CALL', name: 'Ann', icon: 'call'});
    assert.equal(ringingRow({caller: ''}, 0).name, 'Incoming call');
});

test('a chat app row hides and shows no count while closed, and ? while its count is unknown', () => {
    assert.deepEqual(chatAppRow({count: 5, closed: true, unknown: false}), {available: false, closed: true, count: 0, kind: 'closed'});
    assert.deepEqual(chatAppRow({count: 2, closed: false, unknown: false}), {available: true, closed: false, count: 2, kind: 'active'});
    assert.deepEqual(chatAppRow({count: 0, closed: false, unknown: true}), {available: true, closed: false, count: 0, kind: 'idle', badge: '?'});
});

test('a web app row shows only while its tab is open and the extension is reporting', () => {
    assert.deepEqual(webAppRow({open: true, count: 3}, true), {available: true, count: 3, kind: 'active'});
    assert.deepEqual(webAppRow({open: true, count: 3}, false), {available: false, count: 0, kind: 'idle'});
    assert.deepEqual(webAppRow(undefined, true), {available: false, count: 0, kind: 'idle'});
    assert.deepEqual(webAppRow({open: true, count: null}, true), {available: true, count: 0, kind: 'idle', badge: '?'});
});

test('a summary row is urgent with attention, active for apps and tasks with nothing overdue, and counts seen items', () => {
    assert.deepEqual(summaryRow('prs', null, null), {available: false, count: 0, kind: 'idle'});
    assert.equal(summaryRow('prs', {attention: 0, working: 2}, {attention: 0, working: 2}).kind, 'running');
    assert.equal(summaryRow('prs', {attention: 1, working: 0}, {attention: 1, working: 0}).kind, 'urgent');
    assert.equal(summaryRow('apps', {attention: 1, working: 0}, {attention: 1, working: 0}).kind, 'active');
    for (const key of ['tasks', 'reminders', 'mstodo']) {
        assert.equal(summaryRow(key, {attention: 1, working: 0, overdue: 0}, {attention: 1, working: 0, overdue: 0}).kind, 'active');
        assert.equal(summaryRow(key, {attention: 1, working: 0, overdue: 1}, {attention: 1, working: 0, overdue: 1}).kind, 'urgent');
    }
    assert.deepEqual(summaryRow('prs', {attention: 3, working: 0, more: true}, {attention: 1, working: 0}),
        {available: true, count: 1, kind: 'urgent', running: 0, seen: 2, badge: '1+'});
});
