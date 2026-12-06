import assert from 'node:assert/strict';
import {test} from 'node:test';

import {CATALOG} from '../catalog.js';
import {MULTIPLEXERS, MULTIPLEXER_CHOICES, applySeen, chosenMultiplexer, multiplexersFor, parseAgentDeck, parseCmux, parseHerdrCore, parseOrca} from '../multiplexers.js';

const NOW = Date.parse('2026-12-06T12:00:00Z');

test('herdr desktop terminals become agents, without finished terminals or sub-agents', () => {
    const out = JSON.stringify({jsonrpc: '2.0', id: 1, result: {terminals: [
        {address: 't9', state: 'live', parent: null, turn: 2, cwd: '/w/noti', status: {app: 'claude-code', state: 'done'}, labels: {where: 'noti / 1', 'herdr.seen': '1'}},
        {address: 't6', state: 'live', parent: null, turn: 4, cwd: '/w/x', status: {app: 'codex', state: 'idle'}, labels: {'herdr.seen': '4'}},
        {address: 'box/t2', state: 'live', parent: null, turn: 0, cwd: '/srv/api', status: {app: 'codex', state: 'error'}, labels: {}},
        {address: 't1', state: 'finished', status: {app: 'codex', state: 'done'}, labels: {}},
        {address: 't1b', state: 'live', parent: 't9', status: {app: 'claude-code', state: 'working'}, labels: {}},
        {address: 't3', state: 'live', parent: null, status: null, labels: {}},
    ]}});
    const agents = parseHerdrCore(out);
    assert.deepEqual(agents.map(a => [a.pane, a.machine, a.status, a.workspace, a.completion, a.focused]), [
        ['t9', null, 'done', 'noti', 2, false],
        ['t6', null, 'idle', 'x', 4, true],
        ['box/t2', 'box', 'blocked', 'api', null, false],
    ]);
    assert.equal(agents[0].agent, 'claude-code');
});

test('Orca agents come from worktree ps, with waiting as needing you', () => {
    const out = JSON.stringify({id: '1', ok: true, result: {worktrees: [
        {displayName: 'fix-login', path: '/w/app', unread: true, agents: [
            {paneKey: 'p1', address: 'term_1', parentPaneKey: null, state: 'done', agentType: 'claude', stateStartedAt: NOW - 1000},
            {paneKey: 'p2', parentPaneKey: null, state: 'waiting', agentType: 'codex', stateStartedAt: NOW},
            {paneKey: 'p3', parentPaneKey: 'p1', state: 'working', agentType: 'claude', stateStartedAt: NOW},
        ]},
        {branch: 'main', path: '/w/site', unread: false, agents: [
            {paneKey: 'p4', address: 'term_4', parentPaneKey: null, state: 'done', agentType: 'codex', stateStartedAt: NOW - 5000},
        ]},
    ]}});
    const agents = parseOrca(out);
    assert.deepEqual(agents.map(a => [a.pane, a.status, a.workspace, a.focused, a.handle]), [
        ['term_1', 'done', 'fix-login', false, 'term_1'],
        ['term_4', 'done', 'main', true, 'term_4'],
    ]);
});

test('agent-deck sessions, with only a recent finish counting as done', () => {
    const out = JSON.stringify({format: 'agent-deck/status-feed', version: 1, sessions: [
        {id: 'a1', title: 'api', tool: 'claude', status: 'waiting', archived: false},
        {id: 'a2', title: 'web', tool: 'codex', status: 'waiting', status_changed_at: '2026-12-06T11:50:00Z', archived: false},
        {id: 'a3', title: 'old', tool: 'codex', status: 'idle', status_changed_at: '2026-12-01T11:50:00Z', archived: false},
        {id: 'a4', title: 'gone', tool: 'codex', status: 'running', archived: true},
        {id: 'a5', title: 'off', tool: 'codex', status: 'stopped', archived: false},
        {id: 'a6', title: 'child', tool: 'claude', status: 'running', parent_session_id: 'a1'},
    ]});
    const agents = parseAgentDeck(out, NOW);
    assert.deepEqual(agents.map(a => [a.pane, a.status, a.completion !== null]), [
        ['a1', 'idle', false], ['a2', 'done', true], ['a3', 'idle', false],
    ]);
});

test('cmux sessions from its hook files', () => {
    const out = JSON.stringify({sessions: [
        {agent: 'claude_code', agent_display_name: 'Claude Code', surface_id: 's1', workspace_id: 'w1', cwd: '/w/api', pid: 42, agent_lifecycle: 'needsInput', updated_at: NOW},
        {agent: 'codex', surface_id: 's2', cwd: '/w/web', agent_lifecycle: 'idle', updated_at: (NOW - 60000) / 1000},
        {agent: 'codex', surface_id: 's3', cwd: '/w/x', agent_lifecycle: 'unknown'},
    ]});
    const agents = parseCmux(out, NOW);
    assert.deepEqual(agents.map(a => [a.pane, a.status, a.workspace, a.pid, a.workspaceId, a.completion]), [
        ['s1', 'blocked', 'api', 42, 'w1', null],
        ['s2', 'idle', 'web', null, null, NOW - 60000],
    ]);
});

test('a finished turn is done until shown, and gone agents are forgotten', () => {
    const seen = new Map([['|old', 3]]);
    const agents = [
        {machine: null, pane: 't1', status: 'idle', completion: 2, focused: false},
        {machine: null, pane: 't2', status: 'done', completion: 5, focused: true},
        {machine: null, pane: 't3', status: 'working', completion: 1, focused: false},
    ];
    assert.equal(applySeen(agents, seen), true);
    assert.deepEqual(agents.map(a => a.status), ['done', 'idle', 'working']);
    assert.deepEqual([...seen.entries()], [['|t2', 5]]);
    const again = [{machine: null, pane: 't2', status: 'done', completion: 5, focused: false}];
    assert.equal(applySeen(again, seen), false);
    assert.equal(again[0].status, 'idle');
});

test('a finish with no time can still be acknowledged, and the next turn is new', () => {
    const seen = new Map();
    const rex = () => [{machine: null, pane: 'b1', status: 'done', completion: 0, focused: false}];
    let agents = rex();
    applySeen(agents, seen);
    assert.equal(agents[0].status, 'done');
    seen.set('|b1', 0);
    agents = rex();
    applySeen(agents, seen);
    assert.equal(agents[0].status, 'idle');
    applySeen([{machine: null, pane: 'b1', status: 'working', completion: null, focused: false}], seen);
    agents = rex();
    applySeen(agents, seen);
    assert.equal(agents[0].status, 'done');
});

test('Orca agents without an address are left out, cmux keys by session', () => {
    const orca = JSON.stringify({result: {worktrees: [{path: '/w', agents: [
        {paneKey: 'p1', state: 'waiting', agentType: 'claude'},
        {paneKey: 'p2', address: 'term_2', state: 'done', agentType: 'claude'},
    ]}]}});
    const parsed = parseOrca(orca);
    assert.deepEqual(parsed.map(a => [a.pane, a.completion]), [['term_2', 0]]);
    const cmux = JSON.stringify([{session_id: 'x1', surface_id: 's1', agent: 'codex', agent_lifecycle: 'running'}]);
    assert.deepEqual(parseCmux(cmux).map(a => [a.pane, a.surface]), [['x1', 's1']]);
});

test('each multiplexer has a catalog card, and Orca never runs orca on Linux', () => {
    for (const m of MULTIPLEXERS)
        assert.ok(CATALOG.find(i => i.key === m.key), m.key);
    assert.deepEqual(MULTIPLEXERS.find(m => m.key === 'orca').bins.linux, ['orca-ide']);
    assert.deepEqual(multiplexersFor('linux').map(m => m.key), ['herdr-core', 'orca', 'agent-deck']);
    assert.deepEqual(multiplexersFor('win32').map(m => m.key), ['herdr-core', 'orca', 'rex']);
});

test('Noti uses one multiplexer: the one picked, or the first installed one', () => {
    assert.equal(chosenMultiplexer('auto', {}), null);
    assert.equal(chosenMultiplexer('auto', {orca: true, 'herdr-core': true}), 'herdr-core');
    assert.equal(chosenMultiplexer('auto', {'herdr-tui': true, cmux: true}), 'herdr-tui');
    assert.equal(chosenMultiplexer(undefined, {rex: true}), 'rex');
    assert.equal(chosenMultiplexer('none', {'herdr-core': true}), null);
    // A program picked by hand is used even when it is not installed.
    assert.equal(chosenMultiplexer('cmux', {'herdr-core': true}), 'cmux');
    // An unknown value falls back to detecting.
    assert.equal(chosenMultiplexer('tmux', {orca: true}), 'orca');
    assert.deepEqual(MULTIPLEXER_CHOICES, ['herdr-core', 'herdr-tui', 'orca', 'cmux', 'agent-deck', 'rex']);
});

// Regression: a saved program this system does not offer is shown and used as auto.
test('a saved program the system does not offer means auto', async () => {
    const {effectiveMultiplexerSetting} = await import('../multiplexers.js');
    const offered = ['herdr-core', 'herdr-tui', 'orca'];
    assert.equal(effectiveMultiplexerSetting('cmux', offered), 'auto');
    assert.equal(effectiveMultiplexerSetting('orca', offered), 'orca');
    assert.equal(effectiveMultiplexerSetting('none', offered), 'none');
    assert.equal(effectiveMultiplexerSetting('bogus', offered), 'bogus');
});

// Regression: Rex's chained listings went on after the reader was stopped.
test('Rex stops its chain of listings when the reader says it is stopped', async () => {
    const rex = MULTIPLEXERS.find(m => m.key === 'rex');
    const calls = [];
    const exec = async args => {
        calls.push(args.join(' '));
        if (calls.length === 1)
            return JSON.stringify({sessions: [{session_id: 's1'}, {session_id: 's2'}]});
        throw Object.assign(new Error('stopped'), {stopped: true});
    };
    await assert.rejects(rex.load(exec), /stopped/);
    assert.equal(calls.length, 2);
});
