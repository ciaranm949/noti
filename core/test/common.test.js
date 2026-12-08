import assert from 'node:assert/strict';
import test from 'node:test';

import {DEFAULT_CONFIG, SOURCES, callerFrom, mergeConfig, newerThan, parseAgents, parseWebEntry} from '../common.js';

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
