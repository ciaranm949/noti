// Fakes to build a real Model without Electron, herdr, the desktop apps or
// the network: real Settings in a temp folder, and recording stand-ins for
// the rest. Used by the model-*.test.js files.
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {Model} from '../lib/model.js';
import {Settings} from '../lib/settings.js';

// Every folder made here is removed when the test file's process ends.
// Regression: each test left two folders behind, thousands per run.
const made = [];
process.on('exit', () => {
    for (const dir of made)
        fs.rmSync(dir, {recursive: true, force: true});
});

export function tmpDir(prefix = 'noti-model-') {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    made.push(dir);
    return dir;
}

export class FakeAgents extends EventEmitter {
    constructor() {
        super();
        this.agents = [];
        this.attention = [];
        this.working = 0;
        this.available = false;
        // The key of the multiplexer in use, as Agents.active.
        this.active = null;
        this.focused = [];
    }

    groups() {
        const machines = [...new Set(this.agents.map(a => a.machine))];
        return machines.map(machine => ({source: 'herdr-tui', machine, online: true, title: machine ?? 'This computer', agents: this.agents.filter(a => a.machine === machine)}));
    }

    focus(agent) {
        this.focused.push(agent);
    }
}

export class FakeDesktop extends EventEmitter {
    constructor() {
        super();
        this.state = {};
        this.supported = false;
        this.installed = {};
        this.opened = [];
        this.activated = [];
        this.raised = [];
    }

    open(key) {
        this.opened.push(key);
    }

    activate(id) {
        this.activated.push(id);
    }

    raiseWindow(title) {
        this.raised.push(title);
    }

    status() {
        return ['fake', null];
    }
}

// Makes a Model with fakes. Returns {model, settings, host, desktop, agents, herdr, dir, home, notes, uris}.
export function makeModel({offline = true, settingValues = {}, config = null, files = {}, readers} = {}) {
    const dir = tmpDir();
    const home = tmpDir('noti-home-');
    for (const [name, value] of Object.entries(files))
        fs.writeFileSync(path.join(dir, name), typeof value === 'string' ? value : JSON.stringify(value));
    if (config)
        fs.writeFileSync(path.join(dir, 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
    const settings = new Settings(dir);
    for (const [key, value] of Object.entries(settingValues))
        settings.values[key] = value;
    const notes = [];
    const uris = [];
    const settingsOpened = [];
    const connected = [];
    const copied = [];
    const host = {
        home,
        notify: (title, body, action) => notes.push({title, body, action}),
        openUri: uri => uris.push(uri),
        openSettings: page => settingsOpened.push(page),
        connectHooks: app => connected.push(app),
        copy: text => copied.push(text),
    };
    const desktop = new FakeDesktop();
    const agents = new FakeAgents();
    const herdr = {local: [], socketPath: () => '/run/herdr/herdr.sock'};
    const model = new Model({settings, dir, version: '0.5.21', desktop, herdr, agents, host, offline, readers});
    return {model, settings, host, desktop, agents, herdr, dir, home, notes, uris, settingsOpened, connected, copied};
}

// Stops every timer a Model or its fakes started, so a test file can end.
export function dispose(model) {
    for (const timer of Object.values(model.saveTimers ?? {}))
        clearTimeout(timer);
    for (const timer of [model.changeTimer, model.alertTimer, model.mstodoTimer])
        clearTimeout(timer);
    clearInterval(model.ringTimer);
    model.stop();
}

// A Model that answers with its rows as they are now.
export function viewOf(model) {
    model.refresh();
    return model.view();
}

// Replaces global fetch with a router: routes is [[RegExp, handler]], where a
// handler returns {status, body} or throws. Returns {calls, restore}.
export function fakeFetch(routes) {
    const real = globalThis.fetch;
    const calls = [];
    globalThis.fetch = async (url, options = {}) => {
        calls.push({url: String(url), options});
        for (const [pattern, handler] of routes) {
            if (pattern.test(String(url))) {
                const {status = 200, body = '', headers = {}} = await handler(String(url), options);
                const text = typeof body === 'string' ? body : JSON.stringify(body);
                return new Response(text, {status, headers});
            }
        }
        throw new Error(`no fake for ${url}`);
    };
    return {calls, restore: () => {
        globalThis.fetch = real;
    }};
}

// Stops the clock at midday on a working day for one test, so tests about
// today's meetings do not fail late in the evening. Timers stay real.
export function atMidday(t) {
    t.mock.timers.enable({apis: ['Date'], now: new Date(2026, 0, 5, 12, 0)});
}

export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
