// Reads Teams, Outlook and other apps' badges from the desktop apps. Each
// platform fills in state: {teams, outlook: {running, count, call}, apps}.
import {EventEmitter} from 'node:events';

export class DesktopReader extends EventEmitter {
    constructor() {
        super();
        this.supported = false;
        this.installed = {teams: false, outlook: false};
        this.state = {teams: null, outlook: null, apps: []};
        this.error = null;
    }

    start() {}

    stop() {}

    open(_key) {}

    activate(_id) {}

    raiseWindow(_title) {}

    // [status for the tray menu, action or null]
    status() {
        return ['not on this system', null];
    }

    setState(state, error = null) {
        const changed = JSON.stringify(state) !== JSON.stringify(this.state) || error !== this.error;
        this.state = state;
        this.error = error;
        if (changed)
            this.emit('changed');
    }
}

// A badge's text as a count: a number, or 1 for a dot or other mark.
export function badgeCount(label) {
    const text = String(label ?? '').trim();
    if (!text || text === '0' || text.toLowerCase() === 'none')
        return 0;
    const n = parseInt(text.replace(/[^\d]/g, ''), 10);
    return Number.isNaN(n) ? 1 : n;
}

// Which row an app belongs to, from its name or id.
export function rowFor(name) {
    if (/teams/i.test(name))
        return 'teams';
    if (/outlook/i.test(name))
        return 'outlook';
    return null;
}
