// Windows: badges and toasts from the notification database, which every
// app's taskbar badge and notification goes through; running apps from the
// process list; classic Outlook's unread count through its COM interface.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';

import {CALL_TEXT, callerFrom} from '../../shared/core/common.js';
import {run} from '../util.js';
import {DesktopReader, emptyState, rowFor} from './base.js';

const POLL_MS = 2000;
const PROCESS_POLL_MS = 10000;
const OUTLOOK_POLL_MS = 30000;
const APPS_POLL_MS = 30 * 60000;
const CALL_SECONDS = 60;
const PROCESSES = {
    teams: ['ms-teams.exe', 'teams.exe'],
    outlook: ['olk.exe', 'outlook.exe'],
    whatsapp: ['whatsapp.exe', 'whatsapp.root.exe'],
};
// Badge glyphs that mean something new. Others, such as busy or away, are
// presence and not activity.
const NEW_GLYPHS = new Set(['newmessage', 'attention', 'alert', 'activity']);

function powershell(script, timeout = 20) {
    const exe = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    return run(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {timeout});
}

// The badge an app has set, from its XML payload.
export function parseBadge(payload) {
    const value = /<badge\b[^>]*\bvalue\s*=\s*"([^"]*)"/i.exec(payload)?.[1] ?? '';
    if (/^\d+$/.test(value))
        return Number(value);
    return NEW_GLYPHS.has(value.toLowerCase()) ? 1 : 0;
}

// Text from toast XML, with its entities (&amp; &lt; &#38; &#x26; ...) turned back into characters.
const ENTITIES = {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"};
export function decodeXml(text) {
    return text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (whole, dec, hex, name) => {
        if (name)
            return ENTITIES[name.toLowerCase()];
        const code = dec ? Number(dec) : parseInt(hex, 16);
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    });
}

// An incoming call toast: Teams marks it with the incomingCall scenario, or
// words it as a call. A WhatsApp message can say anything, so its toast needs
// the scenario or answer buttons.
export function parseCallToast(payload, key = 'teams') {
    const texts = [...payload.matchAll(/<text\b[^>]*>([^<]*)<\/text>/gi)].map(m => decodeXml(m[1]).trim()).filter(Boolean);
    const scenario = /scenario\s*=\s*"incomingCall"/i.test(payload);
    const buttons = /<action\b[^>]*\bcontent\s*=\s*"(Accept|Answer)"/i.test(payload);
    const call = key === 'whatsapp' ? scenario || buttons : scenario || texts.some(t => CALL_TEXT.test(t));
    if (!call)
        return null;
    return {caller: (callerFrom(...texts) || texts.find(t => !CALL_TEXT.test(t)) || '').slice(0, 80)};
}

// The copy of the notification database holds the text of every notification.
// It lives in one folder that only Noti uses, so a copy left by a Noti that was
// killed is found and removed at the next start.
export function copyFolder() {
    return path.join(os.tmpdir(), 'noti-wpn-copy');
}

export function removeNotificationCopy() {
    fs.rmSync(copyFolder(), {recursive: true, force: true});
}

// FILETIME, in 100 ns steps since 1601, to milliseconds since 1970.
function filetimeToMs(value) {
    return Number(BigInt(value) / 10000n - 11644473600000n);
}

export class WindowsReader extends DesktopReader {
    constructor() {
        super();
        this.supported = true;
        this.db = path.join(process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local'), 'Microsoft', 'Windows', 'Notifications', 'wpndatabase.db');
        this.running = new Set();
        this.startApps = [];
        this.classicUnread = 0;
        this.timers = [];
        this.lastStamp = '';
    }

    start() {
        removeNotificationCopy();
        process.once('exit', removeNotificationCopy);
        const every = (ms, fn) => {
            fn();
            this.timers.push(setInterval(fn, ms));
        };
        every(APPS_POLL_MS, () => this.loadStartApps());
        every(PROCESS_POLL_MS, () => this.pollProcesses());
        every(OUTLOOK_POLL_MS, () => this.pollClassicOutlook());
        every(POLL_MS, () => this.poll());
    }

    stop() {
        for (const timer of this.timers)
            clearInterval(timer);
        this.timers = [];
        process.removeListener('exit', removeNotificationCopy);
        removeNotificationCopy();
    }

    async loadStartApps() {
        try {
            const out = await powershell('Get-StartApps | Select-Object Name, AppID | ConvertTo-Json -Compress', 60);
            const list = JSON.parse(out || '[]');
            this.startApps = (Array.isArray(list) ? list : [list]).filter(a => a?.AppID);
            this.installed = {
                teams: Boolean(this.appFor('teams')),
                outlook: Boolean(this.appFor('outlook')),
                whatsapp: Boolean(this.appFor('whatsapp')),
            };
        } catch (e) {
            console.error(`noti: cannot list apps: ${e.message}`);
        }
    }

    appFor(key) {
        const preferred = {teams: [/^MSTeams_/i, /teams/i], outlook: [/OutlookForWindows/i, /OUTLOOK\.EXE/i, /outlook/i], whatsapp: [/whatsapp/i]}[key];
        if (!preferred)
            return null;
        for (const pattern of preferred) {
            const app = this.startApps.find(a => pattern.test(a.AppID) || pattern.test(a.Name));
            if (app)
                return app;
        }
        return null;
    }

    nameFor(id) {
        return this.startApps.find(a => a.AppID.toLowerCase() === id.toLowerCase())?.Name ??
            id.replace(/(_[a-z0-9]{13})?!.*$/i, '').replace(/^.*\./, '');
    }

    async pollProcesses() {
        try {
            const out = await run('tasklist.exe', ['/fo', 'csv', '/nh']);
            this.running = new Set(out.split(/\r?\n/).map(line => line.split('","')[0].replace(/^"/, '').toLowerCase()).filter(Boolean));
        } catch (e) {
            console.error(`noti: cannot list processes: ${e.message}`);
        }
    }

    isRunning(key) {
        return PROCESSES[key].some(name => this.running.has(name));
    }

    // Classic Outlook has no badge, so its Inbox unread count is read from
    // the running Outlook. GetActiveObject never starts Outlook.
    async pollClassicOutlook() {
        if (!this.running.has('outlook.exe')) {
            this.classicUnread = 0;
            return;
        }
        try {
            const out = await powershell("try { $o = [Runtime.InteropServices.Marshal]::GetActiveObject('Outlook.Application'); $o.Session.GetDefaultFolder(6).UnReadItemCount } catch { -1 }");
            const n = parseInt(out.trim(), 10);
            this.classicUnread = Number.isNaN(n) || n < 0 ? 0 : n;
        } catch (_e) {
            this.classicUnread = 0;
        }
    }

    // Reads a copy, because the notification service holds the database open.
    readDatabase() {
        const files = ['', '-wal', '-shm'].map(suffix => `${this.db}${suffix}`);
        const stamp = files.map(f => {
            try {
                const s = fs.statSync(f);
                return `${s.mtimeMs}:${s.size}`;
            } catch (_e) {
                return '-';
            }
        }).join('|');
        if (stamp === this.lastStamp && this.rows)
            return this.rows;
        // The copy is removed at once; one left by a killed Noti is removed at start.
        const tmp = copyFolder();
        fs.rmSync(tmp, {recursive: true, force: true});
        fs.mkdirSync(tmp, {recursive: true});
        try {
            for (const file of files) {
                if (fs.existsSync(file))
                    fs.copyFileSync(file, path.join(tmp, path.basename(file)));
            }
            const db = new DatabaseSync(path.join(tmp, path.basename(this.db)));
            try {
                const statement = db.prepare(`SELECT h.PrimaryId AS app, n.Type AS type, n.Payload AS payload, n.ArrivalTime AS arrival
                    FROM Notification n JOIN NotificationHandler h ON n.HandlerId = h.RecordId WHERE n.Type IN ('badge', 'toast')`);
                statement.setReadBigInts(true);
                this.rows = statement.all().map(r => ({
                    app: String(r.app),
                    type: String(r.type),
                    payload: Buffer.from(r.payload ?? []).toString('utf8'),
                    arrival: r.arrival ? filetimeToMs(r.arrival) : 0,
                }));
            } finally {
                db.close();
            }
        } finally {
            fs.rmSync(tmp, {recursive: true, force: true});
        }
        this.lastStamp = stamp;
        return this.rows;
    }

    poll() {
        let rows;
        try {
            rows = this.readDatabase();
        } catch (e) {
            this.setState(emptyState(), `cannot read notifications: ${e.message}`);
            return;
        }
        const state = emptyState();
        for (const key of Object.keys(PROCESSES))
            state[key] = {running: this.isRunning(key), count: 0, call: null};
        const now = Date.now();
        const callAt = {};
        for (const row of rows) {
            const key = rowFor(row.app);
            if (row.type === 'badge') {
                const count = parseBadge(row.payload);
                if (key)
                    state[key].count = Math.max(state[key].count, count);
                else if (count > 0)
                    state.apps.push({id: row.app, name: this.nameFor(row.app), count});
            } else if ((key === 'teams' || key === 'whatsapp') && now - row.arrival < CALL_SECONDS * 1000) {
                // The newest toast wins, whatever order the rows come in.
                const call = parseCallToast(row.payload, key);
                if (call && row.arrival >= (callAt[key] ?? 0)) {
                    state[key].call = call;
                    callAt[key] = row.arrival;
                }
            }
        }
        state.outlook.count = Math.max(state.outlook.count, this.classicUnread);
        for (const key of Object.keys(PROCESSES)) {
            if (!state[key].running) {
                state[key].count = 0;
                state[key].call = null;
            }
        }
        this.setState(state);
    }

    open(key) {
        const app = this.appFor(key);
        if (app)
            this.activate(app.AppID);
    }

    // Starts an app, or brings it forward, by its AppUserModelID.
    activate(id) {
        run('explorer.exe', [`shell:AppsFolder\\${id}`]).catch(() => {
            // explorer.exe exits with 1 even when it worked.
        });
    }

    raiseWindow(title) {
        if (!title)
            return;
        const quoted = title.replace(/'/g, "''");
        powershell(`(New-Object -ComObject WScript.Shell).AppActivate('${quoted}') | Out-Null`).catch(() => {});
    }

    status() {
        if (this.error)
            return ['cannot read notifications', null];
        const found = ['teams', 'outlook'].filter(k => this.state[k]?.running).map(k => (k === 'teams' ? 'Teams' : 'Outlook'));
        return [found.length ? `${found.join(' + ')} running` : 'Teams and Outlook closed', null];
    }
}
