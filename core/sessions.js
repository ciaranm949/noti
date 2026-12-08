// Coding agent sessions, tracked from the hook events each agent sends to
// Noti. Each agent becomes one row: running, waiting or done. Codex hooks
// feed two rows: Codex (the terminal and editor extensions) and ChatGPT
// (the ChatGPT desktop app, which runs Codex), told apart per session.

export const SESSION_APPS = {
    claude: {name: 'Claude', icon: 'claude'},
    codex: {name: 'Codex', icon: 'codex'},
    chatgpt: {name: 'ChatGPT', icon: 'chatgpt'},
    gemini: {name: 'Gemini', icon: 'agents'},
    copilot: {name: 'Copilot', icon: 'agents'},
    cursor: {name: 'Cursor', icon: 'agents'},
    opencode: {name: 'opencode', icon: 'agents'},
    grok: {name: 'Grok', icon: 'grok'},
};

// The names after /hook/ that Noti accepts. Codex hooks arrive as codex and
// are filed under codex or chatgpt; every other route is its own row.
export const HOOK_ROUTES = ['claude', 'codex', 'gemini', 'copilot', 'cursor', 'opencode', 'grok'];

// The hook settings an app's row belongs to: ChatGPT shares Codex's hooks.
export function hookApp(app) {
    return app === 'chatgpt' ? 'codex' : app;
}

// The first line of a Codex rollout file is a session_meta record. Its
// originator names the program that started the session: the Codex CLI
// writes codex-tui, the editor extension codex_vscode and the ChatGPT
// desktop app (bundle com.openai.codex) "Codex Desktop". Returns the
// originator and source, or null when the text is not a session_meta line.
export function parseSessionMeta(text) {
    const line = String(text ?? '').split('\n')[0];
    try {
        const record = JSON.parse(line);
        const meta = record?.payload ?? record;
        if (record?.type === 'session_meta' && typeof meta?.originator === 'string')
            return {originator: meta.originator, source: typeof meta.source === 'string' ? meta.source : ''};
    } catch (_e) {
        // A very long first line may have been cut short: read the fields from the text.
    }
    if (!/"type"\s*:\s*"session_meta"/.test(line))
        return null;
    const originator = /"originator"\s*:\s*"([^"]*)"/.exec(line)?.[1];
    if (originator === undefined)
        return null;
    return {originator, source: /"source"\s*:\s*"([^"]*)"/.exec(line)?.[1] ?? ''};
}

// The row for a Codex session, from its session_meta: chatgpt for the
// ChatGPT desktop app, codex for everything else. The source is not used,
// as the desktop app and editor extensions both write "vscode".
export function codexAppFromMeta(meta) {
    return /^codex[ _]desktop$/i.test(String(meta?.originator ?? '').trim()) ? 'chatgpt' : 'codex';
}

// The row a Codex hook belongs to. known maps session ids to rows, so a
// session is read once. readMeta(payload) returns the session_meta of the
// session's rollout file, or null when it cannot be found yet; the session
// then counts as codex for now and is looked at again by its next event.
// A session already filed under the other row moves with it.
export function resolveCodexApp(known, sessions, payload, readMeta) {
    const id = String(payload?.session_id ?? payload?.sessionId ?? '').slice(0, 100);
    if (!id)
        return 'codex';
    let app = known.get(id);
    if (!app) {
        const meta = readMeta(payload);
        if (!meta)
            return 'codex';
        app = codexAppFromMeta(meta);
        known.set(id, app);
        // Keep the cache small: forget the oldest ids.
        if (known.size > 500)
            known.delete(known.keys().next().value);
    }
    const other = app === 'chatgpt' ? 'codex' : 'chatgpt';
    const moved = sessions.get(`${other}|${id}`);
    if (moved) {
        sessions.delete(`${other}|${id}`);
        sessions.set(`${app}|${id}`, {...moved, app});
    }
    return app;
}

// A session that sends nothing for this long is forgotten, for example one
// whose terminal was closed without a SessionEnd event.
export const SESSION_FORGET_MS = 12 * 3600 * 1000;

// Hook event to session status. null leaves the status as it is.
const EVENT_STATUS = {
    SessionStart: 'idle',
    UserPromptSubmit: 'working',
    PreToolUse: 'working',
    PostToolUse: 'working',
    PostToolUseFailure: 'working',
    PermissionRequest: 'blocked',
    Stop: 'done',
    StopFailure: 'done',
    Interrupt: 'idle',
    // Gemini CLI.
    BeforeAgent: 'working',
    BeforeTool: 'working',
    AfterTool: 'working',
    AfterAgent: 'done',
    // Copilot CLI and Cursor.
    sessionStart: 'idle',
    userPromptSubmitted: 'working',
    beforeSubmitPrompt: 'working',
    preToolUse: 'working',
    postToolUse: 'working',
    permissionRequest: 'blocked',
    agentStop: 'done',
    stop: 'done',
};

// The hook event name in a payload: Claude Code, Codex and Gemini send
// hook_event_name, Grok hookEventName. Hooks that send none (Copilot) name
// the event in the URL, which the receiver passes as fallback.
function eventName(payload, fallback) {
    return String(payload.hook_event_name ?? payload.hookEventName ?? fallback ?? '');
}

function isSessionEnd(event) {
    return event === 'SessionEnd' || event === 'sessionEnd';
}

// The folder a session works in: cwd, or the workspace Grok and Cursor name.
function payloadCwd(payload) {
    for (const value of [payload.cwd, payload.workspaceRoot, payload.workspace_roots?.[0]]) {
        if (typeof value === 'string' && value)
            return value;
    }
    return null;
}

function baseName(path) {
    const parts = String(path ?? '').split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] ?? '';
}

function statusFor(payload, fallbackEvent, before) {
    const event = eventName(payload, fallbackEvent);
    if (event === 'Notification') {
        // Claude Code also notifies when it has waited a while for input,
        // which is not a new need for attention. It sends no Stop when the
        // user presses Esc or denies a permission, so a working or blocked
        // session that is back at the prompt is idle.
        if (payload.notification_type === 'idle_prompt')
            return before === 'working' || before === 'blocked' ? 'idle' : null;
        // Gemini CLI sends ToolPermission when it asks to run a tool.
        const permission = payload.notification_type === 'permission_prompt' || payload.notification_type === 'ToolPermission' ||
            /permission/i.test(String(payload.message ?? ''));
        return permission ? 'blocked' : null;
    }
    return EVENT_STATUS[event] ?? null;
}

// What a hook sends from its environment can be a few forms joined with "|":
// the Windows hook command names the variable for Git Bash, cmd and
// PowerShell at once, and each shell leaves the other forms as text. The
// first value that is not such leftover text counts.
export function hookValue(raw) {
    for (const part of String(raw ?? '').split('|')) {
        const value = part.trim();
        if (value && !/^[$%:]/.test(value))
            return value.slice(0, 100);
    }
    return '';
}

// The programs that run agents in terminals, with the key of each one's
// agent records, the prefix its terminals have in a session's pane, and the
// id of the terminal an agent record names. hookPane and muxPanes agree.
const MUX_TERMINALS = {
    'herdr-core': {prefix: 'hc', id: a => a.pane},
    orca: {prefix: 'orca', id: a => a.handle ?? a.pane},
    'agent-deck': {prefix: 'agent-deck', id: a => a.pane},
    cmux: {prefix: 'cmux', id: a => a.surface ?? a.pane},
    rex: {prefix: 'rex', id: a => a.pane},
};
const MUX_PREFIXES = Object.values(MUX_TERMINALS).map(m => m.prefix);

// The herdr pane or other multiplexer terminal a hook came from, or ''. The
// hook sends the pane and herdr socket from its environment. A pane belongs
// to the herdr session whose socket it names, so it counts only for the
// default session Noti watches. Outside herdr's TUI, the terminal is kept as
// "hc:" for herdr desktop, and mux holds the ids Orca, agent-deck, cmux and
// Rex give their terminals, as "orca:", "agent-deck:", "cmux:" and "rex:".
// These match muxPanes.
export function hookPane(pane, socket, herdrSocket, terminal = '', mux = {}, chosen = '') {
    const id = hookValue(pane);
    const from = hookValue(socket);
    const ids = {...mux, hc: terminal};
    // A hook can carry the identities of several programs, for example one
    // inherited from a terminal started elsewhere: the chosen program's wins.
    const own = MUX_TERMINALS[chosen]?.prefix;
    const ownAddress = own ? hookValue(ids[own]) : '';
    if (ownAddress)
        return `${own}:${ownAddress}`;
    if (id && (!from || from === herdrSocket))
        return id;
    for (const prefix of MUX_PREFIXES) {
        const address = hookValue(ids[prefix]);
        if (address)
            return `${prefix}:${address}`;
    }
    return '';
}

// The programs name some agents differently from Noti's rows.
const MUX_AGENT_APPS = {'claude-code': 'claude'};

// The agents of herdr desktop, Orca, agent-deck, cmux and Rex on this
// computer in the form herdrPanes takes: the app as Noti names it, and the
// terminal as hookPane keeps it.
export function muxPanes(agents) {
    const panes = [];
    for (const a of agents) {
        const terminal = MUX_TERMINALS[a.source];
        if (!terminal || a.machine !== null)
            continue;
        const name = String(a.agent ?? '').toLowerCase();
        panes.push({machine: null, agent: MUX_AGENT_APPS[name] ?? name, pane: `${terminal.prefix}:${terminal.id(a)}`, cwd: a.cwd});
    }
    return panes;
}

export const herdrCorePanes = muxPanes;

// Applies one hook event to the sessions map, keyed by app and session id.
// pane is the herdr pane the session runs in, or ''. event names the hook
// event for hooks whose payload does not. Returns true when something changed.
export function applyHookEvent(sessions, app, payload, now, pane = '', event = '') {
    if (!SESSION_APPS[app] || !payload || typeof payload !== 'object')
        return false;
    const rawId = payload.session_id ?? payload.sessionId ?? payload.conversation_id ?? '';
    // Only text or a number names a session; an object would become "[object Object]".
    const id = typeof rawId === 'string' || typeof rawId === 'number' ? String(rawId).slice(0, 100) : '';
    if (!id)
        return false;
    const key = `${app}|${id}`;
    if (isSessionEnd(eventName(payload, event)))
        return sessions.delete(key);
    const before = sessions.get(key);
    const status = statusFor(payload, event, before?.status) ?? before?.status ?? 'idle';
    const cwd = payloadCwd(payload) ?? before?.cwd ?? '';
    const session = {
        app,
        id,
        cwd,
        title: baseName(cwd) || 'Session',
        status,
        pane,
        // A finished turn stays done until the user looks at it.
        seen: status === 'done' && before?.status !== 'done' ? false : before?.seen ?? true,
        at: now,
    };
    sessions.set(key, session);
    return !before || before.status !== status || before.cwd !== cwd || (before.pane ?? '') !== pane;
}

// The sessions herdr shows on this computer, as "app|pane". herdr's Agents
// row is preferred, so a session open in one of these panes is left out of
// its own app's row.
export function herdrPanes(agents) {
    return new Set(agents.filter(a => a.machine === null && SESSION_APPS[a.agent]).map(a => `${a.agent}|${a.pane}`));
}

// Codex runs its hooks from one background app server, which keeps the
// environment of the terminal it was first started in, so its hooks can name
// a pane that has closed, another program's pane, or none. When a Codex
// session's pane is not one where a program sees that app, it is linked to
// the one agent of the same app in the same folder, in whichever program
// shows it. A pane another session already matches exactly is not taken.
// Other apps send the pane they run in, so they are not moved.
// Returns true when a pane changed.
export function linkSessionsToHerdr(sessions, agents) {
    const local = agents.filter(a => a.machine === null && SESSION_APPS[a.agent]);
    const open = new Set(local.map(a => `${a.agent}|${a.pane}`));
    // The panes sessions already sit in, by app.
    const taken = new Set();
    for (const session of sessions.values()) {
        if (open.has(`${session.app}|${session.pane}`))
            taken.add(`${session.app}|${session.pane}`);
    }
    let changed = false;
    for (const session of sessions.values()) {
        if (session.app !== 'codex' && session.app !== 'chatgpt')
            continue;
        if (open.has(`${session.app}|${session.pane}`) || !session.cwd)
            continue;
        const matches = local.filter(a => a.agent === session.app && a.cwd === session.cwd && !taken.has(`${a.agent}|${a.pane}`));
        if (matches.length === 1) {
            session.pane = matches[0].pane;
            taken.add(`${session.app}|${session.pane}`);
            changed = true;
        }
    }
    return changed;
}

function openInHerdr(session, open) {
    return Boolean(session.pane) && open.has(`${session.app}|${session.pane}`);
}

// Sessions open in herdr count as seen: herdr shows when they finish, and
// one whose pane closes without an end event comes back idle, not done.
export function seeSessionsInHerdr(sessions, open) {
    let changed = false;
    for (const session of sessions.values()) {
        if (!session.seen && openInHerdr(session, open)) {
            session.seen = true;
            changed = true;
        }
    }
    return changed;
}

export function markSessionSeen(sessions, key) {
    const session = sessions.get(key);
    if (!session || session.seen)
        return false;
    session.seen = true;
    return true;
}

export function forgetOldSessions(sessions, now) {
    let changed = false;
    for (const [key, session] of sessions) {
        if (now - session.at > SESSION_FORGET_MS) {
            sessions.delete(key);
            changed = true;
        }
    }
    return changed;
}

// The status a session shows: done only until it is seen.
export function shownStatus(session) {
    return session.status === 'done' && session.seen ? 'idle' : session.status;
}

// One app's sessions with counts for its row, without those open in herdr.
export function summarizeApp(sessions, app, open = new Set()) {
    const list = [...sessions.entries()]
        .filter(([, s]) => s.app === app && !openInHerdr(s, open))
        .map(([key, s]) => ({key, ...s, shown: shownStatus(s)}));
    const order = {blocked: 0, done: 1, working: 2, idle: 3};
    list.sort((a, b) => (order[a.shown] ?? 9) - (order[b.shown] ?? 9) || b.at - a.at);
    return {
        sessions: list,
        working: list.filter(s => s.shown === 'working').length,
        attention: list.filter(s => s.shown === 'blocked' || s.shown === 'done').length,
    };
}
