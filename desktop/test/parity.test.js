// The desktop app and the GNOME extension are two programs that must agree.
// These tests compare them: backup settings (T3), the noti command's surface
// (T4), and the hook and shell text each one writes (T5). The GNOME side is
// read from its files or run with python3, so no GNOME Shell is needed.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

import {hookFile, main as cliMain, setHooks} from '../cli.js';
import {DEFAULT_SETTINGS} from '../lib/settings.js';
import {HOOK_APPS, HOOK_APP_KEYS, HOOK_EVENTS, hookCommand} from '../shared/core/hooks.js';
import {BLOCK_END, BLOCK_START, shellBlock, withBlock, withoutBlock} from '../shared/core/shellsetup.js';
import {SETTING_NAMES} from '../shared/core/transfer.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const gnome = file => path.join(root, 'gnome-extension', file);
const read = file => fs.readFileSync(file, 'utf8');
const CLI_PY = gnome('noti-cli.py');
const python = spawnSync('python3', ['--version']).status === 0;
const curl = spawnSync('curl', ['--version']).status === 0;
const skipPython = python ? false : 'python3 is not installed';
// The Python CLI is for Linux, and these write to a temporary home, which the
// desktop CLI on Windows does not read from HOME.
const skipHomes = process.platform === 'win32' ? 'the Python CLI runs on Linux only' : false;
const skipHooks = !python ? 'python3 is not installed' : (!curl ? 'curl is not installed, so the Python CLI writes another hook' : false);
// The folders made here are removed when the test file's process ends.
const made = [];
process.on('exit', () => made.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));
const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-parity-'));
    made.push(dir);
    return dir;
};

// Runs noti-cli.py as a program in a throwaway home.
function noti(home, args, env = {}, input = '') {
    return spawnSync('python3', [CLI_PY, ...args], {env: {...process.env, HOME: home, SHELL: '/bin/zsh', ZDOTDIR: '', ...env}, input, encoding: 'utf8'});
}

// Calls a function of noti-cli.py and returns its JSON result.
function pyCall(expression) {
    const code = `import importlib.util, json, sys\nspec = importlib.util.spec_from_file_location('noti_cli', sys.argv[1])\nm = importlib.util.module_from_spec(spec)\nspec.loader.exec_module(m)\nprint(json.dumps(${expression}))`;
    const run = spawnSync('python3', ['-c', code, CLI_PY], {encoding: 'utf8'});
    assert.equal(run.status, 0, run.stderr);
    return JSON.parse(run.stdout);
}

// ---- T3: backup settings ---------------------------------------------------

const schema = read(gnome('schemas/org.gnome.shell.extensions.noti.gschema.xml'));
const prefs = read(gnome('prefs.js'));

function schemaDefaults() {
    const out = {};
    for (const m of schema.matchAll(/<key name="([^"]+)" type="([^"]+)">\s*<default>([\s\S]*?)<\/default>/g)) {
        const [, key, type, raw] = m;
        let value;
        if (type === 'b')
            value = raw === 'true';
        else if (type === 'i' || type === 'd')
            value = Number(raw);
        else if (type === 's')
            value = raw.replace(/^'|'$/g, '');
        else
            value = [...raw.matchAll(/'([^']*)'/g)].map(x => x[1]);
        out[key] = value;
    }
    return out;
}

// Each setting the export names, with the GSettings keys the extension keeps it
// in and how to turn the schema's defaults into the desktop's form.
const SETTING_KEYS = {
    theme: {theme: v => v},
    layout: {layout: v => v},
    dnd: {dnd: v => ({on: v}), 'dnd-schedule': v => ({schedule: v}), 'dnd-from': v => ({from: v}), 'dnd-to': v => ({to: v})},
    quiet: {'quiet-hours': v => ({on: v}), 'quiet-from': v => ({from: v}), 'quiet-to': v => ({to: v})},
    alertRules: {'alert-rules': v => JSON.parse(v)},
    rowOrder: {'row-order': v => v},
    autoHide: {'auto-hide': v => v},
    dodgeTyping: {'dodge-typing': v => v},
    digest: {digest: v => ({on: v}), 'digest-hour': v => ({hour: v})},
    showForCalls: {'show-for-calls': v => v},
    corner: {corner: v => v},
    margin: {margin: v => v},
    hiddenRows: {'hidden-rows': v => v},
    hideEmpty: {'hide-empty-rows': v => v},
    opacity: {opacity: v => (v < 0 ? null : v)},
    borderColor: {'border-color': v => v},
    lockedBorderColor: {'locked-border-color': v => v},
    colorIcons: {'color-icons': v => v},
    multiplexer: {multiplexer: v => v},
};

function between(text, from, to) {
    const start = text.indexOf(from);
    const end = text.indexOf(to, start);
    assert.ok(start >= 0 && end > start, `${from} .. ${to} not found`);
    return text.slice(start, end);
}

test('every exported setting is known to this test, so a new one has to be added to both sides', () => {
    assert.deepEqual(Object.keys(SETTING_KEYS).sort(), [...SETTING_NAMES].sort());
});

test('every exported setting has GSettings keys in the schema, and prefs.js reads and writes it', () => {
    const keys = schemaDefaults();
    const reads = between(prefs, '_readLooks() {', '_writeLooks(');
    const writes = between(prefs, '_writeLooks(values) {', '_backupPage()');
    for (const name of SETTING_NAMES) {
        for (const key of Object.keys(SETTING_KEYS[name]))
            assert.ok(key in keys, `${name}: the schema has no key ${key}`);
        assert.match(reads, new RegExp(`\\b${name}:`), `${name} is not exported by _readLooks`);
        assert.ok(new RegExp(`\\b${name}:|name === '${name}'`).test(writes), `${name} is not restored by _writeLooks`);
    }
});

test('every GSettings key prefs.js uses for the backup is in the schema', () => {
    const keys = schemaDefaults();
    const body = between(prefs, '_readLooks() {', '_backupPage()');
    const used = new Set([...body.matchAll(/\.(?:get|set)_(?:string|boolean|int|double|strv)\('([^']+)'/g)].map(m => m[1]));
    for (const m of body.matchAll(/_readJson\('([^']+)'\)/g))
        used.add(m[1]);
    for (const m of between(body, 'const keys = {', '};').matchAll(/: '([a-z-]+)'/g))
        used.add(m[1]);
    assert.ok(used.size >= 25, [...used].join(' '));
    for (const key of used)
        assert.ok(key in keys, `prefs.js uses ${key}, which the schema does not have`);
});

test('the schema defaults equal the desktop defaults for every exported setting', () => {
    const keys = schemaDefaults();
    for (const name of SETTING_NAMES) {
        let merged = null;
        let single;
        for (const [key, convert] of Object.entries(SETTING_KEYS[name])) {
            const value = convert(keys[key]);
            if (value !== null && typeof value === 'object' && !Array.isArray(value) && name !== 'alertRules')
                merged = {...merged, ...value};
            else
                single = value;
        }
        const desktop = DEFAULT_SETTINGS[name];
        // The desktop keeps the time digest last ran next to its two settings.
        const expected = name === 'digest' ? {on: desktop.on, hour: desktop.hour} : desktop;
        const actual = merged ?? single;
        assert.deepEqual(actual, expected, `${name}: GNOME ${JSON.stringify(actual)}, desktop ${JSON.stringify(expected)}`);
    }
});

// ---- T4: the noti command --------------------------------------------------

async function jsUsage() {
    const lines = [];
    const log = console.log;
    console.log = line => lines.push(String(line));
    try {
        await cliMain(['help']);
    } finally {
        console.log = log;
    }
    return lines.join('\n');
}

// {command: {options: Set, words: Set of positional choices}} from the USAGE lines.
function parseUsage(text) {
    const out = {};
    for (const line of text.split('\n')) {
        const m = /^ {2}noti ([a-z-]+)(.*?)(?: {3}\(.*)?$/.exec(line);
        if (!m)
            continue;
        const options = new Set([...m[2].matchAll(/--[a-z0-9-]+/g)].map(x => x[0]));
        const choices = m[2].includes('|') || /\[[a-z-]+(\|[a-z-]+)+\]/.test(m[2])
            ? new Set(m[2].replace(/[[\]]/g, ' ').trim().split(/\s+/).flatMap(w => w.includes('|') ? w.split('|') : []))
            : new Set();
        out[m[1]] = {options, choices};
    }
    return out;
}

function pyHelp(args) {
    const run = noti(os.tmpdir(), [...args, '-h']);
    assert.equal(run.status, 0, run.stderr);
    return run.stdout;
}

test('every command in the desktop usage exists in the Python CLI, with the same options and choices', {skip: skipPython}, async () => {
    const usage = parseUsage(await jsUsage());
    assert.ok(Object.keys(usage).length >= 8, JSON.stringify(Object.keys(usage)));
    const top = pyHelp([]);
    const pyCommands = new Set(/\{([a-z,-]+)\}/.exec(top)[1].split(','));
    for (const [command, {options, choices}] of Object.entries(usage)) {
        if (command === 'uninstall-cleanup')
            continue; // for installers; the extension has its own uninstall
        assert.ok(pyCommands.has(command), `the Python CLI has no ${command}`);
        const help = pyHelp([command, ...(command === 'connect' || command === 'disconnect' ? ['claude'] : [])]);
        for (const option of options)
            assert.match(help, new RegExp(`${option}\\b`), `${command} ${option} is missing in the Python CLI`);
        for (const choice of choices)
            assert.match(help, new RegExp(`\\b${choice}\\b`), `${command} ${choice} is missing in the Python CLI`);
    }
});

test('the Python CLI offers the same agents to connect as the desktop CLI', {skip: skipPython}, () => {
    for (const command of ['connect', 'disconnect']) {
        const help = pyHelp([command]);
        const choices = /\{([a-z,]+)\}/.exec(help)[1].split(',');
        assert.deepEqual(choices, HOOK_APP_KEYS, command);
    }
});

test('the Python CLI documents the same shells and setup words as the desktop usage', {skip: skipPython}, async () => {
    const usage = await jsUsage();
    const shells = /shell-hook ([a-z|]+)/.exec(usage)[1].split('|');
    assert.deepEqual(/\{([a-z,]+)\}/.exec(pyHelp(['shell-hook']))[1].split(','), shells);
    const setup = /noti setup \[([a-z|-]+)\]/.exec(usage)[1].split('|');
    const pySetup = /\{([a-z,-]+)\}/.exec(pyHelp(['setup']))[1].split(',');
    for (const word of setup)
        assert.ok(pySetup.includes(word), `noti setup ${word}`);
});

test('every command the Python CLI shows in its docstring is also in the desktop usage', {skip: skipPython}, async () => {
    const usage = parseUsage(await jsUsage());
    const doc = /^"""[\s\S]*?"""/m.exec(read(CLI_PY))[0];
    const py = [...doc.matchAll(/^ {2}noti ([a-z-]+)/gm)].map(m => m[1]);
    for (const command of py) {
        if (command === 'hook')
            continue; // the legacy hook the desktop CLI keeps but does not list
        assert.ok(command in usage, `the desktop usage has no ${command}`);
    }
});

// ---- T5: hook and shell text -----------------------------------------------

test('the hook command is the same text in the desktop app and the Python CLI, with the herdr headers', {skip: skipHooks}, () => {
    for (const app of HOOK_APP_KEYS) {
        const events = HOOK_APPS[app].style === 'copilot' ? HOOK_EVENTS[app] : [''];
        for (const event of events) {
            const js = hookCommand(app, 'linux', event);
            const py = pyCall(`m.hook_command(${JSON.stringify(app)}, ${JSON.stringify(event)})`);
            for (const header of ['X-Noti: 1', 'X-Herdr-Pane', 'X-Herdr-Socket', 'X-Hc-Terminal']) {
                assert.ok(js.includes(header), `desktop ${app} ${event} lacks ${header}`);
                assert.ok(py.includes(header), `Python ${app} ${event} lacks ${header}`);
            }
            assert.equal(py, js, `${app} ${event}`);
        }
    }
});

test('connecting writes the same hook files from the desktop CLI and the Python CLI', {skip: skipHomes || skipHooks}, () => {
    for (const app of HOOK_APP_KEYS) {
        const a = tmp();
        const b = tmp();
        for (const home of [a, b])
            fs.mkdirSync(path.join(home, ...HOOK_APPS[app].dir), {recursive: true});
        setHooks(app, true, {home: a, platform: 'linux'});
        const run = noti(b, ['connect', app]);
        assert.equal(run.status, 0, `${app}: ${run.stderr}`);
        const js = read(hookFile(app, a));
        const py = read(hookFile(app, b));
        if (HOOK_APPS[app].style === 'plugin')
            assert.equal(py, js, app);
        else
            assert.deepEqual(JSON.parse(py), JSON.parse(js), app);
        if (app === 'codex') {
            const toml = home => read(path.join(home, '.codex', 'config.toml'));
            assert.equal(toml(b), toml(a), 'codex config.toml');
        }
        fs.rmSync(a, {recursive: true});
        fs.rmSync(b, {recursive: true});
    }
});

test('the terminal hook block is the same text in the desktop app and the Python CLI', {skip: skipPython}, () => {
    for (const shell of ['bash', 'zsh', 'fish']) {
        assert.equal(pyCall(`m.shell_block(${JSON.stringify(shell)})`), shellBlock(shell), shell);
    }
});

// What each side leaves in the zsh startup file after installing or removing.
function shellRuns(before, steps) {
    const home = tmp();
    const rc = path.join(home, '.zshrc');
    if (before !== null)
        fs.writeFileSync(rc, before);
    let js = before ?? '';
    const out = [];
    for (const step of steps) {
        js = step === 'shell' ? withBlock(js, 'zsh') : withoutBlock(js);
        const run = noti(home, ['setup', step]);
        assert.equal(run.status, 0, run.stderr);
        out.push({js, py: fs.existsSync(rc) ? read(rc) : ''});
    }
    fs.rmSync(home, {recursive: true});
    return out;
}

test('installing and removing the terminal hook leaves the same startup file from both CLIs', {skip: skipHomes || skipPython}, () => {
    const block = `${BLOCK_START}\nold line\n${BLOCK_END}\n`;
    const cases = {
        'no file': null,
        'empty file': '',
        'a file without a final newline': 'export A=1',
        'a file with a final newline': 'export A=1\n',
        'a file ending in a blank line': 'export A=1\n\n',
        'a block already there': `export A=1\n\n${block}export B=2\n`,
        'an opening marker with no end, before the block': `${BLOCK_START}\nstray\n${block}tail\n`,
        'an opening marker with no end at all': `export A=1\n${BLOCK_START}\nstray\n`,
    };
    for (const [name, before] of Object.entries(cases)) {
        const results = shellRuns(before, ['shell', 'no-shell', 'shell', 'shell', 'no-shell']);
        results.forEach((r, i) => assert.equal(r.py, r.js, `${name}, step ${i + 1}`));
    }
});
