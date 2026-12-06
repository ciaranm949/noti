// The Agents row: how Agents uses the one program in use, out of herdr's TUI
// and the others, and how Multiplexer keeps its seen marks across focus and failed polls.
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {Agents} from '../lib/agents.js';
import {Multiplexer} from '../lib/multiplexers.js';
import {Settings} from '../lib/settings.js';
import {seenKey} from '../shared/core/multiplexers.js';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'noti-agentsrow-'));
const agent = (over = {}) => ({pane: 'p1', machine: '', status: 'idle', completion: null, focused: false, ...over});

class FakeHerdr extends EventEmitter {
    constructor(agents = [], {missing = false, machines = []} = {}) {
        super();
        Object.assign(this, {agents, missing, machines, started: 0, stopped: 0, focused: []});
    }

    // The herdr binary: found unless missing.
    herdr() { return this.missing ? null : '/bin/herdr'; }
    start() { this.started++; }
    stop() { this.stopped++; this.agents = []; }
    groups() {
        return [{machine: null, title: 'This computer', online: true, agents: this.agents.filter(a => !a.machine)},
            ...this.machines.map(m => ({machine: m, title: m, online: true, agents: this.agents.filter(a => a.machine === m)}))];
    }

    async focus(a) { this.focused.push(a); }
}

class FakeMux extends EventEmitter {
    constructor(key, name, agents = [], running = true, installed = true) {
        super();
        Object.assign(this, {spec: {key, name}, agents, running, installed, started: 0, stopped: 0, focused: []});
    }

    bin() { return this.installed ? '/bin/fake' : null; }
    start() { this.started++; }
    stop() { this.stopped++; this.agents = []; this.running = false; }
    async focus(a) { this.focused.push(a); }
}

// An Agents that has been started, so its program is in use.
function startedAgents(herdr, muxes, setting = 'auto') {
    const agents = new Agents(herdr, muxes, setting);
    agents.start();
    return agents;
}

test('Agents shows the agents of the program in use, sorted by status, and counts attention and working', () => {
    const herdr = new FakeHerdr([agent({pane: 'h1', status: 'idle'}), agent({pane: 'h2', status: 'working'})]);
    const mux = new FakeMux('orca', 'Orca', [agent({pane: 'o1', status: 'idle'}), agent({pane: 'o2', status: 'done'}), agent({pane: 'o3', status: 'blocked'})]);
    const agents = startedAgents(herdr, [mux], 'orca');
    agents.stop();
    agents.start();
    let changes = 0;
    agents.on('changed', () => changes++);
    // stop() cleared the program, so give it agents again.
    mux.agents = [agent({pane: 'o1', status: 'idle'}), agent({pane: 'o2', status: 'done'}), agent({pane: 'o3', status: 'blocked'})];
    mux.emit('changed');
    assert.deepEqual(agents.agents.map(a => a.pane), ['o3', 'o2', 'o1']);
    assert.deepEqual(agents.attention.map(a => a.pane).sort(), ['o2', 'o3']);
    assert.equal(agents.working, 0);
    // herdr's own change does not add its agents: it is not the one in use.
    herdr.emit('changed');
    assert.deepEqual(agents.agents.map(a => a.pane), ['o3', 'o2', 'o1']);
    mux.agents = [];
    mux.emit('changed');
    assert.equal(agents.agents.length, 0);
    assert.equal(changes, 3);
});

test('Agents starts only the program in use and none of the others', () => {
    const herdr = new FakeHerdr();
    const orca = new FakeMux('orca', 'Orca');
    const cmux = new FakeMux('cmux', 'cmux');
    const agents = startedAgents(herdr, [orca, cmux], 'cmux');
    assert.equal(agents.active, 'cmux');
    assert.deepEqual([herdr.started, orca.started, cmux.started], [0, 0, 1]);
    agents.stop();
    assert.deepEqual([herdr.stopped, orca.stopped, cmux.stopped], [0, 0, 1]);
    assert.equal(agents.active, null);
});

test('with auto, the first installed program in the order of the choices is the one in use', () => {
    const herdr = new FakeHerdr([], {missing: true});
    const orca = new FakeMux('orca', 'Orca', [], true, false);
    const cmux = new FakeMux('cmux', 'cmux');
    const rex = new FakeMux('rex', 'Rex');
    const agents = startedAgents(herdr, [orca, cmux, rex]);
    assert.equal(agents.active, 'cmux');
    assert.deepEqual([orca.started, cmux.started, rex.started, herdr.started], [0, 1, 0, 0]);
    // herdr desktop beats herdr TUI, which beats the rest.
    const both = startedAgents(new FakeHerdr(), [new FakeMux('herdr-core', 'herdr desktop'), cmux]);
    assert.equal(both.active, 'herdr-core');
    assert.equal(startedAgents(new FakeHerdr(), [cmux]).active, 'herdr-tui');
});

test('switching the setting stops the old program, clears its agents and starts the new one', () => {
    const herdr = new FakeHerdr([agent({pane: 'h1', status: 'working'})]);
    const orca = new FakeMux('orca', 'Orca', [agent({pane: 'o1', status: 'done'})]);
    const cmux = new FakeMux('cmux', 'cmux');
    const agents = startedAgents(herdr, [orca, cmux], 'orca');
    assert.deepEqual(agents.agents.map(a => a.pane), ['o1']);
    let changes = 0;
    agents.on('changed', () => changes++);
    agents.use('cmux');
    assert.equal(agents.active, 'cmux');
    assert.deepEqual([orca.started, orca.stopped, cmux.started, cmux.stopped, herdr.started], [1, 1, 1, 0, 0]);
    assert.deepEqual(agents.agents, []);
    assert.equal(agents.attention.length, 0);
    assert.equal(changes, 1);
    // The same choice again does nothing.
    agents.use('cmux');
    assert.equal(changes, 1);
    assert.equal(cmux.started, 1);
    // herdr's TUI takes over from a program.
    agents.use('herdr-tui');
    assert.equal(cmux.stopped, 1);
    assert.equal(herdr.started, 1);
});

test('none starts nothing and the Agents row is unavailable', () => {
    const herdr = new FakeHerdr([agent({pane: 'h1'})]);
    const orca = new FakeMux('orca', 'Orca', [agent({pane: 'o1'})]);
    const agents = startedAgents(herdr, [orca], 'none');
    assert.equal(agents.active, null);
    assert.deepEqual([herdr.started, orca.started], [0, 0]);
    assert.equal(agents.available, false);
    assert.deepEqual(agents.groups(), []);
    assert.deepEqual(agents.agents, []);
    // Switching to none stops the program in use.
    agents.use('orca');
    assert.equal(agents.available, true);
    agents.use('none');
    assert.equal(orca.stopped, 1);
    assert.equal(agents.available, false);
    assert.deepEqual(agents.agents, []);
});

test('a program picked by hand is used even when it is not installed', () => {
    const orca = new FakeMux('orca', 'Orca', [], false, false);
    const agents = startedAgents(new FakeHerdr(), [orca], 'orca');
    assert.equal(agents.active, 'orca');
    assert.equal(orca.started, 1);
    assert.equal(agents.available, false);
    // A program this system has no support for means auto, here herdr's TUI.
    assert.equal(startedAgents(new FakeHerdr(), [orca], 'rex').active, 'herdr-tui');
    assert.equal(startedAgents(new FakeHerdr([], {missing: true}), [orca], 'rex').active, null);
});

test('a setting changed before start waits for start', () => {
    const orca = new FakeMux('orca', 'Orca');
    const agents = new Agents(new FakeHerdr(), [orca]);
    agents.use('orca');
    assert.equal(orca.started, 0);
    agents.start();
    assert.equal(orca.started, 1);
    agents.stop();
});

test('Agents is available when the program in use is there', () => {
    assert.equal(startedAgents(new FakeHerdr([], {missing: true}), [new FakeMux('orca', 'Orca', [], false)], 'orca').available, false);
    assert.equal(startedAgents(new FakeHerdr([], {missing: false}), [], 'herdr-tui').available, true);
    assert.equal(startedAgents(new FakeHerdr([], {missing: true, machines: ['box']}), [], 'herdr-tui').available, true);
    assert.equal(startedAgents(new FakeHerdr([], {missing: true}), [new FakeMux('orca', 'Orca', [], true)], 'orca').available, true);
    // Not started: nothing is in use.
    assert.equal(new Agents(new FakeHerdr(), []).available, false);
});

test('herdr TUI keeps its own group titles', () => {
    const herdr = new FakeHerdr([agent({pane: 'a'}), agent({pane: 'b', machine: 'box'})], {machines: ['box']});
    const groups = startedAgents(herdr, [new FakeMux('orca', 'Orca', [])], 'herdr-tui').groups();
    assert.deepEqual(groups.map(g => g.title), ['This computer', 'box']);
    assert.ok(groups.every(g => g.source === 'herdr-tui'));
});

test('a program gets a group per machine, titled with its name, and only those with agents', () => {
    const herdr = new FakeHerdr([agent({pane: 'a'})]);
    const orca = new FakeMux('orca', 'Orca', []);
    const agents = startedAgents(herdr, [orca], 'orca');
    assert.deepEqual(agents.groups(), []);
    orca.agents = [agent({pane: 'o1'}), agent({pane: 'o2', machine: 'dev'}), agent({pane: 'o3', machine: 'dev'})];
    const groups = agents.groups();
    // herdr's agents and groups are not in it.
    assert.deepEqual(groups.map(g => g.title), ['Orca', 'Orca · dev']);
    assert.deepEqual(groups.map(g => g.source), ['orca', 'orca']);
    assert.deepEqual(groups[1].agents.map(a => a.pane), ['o2', 'o3']);
    assert.deepEqual(groups[0].agents.map(a => a.pane), ['o1']);
    assert.equal(groups[0].online, true);
});

test('herdr TUI that is missing and has no machines adds no group', () => {
    const herdr = new FakeHerdr([], {missing: true});
    assert.deepEqual(startedAgents(herdr, [], 'herdr-tui').groups(), []);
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

test('the multiplexer setting defaults to auto and is kept', () => {
    const dir = tmp();
    const settings = new Settings(dir);
    assert.equal(settings.get('multiplexer'), 'auto');
    settings.set('multiplexer', 'orca');
    assert.equal(new Settings(dir).get('multiplexer'), 'orca');
    fs.rmSync(dir, {recursive: true});
});

test('a stopped Multiplexer shows nothing, and a poll that ends after stop is dropped', async () => {
    const dir = tmp();
    const state = {list: [agent({pane: 'a'})]};
    const mux = muxWith(dir, state);
    await mux.poll();
    assert.equal(mux.agents.length, 1);
    assert.equal(mux.running, true);
    mux.stop();
    assert.deepEqual(mux.agents, []);
    assert.equal(mux.running, false);
    // A poll that was running when the program was stopped.
    mux.stopped = false;
    const slow = mux.poll();
    mux.stop();
    await slow;
    assert.deepEqual(mux.agents, []);
    assert.equal(mux.running, false);
    fs.rmSync(dir, {recursive: true});
});

// Regression: cmux saved on macOS and restored where cmux is not offered left
// the Agents row off while Settings showed Detect automatically.
test('a saved program this system does not offer behaves as auto', () => {
    const herdr = new FakeHerdr([], {missing: true});
    const orca = new FakeMux('orca', 'Orca', [agent({pane: 'o1'})]);
    const agents = startedAgents(herdr, [orca], 'cmux');
    assert.equal(agents.effectiveSetting(), 'auto');
    assert.equal(agents.active, 'orca');
    // A program offered here is kept, installed or not.
    assert.equal(startedAgents(herdr, [orca], 'orca').effectiveSetting(), 'orca');
});
