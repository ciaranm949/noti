// Connecting Claude Code and Codex to Noti: their hook settings send each
// event to Noti's local server. Used by the Windows and Mac app and its noti
// command; gnome-extension/noti-cli.py does the same on Linux.

export const HOOK_PORT = 47821;
export const HOOK_MARK = `127.0.0.1:${HOOK_PORT}/hook/`;

// The hook events each app sends to Noti.
export const HOOK_EVENTS = {
    claude: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
        'Notification', 'Stop', 'StopFailure', 'SessionEnd'],
    codex: ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PermissionRequest',
        'Stop', 'Interrupt'],
};

// Hooks also send the herdr pane they run in, so a session open in herdr
// is shown once, in herdr's row. Empty outside herdr.
export const HERDR_HEADERS = `-H "X-Herdr-Pane: $HERDR_PANE_ID" -H "X-Herdr-Socket: $HERDR_SOCKET_PATH"`;

// The command a hook runs: post the event and never hold the agent up.
// Windows ships curl.exe; naming the .exe skips PowerShell's curl alias, and
// double quotes work in cmd, PowerShell and Git Bash alike. herdr does not
// run on Windows. exit 0 after a failed post, such as when Noti is gone,
// keeps the user's tool call from failing; cmd, PowerShell 7 and Git Bash
// all understand it.
export function hookCommand(app, platform) {
    if (platform === 'win32')
        return `curl.exe -s -m 2 -o NUL -H "X-Noti: 1" -H "Content-Type: application/json" --data-binary @- http://${HOOK_MARK}${app} || exit 0`;
    return `curl -s -m 2 -H 'X-Noti: 1' -H 'Content-Type: application/json' ${HERDR_HEADERS} --data-binary @- http://${HOOK_MARK}${app} >/dev/null 2>&1 || true`;
}

const isNotiCommand = h => String(h?.command ?? '').includes(HOOK_MARK) || String(h?.command ?? '').includes('noti-cli.py hook');

// A hook group without Noti's commands, or null when nothing else is left in it.
function withoutNotiHooks(entry) {
    if (!Array.isArray(entry?.hooks))
        return entry;
    const rest = entry.hooks.filter(h => !isNotiCommand(h));
    return rest.length === 0 ? null : {...entry, hooks: rest};
}

function isNoti(entry) {
    return Array.isArray(entry?.hooks) && entry.hooks.some(h =>
        String(h?.command ?? '').includes(HOOK_MARK) || String(h?.command ?? '').includes('noti-cli.py hook'));
}

// Returns the settings with Noti's hooks removed, and added again when
// connecting. Other hooks are kept as they are.
export function withHooks(settings, app, connect, platform) {
    const data = {...(settings ?? {})};
    const hooks = {};
    for (const [event, entries] of Object.entries(data.hooks ?? {})) {
        const kept = Array.isArray(entries) ? entries.map(withoutNotiHooks).filter(Boolean) : entries;
        if (!Array.isArray(kept) || kept.length > 0)
            hooks[event] = kept;
    }
    if (connect) {
        for (const event of HOOK_EVENTS[app]) {
            hooks[event] = [...(hooks[event] ?? []),
                {hooks: [{type: 'command', command: hookCommand(app, platform), timeout: 5}]}];
        }
    }
    if (Object.keys(hooks).length > 0)
        data.hooks = hooks;
    else
        delete data.hooks;
    return data;
}

export function hasHooks(text, app) {
    return String(text ?? '').includes(`${HOOK_MARK}${app}`);
}

// Hooks written by a version before the herdr pane was sent.
export function hooksOutdated(text, app, platform) {
    return platform !== 'win32' && hasHooks(text, app) && !String(text).includes('X-Herdr-Pane');
}

// Codex runs hooks only with the hooks feature on in config.toml. Returns
// the text unchanged when it already is. When the file cannot be changed
// safely, codexHooksOn still says false for the result.
// A features table written in the dotted form (features.hooks = true) or as
// an inline table (features = {...}) cannot get a [features] section as well.
export function codexFeaturesInline(text) {
    return /^\s*features\s*[.=]/m.test(text) && !/^\[[ \t]*features[ \t]*\]/m.test(text);
}

// Whether config.toml turns the hooks feature on, in any of the three forms.
export function codexHooksOn(text) {
    if (codexFeaturesInline(text))
        return /^\s*features\.hooks\s*=\s*true\b/m.test(text) || /^\s*features\s*=\s*\{[^}\n]*\bhooks\s*=\s*true\b/m.test(text);
    const section = /^\[[ \t]*features[ \t]*\][ \t]*(?:#.*)?\r?$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
    return Boolean(section) && /^\s*hooks\s*=\s*true\b/m.test(section[1]);
}

export function withCodexHooksFeature(text) {
    if (codexFeaturesInline(text)) {
        // Only features.hooks = false is changed. Anything else is left for the
        // user, as a second features table would make the file invalid.
        return text.replace(/^(\s*features\.hooks\s*=\s*)false\b/m, '$1true');
    }
    const section = /^\[[ \t]*features[ \t]*\][ \t]*(?:#.*)?\r?$([\s\S]*?)(?=^\[|(?![\s\S]))/m.exec(text);
    if (section && /^\s*hooks\s*=\s*true\b/m.test(section[1]))
        return text;
    if (section && /^\s*hooks\s*=/m.test(section[1])) {
        const body = section[1].replace(/^(\s*)hooks\s*=.*$/m, '$1hooks = true');
        const start = section.index + section[0].length - section[1].length;
        return text.slice(0, start) + body + text.slice(start + section[1].length);
    }
    if (section) {
        const end = section.index + section[0].length;
        return `${text.slice(0, end).replace(/\n+$/, '')}\nhooks = true\n\n${text.slice(end).replace(/^\n+/, '')}`;
    }
    return `${text.replace(/\n+$/, '')}${text ? '\n\n' : ''}[features]\nhooks = true\n`;
}
