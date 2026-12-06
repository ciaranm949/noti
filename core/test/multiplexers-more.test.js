import test from 'node:test';
import assert from 'node:assert/strict';
import {MULTIPLEXERS, applySeen, multiplexersFor, parseAgentDeck, parseCmux, parseHerdrCore, parseOrca, seenKey} from '../multiplexers.js';

const mux = key => MULTIPLEXERS.find(m => m.key === key);
const NOW = Date.parse('2026-06-01T12:00:00Z');

// Rex: a fake rex command that answers from a table keyed by its arguments.
function fakeRex(table, calls = []) {
    return async args => {
        calls.push(args);
        assert.equal(args[0], '--autostart=false', 'Noti must never start the Rex server');
        const key = args.slice(1).join(' ');
        if (!(key in table))
            throw new Error(`rex: no such command ${key}`);
        const value = table[key];
        if (value instanceof Error)
            throw value;
        return typeof value === 'string' ? value : JSON.stringify(value);
    };
}

const statusCall = (s, b) => `block call -s ${s} -b ${b} program_status`;

test('Rex agents come from each session terminal block that reports a known state', async () => {
    const exec = fakeRex({
        'ls --json': {sessions: [{session_id: 's1', label: 'Work'}, {session_id: 's2'}]},
        'block ls -s s1 --json': {blocks: [{block_id: 'b1'}, {id: 'b2'}, {title: 'no id'}]},
        'block ls -s s2 --json': [{block_id: 'b3', title: 'T'}],
        [statusCall('s1', 'b1')]: [{id: 'x', state: 'idle'}, {state: 'working', app: 'claude'}],
        [statusCall('s1', 'b2')]: {records: [{state: 'done', app: 'codex'}]},
        [statusCall('s2', 'b3')]: {result: {records: [{state: 'bogus'}]}},
    });
    const agents = await mux('rex').load(exec);
    assert.deepEqual(agents.map(a => [a.pane, a.agent, a.status, a.workspace, a.session, a.completion]), [
        ['b1', 'claude', 'working', 'Work', 's1', null],
        ['b2', 'codex', 'done', 'Work', 's1', 0],
    ]);
});

test('Rex skips a session that closed, a block that is not a terminal, and a session without an id', async () => {
    const exec = fakeRex({
        'ls --json': {sessions: [{label: 'no id'}, {session_id: 'gone'}, {session_id: 'ok'}]},
        'block ls -s ok --json': {blocks: [{block_id: 'plain'}, {block_id: 'term', title: 'Term'}]},
        [statusCall('ok', 'term')]: {state: 'blocked', app: 'claude'},
    });
    // "gone" has no block listing: the listing fails and the others still show.
    // "plain" has no program_status: calling it fails and the others still show.
    // program_status without a records wrapper is an object whose values are scanned.
    const agents = await mux('rex').load(exec);
    assert.deepEqual(agents.map(a => [a.pane, a.status, a.workspace]), []);
});

test('Rex reads a status record given as an object of records', async () => {
    const exec = fakeRex({
        'ls --json': {sessions: [{session_id: 's'}]},
        'block ls -s s --json': {blocks: [{block_id: 'b'}]},
        [statusCall('s', 'b')]: {records: {a: {id: 'child', state: 'idle'}, b: {state: 'blocked', app: 'claude'}}},
    });
    const [agent] = await mux('rex').load(exec);
    assert.equal(agent.status, 'blocked');
    assert.equal(agent.workspace, 'Rex');
    assert.equal(agent.focused, false);
});

test('Rex with no sessions lists no agents, and a broken session list is an error the poller can report', async () => {
    assert.deepEqual(await mux('rex').load(fakeRex({'ls --json': {}})), []);
    await assert.rejects(mux('rex').load(fakeRex({'ls --json': 'not json'})));
    await assert.rejects(mux('rex').load(fakeRex({})), /no such command/);
});

test('Rex focus goes to the session and block', () => {
    assert.deepEqual(mux('rex').focus({session: 's1', pane: 'b1'}), [{args: ['focus', '-s', 's1', 'b1']}]);
});

test('herdr desktop keeps live terminals with a known state, skips sub terminals, and reads machine and seen turns', () => {
    const out = JSON.stringify({result: {terminals: [
        {address: 'box/t7', state: 'live', status: {state: 'done', app: 'claude'}, turn: 3, labels: {where: 'Space / Tab', 'herdr.seen': '3'}, cwd: '/a/b'},
        {address: 't1', state: 'live', status: {state: 'error', app: 'codex'}, cwd: '/c/d'},
        {address: 't2', state: 'live', status: {state: 'done'}, cwd: ''},
        {address: 't3', state: 'live', status: {state: 'working'}, parent: 't1'},
        {address: 't4', state: 'exited', status: {state: 'working'}},
        {address: 't5', state: 'live', status: {state: 'weird'}},
        {address: 't6', state: 'live'},
    ]}});
    const [remote, local, noTurn] = parseHerdrCore(out);
    assert.equal(remote.machine, 'box');
    assert.equal(remote.workspace, 'Space');
    assert.equal(remote.completion, 3);
    assert.equal(remote.focused, true);
    assert.equal(local.machine, null);
    assert.equal(local.status, 'blocked');
    assert.equal(local.workspace, 'd');
    assert.equal(local.focused, false);
    assert.equal(noTurn.completion, 0);
    assert.equal(noTurn.workspace, 't2');
    assert.equal(parseHerdrCore(out).length, 3);
});

test('herdr desktop does not call a turn seen when the seen label is a different turn', () => {
    const out = JSON.stringify({result: {terminals: [{address: 't', state: 'live', status: {state: 'done', app: 'a'}, turn: 4, labels: {'herdr.seen': '3'}}]}});
    assert.equal(parseHerdrCore(out)[0].focused, false);
});

test('herdr desktop with no terminals, or a different result, gives an empty list', () => {
    assert.deepEqual(parseHerdrCore('{"result":{}}'), []);
    assert.deepEqual(parseHerdrCore('{}'), []);
    assert.throws(() => parseHerdrCore('garbage'));
});

test('Orca skips sub panes and unknown states, names a worktree by name, branch, folder or repo, and unread means not seen', () => {
    const out = JSON.stringify({result: {worktrees: [
        {displayName: 'Feature', unread: false, agents: [{address: 'a1', state: 'done', agentType: 'claude', stateStartedAt: 1700000000}]},
        {branch: 'main', path: '/p/q', unread: true, agents: [{address: 'a2', state: 'done', updatedAt: '2026-06-01T00:00:00Z'}]},
        {path: '/p/folder', agents: [{address: 'a3', state: 'waiting'}, {address: 'a4', state: 'working', parentPaneKey: 'x'}, {address: 'a5', state: 'zzz'}]},
        {repo: 'r', agents: [{address: 'a6', state: 'working'}]},
        {agents: [{address: 'a7', state: 'blocked'}]},
        {},
    ]}});
    const agents = parseOrca(out);
    assert.deepEqual(agents.map(a => [a.pane, a.status, a.workspace]), [
        ['a1', 'done', 'Feature'], ['a2', 'done', 'main'], ['a3', 'blocked', 'folder'], ['a6', 'working', 'r'], ['a7', 'blocked', 'Orca'],
    ]);
    assert.equal(agents[0].focused, true);
    assert.equal(agents[0].completion, 1700000000 * 1000);
    assert.equal(agents[1].focused, false);
    assert.equal(agents[1].completion, Date.parse('2026-06-01T00:00:00Z'));
    assert.equal(agents[2].completion, null);
});

test('Orca focus needs the terminal handle and agent-deck focus refuses an id that looks like an option', () => {
    assert.deepEqual(mux('orca').focus({handle: 'h'}), [{args: ['terminal', 'switch', '--terminal', 'h', '--json']}]);
    assert.deepEqual(mux('orca').focus({}), []);
    assert.deepEqual(mux('agent-deck').focus({pane: '-rf'}), []);
    assert.deepEqual(mux('agent-deck').focus({pane: 'abc'}), [{terminal: true, args: ['session', 'attach', 'abc']}]);
});

test('herdr desktop focus opens the app with the terminal address', () => {
    assert.deepEqual(mux('herdr-core').focus({pane: 'box/t7'}), [{bins: ['herdr-app'], args: ['do', 'agent.focus', '--terminal', 'box/t7']}]);
});

test('agent-deck leaves out archived and child sessions, and a stop older than an hour is idle not done', () => {
    const recent = new Date(NOW - 60000).toISOString();
    const old = new Date(NOW - 2 * 3600000).toISOString();
    const out = JSON.stringify({sessions: [
        {id: 'a', status: 'waiting', status_changed_at: recent, tool: 'claude', title: 'Fresh'},
        {id: 'b', status: 'waiting', status_changed_at: old, group: 'G'},
        {id: 'c', status: 'running', title: ''},
        {id: 'd', status: 'running', archived: true},
        {id: 'e', status: 'running', parent_session_id: 'a'},
        {id: 'f', status: 'bogus'},
        {id: 'g', status: 'waiting'},
    ]});
    const agents = parseAgentDeck(out, NOW);
    assert.deepEqual(agents.map(a => [a.pane, a.status, a.workspace]), [
        ['a', 'done', 'Fresh'], ['b', 'idle', 'G'], ['c', 'working', 'c'], ['g', 'idle', 'g'],
    ]);
    assert.equal(agents[0].completion, NOW - 60000);
    assert.equal(agents[1].completion, null);
    assert.deepEqual(parseAgentDeck('{}', NOW), []);
});

test('cmux accepts a bare list, a sessions object or a result object, and skips unknown lifecycles', () => {
    const s = {session_id: 'x', surface_id: 'f', agent_lifecycle: 'running', agent: 'claude', cwd: '/a/proj', pid: 42, workspace_id: 'w'};
    for (const shape of [[s], {sessions: [s]}, {result: {sessions: [s]}}])
        assert.equal(parseCmux(JSON.stringify(shape), NOW).length, 1);
    assert.deepEqual(parseCmux(JSON.stringify({}), NOW), []);
    assert.deepEqual(parseCmux(JSON.stringify([{...s, agent_lifecycle: 'exited'}]), NOW), []);
    const [a] = parseCmux(JSON.stringify([s]), NOW);
    assert.deepEqual([a.pane, a.surface, a.workspace, a.pid, a.workspaceId], ['x', 'f', 'proj', 42, 'w']);
});

test('cmux reads a finish from idle sessions updated in the last hour, and fills in missing ids and names', () => {
    const idle = {session_id: 'i', agent_lifecycle: 'idle', updated_at: new Date(NOW - 1000).toISOString(), agent_display_name: 'Claude Code'};
    const stale = {session_id: 'j', agent_lifecycle: 'idle', updated_at: new Date(NOW - 7200000).toISOString()};
    const noSession = {surface_id: 'only-surface', agent_lifecycle: 'needsInput', pid: -1};
    const [a, b, c] = parseCmux(JSON.stringify([idle, stale, noSession]), NOW);
    assert.equal(a.completion, NOW - 1000);
    assert.equal(a.workspace, 'Claude Code');
    assert.equal(b.completion, null);
    assert.equal(c.pane, 'only-surface');
    assert.equal(c.surface, 'only-surface');
    assert.equal(c.status, 'blocked');
    assert.equal(c.pid, null);
    assert.equal(c.workspaceId, null);
});

test('cmux focus selects the workspace first when it knows it, then focuses the panel', () => {
    assert.deepEqual(mux('cmux').focus({workspaceId: 'w', surface: 's'}), [
        {args: ['select-workspace', '--workspace', 'w']}, {args: ['focus-panel', '--panel', 's']},
    ]);
    assert.deepEqual(mux('cmux').focus({workspaceId: null, surface: 's'}), [{args: ['focus-panel', '--panel', 's']}]);
});

test('multiplexersFor lists each program on the platforms it supports', () => {
    const keys = platform => multiplexersFor(platform).map(m => m.key);
    assert.deepEqual(keys('darwin'), ['herdr-core', 'orca', 'agent-deck', 'cmux', 'rex']);
    assert.deepEqual(keys('linux'), ['herdr-core', 'orca', 'agent-deck']);
    assert.deepEqual(keys('win32'), ['herdr-core', 'orca', 'rex']);
    assert.deepEqual(keys('freebsd'), []);
});

test('each multiplexer either lists with a command and parser or loads with its own function', () => {
    for (const m of MULTIPLEXERS) {
        assert.ok(m.focus, m.key);
        if (m.load)
            assert.equal(typeof m.load, 'function', m.key);
        else
            assert.ok(Array.isArray(m.list.args) && typeof m.parse === 'function', m.key);
    }
});

test('seenKey keeps the same pane on two machines apart', () => {
    assert.notEqual(seenKey({machine: 'a', pane: '1'}), seenKey({machine: 'b', pane: '1'}));
    assert.notEqual(seenKey({machine: null, pane: '1'}), seenKey({machine: 'a', pane: '1'}));
});

test('applySeen leaves an agent with no completion time alone, whatever its status', () => {
    const seen = new Map();
    const agents = [{machine: null, pane: 'p', status: 'done', completion: null, focused: true}];
    assert.equal(applySeen(agents, seen), false);
    assert.equal(agents[0].status, 'done');
    assert.equal(seen.size, 0);
});

test('applySeen does not report a change when nothing changed between polls', () => {
    const seen = new Map();
    const poll = () => [{machine: null, pane: 'p', status: 'done', completion: 5, focused: true}];
    assert.equal(applySeen(poll(), seen), true);
    const again = poll();
    assert.equal(applySeen(again, seen), false);
    assert.equal(again[0].status, 'idle');
});

test('applySeen shows a finish as done again after the agent works and finishes a new turn', () => {
    const seen = new Map([[seenKey({machine: null, pane: 'p'}), 5]]);
    const working = [{machine: null, pane: 'p', status: 'working', completion: null, focused: false}];
    assert.equal(applySeen(working, seen), true);
    assert.equal(seen.size, 0);
    const finished = [{machine: null, pane: 'p', status: 'done', completion: 5, focused: false}];
    applySeen(finished, seen);
    assert.equal(finished[0].status, 'done');
});
