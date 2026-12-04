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

// Applies one hook event to the sessions map, keyed by app and session id.
// Returns true when something changed.
export function applyHookEvent(sessions, app, payload, now) {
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
        // A finished turn stays done until the user looks at it.
        seen: status === 'done' && before?.status !== 'done' ? false : before?.seen ?? true,
        at: now,
    };
    sessions.set(key, session);
    return !before || before.status !== status || before.cwd !== cwd;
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

// One app's sessions with counts for its row.
export function summarizeApp(sessions, app) {
    const list = [...sessions.entries()]
        .filter(([, s]) => s.app === app)
        .map(([key, s]) => ({key, ...s, shown: shownStatus(s)}));
    const order = {blocked: 0, done: 1, working: 2, idle: 3};
    list.sort((a, b) => (order[a.shown] ?? 9) - (order[b.shown] ?? 9) || b.at - a.at);
    return {
        sessions: list,
        working: list.filter(s => s.shown === 'working').length,
        attention: list.filter(s => s.shown === 'blocked' || s.shown === 'done').length,
    };
}
