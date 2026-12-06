// The Agents row: how Agents merges herdr's TUI and the other programs, and how
// Multiplexer keeps its seen marks across focus and failed polls.
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {Agents} from '../lib/agents.js';
import {Multiplexer} from '../lib/multiplexers.js';
import {seenKey} from '../shared/core/multiplexers.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'noti-agentsrow-'));
const agent = (over = {}) => ({pane: 'p1', machine: '', status: 'idle', completion: null, focused: false, ...over});

class FakeHerdr extends EventEmitter {
    constructor(agents = [], {missing = false, machines = []} = {}) {
        super();
        Object.assign(this, {agents, missing, machines, started: 0, stopped: 0, focused: []});
    }

    start() { this.started++; }
    stop() { this.stopped++; }
    groups() {
        return [{machine: null, title: 'This computer', online: true, agents: this.agents.filter(a => !a.machine)},
            ...this.machines.map(m => ({machine: m, title: m, online: true, agents: this.agents.filter(a => a.machine === m)}))];
    }

    async focus(a) { this.focused.push(a); }
}

class FakeMux extends EventEmitter {
    constructor(key, name, agents = [], running = true) {
        super();
        Object.assign(this, {spec: {key, name}, agents, running, focused: []});
    }

    start() {}
    stop() {}
    async focus(a) { this.focused.push(a); }
}

test('Agents merges every program, sorted by status, and counts attention and working', () => {
    const herdr = new FakeHerdr([agent({pane: 'h1', status: 'idle'}), agent({pane: 'h2', status: 'working'})]);
    const mux = new FakeMux('orca', 'Orca', [agent({pane: 'o1', status: 'blocked'}), agent({pane: 'o2', status: 'done'})]);
    const agents = new Agents(herdr, [mux]);
    let changes = 0;
    agents.on('changed', () => changes++);
    agents.update();
    assert.equal(agents.agents.length, 4);
    assert.equal(agents.agents.at(-1).status, 'idle');
    assert.deepEqual(agents.attention.map(a => a.pane).sort(), ['o1', 'o2']);
    assert.equal(agents.working, 1);
    // A program's own change event refreshes the merge.
    mux.agents = [];
    mux.emit('changed');
    assert.equal(agents.agents.length, 2);
    herdr.agents = [];
    herdr.emit('changed');
    assert.equal(agents.agents.length, 0);
    assert.equal(changes, 3);
});

test('Agents starts and stops every program', () => {
    const herdr = new FakeHerdr();
    let started = 0;
    const mux = new FakeMux('cmux', 'cmux');
    mux.start = () => started++;
    const agents = new Agents(herdr, [mux]);
    agents.start();
    agents.stop();
    assert.equal(herdr.started, 1);
    assert.equal(herdr.stopped, 1);
    assert.equal(started, 1);
});

test('Agents is available when herdr or any program is there', () => {
    assert.equal(new Agents(new FakeHerdr([], {missing: true}), [new FakeMux('a', 'A', [], false)]).available, false);
    assert.equal(new Agents(new FakeHerdr([], {missing: false}), []).available, true);
    assert.equal(new Agents(new FakeHerdr([], {missing: true, machines: ['box']}), []).available, true);
    assert.equal(new Agents(new FakeHerdr([], {missing: true}), [new FakeMux('a', 'A', [], true)]).available, true);
});

test('herdr alone keeps its own group titles', () => {
    const herdr = new FakeHerdr([agent({pane: 'a'}), agent({pane: 'b', machine: 'box'})], {machines: ['box']});
    const groups = new Agents(herdr, [new FakeMux('orca', 'Orca', [])]).groups();
    assert.deepEqual(groups.map(g => g.title), ['This computer', 'box']);
    assert.ok(groups.every(g => g.source === 'herdr-tui'));
});

test('with another program, herdr groups are titled herdr TUI and each program gets a group per machine', () => {
    const herdr = new FakeHerdr([agent({pane: 'a'}), agent({pane: 'b', machine: 'box'})], {machines: ['box']});
    const orca = new FakeMux('orca', 'Orca', [agent({pane: 'o1'}), agent({pane: 'o2', machine: 'dev'}), agent({pane: 'o3', machine: 'dev'})]);
    const empty = new FakeMux('cmux', 'cmux', []);
    const groups = new Agents(herdr, [orca, empty]).groups();
    assert.deepEqual(groups.map(g => g.title), ['herdr TUI', 'herdr TUI · box', 'Orca', 'Orca · dev']);
    assert.deepEqual(groups.map(g => g.source), ['herdr-tui', 'herdr-tui', 'orca', 'orca']);
    assert.deepEqual(groups[3].agents.map(a => a.pane), ['o2', 'o3']);
    assert.deepEqual(groups[2].agents.map(a => a.pane), ['o1']);
    assert.equal(groups[2].online, true);
});

test('herdr that is missing and has no machines adds no group', () => {
    const herdr = new FakeHerdr([], {missing: true});
    const orca = new FakeMux('orca', 'Orca', [agent({pane: 'o1'})]);
    assert.deepEqual(new Agents(herdr, [orca]).groups().map(g => g.title), ['Orca']);
});

test('Agents.focus goes to the program the agent came from, else herdr', async () => {
    const herdr = new FakeHerdr();
    const orca = new FakeMux('orca', 'Orca');
    const agents = new Agents(herdr, [orca]);
    await agents.focus(agent({pane: 'o1', source: 'orca'}));
    await agents.focus(agent({pane: 'h1', source: 'herdr-tui'}));
    await agents.focus(agent({pane: 'h2'}));
    assert.deepEqual(orca.focused.map(a => a.pane), ['o1']);
    assert.deepEqual(herdr.focused.map(a => a.pane), ['h1', 'h2']);
});

// A Multiplexer wired to a spec that lists whatever `state.list` says.
function muxWith(dir, state, steps = () => []) {
    const spec = {
        key: 'fake', name: 'Fake', bins: {[process.platform]: [process.execPath]},
        load: async () => {
            if (state.fail)
                throw new Error('program not running');
            return state.list.map(a => ({...a}));
        },
        focus: steps,
    };
    return new Multiplexer(spec, dir);
}

test('clicking a done agent marks its turn seen, saves it and shows it idle after the next poll', async () => {
    const dir = tmp();
    const state = {list: [agent({status: 'done', completion: 'c1'})]};
    const mux = muxWith(dir, state);
    await mux.poll();
    assert.equal(mux.agents[0].status, 'done');
    let changed = 0;
    mux.on('changed', () => changed++);
    const clicked = mux.agents[0];
    await mux.focus(clicked);
    assert.equal(clicked.status, 'idle');
    assert.equal(changed, 1);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'seen-fake.json'), 'utf8'));
    assert.equal(saved[seenKey(clicked)], 'c1');
    await mux.poll();
    assert.equal(mux.agents[0].status, 'idle');
    // A new turn forgets the mark, so its finish shows again.
    state.list = [agent({status: 'working', completion: 'c1'})];
    await mux.poll();
    state.list = [agent({status: 'done', completion: 'c2'})];
    await mux.poll();
    assert.equal(mux.agents[0].status, 'done');
    // A second click on an already seen agent changes nothing.
    state.list = [agent({status: 'idle', completion: 'c2'})];
    await mux.focus(agent({status: 'done', completion: 'c2'}));
    changed = 0;
    await mux.focus(agent({status: 'idle', completion: 'c2'}));
    assert.equal(changed, 0);
    fs.rmSync(dir, {recursive: true});
});

test('a failing focus step does not throw and the later steps still run', async () => {
    const dir = tmp();
    const marker = path.join(dir, 'ran');
    const silent = console.error;
    const logged = [];
    console.error = (...a) => logged.push(a.join(' '));
    try {
        const mux = muxWith(dir, {list: []}, () => [
            {bins: [process.execPath], args: ['-e', 'process.exit(3)']},
            {bins: ['/definitely/not/installed'], args: []},
            {bins: [process.execPath], args: ['-e', `require('fs').writeFileSync(${JSON.stringify(marker)}, 'x')`]},
        ]);
        await mux.focus(agent({status: 'done', completion: 'c9'}));
        assert.ok(fs.existsSync(marker), 'the step after the failure ran');
        assert.ok(logged.some(l => /Fake focus failed/.test(l)), logged.join('\n'));
    } finally {
        console.error = silent;
    }
    fs.rmSync(dir, {recursive: true});
});

test('a failed poll keeps the seen marks, so a finished turn stays seen when the program comes back', async () => {
    const dir = tmp();
    const state = {list: [agent({status: 'done', completion: 'c1'})]};
    const mux = muxWith(dir, state);
    await mux.poll();
    await mux.focus(mux.agents[0]);
    state.fail = true;
    await mux.poll();
    assert.deepEqual(mux.agents, []);
    assert.equal(mux.running, false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'seen-fake.json'), 'utf8'))[seenKey(agent())], 'c1');
    state.fail = false;
    await mux.poll();
    assert.equal(mux.running, true);
    assert.equal(mux.agents[0].status, 'idle');
    fs.rmSync(dir, {recursive: true});
});

test('seen marks of agents that are really gone are forgotten after a good poll', async () => {
    const dir = tmp();
    const state = {list: [agent({status: 'done', completion: 'c1'})]};
    const mux = muxWith(dir, state);
    await mux.poll();
    await mux.focus(mux.agents[0]);
    state.list = [];
    await mux.poll();
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'seen-fake.json'), 'utf8')), {});
    fs.rmSync(dir, {recursive: true});
});
