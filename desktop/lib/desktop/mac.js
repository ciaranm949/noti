// macOS: badges from the Dock, and an incoming Teams call from the Teams
// windows, read through the Accessibility interface. macOS asks once to let
// Noti control System Events and use Accessibility.
import fs from 'node:fs';

import {CALL_TEXT, callerFrom} from '../../shared/core/common.js';
import {run} from '../util.js';
import {DesktopReader, badgeCount, rowFor} from './base.js';

const POLL_MS = 3000;
const SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

// JavaScript for Automation, run by osascript. Returns the Dock badges, the
// running apps and the titles of Teams windows.
const SCRIPT = `
function run() {
    const se = Application('System Events');
    const out = {dock: [], running: [], windows: []};
    out.running = se.applicationProcesses.whose({backgroundOnly: false}).name();
    const items = se.applicationProcesses.byName('Dock').lists[0].uiElements;
    const names = items.name();
    for (let i = 0; i < names.length; i++) {
        let label = '';
        try { label = items[i].attributes.byName('AXStatusLabel').value() || ''; } catch (e) {}
        if (label) out.dock.push({name: String(names[i]), label: String(label)});
    }
    for (const name of out.running.filter(n => /teams/i.test(n))) {
        try { out.windows.push(...se.applicationProcesses.byName(name).windows.name().map(String)); } catch (e) {}
    }
    return JSON.stringify(out);
}`;

export function parseDock(out) {
    const data = JSON.parse(out);
    const state = {
        teams: {running: data.running.some(n => rowFor(n) === 'teams'), count: 0, call: null},
        outlook: {running: data.running.some(n => rowFor(n) === 'outlook'), count: 0, call: null},
        apps: [],
    };
    for (const {name, label} of data.dock) {
        const count = badgeCount(label);
        const key = rowFor(name);
        if (key)
            state[key].count = Math.max(state[key].count, count);
        else if (count > 0)
            state.apps.push({id: name, name, count});
    }
    const ringing = data.windows.find(title => CALL_TEXT.test(title));
    if (ringing && state.teams.running)
        state.teams.call = {caller: callerFrom(ringing).slice(0, 80)};
    return state;
}

export class MacReader extends DesktopReader {
    constructor() {
        super();
        this.supported = true;
        this.installed = {
            teams: ['/Applications/Microsoft Teams.app', '/Applications/Microsoft Teams (work or school).app'].some(p => fs.existsSync(p)),
            outlook: fs.existsSync('/Applications/Microsoft Outlook.app'),
        };
    }

    start() {
        this.poll();
        this.timer = setInterval(() => this.poll(), POLL_MS);
    }

    stop() {
        clearInterval(this.timer);
    }

    async poll() {
        if (this.busy)
            return;
        this.busy = true;
        try {
            this.setState(parseDock(await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT], {timeout: 15})));
        } catch (e) {
            const permission = /-1719|-1743|-25211|assistive|not allowed|not authori[sz]ed/i.test(e.message);
            this.setState({teams: null, outlook: null, apps: []}, permission ? 'permission' : e.message);
        } finally {
            this.busy = false;
        }
    }

    open(key) {
        const app = key === 'teams' ? 'Microsoft Teams' : 'Microsoft Outlook';
        this.activate(app);
    }

    activate(name) {
        run('/usr/bin/open', ['-a', name]).catch(e => console.error(`noti: cannot open ${name}: ${e.message}`));
    }

    status() {
        if (this.error === 'permission')
            return ['allow Accessibility', () => run('/usr/bin/open', [SETTINGS_URL]).catch(() => {})];
        if (this.error)
            return ['cannot read the Dock', null];
        const found = ['teams', 'outlook'].filter(k => this.state[k]?.running).map(k => (k === 'teams' ? 'Teams' : 'Outlook'));
        return [found.length ? `${found.join(' + ')} running` : 'Teams and Outlook closed', null];
    }
}
