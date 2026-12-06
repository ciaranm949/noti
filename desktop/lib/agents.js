// The Agents row: herdr's TUI and the programs in core/multiplexers.js
// together, one group per program and machine.
import {EventEmitter} from 'node:events';

import {byStatus} from '../shared/core/common.js';

export class Agents extends EventEmitter {
    constructor(herdr, muxes) {
        super();
        this.herdr = herdr;
        this.muxes = muxes;
        this.agents = [];
        this.attention = [];
        this.working = 0;
        herdr.on('changed', () => this.update());
        for (const mux of muxes)
            mux.on('changed', () => this.update());
    }

    start() {
        this.herdr.start();
        for (const mux of this.muxes)
            mux.start();
    }

    stop() {
        this.herdr.stop();
        for (const mux of this.muxes)
            mux.stop();
    }

    // Whether any program is there to show agents.
    get available() {
        return !this.herdr.missing || this.herdr.machines.length > 0 || this.muxes.some(m => m.running);
    }

    update() {
        this.agents = [...this.herdr.agents, ...this.muxes.flatMap(m => m.agents)].sort(byStatus);
        this.attention = this.agents.filter(a => a.status === 'blocked' || a.status === 'done');
        this.working = this.agents.filter(a => a.status === 'working').length;
        this.emit('changed');
    }

    // herdr's TUI groups keep their own titles while it is the only program.
    groups() {
        const groups = [];
        const others = this.muxes.filter(m => m.agents.length > 0);
        if (!this.herdr.missing || this.herdr.machines.length > 0) {
            for (const g of this.herdr.groups()) {
                const title = others.length === 0 ? g.title : `herdr TUI${g.machine ? ` · ${g.machine}` : ''}`;
                groups.push({...g, source: 'herdr-tui', title});
            }
        }
        for (const mux of others) {
            const machines = [...new Set(mux.agents.map(a => a.machine))];
            for (const machine of machines) {
                groups.push({
                    source: mux.spec.key, machine, online: true,
                    title: `${mux.spec.name}${machine ? ` · ${machine}` : ''}`,
                    agents: mux.agents.filter(a => a.machine === machine),
                });
            }
        }
        return groups;
    }

    focus(agent) {
        const mux = this.muxes.find(m => m.spec.key === agent.source);
        return mux ? mux.focus(agent) : this.herdr.focus(agent);
    }
}
