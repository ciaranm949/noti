// The Multiplexer class against fake hc, orca, agent-deck, cmux and rex programs.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {Multiplexer} from '../lib/multiplexers.js';
import {MULTIPLEXERS} from '../shared/core/multiplexers.js';
import {fakeBin, printing, sandbox, waitFor} from './support.js';

const posix = process.platform === 'darwin' || process.platform === 'linux' ? {} : {skip: 'posix only'};
const spec = key => MULTIPLEXERS.find(m => m.key === key);
// The program the spec looks for on this platform.
const binName = key => spec(key).bins[process.platform]?.[0];

function make(key, script) {
    const box = sandbox();
    const name = binName(key);
    const log = path.join(box.root, 'calls.log');
    if (name && !path.isAbsolute(name))
        fakeBin(box.bin, name, `echo "$*" >> '${log}'\n${script}`);
    const mux = new Multiplexer(spec(key), box.data);
    const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []);
    return {box, mux, calls, done() {
        mux.stop();
        box.restore();
    }};
}

const HC_OUT = JSON.stringify({jsonrpc: '2.0', id: 1, result: {terminals: [
    {address: 't9', state: 'live', parent: null, turn: 2, cwd: '/w/noti', status: {app: 'claude-code', state: 'done'}, labels: {where: 'noti / 1', 'herdr.seen': '1'}},
    {address: 't6', state: 'live', parent: null, turn: 0, cwd: '/w/x', status: {app: 'codex', state: 'working'}, labels: {}},
]}});

test('herdr desktop: hc connect is fed the terminal.list request and its terminals become agents', posix, async () => {
    const t = make('herdr-core', `read request; echo "$request" >> '${path.join('/tmp', `noti-hc-${process.pid}.in`)}'; cat <<'EOF2'\n${HC_OUT}\nEOF2`);
    try {
        let changed = 0;
        t.mux.on('changed', () => changed++);
        await t.mux.poll();
        assert.equal(t.mux.running, true);
        assert.equal(t.mux.missing, false);
        assert.deepEqual(t.mux.agents.map(a => [a.pane, a.status, a.workspace]), [['t9', 'done', 'noti'], ['t6', 'working', 'x']]);
        assert.equal(changed, 1);
        const input = fs.readFileSync(path.join('/tmp', `noti-hc-${process.pid}.in`), 'utf8');
        assert.equal(JSON.parse(input).method, 'terminal.list');
        assert.ok(t.calls().includes('connect'));
        // Nothing changed: no second event.
        await t.mux.poll();
        assert.equal(changed, 1);
    } finally {
        fs.rmSync(path.join('/tmp', `noti-hc-${process.pid}.in`), {force: true});
        t.done();
    }
});

test('a program that is not installed shows nothing and is reported missing', posix, async () => {
    const box = sandbox();
    const mux = new Multiplexer(spec('herdr-core'), box.data);
    try {
        await mux.poll();
        assert.equal(mux.missing, true);
        assert.equal(mux.running, false);
        assert.deepEqual(mux.agents, []);
    } finally {
        mux.stop();
        box.restore();
    }
});

test('a program found only in ~/.local/bin is used (Dock-launched apps have a short PATH)', posix, async () => {
    const box = sandbox();
    try {
        process.env.PATH = '/usr/bin:/bin';
        fakeBin(path.join(box.home, '.local', 'bin'), 'hc', printing(HC_OUT));
        const mux = new Multiplexer(spec('herdr-core'), box.data);
        await mux.poll();
        assert.equal(mux.running, true);
        assert.equal(mux.agents.length, 2);
        mux.stop();
    } finally {
        box.restore();
    }
});

test('a program that is installed but not running, or prints garbage, shows nothing', posix, async () => {
    const t = make('herdr-core', printing(HC_OUT));
    try {
        await t.mux.poll();
        assert.equal(t.mux.agents.length, 2);
        for (const script of [`echo "cannot connect" >&2; exit 1`, 'echo not json', 'exit 0']) {
            fakeBin(t.box.bin, 'hc', script);
            await t.mux.poll();
            assert.deepEqual(t.mux.agents, [], script);
            assert.equal(t.mux.running, false, script);
            assert.equal(t.mux.missing, false, script);
        }
    } finally {
        t.done();
    }
});

test('a failed poll keeps the seen marks, so a running program that blinks does not bring old turns back', posix, async () => {
    const t = make('herdr-core', printing(HC_OUT));
    try {
        const doneOut = JSON.stringify({result: {terminals: [{address: 't9', state: 'live', turn: 2, status: {app: 'claude', state: 'done'}, labels: {'herdr.seen': '2'}}]}});
        fakeBin(t.box.bin, 'hc', printing(doneOut));
        await t.mux.poll();
        assert.equal(t.mux.agents[0].status, 'idle');
        fakeBin(t.box.bin, 'hc', 'exit 1');
        await t.mux.poll();
        fakeBin(t.box.bin, 'hc', printing(doneOut.replace('"herdr.seen":"2"', '"x":"y"')));
        await t.mux.poll();
        assert.equal(t.mux.agents[0].status, 'idle');
    } finally {
        t.done();
    }
});

test('agents whose process has exited are dropped when the program lists them anyway (cmux)', posix, async () => {
    if (process.platform !== 'darwin')
        return;
    const sessions = [
        {session_id: 's1', surface_id: 'sf1', agent: 'claude', agent_lifecycle: 'running', cwd: '/w/a', pid: process.pid},
        {session_id: 's2', surface_id: 'sf2', agent: 'codex', agent_lifecycle: 'running', cwd: '/w/b', pid: 2147483646},
    ];
    const t = make('cmux', printing(JSON.stringify({sessions})));
    try {
        await t.mux.poll();
        assert.deepEqual(t.mux.agents.map(a => a.pane), ['s1']);
        assert.ok(t.calls().includes('sessions --json'));
    } finally {
        t.done();
    }
});

test('Orca: worktrees and agents are read from worktree ps', posix, async () => {
    if (process.platform !== 'darwin')
        return;
    const out = JSON.stringify({result: {worktrees: [{displayName: 'fix', path: '/w/a', unread: true, agents: [{address: 'term_1', state: 'done', agentType: 'claude', stateStartedAt: Date.now()}]}]}});
    const t = make('orca', printing(out));
    try {
        await t.mux.poll();
        assert.deepEqual(t.mux.agents.map(a => [a.pane, a.status, a.workspace]), [['term_1', 'done', 'fix']]);
        assert.ok(t.calls().includes('worktree ps --json'));
        // Clicking it marks the turn seen, switches to it and writes the seen file.
        await t.mux.focus(t.mux.agents[0]);
        assert.equal(t.mux.agents[0].status, 'idle');
        assert.ok(t.calls().includes('terminal switch --terminal term_1 --json'));
        assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(t.box.data, 'seen-orca.json'), 'utf8'))).length, 1);
    } finally {
        t.done();
    }
});

test('agent-deck: attaching opens a terminal step and an id that starts with a dash is never passed on', posix, () => {
    const focus = spec('agent-deck').focus;
    assert.deepEqual(focus({pane: 'abc'}), [{terminal: true, args: ['session', 'attach', 'abc']}]);
    assert.deepEqual(focus({pane: '-rf'}), []);
});

test('agent-deck listing is parsed from its cached JSON', posix, async () => {
    const out = JSON.stringify({sessions: [{id: 'a1', title: 'api', tool: 'claude', status: 'running'}]});
    const t = make('agent-deck', printing(out));
    try {
        await t.mux.poll();
        assert.deepEqual(t.mux.agents.map(a => [a.pane, a.status, a.workspace]), [['a1', 'working', 'api']]);
        assert.ok(t.calls().includes('list --cached --json --no-archived'));
    } finally {
        t.done();
    }
});

test('Rex: sessions, blocks and program status are combined, without starting its server, and closed sessions are skipped', posix, async () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32')
        return;
    const script = `
case "$*" in
  *"ls --json") echo '{"sessions":[{"session_id":"s1","label":"proj"},{"session_id":"gone"},{"label":"no id"}]}' ;;
  *"block ls -s s1 --json") echo '{"blocks":[{"block_id":"b1"},{"block_id":"b2"},{"title":"no id"}]}' ;;
  *"block ls -s gone --json") echo "closed" >&2; exit 1 ;;
  *"-b b1 program_status") echo '{"result":[{"id":"x"},{"state":"blocked","app":"claude"}]}' ;;
  *"-b b2 program_status") echo "not a terminal" >&2; exit 1 ;;
  *) exit 1 ;;
esac`;
    const t = make('rex', script);
    try {
        await t.mux.poll();
        assert.deepEqual(t.mux.agents.map(a => [a.pane, a.status, a.workspace, a.agent, a.session]), [['b1', 'blocked', 'proj', 'claude', 's1']]);
        assert.ok(t.calls().every(c => c.startsWith('--autostart=false')), 'every Rex command refuses to start its server');
    } finally {
        t.done();
    }
});

test('a program that prints a line on each change refreshes the list at once, with one poll for a burst', posix, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-w-'));
    const state = path.join(dir, 'state');
    fs.writeFileSync(state, 'working');
    const t = make('herdr-core', `
if [ "$1" = events ]; then
  echo ready; sleep 0.4; echo a; echo b; echo c; sleep 5; exit 0
fi
cat >/dev/null
printf '%s' '{"result":{"terminals":[{"address":"t1","state":"live","turn":0,"status":{"app":"claude","state":"'"$(cat '${state}')"'"},"labels":{}}]}}'`);
    try {
        await t.mux.poll();
        assert.equal(t.mux.agents[0].status, 'working');
        fs.writeFileSync(state, 'blocked');
        await waitFor(() => t.mux.agents[0].status === 'blocked', {timeout: 5000});
        const polls = t.calls().filter(c => c === 'connect').length;
        // The initial poll, the one after "ready", and one for the burst; not one per line.
        assert.ok(polls <= 3, `${polls} polls`);
        assert.ok(t.mux.watcher, 'the watcher is running');
        t.mux.stop();
        assert.equal(t.mux.watcher, null);
        assert.deepEqual(t.mux.agents, []);
    } finally {
        t.done();
        fs.rmSync(dir, {recursive: true, force: true});
    }
});

test('stop empties the list, and a poll still running does not fill it again', posix, async () => {
    const t = make('herdr-core', `cat >/dev/null; sleep 0.3; echo '${HC_OUT}'`);
    try {
        const running = t.mux.poll();
        t.mux.stop();
        await running;
        assert.deepEqual(t.mux.agents, []);
        assert.equal(t.mux.running, false);
    } finally {
        t.done();
    }
});

test('start polls at once and again on start after stop', posix, async () => {
    const t = make('herdr-core', printing(HC_OUT));
    try {
        t.mux.start();
        await waitFor(() => t.mux.agents.length === 2);
        t.mux.stop();
        assert.equal(t.mux.agents.length, 0);
        t.mux.start();
        await waitFor(() => t.mux.agents.length === 2);
    } finally {
        t.done();
    }
});

test('herdr desktop: clicking an agent runs herdr-app to show it, and with no herdr-app the turn is not marked seen', posix, async () => {
    const t = make('herdr-core', printing(HC_OUT));
    try {
        await t.mux.poll();
        const agent = t.mux.agents[0];
        assert.equal(agent.status, 'done');
        await t.mux.focus(agent);
        assert.equal(agent.status, 'done', 'nothing could show it');
        assert.equal(t.mux.focusAvailable(), false);
        fakeBin(t.box.bin, 'herdr-app', `echo "$*" >> '${path.join(t.box.root, 'app.log')}'`);
        assert.equal(t.mux.focusAvailable(), true);
        await t.mux.focus(agent);
        assert.equal(agent.status, 'idle');
        assert.equal(fs.readFileSync(path.join(t.box.root, 'app.log'), 'utf8').trim(), 'do agent.focus --terminal t9');
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(t.box.data, 'seen-herdr-core.json'), 'utf8')), {'|t9': 2});
    } finally {
        t.done();
    }
});

test('a focus command that fails is logged and does not throw', posix, async () => {
    const t = make('herdr-core', printing(HC_OUT));
    const errors = [];
    const original = console.error;
    console.error = m => errors.push(m);
    try {
        fakeBin(t.box.bin, 'herdr-app', 'echo "window gone" >&2; exit 1');
        await t.mux.poll();
        await t.mux.focus(t.mux.agents[0]);
        assert.match(errors.join('\n'), /herdr desktop focus failed: herdr-app: window gone/);
    } finally {
        console.error = original;
        t.done();
    }
});

test('seen marks survive a restart and are saved privately', posix, async () => {
    const doneOut = JSON.stringify({result: {terminals: [{address: 't9', state: 'live', turn: 2, status: {app: 'claude', state: 'done'}, labels: {'herdr.seen': '2'}}]}});
    const t = make('herdr-core', printing(doneOut));
    try {
        await t.mux.poll();
        const file = path.join(t.box.data, 'seen-herdr-core.json');
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);
        const again = new Multiplexer(spec('herdr-core'), t.box.data);
        fakeBin(t.box.bin, 'hc', printing(doneOut.replace('"herdr.seen":"2"', '"a":"b"')));
        await again.poll();
        assert.equal(again.agents[0].status, 'idle');
        again.stop();
    } finally {
        t.done();
    }
});

// Regression: a stopped reader launched the next Rex command (block ls) when
// the session listing finished late.
test('Rex: a stopped reader starts no further listing', posix, async () => {
    if (process.platform !== 'darwin' && process.platform !== 'win32')
        return;
    const t = make('rex', `
case "$*" in
  *"ls --json") sleep 0.3; echo '{"sessions":[{"session_id":"s1"}]}' ;;
  *"block ls -s s1 --json") echo '{"blocks":[{"block_id":"b1"}]}' ;;
  *) echo '{"state":"working","app":"claude"}' ;;
esac`);
    try {
        const running = t.mux.poll();
        t.mux.stop();
        await running;
        assert.deepEqual(t.calls().filter(c => c.includes('block')), []);
        assert.deepEqual(t.mux.agents, []);
    } finally {
        t.done();
    }
});

test('a reader stopped and started again drops the answer of the earlier poll', posix, async () => {
    const t = make('herdr-core', `cat >/dev/null; sleep 0.3; echo '${HC_OUT}'`);
    try {
        t.mux.start();
        t.mux.stop();
        t.mux.start();
        // Wait for the second start's answer rather than a fixed time, which a
        // busy machine can overrun.
        await waitFor(() => t.mux.agents.length === 2 && !t.mux.busy, {timeout: 10000});
        // Only the second start's poll counts: one answer, and no leftover busy flag.
        assert.equal(t.mux.running, true);
        assert.equal(t.mux.busy, false);
        assert.equal(t.mux.agents.length, 2);
    } finally {
        t.done();
    }
});
