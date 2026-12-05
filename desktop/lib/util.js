// Small helpers for running programs and reading the web.
import {execFile} from 'node:child_process';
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
        dirs.push(path.join(home, '.local', 'bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin', '/bin');
    }
    return [...new Set(dirs)];
}

export function which(name) {
    const names = process.platform === 'win32' && !path.extname(name) ? [`${name}.exe`, `${name}.cmd`, name] : [name];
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
        if (input !== null)
            child.stdin.end(input);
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
        throw Object.assign(new Error(`${new URL(url).origin} answered ${response.status}`), {body: text});
    return text;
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

// 14:30, in this computer's time zone.
export function clock(ms) {
    return new Date(ms).toLocaleTimeString([], {hour: '2-digit', minute: '2-digit', hour12: false});
}

export function endOfToday(now = new Date()) {
    const end = new Date(now);
    end.setHours(24, 0, 0, 0);
    return end.getTime();
}
