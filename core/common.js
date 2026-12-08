// Rows, statuses and parsers shared by the GNOME widget and the Windows and
// Mac app.

import {GITHUB_DEFAULTS} from './github.js';
import {JOBS_DEFAULTS} from './jobs.js';
import {REMINDERS_DEFAULTS, SYSTEM_DEFAULTS} from './localrows.js';
import {MSTODO_DEFAULTS} from './mstodo.js';
import {PROVIDER_LIST, providerDefaults} from './providers.js';
import {WEATHER_DEFAULTS} from './weather.js';
import {WEB_APPS} from './webapps.js';

export const STATUS_ORDER = {blocked: 0, done: 1, working: 2, idle: 3, unknown: 4};
export const STATUS_WORDS = {
    blocked: 'waiting', waiting: 'waiting', done: 'done', working: 'running', idle: 'idle', unknown: 'unknown', failed: 'failed',
};
export const MAX_LIST_ITEMS = 12;

// Teams and Outlook counts come from the Chrome extension, or from the
// desktop apps. Rows other than Teams and Outlook only show once their
// source has something: herdr running, hooks connected, a token set up.
export const SOURCES = {
    // Weather comes first by default, and can be moved like any row.
    weather: {name: 'Weather', icon: 'weather'},
    teams: {name: 'Teams', icon: 'teams', uri: 'https://teams.microsoft.com', match: /teams/i},
    outlook: {name: 'Outlook', icon: 'outlook', uri: 'https://outlook.office.com/mail', match: /outlook/i},
    // The Mac's own Messages and FaceTime, read from the Dock and incoming
    // call banners. Other systems never fill them in.
    imessage: {name: 'Messages', icon: 'chat', mac: true},
    facetime: {name: 'FaceTime', icon: 'call', mac: true},
    meeting: {name: 'Meetings', icon: 'meeting'},
    // Agents running in herdr. Without herdr this row never shows, and each
    // agent has a row of its own.
    agents: {name: 'Agents', icon: 'agents'},
    claude: {name: 'Claude', icon: 'claude'},
    // Codex in the terminal and editors, and the ChatGPT desktop app, which runs Codex.
    codex: {name: 'Codex', icon: 'codex'},
    chatgpt: {name: 'ChatGPT', icon: 'chatgpt'},
    gemini: {name: 'Gemini', icon: 'agents'},
    copilot: {name: 'Copilot', icon: 'agents'},
    cursor: {name: 'Cursor', icon: 'agents'},
    opencode: {name: 'opencode', icon: 'agents'},
    grok: {name: 'Grok', icon: 'grok'},
    // The models Ollama has loaded, while it runs.
    ollama: {name: 'Ollama', icon: 'agents'},
    jobs: {name: 'Jobs', icon: 'jobs'},
    prs: {name: 'GitHub', icon: 'prs'},
    jenkins: {name: 'Jenkins', icon: 'jenkins'},
    tasks: {name: 'Tasks', icon: 'tasks'},
    apps: {name: 'Apps', icon: 'apps'},
    // Read from this computer: low battery or disk, a dropped VPN, Apple Reminders.
    media: {name: 'Media', icon: 'media', local: true},
    system: {name: 'System', icon: 'system', local: true},
    reminders: {name: 'Reminders', icon: 'tasks', local: true},
    mstodo: {name: 'To Do', icon: 'tasks', local: true},
    // Mail and chat tabs the Chrome extension reads, from core/webapps.js.
    ...Object.fromEntries(Object.entries(WEB_APPS).map(([key, app]) => [key, {...app, webApp: true}])),
    // Token based services, from core/providers/.
    ...Object.fromEntries(PROVIDER_LIST.map(p => [p.key, {name: p.name, icon: p.icon, provider: true}])),
};
// Rows with a chip counting things in progress.
export const CHIP_ROWS = new Set(['agents', 'claude', 'codex', 'chatgpt', 'gemini', 'copilot', 'cursor', 'opencode', 'grok', 'ollama', 'jobs', 'prs', 'jenkins']);
export const WEB_KEYS = ['teams', 'outlook'];
export const WEB_APP_KEYS = Object.keys(WEB_APPS);

// Noti for Chrome in the Chrome Web Store, which Chrome updates by itself.
export const CHROME_EXTENSION_ID = 'ollnjdlhjbpblgkdhgmbcjlnglibhpnj';
export const CHROME_STORE_URL = `https://chromewebstore.google.com/detail/noti-for-chrome/${CHROME_EXTENSION_ID}`;

// Integration settings, in config.json. The settings window writes it, so
// nobody needs to edit it by hand.
export const DEFAULT_CONFIG = {
    _about: 'Noti integrations. See https://github.com/ciaranm949/noti#integrations',
    github: {...GITHUB_DEFAULTS},
    jenkins: {url: '', user: '', token: '', jobs: []},
    calendar: {outlook: true, ics: []},
    ticktick: {clientId: '', clientSecret: ''},
    appBadges: {enabled: true, ignore: []},
    media: {enabled: false},
    system: {...SYSTEM_DEFAULTS},
    reminders: {...REMINDERS_DEFAULTS},
    mstodo: {...MSTODO_DEFAULTS},
    weather: {...WEATHER_DEFAULTS},
    jobs: {...JOBS_DEFAULTS},
    ...Object.fromEntries(PROVIDER_LIST.map(p => [p.key, providerDefaults(p)])),
};

// A section of the settings file when it is an object; anything else (a
// string, a number, a list) is ignored, so it cannot spread into odd keys.
function plainSection(section) {
    return section !== null && typeof section === 'object' && !Array.isArray(section) ? section : {};
}

// Fills in missing sections of a settings file from the defaults. Lists in
// the defaults are copied, so changing the result never changes them.
export function mergeConfig(config) {
    const merged = {};
    for (const [key, value] of Object.entries(DEFAULT_CONFIG))
        merged[key] = typeof value === 'object' ? {...JSON.parse(JSON.stringify(value)), ...plainSection(config?.[key])} : value;
    return merged;
}

// An incoming Teams call, as a desktop notification words it.
export const CALL_TEXT = /\b(incoming (video |audio |voice )?call|is calling|calling you|call from)\b/i;

// The caller in a call notification, for example "Jane Doe is calling".
export function callerFrom(...texts) {
    return texts.map(text => (text ?? '').match(/^(.+?)\s+is calling\b/i)?.[1] ?? (text ?? '').match(/\bcall from\s+(.+)/i)?.[1])
        .find(Boolean)?.trim() ?? '';
}

// True when version a is newer than b, comparing dotted numbers.
export function newerThan(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        if ((pa[i] || 0) !== (pb[i] || 0))
            return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
}

export function byStatus(a, b) {
    return (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
}

// The icon for a status in a list.
export function statusIcon(status) {
    return `status-${{waiting: 'blocked', failed: 'failed', unknown: 'idle'}[status] ?? status}`;
}

// Turns herdr agent and workspace lists into agent records. machine is
// null for this computer, or a saved herdr machine label.
export function parseAgents(agentOut, workspaceOut, machine) {
    const labels = new Map();
    try {
        for (const w of JSON.parse(workspaceOut).result.workspaces ?? [])
            labels.set(w.workspace_id, w.label);
    } catch (_e) {
        // Fall back to folder names when workspace names are unavailable.
    }
    return (JSON.parse(agentOut).result.agents ?? []).map(a => ({
        machine,
        pane: a.pane_id,
        agent: String(a.agent ?? ''),
        status: a.agent_status,
        completion: a.completion_seq ?? null,
        focused: Boolean(a.focused),
        workspace: labels.get(a.workspace_id) || (a.cwd ?? '').split(/[\\/]/).filter(Boolean).pop() || a.pane_id,
        cwd: String(a.cwd ?? ''),
    }));
}

// Meetings the Chrome extension read from Outlook on the web.
export function parseWebMeetings(list) {
    const out = [];
    for (const m of list.slice(0, 50)) {
        const start = Date.parse(m?.start);
        const end = Date.parse(m?.end);
        if (Number.isNaN(start) || Number.isNaN(end) || typeof m.title !== 'string')
            continue;
        const joinUrl = typeof m.joinUrl === 'string' && /^https:\/\//.test(m.joinUrl) ? m.joinUrl : '';
        out.push({
            title: m.title.slice(0, 120) || 'Busy', start, end, joinUrl,
            location: typeof m.location === 'string' ? m.location.slice(0, 200) : '',
            allDay: m.allDay === true, cancelled: m.cancelled === true || m.declined === true,
        });
    }
    return out;
}

// Teams app bar sections with something new, as the Chrome extension reports them.
export function parseSections(value) {
    if (!Array.isArray(value))
        return [];
    return value.slice(0, 12).filter(s => typeof s?.name === 'string' && s.name.trim()).map(s => ({
        name: s.name.trim().slice(0, 30),
        count: Number.isInteger(s.count) && s.count > 0 ? s.count : 0,
        dot: s.dot === true,
    })).filter(s => s.count > 0 || s.dot);
}

// One app's entry in a Chrome extension report. An open tab's count is
// null when the extension has no fresh reading of it.
export function parseWebEntry(entry) {
    const caller = entry?.call?.caller;
    const open = entry?.open === true;
    return {
        open,
        count: open && entry.count === null ? null : (Number.isInteger(entry?.count) && entry.count > 0 ? entry.count : 0),
        call: typeof caller === 'string' ? {caller: caller.slice(0, 80)} : null,
        sections: parseSections(entry?.sections),
    };
}

// A row with nothing to show: no count, nothing running and nothing seen
// still in its list. Rows set to hide when empty disappear until that
// changes; one with seen things stays, so its list is in reach.
export function rowIsEmpty(state) {
    return !state.hasContent && !state.badge && state.count === 0 && !(state.running > 0) && !(state.seen > 0) && state.kind !== 'ringing';
}

// Row states. A row state says whether a row shows, its count, an optional
// badge text or name, its kind (idle, running, active, urgent, closed,
// ringing, info) and how many things are running.

// A ringing call takes over its row, with the caller's name and a phone
// icon. The row keeps its count, so the total does not dip during the call
// and the count coming back afterwards is not taken for new messages.
export function ringingRow(call, count) {
    return {available: true, count, kind: 'ringing', badge: 'CALL', name: call.caller || 'Incoming call', icon: 'call'};
}

// The Teams or Outlook row. It shows only while its app or tab is open, even
// when set to show while empty: a closed app has nothing to say and no
// count. An open tab with no fresh count (unknown) shows ? rather than 0.
export function chatAppRow({count, closed, unknown}) {
    return {available: !closed, closed, count: closed ? 0 : count, kind: closed ? 'closed' : (count > 0 ? 'active' : 'idle'),
        ...(unknown ? {badge: '?'} : {})};
}

// A web app's row from its tab's report, shown while the tab is open and the
// Chrome extension is reporting (live).
export function webAppRow(web, live) {
    const open = Boolean(live && web?.open);
    return {available: open, count: open ? web.count ?? 0 : 0, kind: open && web.count > 0 ? 'active' : 'idle',
        ...(open && web.count === null ? {badge: '?'} : {})};
}

// An integration row from its summary: raw is everything in its list, and
// summary the part that counts (only the new items for rows that count new).
// seen: things still in the list that were already looked at. A service
// with more than were read shows the count as at least that many.
export function summaryRow(key, raw, summary) {
    if (!summary)
        return {available: false, count: 0, kind: 'idle'};
    const n = summary.attention;
    let kind = summary.working > 0 ? 'running' : 'idle';
    if (n > 0)
        kind = key === 'apps' || ((key === 'tasks' || key === 'reminders' || key === 'mstodo') && summary.overdue === 0) ? 'active' : 'urgent';
    return {available: true, count: n, kind, running: summary.working, seen: raw.attention - n, ...(raw.more && n > 0 ? {badge: `${n}+`} : {})};
}
