import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath, pathToFileURL} from 'node:url';

import {BRANDS} from '../brands.js';
import {CATALOG} from '../catalog.js';
import {CHIP_ROWS, SOURCES} from '../common.js';
import {HOOK_APPS, HOOK_APP_KEYS, HOOK_EVENTS, hasHooks, hookCommand, ownHooksText, withHooks} from '../hooks.js';
import {OLLAMA_URL, modelSize, parseOllama, summarizeOllama} from '../ollama.js';
import {
    HOOK_ROUTES, SESSION_APPS, applyHookEvent, codexAppFromMeta, herdrPanes, hookApp, markSessionSeen, parseSessionMeta,
    resolveCodexApp, summarizeApp,
} from '../sessions.js';

const root = fileURLToPath(new URL('../../', import.meta.url));

// Rows

test('the herdr row is called Agents, and every agent has a row of its own', () => {
    assert.equal(SOURCES.agents.name, 'Agents');
    for (const app of Object.keys(SESSION_APPS)) {
        assert.equal(SOURCES[app].name, SESSION_APPS[app].name, app);
        assert.ok(CHIP_ROWS.has(app), app);
    }
    assert.equal(SOURCES.chatgpt.name, 'ChatGPT');
    assert.equal(SOURCES.codex.name, 'Codex');
    assert.ok(SOURCES.ollama);
});

test('no user facing text says Herdr as a row name', () => {
    for (const item of CATALOG)
        assert.ok(!/Herdr/.test(`${item.name} ${item.about}`), item.key);
    for (const key of ['herdr-tui', 'herdr-core'])
        assert.match(CATALOG.find(i => i.key === key).about, /^If you use herdr/);
});

test('brand marks exist for the agents that have one', () => {
    for (const key of ['gemini', 'copilot', 'cursor', 'opencode', 'ollama'])
        assert.equal(BRANDS[key].icon, `brand-${key}`);
});

// Without herdr

test('without herdr, Claude and Codex sessions show in their own rows', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', {hook_event_name: 'UserPromptSubmit', session_id: 'a', cwd: '/w/api'}, 1, '');
    applyHookEvent(sessions, 'codex', {hook_event_name: 'Stop', session_id: 'b', cwd: '/w/web'}, 2, '');
    // herdr missing: no agents, so no pane is open.
    const open = herdrPanes([]);
    assert.equal(open.size, 0);
    assert.equal(summarizeApp(sessions, 'claude', open).sessions.length, 1);
    assert.equal(summarizeApp(sessions, 'claude', open).working, 1);
    assert.equal(summarizeApp(sessions, 'codex', open).attention, 1);
});

test('a session in a herdr pane moves to the Agents row only while herdr shows it', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', {hook_event_name: 'Stop', session_id: 'a', cwd: '/w/api'}, 1, 'p1');
    const withHerdr = herdrPanes([{machine: null, agent: 'claude', pane: 'p1'}]);
    assert.equal(summarizeApp(sessions, 'claude', withHerdr).sessions.length, 0);
    assert.equal(summarizeApp(sessions, 'claude', herdrPanes([])).sessions.length, 1);
});

// ChatGPT and Codex

// The first lines of real rollout files, cut to the fields that matter.
const CLI_LINE = JSON.stringify({type: 'session_meta', payload: {id: 'x', originator: 'codex-tui', source: 'cli', base_instructions: 'long'}});
const TUI_VSCODE_LINE = JSON.stringify({type: 'session_meta', payload: {originator: 'codex-tui', source: 'vscode'}});
const EXTENSION_LINE = JSON.stringify({type: 'session_meta', payload: {originator: 'codex_vscode', source: 'vscode'}});
const APP_LINE = JSON.stringify({type: 'session_meta', payload: {originator: 'Codex Desktop', source: 'vscode'}});
const SUBAGENT_LINE = JSON.stringify({type: 'session_meta', payload: {originator: 'codex-tui', source: {subagent: {other: 'guardian'}}}});

test('session_meta tells the ChatGPT app from the terminal and the editor', () => {
    assert.deepEqual(parseSessionMeta(`${CLI_LINE}\n{"type":"event_msg"}`), {originator: 'codex-tui', source: 'cli'});
    assert.equal(codexAppFromMeta(parseSessionMeta(CLI_LINE)), 'codex');
    assert.equal(codexAppFromMeta(parseSessionMeta(EXTENSION_LINE)), 'codex');
    // The source alone cannot tell: the app, the extension and some TUI sessions all say vscode.
    assert.equal(codexAppFromMeta(parseSessionMeta(TUI_VSCODE_LINE)), 'codex');
    assert.equal(codexAppFromMeta(parseSessionMeta(APP_LINE)), 'chatgpt');
    assert.equal(codexAppFromMeta(parseSessionMeta(SUBAGENT_LINE)), 'codex');
    assert.equal(parseSessionMeta(SUBAGENT_LINE).source, '');
});

test('a cut short first line is read from its fields', () => {
    const cut = APP_LINE.slice(0, APP_LINE.length - 3);
    assert.equal(codexAppFromMeta(parseSessionMeta(cut)), 'chatgpt');
    assert.equal(parseSessionMeta('not json'), null);
    assert.equal(parseSessionMeta('{"type":"event_msg","payload":{}}'), null);
    assert.equal(parseSessionMeta(''), null);
    assert.equal(codexAppFromMeta(null), 'codex');
});

test('Codex hooks are filed by session, read once, and unknown sessions stay Codex', () => {
    const known = new Map();
    const sessions = new Map();
    let reads = 0;
    const metas = {app1: parseSessionMeta(APP_LINE), cli1: parseSessionMeta(CLI_LINE)};
    const readMeta = payload => {
        reads++;
        return metas[payload.session_id] ?? null;
    };
    const file = (id, name, at) => {
        const payload = {hook_event_name: name, session_id: id, cwd: '/w'};
        const app = resolveCodexApp(known, sessions, payload, readMeta);
        applyHookEvent(sessions, app, payload, at);
        return app;
    };
    assert.equal(file('app1', 'UserPromptSubmit', 1), 'chatgpt');
    assert.equal(file('app1', 'Stop', 2), 'chatgpt');
    assert.equal(file('cli1', 'UserPromptSubmit', 3), 'codex');
    assert.equal(file('cli1', 'Stop', 4), 'codex');
    assert.equal(reads, 2);
    assert.equal(summarizeApp(sessions, 'chatgpt').sessions.length, 1);
    assert.equal(summarizeApp(sessions, 'codex').sessions.length, 1);
    // A session whose file is not there yet counts as Codex and is looked at again.
    assert.equal(file('late', 'SessionStart', 5), 'codex');
    assert.equal(file('late', 'Stop', 6), 'codex');
    assert.equal(reads, 4);
});

test('a session first filed as Codex moves to ChatGPT once its file is found', () => {
    const known = new Map();
    const sessions = new Map();
    let meta = null;
    const send = (name, at) => {
        const payload = {hook_event_name: name, session_id: 'late1', cwd: '/w'};
        applyHookEvent(sessions, resolveCodexApp(known, sessions, payload, () => meta), payload, at);
    };
    send('SessionStart', 1);
    assert.deepEqual([...sessions.keys()], ['codex|late1']);
    meta = parseSessionMeta(APP_LINE);
    send('UserPromptSubmit', 2);
    assert.deepEqual([...sessions.keys()], ['chatgpt|late1']);
    assert.equal(sessions.get('chatgpt|late1').app, 'chatgpt');
    assert.equal(sessions.get('chatgpt|late1').status, 'working');
});

test('ChatGPT shares the Codex hooks', () => {
    assert.equal(hookApp('chatgpt'), 'codex');
    assert.equal(hookApp('gemini'), 'gemini');
    assert.ok(!HOOK_ROUTES.includes('chatgpt'));
    assert.ok(HOOK_ROUTES.includes('codex'));
});

// Other agents

test('Gemini CLI events map to a turn', () => {
    const sessions = new Map();
    const send = (name, extra, at) => applyHookEvent(sessions, 'gemini', {hook_event_name: name, session_id: 'g', cwd: '/w/app', ...extra}, at);
    send('SessionStart', {}, 1);
    send('BeforeAgent', {}, 2);
    assert.equal(summarizeApp(sessions, 'gemini').working, 1);
    send('Notification', {notification_type: 'ToolPermission', message: 'Allow shell?'}, 3);
    assert.equal(summarizeApp(sessions, 'gemini').sessions[0].shown, 'blocked');
    send('AfterTool', {}, 4);
    send('AfterAgent', {}, 5);
    assert.equal(summarizeApp(sessions, 'gemini').sessions[0].shown, 'done');
    send('SessionEnd', {}, 6);
    assert.equal(sessions.size, 0);
});

test('Grok sends camelCase fields', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'grok', {hookEventName: 'UserPromptSubmit', sessionId: 'k', cwd: '/w/x', workspaceRoot: '/w'}, 1);
    assert.equal(summarizeApp(sessions, 'grok').sessions[0].title, 'x');
    applyHookEvent(sessions, 'grok', {hookEventName: 'SessionEnd', sessionId: 'k'}, 2);
    assert.equal(sessions.size, 0);
});

test('Cursor names the conversation and its workspace', () => {
    const sessions = new Map();
    const send = (name, at) => applyHookEvent(sessions, 'cursor', {hook_event_name: name, conversation_id: 'c1', workspace_roots: ['/w/site']}, at);
    send('beforeSubmitPrompt', 1);
    assert.equal(summarizeApp(sessions, 'cursor').sessions[0].title, 'site');
    assert.equal(summarizeApp(sessions, 'cursor').working, 1);
    send('stop', 2);
    assert.equal(summarizeApp(sessions, 'cursor').sessions[0].shown, 'done');
    send('sessionEnd', 3);
    assert.equal(sessions.size, 0);
});

test('Copilot CLI payloads carry no event name, so the URL names it', () => {
    const sessions = new Map();
    const payload = {sessionId: 'p1', cwd: '/w/cli', timestamp: 1};
    applyHookEvent(sessions, 'copilot', payload, 1, '', 'userPromptSubmitted');
    assert.equal(summarizeApp(sessions, 'copilot').working, 1);
    applyHookEvent(sessions, 'copilot', payload, 2, '', 'permissionRequest');
    assert.equal(summarizeApp(sessions, 'copilot').sessions[0].shown, 'blocked');
    applyHookEvent(sessions, 'copilot', payload, 3, '', 'agentStop');
    assert.equal(summarizeApp(sessions, 'copilot').sessions[0].shown, 'done');
    markSessionSeen(sessions, 'copilot|p1');
    applyHookEvent(sessions, 'copilot', payload, 4, '', 'sessionEnd');
    assert.equal(sessions.size, 0);
});

// Hook files

test('every agent has events, a file and a command that posts to its own route', () => {
    for (const app of HOOK_APP_KEYS) {
        assert.ok(HOOK_ROUTES.includes(app), app);
        assert.ok(SESSION_APPS[app], app);
        assert.ok(HOOK_APPS[app].file.length > 0);
        assert.match(hookCommand(app, 'linux', app === 'copilot' ? 'sessionStart' : ''), new RegExp(`/hook/${app}`));
    }
});

test('Gemini hooks use a matcher and milliseconds, and keep the user\'s own hooks', () => {
    const own = {matcher: 'write_file', hooks: [{type: 'command', command: 'mine'}]};
    const after = withHooks({theme: 'dark', hooks: {BeforeTool: [own]}}, 'gemini', true, 'linux');
    assert.equal(after.theme, 'dark');
    assert.deepEqual(after.hooks.BeforeTool[0], own);
    assert.equal(after.hooks.BeforeTool[1].matcher, '*');
    assert.equal(after.hooks.BeforeTool[1].hooks[0].timeout, 5000);
    for (const event of HOOK_EVENTS.gemini)
        assert.ok(hasHooks(JSON.stringify(after.hooks[event]), 'gemini'), event);
    assert.deepEqual(withHooks(after, 'gemini', false, 'linux'), {theme: 'dark', hooks: {BeforeTool: [own]}});
});

test('Cursor hooks are flat entries in a versioned file', () => {
    const own = {command: 'mine'};
    const after = withHooks({version: 1, hooks: {stop: [own]}}, 'cursor', true, 'linux');
    assert.equal(after.version, 1);
    assert.deepEqual(after.hooks.stop[0], own);
    assert.match(after.hooks.stop[1].command, /\/hook\/cursor/);
    assert.match(after.hooks.stop[1].command, /echo '\{\}'$/);
    assert.deepEqual(withHooks(after, 'cursor', false, 'linux'), {version: 1, hooks: {stop: [own]}});
    assert.match(hookCommand('cursor', 'win32'), / && echo \{\} \|\| echo \{\}$/);
});

test('Copilot CLI hooks name the event in the URL', () => {
    const file = JSON.parse(ownHooksText('copilot', 'linux'));
    assert.equal(file.version, 1);
    assert.deepEqual(Object.keys(file.hooks), HOOK_EVENTS.copilot);
    assert.match(file.hooks.agentStop[0].bash, /\/hook\/copilot\/agentStop /);
    assert.equal(file.hooks.agentStop[0].type, 'command');
});

test('the Grok and opencode files are Noti\'s own', () => {
    const grok = JSON.parse(ownHooksText('grok', 'linux'));
    assert.deepEqual(Object.keys(grok.hooks), HOOK_EVENTS.grok);
    assert.match(grok.hooks.Stop[0].hooks[0].command, /\/hook\/grok /);
    const plugin = ownHooksText('opencode', 'linux');
    assert.ok(hasHooks(plugin, 'opencode'));
    assert.match(plugin, /export const NotiPlugin/);
    assert.match(plugin, /X-Herdr-Pane/);
});

test('the opencode plugin runs and posts the events it sees', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-plugin-'));
    const file = path.join(dir, 'noti.mjs');
    fs.writeFileSync(file, ownHooksText('opencode', 'linux'));
    const posts = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (url, init) => {
        posts.push({url, body: JSON.parse(init.body)});
        return Promise.resolve({});
    };
    try {
        const {NotiPlugin} = await import(pathToFileURL(file).href);
        const hooks = await NotiPlugin({directory: '/w/proj'});
        await hooks.event({event: {type: 'session.status', properties: {sessionID: 's9', status: {type: 'busy'}}}});
        await hooks.event({event: {type: 'permission.asked', properties: {sessionID: 's9'}}});
        await hooks.event({event: {type: 'session.idle', properties: {sessionID: 's9'}}});
        await hooks.event({event: {type: 'session.deleted', properties: {info: {id: 's9'}}}});
        await hooks.event({event: {type: 'message.updated', properties: {}}});
    } finally {
        globalThis.fetch = realFetch;
        fs.rmSync(dir, {recursive: true});
    }
    assert.deepEqual(posts.map(p => p.body.hook_event_name), ['UserPromptSubmit', 'PermissionRequest', 'Stop', 'SessionEnd']);
    assert.ok(posts.every(p => p.url === 'http://127.0.0.1:47821/hook/opencode' && p.body.session_id === 's9' && p.body.cwd === '/w/proj'));
});

// GNOME parity

test('the GNOME widget and noti-cli.py know the same hook files as core', () => {
    const widget = fs.readFileSync(path.join(root, 'gnome-extension/widget.js'), 'utf8');
    const python = fs.readFileSync(path.join(root, 'gnome-extension/noti-cli.py'), 'utf8');
    const table = name => Object.fromEntries([...widget.match(new RegExp(`const ${name} = \\{([\\s\\S]*?)\\n\\};`))[1].matchAll(/(\w+): \[([^\]]*)\]/g)]
        .map(m => [m[1], [...m[2].matchAll(/'([^']+)'/g)].map(x => x[1])]));
    const paths = table('HOOK_PATHS');
    const dirs = table('HOOK_DIRS');
    for (const app of HOOK_APP_KEYS) {
        assert.deepEqual(paths[app], HOOK_APPS[app].file, `widget file ${app}`);
        assert.deepEqual(dirs[app], HOOK_APPS[app].dir, `widget dir ${app}`);
        assert.ok(python.includes(`'file': (${HOOK_APPS[app].file.map(p => `'${p}'`).join(', ')}${HOOK_APPS[app].file.length === 1 ? ',' : ''})`), `python file ${app}`);
    }
    assert.deepEqual(Object.keys(paths), HOOK_APP_KEYS);
});

test('noti-cli.py writes the same hook files as the desktop app', {skip: process.platform === 'win32' || !commandExists('python3') || !commandExists('curl')}, () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-parity-'));
    try {
        for (const app of HOOK_APP_KEYS) {
            fs.mkdirSync(path.join(home, ...HOOK_APPS[app].dir), {recursive: true});
            execFileSync('python3', ['-I', path.join(root, 'gnome-extension/noti-cli.py'), 'connect', app], {env: {...process.env, HOME: home}});
            const file = path.join(home, ...HOOK_APPS[app].file);
            const text = fs.readFileSync(file, 'utf8');
            if (HOOK_APPS[app].style === 'plugin')
                assert.equal(text, ownHooksText(app, 'linux'), app);
            else
                assert.deepEqual(JSON.parse(text), withHooks({}, app, true, 'linux'), app);
            execFileSync('python3', ['-I', path.join(root, 'gnome-extension/noti-cli.py'), 'disconnect', app], {env: {...process.env, HOME: home}});
            if (HOOK_APPS[app].own)
                assert.ok(!fs.existsSync(file), `${app} file removed`);
            else
                assert.ok(!hasHooks(fs.readFileSync(file, 'utf8'), app), `${app} hooks removed`);
        }
    } finally {
        fs.rmSync(home, {recursive: true});
    }
});

function commandExists(name) {
    try {
        execFileSync('which', [name], {stdio: 'ignore'});
        return true;
    } catch (_e) {
        return false;
    }
}

// Ollama

test('Ollama models are parsed, and no answer means no row', () => {
    assert.equal(OLLAMA_URL, 'http://127.0.0.1:11434/api/ps');
    const models = parseOllama({models: [{name: 'llama3:8b', model: 'llama3:8b', size: 4.7e9}, {model: 'qwen', size: 1e6}, {bad: 1}]});
    assert.deepEqual(models.map(m => m.name), ['llama3:8b', 'qwen']);
    assert.equal(summarizeOllama(models).working, 2);
    assert.deepEqual(summarizeOllama(parseOllama({models: []})), {models: [], working: 0, attention: 0});
    assert.equal(parseOllama({error: 'x'}), null);
    assert.equal(parseOllama(null), null);
    assert.equal(summarizeOllama(null), null);
    assert.equal(modelSize(4.7e9), '4.7 GB');
    assert.equal(modelSize(500e6), '500 MB');
});
