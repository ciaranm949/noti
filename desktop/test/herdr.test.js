// The herdr TUI integration, against a fake herdr program that answers like the real one.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import test from 'node:test';

import {Herdr} from '../lib/herdr.js';
import {fakeBin, sandbox, waitFor} from './support.js';

const posix = process.platform !== 'win32' ? {} : {skip: 'posix only'};

function agent(pane, status, extra = {}) {
    return {pane_id: pane, agent: 'claude', agent_status: status, completion_seq: null, focused: false, workspace_id: 'w1', cwd: `/work/${pane}`, ...extra};
}

// A herdr that prints the files in its folder, so a test changes what it says
// by writing a file, and that logs every command it is given.
function setup() {
    const box = sandbox();
    const dir = path.join(box.root, 'fake');
    fs.mkdirSync(dir);
    fakeBin(box.bin, 'herdr', `
D='${dir}'
echo "$*" >> "$D/calls.log"
case "$*" in
  "agent list") cat "$D/agents.json" || exit 1 ;;
  "workspace list") cat "$D/workspaces.json" || exit 1 ;;
  "machine list --json") cat "$D/machines.json" || exit 1 ;;
  "--machine "*" agent list") m=$2; cat "$D/agents-$m.json" || exit 1 ;;
  "--machine "*" workspace list") m=$2; cat "$D/workspaces-$m.json" || exit 1 ;;
  *"agent focus"*) [ -f "$D/focus-fails" ] && { echo "no such pane" >&2; exit 1; }; exit 0 ;;
  *) exit 0 ;;
esac`);
    const write = (name, value) => fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
    write('agents.json', {result: {agents: []}});
    write('workspaces.json', {result: {workspaces: [{workspace_id: 'w1', label: 'noti'}]}});
    const calls = () => (fs.existsSync(path.join(dir, 'calls.log')) ? fs.readFileSync(path.join(dir, 'calls.log'), 'utf8').trim().split('\n') : []);
    const herdr = new Herdr(box.data);
    return {box, dir, write, calls, herdr, done() {
        herdr.stop();
        box.restore();
    }};
}

test('without herdr installed the row stays empty and says herdr is missing', posix, async () => {
    const box = sandbox();
    const herdr = new Herdr(box.data);
    try {
        let changed = 0;
        herdr.on('changed', () => changed++);
        await herdr.poll();
        assert.equal(herdr.missing, true);
        assert.deepEqual(herdr.agents, []);
        assert.equal(herdr.localLoaded, false);
        assert.equal(changed, 1);
        assert.deepEqual(herdr.groups().map(g => [g.title, g.agents.length]), [['This computer', 0]]);
    } finally {
        herdr.stop();
        box.restore();
    }
});

test('agents are listed with their workspace names, blocked first, with working and attention counts', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [
            agent('p1', 'working'), agent('p2', 'blocked', {workspace_id: 'w9', cwd: '/home/me/api'}), agent('p3', 'idle'),
            agent('p4', 'working', {workspace_id: 'nope', cwd: ''}),
        ]}});
        await t.herdr.poll();
        assert.equal(t.herdr.missing, false);
        assert.deepEqual(t.herdr.agents.map(a => [a.pane, a.status, a.workspace]), [
            ['p2', 'blocked', 'api'], ['p1', 'working', 'noti'], ['p4', 'working', 'p4'], ['p3', 'idle', 'noti'],
        ]);
        assert.equal(t.herdr.working, 2);
        assert.deepEqual(t.herdr.attention.map(a => a.pane), ['p2']);
    } finally {
        t.done();
    }
});

test('when herdr cannot list workspaces the agents still show, named by their folder', posix, async () => {
    const t = setup();
    try {
        fs.rmSync(path.join(t.dir, 'workspaces.json'));
        t.write('agents.json', {result: {agents: [agent('p1', 'idle', {cwd: '/home/me/site/'})]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents[0].workspace, 'site');
    } finally {
        t.done();
    }
});

test('broken output from herdr shows no agents and does not throw', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'working')]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents.length, 1);
        for (const bad of ['not json', '{}', '', '{"result":null}']) {
            t.write('agents.json', bad);
            await t.herdr.poll();
            assert.deepEqual(t.herdr.agents, [], bad);
            assert.equal(t.herdr.localLoaded, false, bad);
        }
        fs.rmSync(path.join(t.dir, 'agents.json'));
        await t.herdr.poll();
        assert.deepEqual(t.herdr.agents, []);
    } finally {
        t.done();
    }
});

test('a finished agent stays done until it is focused in herdr, then idle until it finishes again', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3})]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents[0].status, 'done');
        assert.equal(t.herdr.attention.length, 1);
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3, focused: true})]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents[0].status, 'idle');
        // herdr itself still says done, unfocused: Noti remembers it was seen.
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3})]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents[0].status, 'idle');
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 4})]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents[0].status, 'done');
    } finally {
        t.done();
    }
});

test('seen agents are remembered across restarts and forgotten when their pane is gone', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3, focused: true}), agent('p2', 'done', {completion_seq: 1, focused: true})]}});
        await t.herdr.poll();
        const seenFile = path.join(t.box.data, 'seen.json');
        assert.deepEqual(JSON.parse(fs.readFileSync(seenFile, 'utf8')), {'|p1': 3, '|p2': 1});
        assert.equal(fs.statSync(seenFile).mode & 0o777, 0o600);
        const again = new Herdr(t.box.data);
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3}), agent('p2', 'done', {completion_seq: 1})]}});
        await again.poll();
        assert.deepEqual(again.agents.map(a => a.status), ['idle', 'idle']);
        // p2 closes.
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3})]}});
        await again.poll();
        assert.deepEqual(JSON.parse(fs.readFileSync(seenFile, 'utf8')), {'|p1': 3});
        again.stop();
    } finally {
        t.done();
    }
});

test('a failed poll does not make Noti forget which agents were seen', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3, focused: true})]}});
        await t.herdr.poll();
        t.write('agents.json', 'garbage');
        await t.herdr.poll();
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 3})]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents[0].status, 'idle');
    } finally {
        t.done();
    }
});

test('a corrupt seen.json is ignored', posix, () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.data, 'seen.json'), '{{{');
        assert.equal(new Herdr(box.data).seen.size, 0);
    } finally {
        box.restore();
    }
});

test('two polls at once run herdr once', posix, async () => {
    const t = setup();
    try {
        await Promise.all([t.herdr.poll(), t.herdr.poll(), t.herdr.poll()]);
        assert.equal(t.calls().filter(c => c === 'agent list').length, 1);
    } finally {
        t.done();
    }
});

test('clicking an agent marks its finished turn seen and focuses it in herdr', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 5})]}});
        await t.herdr.poll();
        await t.herdr.focus(t.herdr.agents[0]);
        assert.equal(t.herdr.agents[0].status, 'idle');
        assert.ok(t.calls().includes('agent focus p1'));
    } finally {
        t.done();
    }
});

test('a focus that fails is reported, not thrown, and the turn still counts as seen', posix, async () => {
    const t = setup();
    const errors = [];
    const original = console.error;
    console.error = message => errors.push(message);
    try {
        fs.writeFileSync(path.join(t.dir, 'focus-fails'), '');
        t.write('agents.json', {result: {agents: [agent('p1', 'done', {completion_seq: 5})]}});
        await t.herdr.poll();
        await t.herdr.focus(t.herdr.agents[0]);
        assert.match(errors.join('\n'), /herdr focus failed: herdr: no such pane/);
        assert.equal(t.herdr.agents[0].status, 'idle');
    } finally {
        console.error = original;
        t.done();
    }
});

test('focus with herdr gone does nothing and does not throw', posix, async () => {
    const box = sandbox();
    try {
        await new Herdr(box.data).focus({pane: 'p1', completion: 1, machine: null});
    } finally {
        box.restore();
    }
});

test('saved machines: only enabled ones are asked, and a machine that does not answer shows offline', posix, async () => {
    const t = setup();
    try {
        t.write('machines.json', [{label: 'box', enabled: true}, {label: 'down', enabled: true}, {label: 'off', enabled: false}]);
        t.write('agents-box.json', {result: {agents: [agent('r1', 'blocked', {cwd: '/srv/api'})]}});
        t.write('workspaces-box.json', {result: {workspaces: [{workspace_id: 'w1', label: 'remote-ws'}]}});
        await t.herdr.pollRemotes();
        assert.deepEqual(t.herdr.machines, ['box', 'down']);
        assert.deepEqual(t.herdr.groups().map(g => [g.title, g.online, g.agents.length]), [['This computer', true, 0], ['box', true, 1], ['down', false, 0]]);
        assert.equal(t.herdr.agents[0].machine, 'box');
        assert.equal(t.herdr.agents[0].workspace, 'remote-ws');
        assert.ok(!t.calls().some(c => c.includes('off')));
        assert.equal(t.herdr.attention.length, 1);
    } finally {
        t.done();
    }
});

test('a machine that is removed disappears with its agents, and a failed machine list keeps the last one', posix, async () => {
    const t = setup();
    try {
        t.write('machines.json', [{label: 'box', enabled: true}]);
        t.write('agents-box.json', {result: {agents: [agent('r1', 'working')]}});
        await t.herdr.pollRemotes();
        assert.equal(t.herdr.agents.length, 1);
        t.write('machines.json', 'garbage');
        await t.herdr.pollRemotes();
        assert.deepEqual(t.herdr.machines, ['box']);
        assert.equal(t.herdr.agents.length, 1);
        t.write('machines.json', []);
        await t.herdr.pollRemotes();
        assert.deepEqual(t.herdr.machines, []);
        assert.equal(t.herdr.agents.length, 0);
        assert.equal(t.herdr.remotes.size, 0);
    } finally {
        t.done();
    }
});

test('an offline machine keeps the seen marks of its agents', posix, async () => {
    const t = setup();
    try {
        t.write('machines.json', [{label: 'box', enabled: true}]);
        t.write('agents-box.json', {result: {agents: [agent('r1', 'done', {completion_seq: 2, focused: true})]}});
        await t.herdr.pollRemotes();
        assert.ok(t.herdr.seen.has('box|r1'));
        fs.rmSync(path.join(t.dir, 'agents-box.json'));
        await t.herdr.pollRemotes();
        assert.equal(t.herdr.remotes.get('box').online, false);
        assert.ok(t.herdr.seen.has('box|r1'), 'the machine did not answer, so nothing says r1 is gone');
    } finally {
        t.done();
    }
});

test('clicking a remote agent focuses it on its machine', posix, async () => {
    const t = setup();
    try {
        t.write('machines.json', [{label: 'box', enabled: true}]);
        t.write('agents-box.json', {result: {agents: [agent('r1', 'done', {completion_seq: 2})]}});
        await t.herdr.pollRemotes();
        await t.herdr.focus(t.herdr.agents[0]);
        assert.ok(t.calls().includes('--machine box agent focus r1'));
    } finally {
        t.done();
    }
});

test('stop empties the row, and a poll that was running meanwhile does not bring it back', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'working')]}});
        await t.herdr.poll();
        assert.equal(t.herdr.agents.length, 1);
        const running = t.herdr.poll();
        t.herdr.stop();
        await running;
        assert.deepEqual(t.herdr.agents, []);
        assert.equal(t.herdr.working, 0);
        assert.equal(t.herdr.localLoaded, false);
    } finally {
        t.done();
    }
});

test('start polls at once, and start after stop works again', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'working')]}});
        t.herdr.start();
        await waitFor(() => t.herdr.agents.length === 1);
        t.herdr.stop();
        assert.equal(t.herdr.agents.length, 0);
        assert.equal(t.herdr.timers.length, 0);
        t.herdr.start();
        await waitFor(() => t.herdr.agents.length === 1);
    } finally {
        t.done();
    }
});

test('herdr events over its socket refresh the agents, and the socket is subscribed per pane', posix, async () => {
    const t = setup();
    const socketFile = path.join(t.box.home, '.config', 'herdr', 'herdr.sock');
    fs.mkdirSync(path.dirname(socketFile), {recursive: true});
    const received = [];
    let connection = null;
    const server = net.createServer(socket => {
        connection = socket;
        socket.setEncoding('utf8');
        socket.on('data', chunk => received.push(chunk));
    });
    await new Promise(resolve => server.listen(socketFile, resolve));
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'working'), agent('p2', 'idle')]}});
        await t.herdr.poll();
        await waitFor(() => received.length > 0);
        const request = JSON.parse(received.join('').trim());
        assert.equal(request.method, 'events.subscribe');
        const subscriptions = request.params.subscriptions;
        assert.ok(subscriptions.some(s => s.type === 'pane.created'));
        assert.deepEqual(subscriptions.filter(s => s.type === 'pane.agent_status_changed').map(s => s.pane_id).sort(), ['p1', 'p2']);
        t.write('agents.json', {result: {agents: [agent('p1', 'blocked'), agent('p2', 'idle')]}});
        connection.write('{"event":"pane.updated"}\n');
        await waitFor(() => t.herdr.agents[0].status === 'blocked');
    } finally {
        t.herdr.stop();
        connection?.destroy();
        server.close();
        t.box.restore();
    }
});

test('a socket that is not there is retried later, not treated as an error', posix, async () => {
    const t = setup();
    try {
        t.write('agents.json', {result: {agents: [agent('p1', 'working')]}});
        await t.herdr.poll();
        await waitFor(() => t.herdr.subscribed === null && t.herdr.socket === null);
        assert.ok(t.herdr.retryTimer, 'a retry is scheduled');
        assert.equal(t.herdr.agents.length, 1, 'the agents from the poll still show');
    } finally {
        t.done();
    }
});

// Regression: a stopped herdr TUI reader started remote polls when its first
// command (the machine list) finished late, and filled its state again.
test('a stopped herdr launches no remote commands and drops late answers', posix, async () => {
    const t = setup();
    try {
        fs.writeFileSync(path.join(t.box.bin, 'herdr'), fs.readFileSync(path.join(t.box.bin, 'herdr'), 'utf8')
            .replace('"machine list --json")', '"machine list --json") sleep 0.4;'));
        t.write('machines.json', [{label: 'box', enabled: true}]);
        t.write('agents-box.json', {result: {agents: [agent('p1', 'working')]}});
        t.write('workspaces-box.json', {result: {workspaces: []}});
        const running = t.herdr.pollRemotes();
        t.herdr.start();
        t.herdr.stop();
        await running;
        await new Promise(resolve => setTimeout(resolve, 100));
        assert.equal(t.calls().some(c => c.startsWith('--machine')), false);
        assert.deepEqual(t.herdr.machines, []);
        assert.equal(t.herdr.remotes.size, 0);
    } finally {
        t.done();
    }
});

test('a herdr stopped and started again drops the answers of the earlier start', posix, async () => {
    const t = setup();
    try {
        fs.writeFileSync(path.join(t.box.bin, 'herdr'), fs.readFileSync(path.join(t.box.bin, 'herdr'), 'utf8')
            .replace('"agent list")', '"agent list") sleep 0.3;'));
        t.write('agents.json', {result: {agents: [agent('old', 'working')]}});
        t.herdr.start();
        t.herdr.stop();
        t.write('agents.json', {result: {agents: [agent('new', 'working')]}});
        t.herdr.start();
        await waitFor(() => t.herdr.local.length > 0, {timeout: 3000});
        await new Promise(resolve => setTimeout(resolve, 500));
        assert.deepEqual(t.herdr.local.map(a => a.pane), ['new']);
    } finally {
        t.done();
    }
});
