// Small helpers for running programs and reading the web.
import {execFile, spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Apps started from the Dock or Start menu get a short PATH, so the usual
// install folders for command line tools are searched too.
function searchDirs() {
    const home = os.homedir();
    const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
    if (process.platform === 'win32') {
        const programs = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')];
        for (const base of programs.filter(Boolean))
            dirs.push(path.join(base, 'GitHub CLI'), path.join(base, 'Git', 'cmd'));
        dirs.push(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32'));
    } else {
        dirs.push(path.join(home, '.local', 'bin'), path.join(home, '.cargo', 'bin'), path.join(home, 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin');
    }
    return [...new Set(dirs)];
}

export function which(name) {
    const names = process.platform === 'win32' && !path.extname(name) ? [`${name}.exe`, name] : [name];
    for (const dir of searchDirs()) {
        for (const candidate of names) {
            const full = path.join(dir, candidate);
            try {
                fs.accessSync(full, fs.constants.X_OK);
                if (fs.statSync(full).isFile())
                    return full;
            } catch (_e) {
                // Not here.
            }
        }
    }
    return null;
}

// Runs a program and returns its output, or throws if it fails or takes
// longer than the timeout.
export function run(file, args, {timeout = 30, input = null, env = null} = {}) {
    return new Promise((resolve, reject) => {
        const child = execFile(file, args, {
            timeout: timeout * 1000, maxBuffer: 32 * 1024 * 1024, windowsHide: true,
            env: env ? {...process.env, ...env} : process.env,
        }, (error, stdout, stderr) => {
            // The program's own error is in stderr. The message's first line
            // is only the command, and may end inside a script.
            const said = stderr.trim().split('\n')[0];
            if (error)
                reject(new Error(`${path.basename(file)}: ${error.killed ? 'timed out' : said || error.message.split('\n')[0]}`));
            else
                resolve(stdout);
        });
        if (input !== null) {
            // A program that exits before reading everything is not an error
            // here: its exit status says how it went.
            child.stdin.on('error', () => {});
            child.stdin.end(input);
        }
    });
}

// HTTP for the integrations. Throws on a status outside 2xx.
export async function fetchText(url, {method = 'GET', headers = {}, body = null, contentType = 'application/json'} = {}) {
    const response = await fetch(url, {
        method, body, signal: AbortSignal.timeout(20000),
        headers: body === null ? headers : {'Content-Type': contentType, ...headers},
    });
    const text = await response.text();
    if (!response.ok)
        throw Object.assign(new Error(`${new URL(url).origin} answered ${response.status}`), {body: text, retryAfter: rateLimitWait(response)});
    return text;
}

const MAX_RATE_LIMIT_WAIT_MS = 3600 * 1000;

// How long a rate limited answer asks us to wait, in milliseconds, or null
// when it is not rate limited. A 429, or a 403 with no requests left, is a
// rate limit; Retry-After, then X-RateLimit-Reset, say how long, else a minute.
export function rateLimitWait(response, now = Date.now()) {
    const headers = response.headers;
    const limited = response.status === 429 || (response.status === 403 && (headers.get('retry-after') !== null || headers.get('x-ratelimit-remaining') === '0'));
    if (!limited)
        return null;
    let wait = 60 * 1000;
    const retryAfter = headers.get('retry-after');
    const reset = Number(headers.get('x-ratelimit-reset'));
    if (retryAfter !== null && /^\d+$/.test(retryAfter.trim()))
        wait = Number(retryAfter) * 1000;
    else if (retryAfter !== null && !Number.isNaN(Date.parse(retryAfter)))
        wait = Date.parse(retryAfter) - now;
    else if (reset > 0)
        wait = reset * 1000 - now;
    return Math.min(Math.max(wait, 1000), MAX_RATE_LIMIT_WAIT_MS);
}

export function readJson(file) {
    try {
        return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    } catch (_e) {
        return null;
    }
}

// Writes a private file, through a temporary file so a crash cannot leave
// half of it.
export function writePrivate(file, text) {
    fs.mkdirSync(path.dirname(file), {recursive: true, mode: 0o700});
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, text, {mode: 0o600});
    fs.renameSync(tmp, file);
}

// Terminals that run a command given after the flag, tried in order on Linux.
const LINUX_TERMINALS = [['ptyxis', '--'], ['gnome-terminal', '--'], ['konsole', '-e'], ['x-terminal-emulator', '-e']];

function shellQuote(word) {
    return `'${String(word).replace(/'/g, `'\\''`)}'`;
}

// The program and arguments that open a terminal window running argv on this
// system, or null when there is none. Separate from openInTerminal so the
// quoting can be checked without opening a window.
export function terminalCommand(argv, platform = process.platform, find = which) {
    if (platform === 'darwin') {
        const command = argv.map(shellQuote).join(' ');
        // AppleScript strings know only \\ and \" as escapes, and cannot hold a
        // line break, so those are left out of the command.
        const literal = `"${command.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/[\\"]/g, '\\$&')}"`;
        const script = `tell application "Terminal"\nactivate\ndo script ${literal}\nend tell`;
        return {file: '/usr/bin/osascript', args: ['-e', script]};
    }
    for (const [name, flag] of platform === 'linux' ? LINUX_TERMINALS : []) {
        const terminal = find(name);
        if (terminal)
            return {file: terminal, args: [flag, ...argv]};
    }
    return null;
}

// Opens a terminal window running argv, for programs that need one, such as
// attaching to a tmux session. Returns whether a terminal was started.
export function openInTerminal(argv) {
    const command = terminalCommand(argv);
    if (!command)
        return false;
    spawn(command.file, command.args, {stdio: 'ignore', detached: true}).on('error', () => {}).unref();
    return true;
}

// The value of a --NAME=VALUE flag for a test mode, or null. Test modes only
// run from source, so a packaged app ignores them.
export function sampleFlag(argv, packaged, name) {
    return packaged ? null : argv.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? null;
}

// 14:30, in this computer's time zone.
export function clock(ms) {
    return new Date(ms).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false});
}

export function endOfToday(now = new Date()) {
    const end = new Date(now);
    end.setHours(24, 0, 0, 0);
    return end.getTime();
}

// The size the widget's page reports, in whole pixels from 20 to 1200, or
// null when it is not a pair of finite numbers.
export function widgetSize(size) {
    const fits = n => typeof n === 'number' && Number.isFinite(n);
    if (!fits(size?.width) || !fits(size?.height))
        return null;
    const clamp = n => Math.max(20, Math.min(1200, Math.round(n)));
    return {width: clamp(size.width), height: clamp(size.height)};
}

// What the widget's page says was pressed: a row key and an item id, each a
// string or null.
export function pressTarget(target) {
    const text = value => (typeof value === 'string' ? value : null);
    return {row: text(target?.row), item: text(target?.item)};
}

// The settings that say where the widget sits. A change to any of them,
// from Settings, a drop or an import, moves the widget.
export const PLACEMENT_SETTINGS = ['corner', 'margin', 'x', 'y', 'display', 'placement'];

// Where the widget sits: at the saved spot, kept inside the display nearest
// its centre, or in its corner of the chosen work area. Saved coordinates
// can be negative (a display left of or above the main one); only null or a
// missing value means "not saved".
export function widgetBounds({x, y, size, area, margin = 8, corner = 3, areaAt}) {
    const {width, height} = size;
    if (Number.isFinite(x) && Number.isFinite(y)) {
        const near = areaAt({x: Math.round(x + width / 2), y: Math.round(y + height / 2)});
        return {
            x: Math.round(Math.min(Math.max(x, near.x), near.x + near.width - width)),
            y: Math.round(Math.min(Math.max(y, near.y), near.y + near.height - height)),
            width, height,
        };
    }
    const right = corner === 1 || corner === 3;
    const bottom = corner === 2 || corner === 3;
    return {
        x: Math.round(right ? area.x + area.width - width - margin : area.x + margin),
        y: Math.round(bottom ? area.y + area.height - height - margin : area.y + margin),
        width, height,
    };
}
