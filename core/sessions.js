// Claude Code and Codex sessions, tracked from the hook events both apps
// send to Noti. Each app becomes one row: running, waiting or done.

export const SESSION_APPS = {
    claude: {name: 'Claude', icon: 'claude'},
    codex: {name: 'Codex', icon: 'codex'},
};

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
};

function baseName(path) {
    const parts = String(path ?? '').split(/[\\/]+/).filter(Boolean);
    return parts[parts.length - 1] ?? '';
}

function statusFor(payload) {
    const event = payload.hook_event_name;
    if (event === 'Notification') {
        // Claude Code also notifies when it has waited a while for input,
        // which is not a new need for attention.
        const permission = payload.notification_type === 'permission_prompt' ||
            /permission/i.test(String(payload.message ?? ''));
        return permission ? 'blocked' : null;
    }
    return EVENT_STATUS[event] ?? null;
}

// The herdr pane a hook came from, or ''. The hook sends the pane and herdr
// socket from its environment. A pane belongs to the herdr session whose
// socket it names, so it counts only for the default session Noti watches.
export function hookPane(pane, socket, herdrSocket) {
    const id = String(pane ?? '').trim().slice(0, 100);
    const from = String(socket ?? '').trim();
    return id && (!from || from === herdrSocket) ? id : '';
}

// Applies one hook event to the sessions map, keyed by app and session id.
// pane is the herdr pane the session runs in, or ''. Returns true when
// something changed.
export function applyHookEvent(sessions, app, payload, now, pane = '') {
    if (!SESSION_APPS[app] || !payload || typeof payload !== 'object')
        return false;
    const id = String(payload.session_id ?? payload.sessionId ?? '').slice(0, 100);
    if (!id)
        return false;
    const key = `${app}|${id}`;
    if (payload.hook_event_name === 'SessionEnd')
        return sessions.delete(key);
    const before = sessions.get(key);
    const status = statusFor(payload) ?? before?.status ?? 'idle';
    const cwd = typeof payload.cwd === 'string' ? payload.cwd : before?.cwd ?? '';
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

// Codex runs its hooks from a background app server, which keeps the
// HERDR_PANE_ID of the pane it was first started from. So a hook can name a
// pane that has closed or moved. When a session's pane is not one where herdr
// sees that app, it is linked to the herdr pane running the same app in the
// same folder, if there is exactly one. Returns true when a pane changed.
export function linkSessionsToHerdr(sessions, agents) {
    const local = agents.filter(a => a.machine === null && SESSION_APPS[a.agent]);
    const open = new Set(local.map(a => `${a.agent}|${a.pane}`));
    let changed = false;
    for (const session of sessions.values()) {
        if (!session.pane || open.has(`${session.app}|${session.pane}`) || !session.cwd)
            continue;
        const matches = local.filter(a => a.agent === session.app && a.cwd === session.cwd);
        if (matches.length === 1) {
            session.pane = matches[0].pane;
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
