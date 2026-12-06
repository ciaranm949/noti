// Agents from herdr (https://herdr.dev), on this computer and on saved
// remote machines. herdr is optional: without it the Agents row stays hidden.
import {EventEmitter} from 'node:events';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';

import {byStatus, parseAgents} from '../shared/core/common.js';
import {readJson, run, which, writePrivate} from './util.js';

const HERDR_EVENTS = [
    'pane.created', 'pane.closed', 'pane.exited', 'pane.agent_detected', 'pane.updated',
    'pane.focused', 'tab.focused', 'workspace.focused', 'workspace.closed',
    'workspace.created', 'workspace.renamed', 'workspace.updated',
];
const SAFETY_POLL_SECONDS = 30;
const REMOTE_POLL_SECONDS = 10;
const REMOTE_TIMEOUT_SECONDS = 8;
const RETRY_SECONDS = 10;

export class Herdr extends EventEmitter {
    constructor(dataDir) {
        super();
        this.seenPath = path.join(dataDir, 'seen.json');
        this.seen = new Map(Object.entries(readJson(this.seenPath) ?? {}));
        this.local = [];
        this.localLoaded = false;
        this.machines = [];
        this.remotes = new Map();
        this.agents = [];
        this.attention = [];
        this.working = 0;
        this.missing = true;
        this.busy = {local: false, remotes: false};
        this.timers = [];
        this.subscribed = null;
        // Counts starts and stops: a poll that began before a stop is dropped.
        this.generation = 0;
    }

    start() {
        this.stopped = false;
        this.generation++;
        this.busy = {local: false, remotes: false};
        this.timers.push(setInterval(() => this.poll(), SAFETY_POLL_SECONDS * 1000));
        this.timers.push(setInterval(() => this.pollRemotes(), REMOTE_POLL_SECONDS * 1000));
        this.poll();
        this.pollRemotes();
    }

    stop() {
        for (const timer of this.timers)
            clearInterval(timer);
        this.timers = [];
        this.disconnect();
        clearTimeout(this.retryTimer);
        clearTimeout(this.eventTimer);
        this.stopped = true;
        this.generation++;
        this.busy = {local: false, remotes: false};
        // Stopped for good or until start: its agents are not shown meanwhile.
        this.local = [];
        this.localLoaded = false;
        this.machines = [];
        this.remotes.clear();
        this.agents = [];
        this.attention = [];
        this.working = 0;
        this.subscribed = null;
    }

    herdr() {
        return which('herdr');
    }

    socketPath() {
        return path.join(os.homedir(), '.config', 'herdr', 'herdr.sock');
    }

    async poll() {
        if (this.busy.local || this.stopped)
            return;
        const generation = this.generation;
        this.busy.local = true;
        try {
            const herdr = this.herdr();
            this.missing = !herdr;
            if (!herdr)
                throw new Error('herdr is not installed');
            const [agentOut, workspaceOut] = await Promise.all([
                run(herdr, ['agent', 'list']),
                run(herdr, ['workspace', 'list']).catch(() => null),
            ]);
            // Stopped while the commands ran.
            if (generation !== this.generation)
                return;
            this.local = parseAgents(agentOut, workspaceOut, null);
            this.localLoaded = true;
            const panes = JSON.stringify(this.local.map(a => a.pane).sort());
            if (panes !== this.subscribed)
                this.connect(panes);
        } catch (_e) {
            if (generation === this.generation) {
                this.local = [];
                this.localLoaded = false;
            }
        } finally {
            if (generation === this.generation) {
                this.busy.local = false;
                this.merge();
            }
        }
    }

    // Saved machines come from "herdr machine add"; one that does not answer
    // in time shows as offline.
    async pollRemotes() {
        const herdr = this.herdr();
        if (!herdr || this.busy.remotes || this.stopped)
            return;
        const generation = this.generation;
        this.busy.remotes = true;
        try {
            try {
                const machines = JSON.parse(await run(herdr, ['machine', 'list', '--json'], {timeout: REMOTE_TIMEOUT_SECONDS}));
                if (generation === this.generation)
                    this.machines = machines.filter(m => m.enabled).map(m => m.label);
            } catch (_e) {
                // Keep the last known list.
            }
            // Stopped while the list was asked for: no more commands.
            if (generation !== this.generation)
                return;
            for (const label of [...this.remotes.keys()]) {
                if (!this.machines.includes(label))
                    this.remotes.delete(label);
            }
            await Promise.all(this.machines.map(async label => {
                const remote = ['--machine', label];
                try {
                    const [agentOut, workspaceOut] = await Promise.all([
                        run(herdr, [...remote, 'agent', 'list'], {timeout: REMOTE_TIMEOUT_SECONDS}),
                        run(herdr, [...remote, 'workspace', 'list'], {timeout: REMOTE_TIMEOUT_SECONDS}).catch(() => null),
                    ]);
                    if (generation === this.generation)
                        this.remotes.set(label, {online: true, agents: parseAgents(agentOut, workspaceOut, label)});
                } catch (_e) {
                    if (generation === this.generation)
                        this.remotes.set(label, {online: false, agents: []});
                }
            }));
        } finally {
            if (generation === this.generation)
                this.busy.remotes = false;
        }
        if (generation === this.generation)
            this.merge();
    }

    // herdr reports done only until a herdr window marks it seen, so Noti
    // keeps its own: done until the agent is focused in herdr or clicked here.
    seenKey(agent) {
        return `${agent.machine ?? ''}|${agent.pane}`;
    }

    markSeen(agent) {
        const key = this.seenKey(agent);
        if (this.seen.get(key) === agent.completion)
            return false;
        this.seen.set(key, agent.completion);
        this.seenDirty = true;
        return true;
    }

    merge() {
        const all = [...this.local];
        for (const label of this.machines)
            all.push(...(this.remotes.get(label)?.agents ?? []));
        for (const agent of all) {
            if ((agent.status !== 'idle' && agent.status !== 'done') || agent.completion === null)
                continue;
            if (agent.focused)
                this.markSeen(agent);
            agent.status = this.seen.get(this.seenKey(agent)) === agent.completion ? 'idle' : 'done';
        }
        // Forget panes that have gone from machines that answered.
        const live = new Set(all.map(a => this.seenKey(a)));
        const answered = new Set(this.machines.filter(m => this.remotes.get(m)?.online));
        for (const key of [...this.seen.keys()]) {
            const machine = key.slice(0, key.indexOf('|'));
            if ((machine === '' ? this.localLoaded : answered.has(machine)) && !live.has(key)) {
                this.seen.delete(key);
                this.seenDirty = true;
            }
        }
        if (this.seenDirty) {
            this.seenDirty = false;
            try {
                writePrivate(this.seenPath, JSON.stringify(Object.fromEntries(this.seen)));
            } catch (e) {
                console.error(`noti: cannot save seen agents: ${e.message}`);
            }
        }
        this.agents = all.sort(byStatus);
        this.attention = this.agents.filter(a => a.status === 'blocked' || a.status === 'done');
        this.working = this.agents.filter(a => a.status === 'working').length;
        this.emit('changed');
    }

    groups() {
        const groups = [{machine: null, title: 'This computer', online: true, agents: this.local}];
        for (const label of this.machines) {
            const remote = this.remotes.get(label);
            groups.push({machine: label, title: label, online: remote?.online ?? true, agents: remote?.agents ?? []});
        }
        return groups;
    }

    async focus(agent) {
        const herdr = this.herdr();
        if (!herdr)
            return;
        if (agent.completion !== null && this.markSeen(agent))
            this.merge();
        const machine = agent.machine ? ['--machine', agent.machine] : [];
        await run(herdr, [...machine, 'agent', 'focus', agent.pane], {timeout: REMOTE_TIMEOUT_SECONDS})
            .catch(e => console.error(`noti: herdr focus failed: ${e.message}`));
    }

    // herdr pushes events over its socket. Status changes are subscribed per
    // pane, so the connection is reopened when the panes change.
    connect(panes) {
        this.disconnect();
        if (this.stopped || process.platform === 'win32')
            return;
        this.subscribed = panes;
        const socket = net.createConnection(this.socketPath());
        this.socket = socket;
        let buffer = '';
        socket.setEncoding('utf8');
        socket.on('connect', () => {
            const subscriptions = HERDR_EVENTS.map(type => ({type}));
            for (const pane_id of JSON.parse(panes))
                subscriptions.push({type: 'pane.agent_status_changed', pane_id});
            socket.write(`${JSON.stringify({id: 'noti-notify', method: 'events.subscribe', params: {subscriptions}})}\n`);
        });
        socket.on('data', chunk => {
            buffer += chunk;
            if (!buffer.includes('\n'))
                return;
            buffer = buffer.slice(buffer.lastIndexOf('\n') + 1);
            clearTimeout(this.eventTimer);
            this.eventTimer = setTimeout(() => this.poll(), 100);
        });
        const retry = () => {
            if (this.socket !== socket)
                return;
            this.socket = null;
            this.subscribed = null;
            clearTimeout(this.retryTimer);
            this.retryTimer = setTimeout(() => this.poll(), RETRY_SECONDS * 1000);
        };
        socket.on('error', retry);
        socket.on('close', retry);
    }

    disconnect() {
        const socket = this.socket;
        this.socket = null;
        socket?.destroy();
    }
}
