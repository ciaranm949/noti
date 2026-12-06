// The Agents row: the one program the user picked (or Noti detected), out of
// herdr's TUI and the programs in core/multiplexers.js. Only that program is
// polled and watched; the others run no command at all.
import {EventEmitter} from 'node:events';

import {byStatus} from '../shared/core/common.js';
import {chosenMultiplexer, effectiveMultiplexerSetting} from '../shared/core/multiplexers.js';

// How often "auto" looks again for an installed program.
const DETECT_SECONDS = 30;

export class Agents extends EventEmitter {
    constructor(herdr, muxes, setting = 'auto') {
        super();
        this.herdr = herdr;
        this.muxes = muxes;
        this.setting = setting;
        // The key of the program in use, or null.
        this.active = null;
        this.started = false;
        this.detectTimer = null;
        this.agents = [];
        this.attention = [];
        this.working = 0;
        herdr.on('changed', () => this.update());
        for (const mux of muxes)
            mux.on('changed', () => this.update());
    }

    // Whether each program on this computer is installed, by key.
    installed() {
        const found = {'herdr-tui': Boolean(this.herdr.herdr())};
        for (const mux of this.muxes)
            found[mux.spec.key] = Boolean(mux.bin());
        return found;
    }

    // The keys of the programs this system offers.
    offered() {
        return ['herdr-tui', ...this.muxes.map(m => m.spec.key)];
    }

    // The setting as it applies here: a saved program this system does not
    // offer means "auto".
    effectiveSetting() {
        return effectiveMultiplexerSetting(this.setting, this.offered());
    }

    // The program the setting means right now, or null.
    choice() {
        const key = chosenMultiplexer(this.effectiveSetting(), this.installed());
        const offered = key === 'herdr-tui' || this.muxes.some(m => m.spec.key === key);
        return offered ? key : null;
    }

    program(key) {
        return key === 'herdr-tui' ? this.herdr : this.muxes.find(m => m.spec.key === key);
    }

    start() {
        this.started = true;
        this.choose();
        this.detectTimer = setInterval(() => this.choose(), DETECT_SECONDS * 1000);
        // The look for a newly installed program never keeps the process alive.
        this.detectTimer.unref();
    }

    stop() {
        this.started = false;
        clearInterval(this.detectTimer);
        this.detectTimer = null;
        this.program(this.active)?.stop();
        this.active = null;
    }

    // Changing the setting takes effect at once.
    use(setting) {
        this.setting = setting;
        if (this.started)
            this.choose();
    }

    // Stops the program that was in use, clears its agents and starts the new one.
    choose() {
        const key = this.choice();
        if (key === this.active)
            return;
        this.program(this.active)?.stop();
        this.active = key;
        this.program(key)?.start();
        this.update();
    }

    // Whether the program in use is there to show agents.
    get available() {
        if (this.active === 'herdr-tui')
            return !this.herdr.missing || this.herdr.machines.length > 0;
        return Boolean(this.program(this.active)?.running);
    }

    update() {
        this.agents = [...(this.program(this.active)?.agents ?? [])].sort(byStatus);
        this.attention = this.agents.filter(a => a.status === 'blocked' || a.status === 'done');
        this.working = this.agents.filter(a => a.status === 'working').length;
        this.emit('changed');
    }

    // One group per machine of the program in use. herdr's TUI keeps its own titles.
    groups() {
        if (this.active === 'herdr-tui') {
            if (this.herdr.missing && this.herdr.machines.length === 0)
                return [];
            return this.herdr.groups().map(g => ({...g, source: 'herdr-tui'}));
        }
        const mux = this.program(this.active);
        if (!mux)
            return [];
        const machines = [...new Set(mux.agents.map(a => a.machine))];
        return machines.map(machine => ({
            source: mux.spec.key, machine, online: true,
            title: `${mux.spec.name}${machine ? ` · ${machine}` : ''}`,
            agents: mux.agents.filter(a => a.machine === machine),
        }));
    }

    focus(agent) {
        const mux = this.muxes.find(m => m.spec.key === agent.source);
        return mux ? mux.focus(agent) : this.herdr.focus(agent);
    }
}
