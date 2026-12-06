// Connecting coding agents to Noti: their hook settings send each event to
// Noti's local server. Used by the Windows and Mac app and its noti command;
// gnome-extension/noti-cli.py does the same on Linux.

export const HOOK_PORT = 47821;
export const HOOK_MARK = `127.0.0.1:${HOOK_PORT}/hook/`;

const CLAUDE_EVENTS = ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
    'Notification', 'Stop', 'StopFailure', 'SessionEnd'];

// The hook events each app sends to Noti.
export const HOOK_EVENTS = {
    claude: CLAUDE_EVENTS,
    codex: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
        'Stop', 'Interrupt'],
    gemini: ['SessionStart', 'BeforeAgent', 'BeforeTool', 'AfterTool', 'AfterAgent', 'Notification', 'SessionEnd'],
    // Grok reads the Claude Code event names; it has no PermissionRequest.
    grok: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification', 'Stop', 'StopFailure', 'SessionEnd'],
    // Cursor events are camelCase and its hooks file is flat, not grouped.
    cursor: ['sessionStart', 'beforeSubmitPrompt', 'postToolUse', 'stop', 'sessionEnd'],
    copilot: ['sessionStart', 'userPromptSubmitted', 'preToolUse', 'postToolUse', 'permissionRequest', 'agentStop', 'sessionEnd'],
    // opencode has plugins, not hook commands: Noti writes one plugin file.
    opencode: [],
};

// Where each app keeps its hooks, under the home folder, and how Noti writes
// them. own: the file is Noti's alone, written on connect and deleted on
// disconnect. Other files are the user's, and only Noti's entries change.
// style: groups ({hooks: [command]}, Claude Code and its relatives), flat
// (Cursor) or the Copilot and opencode formats.
export const HOOK_APPS = {
    claude: {name: 'Claude Code', dir: ['.claude'], file: ['.claude', 'settings.json'], style: 'groups'},
    codex: {name: 'Codex', dir: ['.codex'], file: ['.codex', 'hooks.json'], style: 'groups'},
    gemini: {name: 'Gemini CLI', dir: ['.gemini'], file: ['.gemini', 'settings.json'], style: 'groups'},
    grok: {name: 'Grok', dir: ['.grok'], file: ['.grok', 'hooks', 'noti.json'], style: 'groups', own: true},
    cursor: {name: 'Cursor', dir: ['.cursor'], file: ['.cursor', 'hooks.json'], style: 'flat'},
    copilot: {name: 'Copilot CLI', dir: ['.copilot'], file: ['.copilot', 'hooks', 'noti.json'], style: 'copilot', own: true},
    opencode: {name: 'opencode', dir: ['.config', 'opencode'], file: ['.config', 'opencode', 'plugins', 'noti.js'], style: 'plugin', own: true},
};
export const HOOK_APP_KEYS = Object.keys(HOOK_APPS);

// Hooks also send the terminal they run in, so a session open in herdr, Orca,
// agent-deck, cmux or Rex is shown once, in the Agents row. Each program sets
// its own variables in its terminals; they are empty elsewhere.
const IDENTITY_HEADERS = [
    ['X-Herdr-Pane', 'HERDR_PANE_ID'],
    ['X-Herdr-Socket', 'HERDR_SOCKET_PATH'],
    ['X-Hc-Terminal', 'HC_TERMINAL_ID'],
    ['X-Orca-Terminal', 'ORCA_TERMINAL_HANDLE'],
    ['X-Agentdeck-Instance', 'AGENTDECK_INSTANCE_ID'],
    ['X-Cmux-Surface', 'CMUX_SURFACE_ID'],
    ['X-Rex-Block', 'REX_BLOCK'],
];

// The last header added: a hook without it was written by an older Noti.
const IDENTITY_MARK = IDENTITY_HEADERS[IDENTITY_HEADERS.length - 1][0];

// On Windows the shell is not known, and each one reads variables its own
// way: Git Bash $NAME, cmd %NAME%, PowerShell $env:NAME. All three are sent,
// and the receiver takes the one that was not left as text (hookValue).
function identityHeaders(platform) {
    const value = name => (platform === 'win32' ? `$${name}|%${name}%|$env:${name}` : `$${name}`);
    return IDENTITY_HEADERS.map(([header, name]) => `-H "${header}: ${value(name)}"`).join(' ');
}

export const HERDR_HEADERS = identityHeaders('linux');

// The command a hook runs: post the event and never hold the agent up.
// Windows ships curl.exe; naming the .exe skips PowerShell's curl alias, and
// double quotes work in cmd, PowerShell and Git Bash alike. exit 0 after a
// failed post, such as when Noti is gone, keeps the user's tool call from
// failing; cmd, PowerShell 7 and Git Bash all understand it. event is added
// to the URL for agents whose payload does not name the event (Copilot CLI).
// Cursor reads a JSON answer from the hook, so it gets an empty one.
export function hookCommand(app, platform, event = '') {
    const path = event ? `${app}/${event}` : app;
    const cursor = app === 'cursor';
    if (platform === 'win32') {
        const post = `curl.exe -s -m 2 -o NUL -H "X-Noti: 1" -H "Content-Type: application/json" ${identityHeaders(platform)} --data-binary @- http://${HOOK_MARK}${path}`;
        // && keeps curl in the foreground with the hook's stdin, which a single & would not in Git Bash.
        return cursor ? `${post} && echo {} || echo {}` : `${post} || exit 0`;
    }
    const post = `curl -s -m 2 -H 'X-Noti: 1' -H 'Content-Type: application/json' ${HERDR_HEADERS} --data-binary @- http://${HOOK_MARK}${path} >/dev/null 2>&1 || true`;
    return cursor ? `${post}; echo '{}'` : post;
}

const isNotiCommand = h => String(h?.command ?? '').includes(HOOK_MARK) || String(h?.command ?? '').includes('noti-cli.py hook');

// A hook group without Noti's commands, or null when nothing else is left in it.
function withoutNotiHooks(entry) {
    // A flat entry, as Cursor writes them, holds the command itself.
    if (typeof entry?.command === 'string')
        return isNotiCommand(entry) ? null : entry;
    if (!Array.isArray(entry?.hooks))
        return entry;
    const rest = entry.hooks.filter(h => !isNotiCommand(h));
    return rest.length === 0 ? null : {...entry, hooks: rest};
}

function isNoti(entry) {
    return Array.isArray(entry?.hooks) && entry.hooks.some(h =>
        String(h?.command ?? '').includes(HOOK_MARK) || String(h?.command ?? '').includes('noti-cli.py hook'));
}

// The hook entry for one event, in the app's format.
function hookEntry(app, event, platform) {
    const command = hookCommand(app, platform, HOOK_APPS[app].style === 'copilot' ? event : '');
    if (HOOK_APPS[app].style === 'flat')
        return {command, timeout: 5};
    if (HOOK_APPS[app].style === 'copilot')
        // Windows PowerShell 5.1 has no ||, so its field ends with a statement instead.
        return {type: 'command', bash: command, powershell: command.replace(/ \|\| exit 0$/, '; exit 0'), timeoutSec: 5};
    // Gemini CLI wants a matcher and a timeout in milliseconds.
    if (app === 'gemini')
        return {matcher: '*', hooks: [{type: 'command', command, timeout: 5000}]};
    return {hooks: [{type: 'command', command, timeout: 5}]};
}

// Returns the settings with Noti's hooks removed, and added again when
// connecting. Other hooks are kept as they are. For apps with a file of
// Noti's own, settings is empty and the result is the whole file.
export function withHooks(settings, app, connect, platform) {
    const data = {...(settings ?? {})};
    const hooks = {};
    for (const [event, entries] of Object.entries(data.hooks ?? {})) {
        const kept = Array.isArray(entries) ? entries.map(withoutNotiHooks).filter(Boolean) : entries;
        if (!Array.isArray(kept) || kept.length > 0)
            hooks[event] = kept;
    }
    if (connect) {
        for (const event of HOOK_EVENTS[app])
            hooks[event] = [...(hooks[event] ?? []), hookEntry(app, event, platform)];
        // Cursor and Copilot CLI files carry a version number.
        if (HOOK_APPS[app]?.style === 'flat' || HOOK_APPS[app]?.style === 'copilot')
            data.version = 1;
    }
    if (Object.keys(hooks).length > 0)
        data.hooks = hooks;
    else
        delete data.hooks;
    return data;
}

// The opencode plugin Noti writes: it posts each session event to Noti,
// named as the Claude Code hook events the receiver knows. opencode loads
// every file in its plugins folder at start.
export function opencodePlugin() {
    return `// Reports opencode sessions to Noti. Written by Noti; "noti disconnect opencode" removes it.
export const NotiPlugin = async ({directory}) => {
    const send = (sessionId, event) => {
        if (!sessionId || !event)
            return;
        fetch('http://${HOOK_MARK}opencode', {
            method: 'POST',
            headers: {
                'X-Noti': '1',
                'Content-Type': 'application/json',
                'X-Herdr-Pane': process.env.HERDR_PANE_ID ?? '',
                'X-Herdr-Socket': process.env.HERDR_SOCKET_PATH ?? '',
                'X-Hc-Terminal': process.env.HC_TERMINAL_ID ?? '',
                'X-Orca-Terminal': process.env.ORCA_TERMINAL_HANDLE ?? '',
                'X-Agentdeck-Instance': process.env.AGENTDECK_INSTANCE_ID ?? '',
                'X-Cmux-Surface': process.env.CMUX_SURFACE_ID ?? '',
                'X-Rex-Block': process.env.REX_BLOCK ?? '',
            },
            body: JSON.stringify({session_id: sessionId, cwd: directory, hook_event_name: event}),
            signal: AbortSignal.timeout(2000),
        }).catch(() => {});
    };
    return {
        event: async ({event}) => {
            const p = event.properties ?? {};
            const id = p.sessionID ?? p.info?.id;
            if (event.type === 'session.created')
                send(id, 'SessionStart');
            else if (event.type === 'session.status')
                send(id, p.status?.type === 'idle' ? 'Stop' : 'UserPromptSubmit');
            else if (event.type === 'session.idle' || event.type === 'session.error')
                send(id, 'Stop');
            else if (event.type === 'permission.asked' || event.type === 'permission.updated')
                send(id, 'PermissionRequest');
            else if (event.type === 'permission.replied')
                send(id, 'UserPromptSubmit');
            else if (event.type === 'session.deleted')
                send(id, 'SessionEnd');
        },
    };
};
`;
}

// The whole file for an app whose hooks file is Noti's own.
export function ownHooksText(app, platform) {
    if (HOOK_APPS[app].style === 'plugin')
        return opencodePlugin();
    return `${JSON.stringify(withHooks({}, app, true, platform), null, 2)}\n`;
}

export function hasHooks(text, app) {
    return String(text ?? '').includes(`${HOOK_MARK}${app}`);
}

// Hooks written by a version before every terminal header was sent.
export function hooksOutdated(text, app) {
    return hasHooks(text, app) && !String(text).includes(IDENTITY_MARK);
}

// Codex runs hooks only with the hooks feature on in config.toml. Returns
// the text unchanged when it already is. When the file cannot be changed
// safely, codexHooksOn still says false for the result.
// The [features] table header, also written ["features"], 'features' or
// indented; it ends at the next table header, indented or not.
const FEATURES_HEADER = /^[ \t]*\[[ \t]*(?:features|"features"|'features')[ \t]*\]/m;
const FEATURES_TABLE = /^[ \t]*\[[ \t]*(?:features|"features"|'features')[ \t]*\][ \t]*(?:#.*)?\r?$([\s\S]*?)(?=^[ \t]*\[\[?[^\]\n=]*\]\]?[ \t]*(?:#.*)?\r?$|(?![\s\S]))/m;

// A features table written in the dotted form (features.hooks = true) or as
// an inline table (features = {...}) cannot get a [features] section as well.
export function codexFeaturesInline(text) {
    return /^\s*features\s*[.=]/m.test(text) && !FEATURES_HEADER.test(text);
}

// Whether config.toml turns the hooks feature on, in any of the three forms.
export function codexHooksOn(text) {
    if (codexFeaturesInline(text))
        return /^\s*features\.hooks\s*=\s*true\b/m.test(text) || /^\s*features\s*=\s*\{[^}\n]*\bhooks\s*=\s*true\b/m.test(text);
    const section = FEATURES_TABLE.exec(text);
    return Boolean(section) && /^\s*hooks\s*=\s*true\b/m.test(section[1]);
}

export function withCodexHooksFeature(text) {
    if (codexFeaturesInline(text)) {
        // Only features.hooks = false is changed. Anything else is left for the
        // user, as a second features table would make the file invalid.
        return text.replace(/^(\s*features\.hooks\s*=\s*)false\b/m, '$1true');
    }
    const section = FEATURES_TABLE.exec(text);
    if (section && /^\s*hooks\s*=\s*true\b/m.test(section[1]))
        return text;
    if (section && /^\s*hooks\s*=/m.test(section[1])) {
        const body = section[1].replace(/^(\s*)hooks\s*=.*$/m, '$1hooks = true');
        const start = section.index + section[0].length - section[1].length;
        return text.slice(0, start) + body + text.slice(start + section[1].length);
    }
    if (section) {
        const end = section.index + section[0].length;
        const rest = text.slice(end).replace(/^\n+/, '');
        return `${text.slice(0, end).replace(/\n+$/, '')}\nhooks = true\n${rest ? '\n' : ''}${rest}`;
    }
    return `${text.replace(/\n+$/, '')}${text ? '\n\n' : ''}[features]\nhooks = true\n`;
}
