// Reads Teams, Outlook and other apps' badges from the desktop apps. Each
// platform fills in state: {teams, outlook, whatsapp, imessage, facetime:
// {running, count, call}, apps}. Messages and FaceTime are Mac only.

// The desktop apps with a row of their own.
export const DESKTOP_KEYS = ['teams', 'outlook', 'whatsapp', 'imessage', 'facetime'];

export function emptyState() {
    return {...Object.fromEntries(DESKTOP_KEYS.map(k => [k, null])), apps: []};
}
import {EventEmitter} from 'node:events';

export class DesktopReader extends EventEmitter {
    constructor() {
        super();
        this.supported = false;
        this.installed = {teams: false, outlook: false};
        this.state = emptyState();
        this.error = null;
    }

    start() {}

    stop() {}

    open(_key) {}

    activate(_id) {}

    raiseWindow(_title) {}

    // [status for Settings, action or null]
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
    const text = String(name ?? '');
    if (/teams/i.test(text))
        return 'teams';
    if (/outlook/i.test(text))
        return 'outlook';
    if (/whatsapp/i.test(text))
        return 'whatsapp';
    // The Mac's own apps, by their exact names.
    if (text === 'Messages')
        return 'imessage';
    if (text === 'FaceTime')
        return 'facetime';
    return null;
}
