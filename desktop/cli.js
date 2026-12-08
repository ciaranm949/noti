// noti: report jobs to the Noti widget, and connect coding agents.
// The Windows and Mac version of gnome-extension/noti-cli.py; Noti runs it
// with its own copy of Node.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
    HOOK_APPS, HOOK_APP_KEYS, HOOK_PORT, codexHooksOn, hasHooks, hooksOutdated, ownHooksText, withCodexHooksFeature, withHooks,
} from './shared/core/hooks.js';

const BASE = `http://127.0.0.1:${process.env.NOTI_PORT || HOOK_PORT}`;
const STATUSES = ['working', 'waiting', 'done', 'failed', 'idle'];
const APPS = HOOK_APP_KEYS;
const USAGE = `Usage:
  noti set ID [--title T] [--status S] [--detail D] [--url U] [--ttl SECONDS] [--quiet]
  noti run [ID] [--title T] [--detail D] [--url U] -- COMMAND [ARGS...]   (any command, shown in Jobs while it runs)
  noti clear ID
  noti clear --finished   (clears every done and failed job)
  noti list
  noti settings [PAGE]   (opens Noti's settings)
  noti connect ${APPS.join('|')}
  noti disconnect ${APPS.join('|')}
  noti setup [status|run|no-shell]   (run connects the installed agents; no-shell removes the old terminal hook)
  noti uninstall-cleanup   (removes the hooks and the old terminal hook; installers run it)

Statuses: ${STATUSES.join(', ')}. A done or failed job shows in Noti until
you click it, and clears itself after a day.`;

export function hookFile(app, home = os.homedir()) {
    return path.join(home, ...HOOK_APPS[app].file);
}

// JSON saved by Windows tools can start with a byte order mark.
function parseJson(text) {
    return JSON.parse(text.replace(/^\uFEFF/, ''));
}

function hooksConnected(app, home = os.homedir()) {
    try {
        return hasHooks(fs.readFileSync(hookFile(app, home), 'utf8'), app);
    } catch (_e) {
        return false;
    }
}

// Writes through a temporary file, keeping one backup of the file as it was
// before Noti first changed it.
function writeKeepingBackup(file, text) {
    const backup = `${file}.noti-backup`;
    if (fs.existsSync(file) && !fs.existsSync(backup))
        fs.copyFileSync(file, backup);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    // A symlinked file, such as one in a dotfiles repository, is written through.
    const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
    const tmp = `${target}.${process.pid}.tmp`;
    // Keep an existing file's permissions; a private settings file stays private.
    const mode = fs.existsSync(target) ? fs.statSync(target).mode & 0o777 : 0o644;
    fs.writeFileSync(tmp, text, {mode});
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, target);
}

// Adds or removes Noti's hooks. Throws when the app is not installed. Apps
// with a file of Noti's own (Grok, Copilot CLI, opencode) get it written or
// deleted; for the others only Noti's entries in the user's file change.
export function setHooks(app, connect, {home = os.homedir(), platform = process.platform} = {}) {
    const file = hookFile(app, home);
    const spec = HOOK_APPS[app];
    if (!fs.existsSync(path.join(home, ...spec.dir)))
        throw new Error(`${path.join(home, ...spec.dir)} not found; is ${spec.name} installed?`);
    if (spec.own) {
        if (connect) {
            fs.mkdirSync(path.dirname(file), {recursive: true});
            fs.writeFileSync(file, ownHooksText(app, platform));
        } else {
            fs.rmSync(file, {force: true});
        }
        return file;
    }
    const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '';
    const data = withHooks(text.trim() ? parseJson(text) : {}, app, connect, platform);
    writeKeepingBackup(file, `${JSON.stringify(data, null, 2)}\n`);
    // The backup is a stale copy of a file that may hold secrets.
    if (!connect)
        fs.rmSync(`${file}.noti-backup`, {force: true});
    if (app === 'codex' && connect) {
        const config = path.join(home, '.codex', 'config.toml');
        const before = fs.existsSync(config) ? fs.readFileSync(config, 'utf8') : '';
        const after = withCodexHooksFeature(before);
        if (after !== before)
            writeKeepingBackup(config, after);
    }
    return file;
}

// Rewrites the hooks of every connected agent that an older Noti wrote.
// Returns the apps rewritten and those that failed, with their errors.
export function updateOutdatedHooks({home = os.homedir(), platform = process.platform} = {}) {
    const updated = [];
    const failed = [];
    for (const app of HOOK_APP_KEYS) {
        let text = '';
        try {
            text = fs.readFileSync(hookFile(app, home), 'utf8');
        } catch (_e) {
            continue;
        }
        if (!hooksOutdated(text, app, platform))
            continue;
        try {
            setHooks(app, true, {home, platform});
            updated.push(app);
        } catch (error) {
            failed.push({app, error});
        }
    }
    return {updated, failed};
}

async function request(method, route, body, headers = {}) {
    const response = await fetch(`${BASE}${route}`, {
        method, signal: AbortSignal.timeout(3000),
        headers: {'X-Noti': '1', 'Content-Type': 'application/json', ...headers},
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    const value = text ? JSON.parse(text) : null;
    if (!response.ok)
        throw Object.assign(new Error(value?.error ?? `Noti answered ${response.status}`), {answered: true});
    return value;
}

async function sendJob(job) {
    try {
        await request('POST', '/jobs', job);
        return true;
    } catch (e) {
        console.error(`noti: ${e.answered ? e.message : 'Noti is not running'}`);
        return false;
    }
}

function parseOptions(args, names) {
    const options = {};
    const rest = [];
    for (let i = 0; i < args.length; i++) {
        const arg = args[i];
        if (arg === '--') {
            options.command = args.slice(i + 1);
            break;
        }
        const name = arg.startsWith('--') ? arg.slice(2) : null;
        if (name === 'quiet') {
            options.quiet = true;
        } else if (name && names.includes(name)) {
            if (i + 1 >= args.length)
                throw new Error(`--${name} needs a value`);
            options[name] = args[++i];
        } else if (name) {
            throw new Error(`unknown option --${name}`);
        } else {
            rest.push(arg);
        }
    }
    return {options, rest};
}

function compact(object) {
    return Object.fromEntries(Object.entries(object).filter(([, v]) => v !== undefined && v !== null && v !== ''));
}

// Does every setup step that needs no question: connects the installed
// agents that are not connected. Returns what it did.
export async function setupRun({home = os.homedir(), platform = process.platform} = {}) {
    const done = [];
    for (const app of APPS) {
        if (fs.existsSync(path.join(home, ...HOOK_APPS[app].dir)) && !hooksConnected(app, home)) {
            setHooks(app, true, {home, platform});
            done.push(`connected ${app}`);
        }
    }
    return done;
}

export async function main(argv) {
    const [command, ...args] = argv;
    if (!command || command === '-h' || command === '--help' || command === 'help') {
        console.log(USAGE);
        return command ? 0 : 2;
    }
    if (command === 'set') {
        const {options, rest} = parseOptions(args, ['title', 'title-b64', 'status', 'detail', 'url', 'ttl', 'source', 'started']);
        if (rest.length !== 1)
            throw new Error('set needs one job ID');
        // Terminals opened before 0.5.32 still run the old hook, which is no
        // longer a way to make a job.
        if (options.source === 'shell' || options.source === 'process')
            return 0;
        // A title that quotes and cmd operators cannot garble: base64 in
        // --title-b64, or the NOTI_TITLE variable when --title is NOTI_TITLE_ENV.
        if (options['title-b64'] !== undefined)
            options.title = Buffer.from(options['title-b64'], 'base64').toString('utf8');
        else if (options.title === 'NOTI_TITLE_ENV')
            options.title = process.env.NOTI_TITLE ?? '';
        const status = options.status ?? 'working';
        if (!STATUSES.includes(status))
            throw new Error(`status must be one of ${STATUSES.join(', ')}`);
        const job = compact({id: rest[0], title: options.title, status, detail: options.detail, url: options.url,
            ttl: options.ttl === undefined ? undefined : Number(options.ttl)});
        if (options.quiet)
            job.notify = false;
        return await sendJob(job) ? 0 : 1;
    }
    if (command === 'run') {
        const {options, rest} = parseOptions(args, ['title', 'detail', 'url']);
        if (rest.length > 1 || !options.command?.length)
            throw new Error('run needs -- and a command, and may have a job ID before the --');
        // Without an ID the command is its own job.
        const id = rest[0] ?? `run-${process.pid}-${Date.now().toString(36)}`;
        const base = compact({id, title: options.title || options.command.join(' ').slice(0, 80), url: options.url});
        await sendJob({...base, status: 'working', detail: options.detail ?? ''});
        // Ctrl-C reaches the command too; stay alive to report how it ended.
        process.on('SIGINT', () => {});
        process.on('SIGTERM', () => {});
        const code = await new Promise(resolve => {
            // Windows runs the command through cmd, which finds .cmd and .bat files too. Each
            // word is quoted so spaces and & | stay part of the command, not cmd syntax.
            const quote = word => (/^[\w@%+=:,./\\-]+$/.test(word) ? word : `"${word.replace(/"/g, '""')}"`);
            const child = process.platform === 'win32'
                ? spawn('cmd.exe', ['/d', '/s', '/c', `"${options.command.map(quote).join(' ')}"`], {stdio: 'inherit', windowsVerbatimArguments: true})
                : spawn(options.command[0], options.command.slice(1), {stdio: 'inherit'});
            child.on('error', e => {
                console.error(`noti: ${e.message}`);
                resolve(127);
            });
            child.on('exit', (c, signal) => resolve(c ?? (signal ? 1 : 0)));
        });
        await sendJob({...base, status: code === 0 ? 'done' : 'failed', detail: options.detail ?? (code === 0 ? '' : `exit code ${code}`)});
        return code;
    }
    if (command === 'clear') {
        if (args.length !== 1)
            throw new Error('clear needs one job ID, or --finished');
        return await sendJob(args[0] === '--finished' ? {clearFinished: true} : {clear: args[0]}) ? 0 : 1;
    }
    if (command === 'settings') {
        try {
            await request('POST', '/settings', {page: args[0] ?? null});
            return 0;
        } catch (e) {
            console.error(`noti: ${e.answered ? e.message : 'Noti is not running'}`);
            return 1;
        }
    }
    if (command === 'list') {
        let jobs;
        try {
            jobs = await request('GET', '/jobs');
        } catch (_e) {
            console.error('noti: Noti is not running');
            return 1;
        }
        for (const job of jobs)
            console.log(`${job.status.padEnd(8)} ${job.id.padEnd(24)} ${job.title}${job.detail ? `  (${job.detail})` : ''}`);
        return 0;
    }
    if (command === 'connect' || command === 'disconnect') {
        const app = args[0];
        if (!APPS.includes(app))
            throw new Error(`${command} needs one of ${APPS.join(', ')}`);
        const file = setHooks(app, command === 'connect');
        console.log(`${command === 'connect' ? 'Connected' : 'Disconnected'} ${app} (${file})`);
        if (app === 'codex' && command === 'connect')
            console.log('ChatGPT desktop app sessions report through the same hooks and show in their own row.');
        if (app === 'cursor' && command === 'connect')
            console.log('Cursor runs hooks in its terminal agent only in some versions; the IDE agent always does.');
        if (app === 'codex' && command === 'connect')
            console.log('Codex asks you to approve the new hooks the next time it starts.');
        if (app === 'codex' && command === 'connect') {
            const config = path.join(os.homedir(), '.codex', 'config.toml');
            if (fs.existsSync(config) && !codexHooksOn(fs.readFileSync(config, 'utf8')))
                console.log(`Add "hooks = true" to the features in ${config} yourself; Noti did not change its features setting.`);
        }
        return 0;
    }
    if (command === 'setup') {
        const what = args[0] ?? 'status';
        const {setShell} = await import('./lib/setup.js');
        if (what === 'status') {
            console.log(JSON.stringify({
                ...Object.fromEntries(APPS.map(app => [app, {
                    installed: fs.existsSync(path.join(os.homedir(), ...HOOK_APPS[app].dir)), connected: hooksConnected(app),
                }])),
            }));
        } else if (what === 'run') {
            console.log(JSON.stringify(await setupRun()));
        } else if (what === 'no-shell') {
            setShell(false);
        } else {
            throw new Error('setup takes status, run or no-shell');
        }
        return 0;
    }
    if (command === 'uninstall-cleanup') {
        // For installers: takes the hooks and the terminal hook block out of the user's files.
        const {removeIntegrations} = await import('./lib/cleanup.js');
        const {removed, problems} = removeIntegrations();
        for (const line of removed)
            console.log(`Removed ${line}`);
        for (const line of problems)
            console.error(`noti: ${line}`);
        return problems.length ? 1 : 0;
    }
    if (command === 'shell-hook') {
        // Kept so the line an older Noti added to a shell's startup file still
        // runs. Noti no longer watches your terminal: use `noti run -- COMMAND`.
        console.log('# Noti no longer tracks terminal commands by itself. Use: noti run -- COMMAND');
        return 0;
    }
    if (command === 'hook') {
        // Kept for hooks written by other versions; the hooks Noti writes post with curl.
        try {
            const input = fs.readFileSync(0, 'utf8');
            // The terminal the agent runs in, as the hooks written now send it.
            const env = process.env;
            const terminal = {
                'X-Herdr-Pane': env.HERDR_PANE_ID, 'X-Herdr-Socket': env.HERDR_SOCKET_PATH, 'X-Hc-Terminal': env.HC_TERMINAL_ID,
                'X-Orca-Terminal': env.ORCA_TERMINAL_HANDLE, 'X-Agentdeck-Instance': env.AGENTDECK_INSTANCE_ID,
                'X-Cmux-Surface': env.CMUX_SURFACE_ID, 'X-Rex-Block': env.REX_BLOCK,
            };
            const headers = Object.fromEntries(Object.entries(terminal).map(([name, value]) => [name, value ?? '']));
            await request('POST', `/hook/${args[0]}${args[1] ? `/${args[1]}` : ''}`, parseJson(input || '{}'), headers);
        } catch (_e) {
            // Never fail the agent.
        }
        return 0;
    }
    throw new Error(`unknown command ${command}\n\n${USAGE}`);
}

// Run as a command, rather than imported by the app.
if (process.argv[1] && path.basename(process.argv[1]) === path.basename(fileURLToPath(import.meta.url))) {
    main(process.argv.slice(2)).then(code => {
        process.exitCode = code;
    }, e => {
        console.error(`noti: ${e.message}`);
        process.exitCode = 2;
    });
}
