// Agents from the programs in core/multiplexers.js. Each is optional: one
// that is not installed, or not running, adds nothing to the Agents row.
import {spawn} from 'node:child_process';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import {MUX_POLL_SECONDS, MUX_TIMEOUT_SECONDS, applySeen, seenKey} from '../shared/core/multiplexers.js';
import {openInTerminal, readJson, run, which, writePrivate} from './util.js';

const WATCH_DEBOUNCE_MS = 200;

// A command name on PATH, or a full path.
function find(name) {
    if (!path.isAbsolute(name))
        return which(name);
    try {
        fs.accessSync(name, fs.constants.X_OK);
        return name;
    } catch (_e) {
        return null;
    }
}

function alive(pid) {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e) {
        return e.code === 'EPERM';
    }
}

export class Multiplexer extends EventEmitter {
    constructor(spec, dataDir) {
        super();
        this.spec = spec;
        this.seenPath = path.join(dataDir, `seen-${spec.key}.json`);
        this.seen = new Map(Object.entries(readJson(this.seenPath) ?? {}));
        this.agents = [];
        this.missing = true;
        this.running = false;
        this.busy = false;
        this.again = false;
        this.watcher = null;
        this.timer = null;
    }

    bin(names = this.spec.bins[process.platform] ?? []) {
        for (const name of names) {
            const found = find(name);
            if (found)
                return found;
        }
        return null;
    }

    start() {
        this.stopped = false;
        this.timer = setInterval(() => this.poll(), MUX_POLL_SECONDS * 1000);
        this.poll();
    }

    stop() {
        this.stopped = true;
        clearInterval(this.timer);
        clearTimeout(this.watchTimer);
        this.watchTimer = null;
        this.watcher?.kill();
        this.watcher = null;
        // A stopped program shows nothing.
        this.agents = [];
        this.running = false;
    }

    async list(bin) {
        const exec = (args, input = null) => run(bin, args, {timeout: MUX_TIMEOUT_SECONDS, input});
        if (this.spec.load)
            return this.spec.load(exec);
        return this.spec.parse(await exec(this.spec.list.args, this.spec.list.input ?? null));
    }

    async poll() {
        if (this.busy || this.stopped)
            return;
        this.busy = true;
        const before = JSON.stringify([this.agents, this.missing, this.running]);
        let listed = false;
        try {
            const bin = this.bin();
            this.missing = !bin;
            if (!bin)
                throw new Error('not installed');
            const listing = (await this.list(bin)).filter(a => !a.pid || alive(a.pid));
            // Stopped while the command ran.
            if (this.stopped)
                return;
            this.agents = listing;
            this.running = true;
            listed = true;
            this.watch(bin);
        } catch (_e) {
            // Not installed, or not running: nothing to show.
            this.agents = [];
            this.running = false;
        } finally {
            this.busy = false;
        }
        // After a failed poll the list is empty, which says nothing about
        // which agents are gone.
        if (listed && applySeen(this.agents, this.seen))
            this.saveSeen();
        if (JSON.stringify([this.agents, this.missing, this.running]) !== before)
            this.emit('changed');
        // The program said something while this poll was running.
        if (this.again) {
            this.again = false;
            this.poll();
        }
    }

    // A program that prints a line on each change is followed, so a change
    // shows at once instead of at the next poll.
    watch(bin) {
        if (!this.spec.watch || this.watcher || this.stopped)
            return;
        const child = spawn(bin, this.spec.watch, {stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true});
        this.watcher = child;
        // One poll a moment after the first line, however many follow, so a
        // steady stream cannot hold the poll off.
        child.stdout.on('data', () => {
            if (this.watchTimer)
                return;
            this.watchTimer = setTimeout(() => {
                this.watchTimer = null;
                if (this.busy)
                    this.again = true;
                else
                    this.poll();
            }, WATCH_DEBOUNCE_MS);
        });
        const gone = () => {
            if (this.watcher === child)
                this.watcher = null;
        };
        child.on('error', gone);
        child.on('exit', gone);
    }

    saveSeen() {
        try {
            writePrivate(this.seenPath, JSON.stringify(Object.fromEntries(this.seen)));
        } catch (e) {
            console.error(`noti: cannot save seen agents: ${e.message}`);
        }
    }

    // Clicking an agent marks its finished turn seen, runs the program's
    // steps to show it, then brings the program's Mac app forward.
    // False when the program is there but the command that shows an agent is not.
    focusAvailable() {
        const steps = this.spec.focus({pane: ''});
        return steps.length === 0 || steps.some(step => this.bin(step.bins));
    }

    async focus(agent) {
        // With no way to show the agent, its turn was not seen.
        if (this.focusAvailable() && agent.completion !== null && this.seen.get(seenKey(agent)) !== agent.completion) {
            this.seen.set(seenKey(agent), agent.completion);
            this.saveSeen();
            if (agent.status === 'done')
                agent.status = 'idle';
            this.emit('changed');
        }
        for (const step of this.spec.focus(agent)) {
            const bin = this.bin(step.bins);
            if (!bin)
                continue;
            if (step.terminal) {
                openInTerminal([bin, ...step.args]);
                continue;
            }
            await run(bin, step.args, {timeout: MUX_TIMEOUT_SECONDS})
                .catch(e => console.error(`noti: ${this.spec.name} focus failed: ${e.message}`));
        }
        if (process.platform === 'darwin' && this.spec.app)
            await run('/usr/bin/open', ['-a', this.spec.app]).catch(() => {});
    }
}
