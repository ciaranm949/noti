// macOS: badges from the Dock, an incoming Teams call from the Teams
// windows, and incoming FaceTime, iPhone and WhatsApp calls from the banners
// Notification Center shows, all read through the Accessibility interface.
// macOS asks once to let Noti control System Events and use Accessibility.
import fs from 'node:fs';

import {CALL_TEXT, callerFrom} from '../../shared/core/common.js';
import {run} from '../util.js';
import {DESKTOP_KEYS, DesktopReader, badgeCount, emptyState, rowFor} from './base.js';

const POLL_MS = 3000;
const SETTINGS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

// JavaScript for Automation, run by osascript. Returns the Dock badges, the
// running apps, the titles of Teams windows and the text of each banner on
// screen: its words and its buttons.
const SCRIPT = `
function run() {
    const se = Application('System Events');
    const out = {dock: [], running: [], windows: [], banners: []};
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
    try {
        for (const w of se.applicationProcesses.byName('NotificationCenter').windows()) {
            const banner = {texts: [], buttons: []};
            for (const el of w.entireContents()) {
                let role = '';
                try { role = el.role(); } catch (e) { continue; }
                if (role === 'AXStaticText') {
                    try { const v = el.value(); if (v) banner.texts.push(String(v)); } catch (e) {}
                } else if (role === 'AXButton') {
                    let name = '';
                    try { name = el.title() || el.description() || ''; } catch (e) {}
                    if (name) banner.buttons.push(String(name));
                }
            }
            if (banner.texts.length)
                out.banners.push(banner);
        }
    } catch (e) {}
    return JSON.stringify(out);
}`;

// An incoming call banner: FaceTime and iPhone calls say FaceTime Audio,
// FaceTime Video or iPhone and offer Accept and Decline; WhatsApp says
// incoming voice or video call. A banner needs one of those app names, so a
// Teams call or a message that mentions a call is not taken for one.
// Returns {key, caller} or null.
const CALL_WORDS = /^(FaceTime( Audio| Video)?|iPhone|Incoming (voice |video )?call|(Voice|Video|Audio) call|WhatsApp|Calling…?|Ringing…?)$/i;

export function parseCallBanner(banner) {
    const texts = (banner?.texts ?? []).map(t => String(t).trim()).filter(Boolean);
    const buttons = (banner?.buttons ?? []).map(b => String(b).trim().toLowerCase());
    const all = texts.join(' ');
    // Banners of other call apps, whatever else they say, are not ours.
    if (/\b(Teams|Slack|Zoom)\b/i.test(all))
        return null;
    // The app's name is a line of the banner by itself, not a word inside a message.
    const whatsapp = texts.some(t => /^WhatsApp\b/i.test(t));
    const facetime = texts.some(t => /^(FaceTime( Audio| Video)?|iPhone)\b/i.test(t));
    if (!whatsapp && !facetime)
        return null;
    const answerable = buttons.some(b => /^(accept|answer)$/.test(b)) && buttons.some(b => /^(decline|reject)$/.test(b));
    const call = answerable || /\b(FaceTime (Audio|Video)|incoming (voice |video )?call|is calling)\b/i.test(all);
    if (!call)
        return null;
    const caller = callerFrom(...texts) || texts.find(t => !CALL_WORDS.test(t) && !CALL_TEXT.test(t)) || '';
    return {key: whatsapp ? 'whatsapp' : 'facetime', caller: caller.slice(0, 80)};
}

export function parseDock(out) {
    const data = JSON.parse(out);
    const state = emptyState();
    for (const key of DESKTOP_KEYS)
        state[key] = {running: data.running.some(n => rowFor(n) === key), count: 0, call: null};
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
    for (const banner of data.banners ?? []) {
        const call = parseCallBanner(banner);
        if (call && !state[call.key].call)
            state[call.key].call = {caller: call.caller};
    }
    return state;
}

export class MacReader extends DesktopReader {
    // exec runs a program; tests give it a fake.
    constructor(exec = run) {
        super();
        this.exec = exec;
        this.supported = true;
        this.installed = {
            teams: ['/Applications/Microsoft Teams.app', '/Applications/Microsoft Teams (work or school).app'].some(p => fs.existsSync(p)),
            outlook: fs.existsSync('/Applications/Microsoft Outlook.app'),
            whatsapp: fs.existsSync('/Applications/WhatsApp.app'),
            imessage: true,
            facetime: true,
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
            this.setState(parseDock(await this.exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', SCRIPT], {timeout: 15})));
        } catch (e) {
            const permission = /-1719|-1743|-25211|assistive|not allowed|not authori[sz]ed/i.test(e.message);
            this.setState(emptyState(), permission ? 'permission' : e.message);
        } finally {
            this.busy = false;
        }
    }

    open(key) {
        const apps = {teams: 'Microsoft Teams', outlook: 'Microsoft Outlook', whatsapp: 'WhatsApp', imessage: 'Messages', facetime: 'FaceTime'};
        if (apps[key])
            this.activate(apps[key]);
    }

    activate(name) {
        this.exec('/usr/bin/open', ['-a', name]).catch(e => console.error(`noti: cannot open ${name}: ${e.message}`));
    }

    status() {
        if (this.error === 'permission')
            return ['allow Accessibility', () => this.exec('/usr/bin/open', [SETTINGS_URL]).catch(() => {})];
        if (this.error)
            return ['cannot read the Dock', null];
        const found = ['teams', 'outlook'].filter(k => this.state[k]?.running).map(k => (k === 'teams' ? 'Teams' : 'Outlook'));
        return [found.length ? `${found.join(' + ')} running` : 'Teams and Outlook closed', null];
    }
}
