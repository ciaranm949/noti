import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {atMidday, dispose, fakeFetch, makeModel} from './model-fakes.js';

// Runs body with a Model and a fake network. The fake network refuses every
// address it was not told about, so a test never reaches a real server.
async function withNet(options, routes, body) {
    const ctx = makeModel(options);
    const net = fakeFetch(routes);
    const quiet = console.error;
    console.error = () => {};
    try {
        return await body({...ctx, net});
    } finally {
        console.error = quiet;
        net.restore();
        dispose(ctx.model);
    }
}

const json = body => () => ({body});
const status = code => () => ({status: code, body: 'no'});

// Local rows (System, Reminders) with fake readers

const info = (extra = {}) => ({battery: null, disks: [], vpn: [], ...extra});

function readers(values) {
    const state = {system: info(), reminders: '[]', ...values};
    return {
        state,
        readSystem: async () => {
            if (state.systemError)
                throw new Error(state.systemError);
            return structuredClone(state.system);
        },
        readReminders: async () => {
            if (state.remindersError)
                throw new Error(state.remindersError);
            return state.reminders;
        },
    };
}

test('System: a low battery makes the row appear, and a charged one makes it go', async () => {
    const r = readers({system: info({battery: {percent: 8, charging: false}})});
    const ctx = makeModel({readers: r});
    try {
        await ctx.model.pollSystem();
        ctx.model.refresh();
        assert.equal(ctx.model.rows.system.visible, true);
        assert.equal(ctx.model.rows.system.count, 1);
        assert.equal(ctx.model.rows.system.kind, 'urgent');
        r.state.system = info({battery: {percent: 80, charging: true}});
        await ctx.model.pollSystem();
        ctx.model.refresh();
        assert.equal(ctx.model.rows.system.visible, false);
    } finally {
        dispose(ctx.model);
    }
});

test('System: low disk space and the battery threshold follow the settings', async () => {
    const r = readers({system: info({battery: {percent: 30, charging: false}, disks: [{name: 'Macintosh HD', freePercent: 4, freeGb: 12}]})});
    const ctx = makeModel({readers: r, config: {system: {batteryPercent: 40, diskPercent: 10}}});
    try {
        await ctx.model.pollSystem();
        assert.deepEqual(ctx.model.localData.system.items.map(i => i.id), ['battery', 'disk-Macintosh HD']);
        ctx.model.config.system = {...ctx.model.config.system, battery: false, disk: false};
        await ctx.model.pollSystem();
        assert.equal(ctx.model.localData.system, null);
    } finally {
        dispose(ctx.model);
    }
});

test('System: a VPN that was connected and then drops is reported, and an intended disconnect fades after 15 minutes', async () => {
    const r = readers({system: info({vpn: ['Work VPN']})});
    const ctx = makeModel({readers: r});
    try {
        await ctx.model.pollSystem();
        assert.equal(ctx.model.localData.system, null);
        r.state.system = info();
        await ctx.model.pollSystem();
        assert.deepEqual(ctx.model.localData.system.items.map(i => i.id), ['vpn-Work VPN']);
        ctx.model.vpnDown['Work VPN'] = Date.now() - 16 * 60 * 1000;
        await ctx.model.pollSystem();
        assert.equal(ctx.model.localData.system, null);
        assert.deepEqual(ctx.model.vpnSeen, {});
    } finally {
        dispose(ctx.model);
    }
});

test('System: a VPN that comes back clears its dropped mark', async () => {
    const r = readers({system: info({vpn: ['Work VPN']})});
    const ctx = makeModel({readers: r});
    try {
        await ctx.model.pollSystem();
        r.state.system = info();
        await ctx.model.pollSystem();
        r.state.system = info({vpn: ['Work VPN']});
        await ctx.model.pollSystem();
        assert.deepEqual(ctx.model.vpnDown, {});
        assert.equal(ctx.model.localData.system, null);
    } finally {
        dispose(ctx.model);
    }
});

test('System: a VPN that was never seen is not reported as dropped', async () => {
    const ctx = makeModel({readers: readers()});
    try {
        await ctx.model.pollSystem();
        assert.equal(ctx.model.localData.system, null);
    } finally {
        dispose(ctx.model);
    }
});

test('System: switched off, it does not read the computer at all', async () => {
    let reads = 0;
    const ctx = makeModel({config: {system: {enabled: false}}, readers: {readSystem: async () => reads++, readReminders: async () => '[]'}});
    try {
        await ctx.model.pollSystem();
        assert.equal(reads, 0);
        assert.equal(ctx.model.integrationStatus('system')[0], 'off');
    } finally {
        dispose(ctx.model);
    }
});

test('System: a reader that fails records the error and the row keeps what it had', async () => {
    const r = readers({system: info({battery: {percent: 5, charging: false}})});
    const ctx = makeModel({readers: r});
    const quiet = console.error;
    console.error = () => {};
    try {
        await ctx.model.pollSystem();
        r.state.systemError = 'pmset failed';
        await ctx.model.pollSystem();
        assert.equal(ctx.model.errors.system, 'pmset failed');
        assert.equal(ctx.model.localData.system.items.length, 1);
        assert.equal(ctx.model.busy.system, false);
    } finally {
        console.error = quiet;
        dispose(ctx.model);
    }
});

test('System status line: all fine, or how many things to look at', async () => {
    const r = readers();
    const ctx = makeModel({readers: r});
    try {
        await ctx.model.pollSystem();
        assert.deepEqual(ctx.model.integrationStatus('system'), ['all fine', null]);
        r.state.system = info({battery: {percent: 5, charging: false}});
        await ctx.model.pollSystem();
        assert.equal(ctx.model.integrationStatus('system')[0], '1 to look at');
    } finally {
        dispose(ctx.model);
    }
});

test('Reminders: overdue ones are urgent, ones due later today are active, tomorrow is left out', async () => {
    const at = h => {
        const d = new Date();
        d.setHours(h, 0, 0, 0);
        return d.toISOString();
    };
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(now.getDate() + 1);
    const r = readers({reminders: JSON.stringify([
        {id: '1', title: 'Late', list: 'Home', due: new Date(Date.now() - 3600000).toISOString()},
        {id: '2', title: 'Later', list: 'Home', due: new Date(new Date().setHours(23, 59, 0, 0)).toISOString()},
        {id: '3', title: 'Tomorrow', list: 'Home', due: tomorrow.toISOString()},
    ])});
    void at;
    const ctx = makeModel({readers: r});
    try {
        await ctx.model.pollReminders();
        ctx.model.refresh();
        assert.deepEqual(ctx.model.localData.reminders.items.map(i => i.title), ['Late', 'Later']);
        assert.equal(ctx.model.rows.reminders.count, 2);
        assert.equal(ctx.model.rows.reminders.kind, 'urgent');
    } finally {
        dispose(ctx.model);
    }
});

test('Reminders: refused permission gives a message telling the person where to allow it', async () => {
    const r = readers({remindersError: 'execution error: Not authorized to send Apple events to Reminders. (-1743)'});
    const ctx = makeModel({readers: r});
    const quiet = console.error;
    console.error = () => {};
    try {
        await ctx.model.pollReminders();
        assert.match(ctx.model.errors.reminders, /allow Noti to control Reminders in System Settings/);
    } finally {
        console.error = quiet;
        dispose(ctx.model);
    }
});

test('Reminders: garbage from the script is an error, not a crash', async () => {
    const r = readers({reminders: 'not json'});
    const ctx = makeModel({readers: r});
    const quiet = console.error;
    console.error = () => {};
    try {
        await ctx.model.pollReminders();
        assert.match(ctx.model.errors.reminders, /unexpected/);
    } finally {
        console.error = quiet;
        dispose(ctx.model);
    }
});

// Weather

const FORECAST = {
    current: {temperature_2m: 12.4, apparent_temperature: 10, wind_speed_10m: 9, weather_code: 2, is_day: 1},
    daily: {temperature_2m_max: [15], temperature_2m_min: [8], precipitation_probability_max: [40], weather_code: [2]},
};
const PLACE = {weather: {place: 'London, UK', latitude: 51.5, longitude: -0.1}};

test('Weather: polls Open-Meteo with only the coordinates and shows the reading', async () => {
    await withNet({config: PLACE}, [[/open-meteo/, json(FORECAST)]], async ({model, net}) => {
        await model.pollWeather();
        assert.equal(net.calls.length, 1);
        assert.match(net.calls[0].url, /latitude=51\.5&longitude=-0\.1/);
        assert.doesNotMatch(net.calls[0].url, /London/);
        assert.deepEqual(model.weatherReading(), {text: '12° Partly cloudy', detail: 'High 15° · Low 8° · Rain 40%', place: 'London, UK'});
        assert.equal(model.integrationStatus('weather')[0], 'on');
    });
});

test('Weather: with no place set it makes no request and says set up', async () => {
    await withNet({}, [], async ({model, net}) => {
        await model.pollWeather();
        assert.equal(net.calls.length, 0);
        assert.equal(model.weather, null);
        assert.equal(model.integrationStatus('weather')[0], 'set up');
    });
});

test('Weather: an answer without a temperature is an error the Test button shows', async () => {
    await withNet({config: PLACE}, [[/open-meteo/, json({})]], async ({model}) => {
        assert.equal(await model.test('weather'), 'no forecast for this place');
    });
});

test('Weather: a failed poll keeps the last good reading', async () => {
    let answer = json(FORECAST);
    await withNet({config: PLACE}, [[/open-meteo/, (...a) => answer(...a)]], async ({model}) => {
        await model.pollWeather();
        answer = status(500);
        await model.pollWeather();
        assert.ok(model.weather);
        assert.match(model.errors.weather, /answered 500/);
    });
});

test('Weather: switched off, the reading is dropped', async () => {
    await withNet({config: PLACE}, [[/open-meteo/, json(FORECAST)]], async ({model}) => {
        await model.pollWeather();
        model.config.weather.enabled = false;
        await model.pollWeather();
        assert.equal(model.weather, null);
    });
});

test('Weather: hidden in the settings shows as off', () => {
    const ctx = makeModel({settingValues: {hiddenRows: ['weather']}});
    try {
        assert.equal(ctx.model.integrationStatus('weather')[0], 'off');
    } finally {
        dispose(ctx.model);
    }
});

// Ollama

test('Ollama: loaded models show, and Ollama not running (connection refused) is not an error', async () => {
    let answer = json({models: [{name: 'llama3', size: 4e9}]});
    await withNet({}, [[/11434/, (...a) => answer(...a)]], async ({model}) => {
        await model.pollOllama();
        assert.deepEqual(model.ollama, [{name: 'llama3', size: 4e9}]);
        assert.equal(model.integrationStatus('ollama')[0], 'running, 1 loaded');
        answer = () => {
            throw new Error('ECONNREFUSED');
        };
        await model.pollOllama();
        assert.equal(model.ollama, null);
        assert.equal(model.errors.ollama, undefined);
        assert.equal(model.integrationStatus('ollama')[0], 'not running');
    });
});

test('Ollama: an answer that is not JSON, or not Ollama, hides the row', async () => {
    let answer = json('not json at all');
    await withNet({}, [[/11434/, (...a) => answer(...a)]], async ({model}) => {
        await model.pollOllama();
        assert.equal(model.ollama, null);
        answer = json({hello: 'world'});
        await model.pollOllama();
        assert.equal(model.ollama, null);
        answer = status(500);
        await model.pollOllama();
        assert.equal(model.ollama, null);
    });
});

// Providers

const SENTRY = {sentry: {token: 't', organization: 'acme'}};
const ISSUES = [
    {id: '1', title: 'Boom', level: 'error', count: '3', project: {slug: 'web'}, permalink: 'https://sentry.io/1'},
    {id: '2', title: 'Hmm', level: 'warning', count: '1', project: {slug: 'web'}, permalink: 'https://sentry.io/2'},
];

test('Provider: a configured service is polled with its token and its items fill the row', async () => {
    await withNet({config: SENTRY}, [[/sentry\.io\/api/, json(ISSUES)]], async ({model, net}) => {
        await model.pollProvider('sentry');
        assert.equal(net.calls[0].options.headers.Authorization, 'Bearer t');
        assert.match(net.calls[0].url, /organizations\/acme\/issues/);
        model.refresh();
        assert.equal(model.rows.sentry.count, 2);
        assert.equal(model.integrationStatus('sentry')[0], '2 issues');
    });
});

test('Provider: without its required fields it makes no request and says set up', async () => {
    await withNet({}, [], async ({model, net}) => {
        await model.pollProvider('sentry');
        assert.equal(net.calls.length, 0);
        assert.equal(model.integrationStatus('sentry')[0], 'set up');
        model.config.sentry.enabled = false;
        assert.equal(model.integrationStatus('sentry')[0], 'off');
    });
});

test('Provider: a rejected token says so in words and the status line carries it', async () => {
    await withNet({config: SENTRY}, [[/sentry\.io/, status(401)]], async ({model}) => {
        assert.equal(await model.test('sentry'), 'Sentry rejected the credentials');
        assert.equal(model.integrationStatus('sentry')[0], 'Sentry rejected the credentials');
    });
});

test('Provider: an error clears after the next good answer', async () => {
    let answer = status(500);
    await withNet({config: SENTRY}, [[/sentry\.io/, (...a) => answer(...a)]], async ({model}) => {
        assert.ok(await model.test('sentry'));
        answer = json(ISSUES);
        assert.equal(await model.test('sentry'), null);
    });
});

test('Provider: junk from the service is an error, not a crash', async () => {
    await withNet({config: SENTRY}, [[/sentry\.io/, json('<html>nope</html>')]], async ({model}) => {
        assert.ok(await model.test('sentry'));
        assert.equal(model.busy.sentry, false);
    });
});

test('Provider: two polls at once run only one request', async () => {
    let release;
    const gate = new Promise(resolve => {
        release = resolve;
    });
    await withNet({config: SENTRY}, [[/sentry\.io/, async () => {
        await gate;
        return {body: ISSUES};
    }]], async ({model, net}) => {
        const first = model.pollProvider('sentry');
        const second = model.pollProvider('sentry');
        release();
        await Promise.all([first, second]);
        assert.equal(net.calls.length, 1);
    });
});

test('Provider: the same error is logged once, not on every poll', async () => {
    const lines = [];
    await withNet({config: SENTRY}, [[/sentry\.io/, status(500)]], async ({model}) => {
        console.error = line => lines.push(line);
        await model.pollProvider('sentry');
        await model.pollProvider('sentry');
        assert.equal(lines.length, 1);
    });
});

test('Provider: a rate limited service is not asked again until its Retry-After passes, and new settings ask at once', async () => {
    let answer = () => ({status: 429, body: 'slow down', headers: {'Retry-After': '120'}});
    await withNet({config: SENTRY}, [[/sentry\.io/, (...a) => answer(...a)]], async ({model, net}) => {
        await model.pollProvider('sentry');
        assert.equal(net.calls.length, 1);
        assert.ok(model.waitUntil.sentry - Date.now() > 110 * 1000);
        await model.pollProvider('sentry');
        assert.equal(net.calls.length, 1, 'skipped while rate limited');
        answer = json(ISSUES);
        model.waitUntil.sentry = Date.now() - 1;
        await model.pollProvider('sentry');
        assert.equal(net.calls.length, 2, 'asks again once the wait is over');
        assert.equal(model.errors.sentry, null);
        model.waitUntil.sentry = Date.now() + 60000;
        model.reloadConfig();
        assert.deepEqual(model.waitUntil, {});
    });
});

test('resume runs every poll again at once, and stop forgets them', () => {
    const {model} = makeModel();
    try {
        let runs = 0;
        model.every(900, () => runs++);
        assert.equal(runs, 1);
        model.resume();
        assert.equal(runs, 2);
        model.stop();
        model.resume();
        assert.equal(runs, 2);
    } finally {
        dispose(model);
    }
});

// GitHub

const PR_DATA = {data: {viewer: {login: 'me', pullRequests: {nodes: [
    {url: 'https://github.com/o/r/pull/1', title: 'Fix', number: 1, isDraft: false, repository: {nameWithOwner: 'o/r'},
        commits: {nodes: [{commit: {statusCheckRollup: {state: 'FAILURE'}}}]}},
]}}, search: {nodes: []}}};

test('GitHub: with no token it asks for one and makes no request', async () => {
    await withNet({}, [], async ({model, net}) => {
        await model.pollGitHub();
        assert.equal(net.calls.length, 0);
        assert.equal(model.integrationStatus('github')[0], 'add a token');
    });
});

test('GitHub: a token fetches pull requests and a failed check is urgent', async () => {
    await withNet({config: {github: {token: 'ghp', actions: false}}}, [[/api\.github\.com\/graphql/, json(PR_DATA)]], async ({model, net}) => {
        await model.pollGitHub();
        assert.equal(net.calls[0].options.headers.Authorization, 'Bearer ghp');
        model.refresh();
        assert.equal(model.rows.prs.count, 1);
        assert.equal(model.rows.prs.kind, 'urgent');
        assert.equal(model.integrationStatus('github')[0], '1 pull request');
    });
});

test('GitHub: a 401 is reported as a rejected token', async () => {
    await withNet({config: {github: {token: 'bad'}}}, [[/graphql/, status(401)]], async ({model}) => {
        assert.equal(await model.test('github'), 'GitHub rejected the token');
        assert.equal(model.integrationStatus('github')[0], 'token rejected');
    });
});

test('GitHub: a network error says cannot connect', async () => {
    await withNet({config: {github: {token: 'x'}}}, [[/graphql/, () => {
        throw new Error('getaddrinfo ENOTFOUND');
    }]], async ({model}) => {
        assert.ok(await model.test('github'));
        assert.equal(model.integrationStatus('github')[0], 'cannot connect');
    });
});

test('GitHub: failed Actions runs add to the list, and an Actions failure never hides the pull requests', async () => {
    await withNet({config: {github: {token: 'x'}}}, [
        [/graphql/, json(PR_DATA)],
        [/api\.github\.com\/user\/repos/, status(500)],
    ], async ({model}) => {
        assert.equal(await model.test('github'), null);
        assert.equal(model.prs.items.length, 1);
    });
});

test('GitHub: errors beside data keep the pull requests and show as an error', async () => {
    const partial = {...PR_DATA, errors: [{message: 'Resource protected by organization SAML enforcement'}]};
    await withNet({config: {github: {token: 'x', actions: false}}}, [[/graphql/, json(partial)]], async ({model}) => {
        assert.match(await model.test('github'), /SAML/);
        assert.equal(model.prs.items.length, 1);
    });
});

test('Provider: an error answer with status 200 is an error, not an empty list', async () => {
    await withNet({config: SENTRY}, [[/sentry\.io/, json({detail: 'Invalid org'})]], async ({model}) => {
        assert.equal(await model.test('sentry'), 'Sentry: Invalid org');
    });
});

test('Provider: settings that cannot work are an error', async () => {
    await withNet({config: {jira: {site: 'acme.atlassian.net', email: 'a@b.c', token: 't'}}}, [], async ({model, net}) => {
        assert.match(await model.test('jira'), /must start with https:/);
        assert.equal(net.calls.length, 0);
    });
});

test('GitHub: turned off, the row is dropped', async () => {
    await withNet({config: {github: {token: 'x', actions: false}}}, [[/graphql/, json(PR_DATA)]], async ({model}) => {
        await model.pollGitHub();
        model.config.github.enabled = false;
        await model.pollGitHub();
        assert.equal(model.prs, null);
        assert.equal(model.integrationStatus('github')[0], 'off');
    });
});

// Jenkins

test('Jenkins: failed builds are urgent and a basic auth header is sent with a user and token', async () => {
    const body = {jobs: [{name: 'app', url: 'https://ci/job/app/', color: 'red', lastBuild: {number: 4, result: 'FAILURE'}}, {name: 'ok', url: 'https://ci/job/ok/', color: 'blue'}]};
    await withNet({config: {jenkins: {url: 'https://ci', user: 'me', token: 'tok'}}}, [[/ci\/api\/json/, json(body)]], async ({model, net}) => {
        await model.pollJenkins();
        assert.equal(net.calls[0].options.headers.Authorization, `Basic ${Buffer.from('me:tok').toString('base64')}`);
        model.refresh();
        assert.equal(model.rows.jenkins.count, 1);
        assert.equal(model.integrationStatus('jenkins')[0], '2 jobs');
    });
});

test('Jenkins: not set up makes no request, and a failure says cannot connect', async () => {
    await withNet({}, [], async ({model, net}) => {
        await model.pollJenkins();
        assert.equal(net.calls.length, 0);
        assert.equal(model.integrationStatus('jenkins')[0], 'set up');
    });
    await withNet({config: {jenkins: {url: 'https://ci'}}}, [[/ci/, status(503)]], async ({model}) => {
        assert.ok(await model.test('jenkins'));
        assert.equal(model.integrationStatus('jenkins')[0], 'cannot connect');
    });
});

// Calendars

const ICS = start => `BEGIN:VCALENDAR\nBEGIN:VEVENT\nUID:1\nSUMMARY:Planning\nDTSTART:${start}\nDTEND:${start}\nEND:VEVENT\nEND:VCALENDAR\n`;

test('Calendar: one bad link does not freeze the others, but the error shows', async () => {
    const stamp = new Date(Date.now() + 3600000).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    await withNet({config: {calendar: {outlook: false, ics: ['https://good/cal.ics', 'webcal://bad/cal.ics', 'ftp://ignored/x', 42]}}}, [
        [/good\/cal\.ics/, () => ({body: ICS(stamp)})],
        [/bad\/cal\.ics/, status(404)],
    ], async ({model, net}) => {
        const error = await model.test('calendar');
        assert.match(error, /answered 404/);
        assert.equal(net.calls.length, 2);
        assert.ok(net.calls.some(c => c.url.startsWith('https://bad/')), 'webcal is fetched as https');
        assert.equal(model.icsEvents.size, 1);
        assert.equal(model.integrationStatus('calendar')[0], 'calendar failed');
    });
});

test('Calendar status line names Outlook and the number of links', () => {
    const ctx = makeModel({config: {calendar: {outlook: true, ics: ['https://a/x.ics', 'https://b/x.ics']}}});
    try {
        assert.equal(ctx.model.integrationStatus('calendar')[0], 'Outlook + 2 links');
        ctx.model.config.calendar = {outlook: false, ics: []};
        assert.equal(ctx.model.integrationStatus('calendar')[0], 'off');
    } finally {
        dispose(ctx.model);
    }
});

// TickTick

test('TickTick: sign in sends the person to TickTick with a fresh state, and a mismatched state is refused', async () => {
    await withNet({config: {ticktick: {clientId: 'cid', clientSecret: 'sec'}}}, [], async ({model, uris}) => {
        model.ticktickSignIn();
        const url = new URL(uris[0]);
        assert.equal(url.searchParams.get('client_id'), 'cid');
        assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:47821/ticktick/callback');
        const state = url.searchParams.get('state');
        assert.ok(state);
        const bad = await model.onTickTick(new URLSearchParams({code: 'c', state: 'other'}));
        assert.equal(bad[0], 400);
        assert.equal((await model.onTickTick(new URLSearchParams({code: 'c'})))[0], 400);
        assert.equal(state, model.ticktickState);
    });
});

test('TickTick: sign in without a client id opens its settings page instead', async () => {
    await withNet({}, [], async ({model, uris, settingsOpened}) => {
        model.ticktickSignIn();
        assert.deepEqual(settingsOpened, ['ticktick']);
        assert.deepEqual(uris, []);
    });
});

test('TickTick: the callback exchanges the code once, saves the token and then the state is spent', async () => {
    await withNet({config: {ticktick: {clientId: 'cid', clientSecret: 'sec'}}}, [
        [/ticktick\.com\/oauth\/token/, json({access_token: 'AT'})],
        [/open\/v1\/project\/.+\/data/, json({tasks: []})],
        [/open\/v1\/project$/, json([])],
    ], async ({model, uris, dir}) => {
        model.ticktickSignIn();
        const state = new URL(uris[0]).searchParams.get('state');
        const ok = await model.onTickTick(new URLSearchParams({code: 'c', state}));
        assert.equal(ok[0], 200);
        assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'ticktick.json'), 'utf8')).access_token, 'AT');
        const again = await model.onTickTick(new URLSearchParams({code: 'c', state}));
        assert.equal(again[0], 400);
        // Windows has no Unix file modes.
        if (process.platform !== 'win32')
            assert.equal(fs.statSync(path.join(dir, 'ticktick.json')).mode & 0o077, 0, 'the token file is private');
    });
});

test('TickTick: a token reply without a token is a failure page', async () => {
    await withNet({config: {ticktick: {clientId: 'cid', clientSecret: 'sec'}}}, [[/oauth\/token/, json({})]], async ({model, uris}) => {
        model.ticktickSignIn();
        const state = new URL(uris[0]).searchParams.get('state');
        const [code, text] = await model.onTickTick(new URLSearchParams({code: 'c', state}));
        assert.equal(code, 500);
        assert.match(text, /no token/);
    });
});

test('TickTick: due tasks from the inbox and open projects fill the Tasks row', async () => {
    const due = new Date(Date.now() - 3600000).toISOString().replace('Z', '+0000');
    await withNet({config: {ticktick: {clientId: 'a', clientSecret: 'b'}}, files: {'ticktick.json': {access_token: 'AT'}}}, [
        [/project\/inbox\/data/, json({tasks: [{id: 't1', title: 'Pay rent', dueDate: due, status: 0, projectId: 'inbox'}]})],
        [/project\/p2\/data/, json({tasks: []})],
        [/open\/v1\/project$/, json([{id: 'p2', name: 'Work'}, {id: 'old', name: 'Old', closed: true}])],
    ], async ({model, net}) => {
        await model.pollTickTick();
        assert.ok(net.calls.every(c => c.options.headers.Authorization === 'Bearer AT'));
        assert.ok(!net.calls.some(c => /old/.test(c.url)));
        model.refresh();
        assert.equal(model.rows.tasks.count, 1);
        assert.equal(model.integrationStatus('ticktick')[0], '1 due');
    });
});

test('TickTick status: set up, then sign in, then sign in again after an error', async () => {
    const ctx = makeModel();
    try {
        assert.equal(ctx.model.integrationStatus('ticktick')[0], 'set up');
        ctx.model.config.ticktick = {clientId: 'a', clientSecret: 'b'};
        assert.equal(ctx.model.integrationStatus('ticktick')[0], 'sign in');
        ctx.model.writeData('ticktick.json', {access_token: 'x'});
        ctx.model.errors.ticktick = 'boom';
        assert.equal(ctx.model.integrationStatus('ticktick')[0], 'sign in again');
    } finally {
        dispose(ctx.model);
    }
});

// Microsoft To Do

test('To Do: sign in without a client id opens settings and says what is missing', async () => {
    await withNet({}, [], async ({model, settingsOpened}) => {
        const result = await model.mstodoSignIn();
        assert.match(result.error, /client\) ID/);
        assert.deepEqual(settingsOpened, ['mstodo']);
    });
});

test('To Do: sign in shows the code, copies it, opens the page, and a refused request returns the reason', async () => {
    await withNet({config: {mstodo: {clientId: 'cid'}}}, [
        [/devicecode/, json({device_code: 'dc', user_code: 'ABCD-1234', verification_uri: 'https://microsoft.com/devicelogin', interval: 5, expires_in: 900})],
    ], async ({model, uris, copied}) => {
        const result = await model.mstodoSignIn();
        assert.deepEqual(result, {userCode: 'ABCD-1234', url: 'https://microsoft.com/devicelogin'});
        assert.deepEqual(uris, ['https://microsoft.com/devicelogin']);
        assert.deepEqual(copied, ['ABCD-1234']);
        clearTimeout(model.mstodoTimer);
    });
    await withNet({config: {mstodo: {clientId: 'cid'}}}, [
        [/devicecode/, () => ({status: 400, body: JSON.stringify({error: 'invalid_request', error_description: 'AADSTS70011: bad scope\r\nTrace ID'})})],
    ], async ({model}) => {
        const result = await model.mstodoSignIn();
        assert.match(result.error, /AADSTS70011/);
        assert.doesNotMatch(result.error, /Trace/);
    });
});

test('To Do: the token is saved and the person told when sign in completes; pending polls wait', async () => {
    const replies = [{error: 'authorization_pending'}, {access_token: 'AT', refresh_token: 'RT', expires_in: 3600}];
    await withNet({config: {mstodo: {clientId: 'cid'}}}, [
        [/devicecode/, json({device_code: 'dc', user_code: 'U', verification_uri: 'https://x.test/login', interval: 2, expires_in: 900})],
        [/oauth2\/v2\.0\/token/, () => {
            const next = replies.shift();
            return next.error ? {status: 400, body: JSON.stringify(next)} : {body: next};
        }],
        [/graph\.microsoft\.com/, json({value: []})],
    ], async ({model, notes, dir}) => {
        const realSet = global.setTimeout;
        const queued = [];
        global.setTimeout = (fn, ms) => {
            const handle = realSet(() => {}, 0);
            queued.push(fn);
            return handle;
        };
        try {
            await model.mstodoSignIn();
            await queued.shift()();
            assert.equal(notes.length, 0);
            await queued.shift()();
        } finally {
            global.setTimeout = realSet;
        }
        assert.deepEqual(notes.map(n => n.title), ['Microsoft To Do connected']);
        const saved = JSON.parse(fs.readFileSync(path.join(dir, 'mstodo.json'), 'utf8'));
        assert.equal(saved.refresh_token, 'RT');
    });
});

test('To Do: a newer sign in cancels the older one', async () => {
    await withNet({config: {mstodo: {clientId: 'cid'}}}, [
        [/devicecode/, json({device_code: 'dc', user_code: 'U', verification_uri: 'https://x.test/login', interval: 2, expires_in: 900})],
        [/token/, json({access_token: 'AT', refresh_token: 'RT', expires_in: 3600})],
    ], async ({model, notes, net}) => {
        const realSet = global.setTimeout;
        const queued = [];
        global.setTimeout = fn => {
            queued.push(fn);
            return realSet(() => {}, 0);
        };
        try {
            await model.mstodoSignIn();
            await model.mstodoSignIn();
            const callsBefore = net.calls.length;
            await queued[0]();
            assert.equal(net.calls.length, callsBefore, 'the first sign in does nothing now');
            assert.equal(notes.length, 0);
        } finally {
            global.setTimeout = realSet;
        }
    });
});

test('To Do: a code that expires tells the person to start again', async () => {
    await withNet({config: {mstodo: {clientId: 'cid'}}}, [
        [/devicecode/, json({device_code: 'dc', user_code: 'U', verification_uri: 'https://x.test/login', interval: 2, expires_in: 1})],
    ], async ({model, notes}) => {
        const realSet = global.setTimeout;
        let poll;
        global.setTimeout = fn => {
            poll = fn;
            return realSet(() => {}, 0);
        };
        try {
            await model.mstodoSignIn();
            const realNow = Date.now;
            Date.now = () => realNow() + 5000;
            try {
                await poll();
            } finally {
                Date.now = realNow;
            }
        } finally {
            global.setTimeout = realSet;
        }
        assert.equal(notes[0].title, 'Microsoft To Do sign in expired');
    });
});

test('To Do: tasks due today and overdue fill the row, and an expired access token is refreshed first', async t => {
    atMidday(t);
    const due = new Date(Date.now() - 3600000).toISOString();
    await withNet({
        config: {mstodo: {clientId: 'cid'}},
        files: {'mstodo.json': {refresh_token: 'RT', access_token: 'old', expires: Date.now() - 1000}},
    }, [
        [/oauth2\/v2\.0\/token/, json({access_token: 'NEW', refresh_token: 'RT2', expires_in: 3600})],
        [/me\/todo\/lists\?/, json({value: [{id: 'L1', displayName: 'Tasks'}]})],
        [/lists\/L1\/tasks/, json({value: [{id: 'T1', title: 'Call', status: 'notStarted', dueDateTime: {dateTime: due.replace('Z', ''), timeZone: 'UTC'}}]})],
    ], async ({model, net, dir}) => {
        await model.pollMsTodo();
        const graph = net.calls.filter(c => /graph/.test(c.url));
        assert.ok(graph.every(c => c.options.headers.Authorization === 'Bearer NEW'));
        assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'mstodo.json'), 'utf8')).refresh_token, 'RT2');
        assert.equal(model.localData.mstodo.items.length, 1);
    });
});

test('To Do: a refresh token Microsoft refuses says sign in again', async () => {
    await withNet({
        config: {mstodo: {clientId: 'cid'}},
        files: {'mstodo.json': {refresh_token: 'RT', access_token: 'old', expires: 0}},
    }, [[/token/, status(400)]], async ({model}) => {
        assert.equal(await model.test('mstodo'), 'sign in again');
    });
});

test('To Do: one list that fails to load does not hide the other lists', async t => {
    atMidday(t);
    const due = new Date(Date.now() - 3600000).toISOString().replace('Z', '');
    await withNet({
        config: {mstodo: {clientId: 'cid'}},
        files: {'mstodo.json': {refresh_token: 'RT', access_token: 'good', expires: Date.now() + 3600000}},
    }, [
        [/me\/todo\/lists\?/, json({value: [{id: 'A', displayName: 'A'}, {id: 'B', displayName: 'B'}]})],
        [/lists\/A\/tasks/, status(500)],
        [/lists\/B\/tasks/, json({value: [{id: 'T', title: 'Two', status: 'notStarted', dueDateTime: {dateTime: due, timeZone: 'UTC'}}]})],
    ], async ({model}) => {
        assert.equal(await model.test('mstodo'), null);
        assert.equal(model.localData.mstodo.items.length, 1);
    });
});

test('To Do status line: set up, sign in, then the count', () => {
    const ctx = makeModel();
    try {
        assert.equal(ctx.model.integrationStatus('mstodo')[0], 'set up');
        ctx.model.config.mstodo = {clientId: 'x'};
        assert.equal(ctx.model.integrationStatus('mstodo')[0], 'sign in');
        ctx.model.writeData('mstodo.json', {refresh_token: 'r'});
        assert.equal(ctx.model.integrationStatus('mstodo')[0], 'checking…');
    } finally {
        dispose(ctx.model);
    }
});

// Config

test('the settings file is read, and sections of the wrong type are ignored', () => {
    const ctx = makeModel({config: {github: 'oops', jenkins: {url: 'https://ci'}}});
    try {
        assert.equal(ctx.model.config.github.enabled, true);
        assert.equal(ctx.model.config.jenkins.url, 'https://ci');
        assert.equal(ctx.model.errors.config, null);
    } finally {
        dispose(ctx.model);
    }
});

test('a broken settings file is reported and defaults are used', () => {
    const ctx = makeModel({config: '{not json'});
    try {
        assert.match(ctx.model.errors.config, /^settings file:/);
        assert.equal(ctx.model.config.github.enabled, true);
    } finally {
        dispose(ctx.model);
    }
});

test('changing the settings file reloads it and polls everything again', async () => {
    await withNet({config: {github: {token: 'x', actions: false}}}, [[/graphql/, json(PR_DATA)]], async ({model, dir, net}) => {
        fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({github: {token: 'y', actions: false}}));
        model.reloadConfig();
        await new Promise(resolve => setTimeout(resolve, 50));
        assert.equal(model.config.github.token, 'y');
        assert.ok(net.calls.some(c => /graphql/.test(c.url)));
    });
});

// Test button

test('the Test button waits for a poll already running, then polls and returns its error', async () => {
    await withNet({config: SENTRY}, [[/sentry\.io/, json(ISSUES)]], async ({model}) => {
        model.busy.sentry = true;
        setTimeout(() => {
            model.busy.sentry = false;
        }, 50);
        assert.equal(await model.test('sentry'), null);
    });
});

// Updates

const RELEASE = {tag_name: 'v0.6.0', assets: [{name: 'Noti.dmg', url: 'https://api/asset/1', browser_download_url: 'https://dl/Noti.dmg'}]};

test('update check: a newer release is announced once, and the same version is not announced again', async () => {
    await withNet({}, [[/releases\/latest/, json(RELEASE)]], async ({model, notes, settings}) => {
        await model.checkForUpdates();
        assert.equal(model.update.state, 'available');
        assert.equal(model.update.latest, '0.6.0');
        assert.equal(notes.length, 1);
        assert.equal(settings.get('notifiedVersion'), '0.6.0');
        await model.checkForUpdates();
        assert.equal(notes.length, 1);
    });
});

test('update check: the same or an older version is current', async () => {
    await withNet({}, [[/releases\/latest/, json({...RELEASE, tag_name: 'v0.5.21'})]], async ({model, notes}) => {
        await model.checkForUpdates();
        assert.equal(model.update.state, 'current');
        assert.equal(notes.length, 0);
    });
});

test('update check: a public release sends no token, a private one sends it and downloads through the API url', async () => {
    await withNet({}, [[/releases\/latest/, json(RELEASE)]], async ({model, net}) => {
        const release = await model.latestRelease();
        assert.equal(net.calls[0].options.headers.Authorization, undefined);
        assert.equal(release.assets[0].url, 'https://dl/Noti.dmg');
        assert.equal(release.assets[0].auth, false);
    });
    await withNet({config: {github: {token: 'tok'}}}, [[/releases\/latest/, json(RELEASE)]], async ({model, net}) => {
        const release = await model.latestRelease();
        assert.equal(net.calls[0].options.headers.Authorization, 'Bearer tok');
        assert.equal(release.assets[0].url, 'https://api/asset/1');
        assert.equal(release.assets[0].auth, true);
    });
});

test('update check: a server error is an error state, not a crash', async () => {
    await withNet({}, [[/releases\/latest/, status(500)]], async ({model}) => {
        await model.checkForUpdates();
        assert.equal(model.update.state, 'error');
    });
});

test('update check does not start a second check while one runs or while installing', async () => {
    await withNet({}, [], async ({model, net}) => {
        model.update.state = 'installing';
        await model.checkForUpdates();
        model.update.state = 'checking';
        await model.checkForUpdates();
        assert.equal(net.calls.length, 0);
    });
});

test('downloading an asset refuses a file that does not match SHA256SUMS and deletes it', async () => {
    const good = Buffer.from('hello');
    const sums = `${'0'.repeat(64)}  Noti.dmg\n`;
    await withNet({}, [
        [/asset\/dmg/, () => ({body: good.toString()})],
        [/asset\/sums/, () => ({body: sums})],
    ], async ({model, dir}) => {
        const release = {tag: 'v1', assets: [
            {name: 'Noti.dmg', url: 'https://x/asset/dmg', auth: false},
            {name: 'SHA256SUMS', url: 'https://x/asset/sums', auth: false},
        ]};
        await assert.rejects(model.downloadAsset(release, 'Noti.dmg', dir), /does not match the checksum/);
        assert.ok(!fs.existsSync(path.join(dir, 'Noti.dmg')));
    });
});

test('downloading an asset that SHA256SUMS does not list is refused', async () => {
    await withNet({}, [
        [/asset\/dmg/, () => ({body: 'x'})],
        [/asset\/sums/, () => ({body: `${'a'.repeat(64)}  Other.dmg\n`})],
    ], async ({model, dir}) => {
        const release = {tag: 'v1', assets: [
            {name: 'Noti.dmg', url: 'https://x/asset/dmg', auth: false},
            {name: 'SHA256SUMS', url: 'https://x/asset/sums', auth: false},
        ]};
        await assert.rejects(model.downloadAsset(release, 'Noti.dmg', dir), /does not list Noti\.dmg/);
    });
});

test('a failed asset download reports the status', async () => {
    await withNet({}, [[/asset/, status(404)]], async ({model, dir}) => {
        await assert.rejects(model.fetchAsset({tag: 'v1', assets: [{name: 'a', url: 'https://x/asset', auth: false}]}, 'a', dir), /download answered 404/);
    });
});

// Lifecycle

test('start polls once at once, every timer is stopped by stop, and state is saved', async () => {
    const ctx = makeModel({offline: true});
    try {
        ctx.model.onHook('claude', {session_id: 'a', cwd: '/w', hook_event_name: 'Stop'});
        ctx.model.start();
        assert.ok(ctx.model.timers.length >= 4);
        ctx.model.stop();
        assert.deepEqual(ctx.model.timers, []);
        assert.ok(fs.existsSync(path.join(ctx.dir, 'sessions.json')));
    } finally {
        dispose(ctx.model);
    }
});

test('offline mode never touches the network when started', async () => {
    await withNet({offline: true}, [], async ({model, net}) => {
        model.start();
        await new Promise(resolve => setTimeout(resolve, 60));
        assert.equal(net.calls.length, 0);
    });
});

// Regression: the Test button for a name that has no poller threw "is not a function".
test('the Test button for an unknown integration answers with a message instead of throwing', async () => {
    const ctx = makeModel();
    try {
        assert.match(await ctx.model.test('nope'), /nope/);
    } finally {
        dispose(ctx.model);
    }
});
