import assert from 'node:assert/strict';
import test from 'node:test';

import http from 'node:http';
import net from 'node:net';

import {WebSocket} from 'ws';

import {Server} from '../lib/server.js';

const APPS = ['claude', 'codex', 'gemini', 'cursor', 'copilot', 'opencode', 'amp', 'unknown-app'];
const IDENTITY_HEADERS = {
    'x-herdr-pane': 'p1', 'x-herdr-socket': '/tmp/h.sock', 'x-hc-terminal': 't1',
    'x-orca-terminal': 'o1', 'x-agentdeck-instance': 'a1', 'x-cmux-surface': 'c1', 'x-rex-block': 'r1',
};

function fakeModel() {
    const model = {
        host: {openSettings: page => model.calls.push(['settings', page])},
        calls: [], command: null, hookResult: true, hookThrows: false,
        takeChromeCommand() {
            const c = model.command;
            model.command = null;
            return c;
        },
        onState(data) {
            model.calls.push(['state', data]);
            return {version: '9', ...model.takeChromeCommand()};
        },
        onHook(route, payload, ids, event) {
            model.calls.push(['hook', route, payload, ids, event]);
            if (model.hookThrows)
                throw new Error('boom');
            return model.hookResult && route !== 'unknown-app';
        },
        onJobs(method, input) {
            model.calls.push(['jobs', method, input]);
            return method === 'GET' ? [200, {jobs: []}] : [201, {ok: true, input}];
        },
        async onTickTick(query) {
            model.calls.push(['ticktick', query.get('code')]);
            return [200, query.get('code') ?? '<b>none</b>'];
        },
    };
    return model;
}

async function freePort() {
    const s = net.createServer();
    await new Promise(r => s.listen(0, '127.0.0.1', r));
    const {port} = s.address();
    await new Promise(r => s.close(r));
    return port;
}

async function boot() {
    const model = fakeModel();
    const port = await freePort();
    const server = new Server(model, port);
    await server.start();
    const request = (method, path, {headers = {}, body, host = `127.0.0.1:${port}`, raw} = {}) => new Promise((resolve, reject) => {
        const data = raw ?? (body === undefined ? undefined : JSON.stringify(body));
        const req = http.request({host: '127.0.0.1', port, method, path, headers: {host, ...headers}}, res => {
            const chunks = [];
            res.on('data', c => chunks.push(c));
            res.on('end', () => resolve({status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8')}));
        });
        req.on('error', reject);
        req.end(data);
    });
    const noti = {'x-noti': '1'};
    return {model, port, server, request, noti, close: () => server.stop()};
}

test('the server only answers requests whose Host is this computer', async t => {
    const s = await boot();
    t.after(s.close);
    for (const host of [`127.0.0.1:${s.port}`, `localhost:${s.port}`, `LOCALHOST:${s.port}`]) {
        const r = await s.request('GET', '/jobs', {host, headers: s.noti});
        assert.equal(r.status, 200, host);
    }
    const bad = ['evil.example.com', `evil.example.com:${s.port}`, `127.0.0.1.evil.com:${s.port}`, `localhost.evil.com:${s.port}`,
        '127.0.0.1', 'localhost', `127.0.0.1:${s.port + 1}`, `[::1]:${s.port}`, `0.0.0.0:${s.port}`];
    for (const host of bad) {
        const r = await s.request('GET', '/jobs', {host, headers: s.noti});
        assert.equal(r.status, 403, `Host "${host}" must be refused`);
        const w = await s.request('POST', '/state', {host, headers: s.noti, body: {}});
        assert.equal(w.status, 403, `POST with Host "${host}" must be refused`);
    }
    assert.equal(s.model.calls.filter(c => c[0] === 'state').length, 0);
});

test('a request with no Host header at all is refused', async t => {
    const s = await boot();
    t.after(s.close);
    const text = await new Promise(resolve => {
        const sock = net.connect(s.port, '127.0.0.1', () => sock.write('GET /jobs HTTP/1.0\r\nX-Noti: 1\r\n\r\n'));
        let out = '';
        sock.on('data', d => (out += d));
        sock.on('close', () => resolve(out));
    });
    assert.match(text, /^HTTP\/1\.\d 403/);
});

test('writes without X-Noti: 1 are refused, so a web page cannot write to Noti', async t => {
    const s = await boot();
    t.after(s.close);
    for (const path of ['/state', '/hook/claude', '/hook/claude/Stop', '/jobs', '/settings']) {
        for (const headers of [{}, {'x-noti': '0'}, {'x-noti': 'true'}, {'x-noti': ''}, {'x-noti': '1 '.repeat(2)}]) {
            const r = await s.request('POST', path, {headers, body: {}});
            assert.equal(r.status, 403, `${path} ${JSON.stringify(headers)}`);
        }
    }
    const get = await s.request('GET', '/jobs');
    assert.equal(get.status, 403, 'even reading jobs needs the header');
    assert.deepEqual(s.model.calls, []);
});

test('a state report returns the model answer and can carry a command for Chrome', async t => {
    const s = await boot();
    t.after(s.close);
    const r = await s.request('POST', '/state', {headers: s.noti, body: {tabs: [1]}});
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /application\/json/);
    assert.deepEqual(JSON.parse(r.text), {version: '9'});
    assert.deepEqual(s.model.calls[0], ['state', {tabs: [1]}]);
    s.model.command = {focus: 5};
    const r2 = await s.request('POST', '/state', {headers: s.noti, body: {}});
    assert.deepEqual(JSON.parse(r2.text), {version: '9', focus: 5});
});

test('/state refuses other methods, malformed JSON and oversized bodies', async t => {
    const s = await boot();
    t.after(s.close);
    assert.equal((await s.request('GET', '/state', {headers: s.noti})).status, 403);
    assert.equal((await s.request('PUT', '/state', {headers: s.noti, body: {}})).status, 403);
    assert.equal((await s.request('POST', '/state', {headers: s.noti, raw: '{not json'})).status, 400);
    const big = JSON.stringify({pad: 'x'.repeat(1024 * 1024 + 10)});
    const r = await s.request('POST', '/state', {headers: s.noti, raw: big}).catch(e => ({status: e.code}));
    assert.ok([400, 'ECONNRESET', 'EPIPE'].includes(r.status), `oversized body rejected, got ${r.status}`);
    const justUnder = JSON.stringify({pad: 'x'.repeat(1024 * 1024 - 100)});
    assert.equal((await s.request('POST', '/state', {headers: s.noti, raw: justUnder})).status, 200);
    assert.deepEqual(s.model.calls.map(c => c[0]), ['state'], 'only the valid body reached the model');
});

test('an empty /state body reaches the model as null instead of crashing', async t => {
    const s = await boot();
    t.after(s.close);
    const r = await s.request('POST', '/state', {headers: s.noti});
    assert.equal(r.status, 200);
    assert.equal(s.model.calls[0][1], null);
});

test('hook routes pass the app, payload and every identity header for every agent app', async t => {
    const s = await boot();
    t.after(s.close);
    for (const app of APPS.filter(a => a !== 'unknown-app')) {
        s.model.calls.length = 0;
        const r = await s.request('POST', `/hook/${app}`, {headers: {...s.noti, ...IDENTITY_HEADERS}, body: {hook_event_name: 'Stop'}});
        assert.equal(r.status, 204, app);
        assert.equal(r.text, '');
        const [, route, payload, ids, event] = s.model.calls[0];
        assert.equal(route, app);
        assert.deepEqual(payload, {hook_event_name: 'Stop'});
        assert.equal(event, '');
        assert.deepEqual(ids, {
            pane: 'p1', socket: '/tmp/h.sock', terminal: 't1',
            mux: {orca: 'o1', 'agent-deck': 'a1', cmux: 'c1', rex: 'r1'},
        });
    }
});

test('each multiplexer identity header is passed on its own', async t => {
    const s = await boot();
    t.after(s.close);
    for (const [header, key] of [['x-orca-terminal', 'orca'], ['x-agentdeck-instance', 'agent-deck'], ['x-cmux-surface', 'cmux'], ['x-rex-block', 'rex']]) {
        s.model.calls.length = 0;
        await s.request('POST', '/hook/claude', {headers: {...s.noti, [header]: 'id-7'}, body: {}});
        const mux = s.model.calls[0][3].mux;
        assert.equal(mux[key], 'id-7');
        for (const other of Object.keys(mux).filter(k => k !== key))
            assert.equal(mux[other], undefined, `${other} stays unset`);
    }
});

test('a hook with no identity headers passes undefined ids', async t => {
    const s = await boot();
    t.after(s.close);
    await s.request('POST', '/hook/codex', {headers: s.noti, body: {}});
    const ids = s.model.calls[0][3];
    assert.equal(ids.pane, undefined);
    assert.equal(ids.socket, undefined);
    assert.equal(ids.terminal, undefined);
});

test('the third path part names the event for agents whose payload does not', async t => {
    const s = await boot();
    t.after(s.close);
    const r = await s.request('POST', '/hook/gemini/AfterAgent', {headers: s.noti, body: {a: 1}});
    assert.equal(r.status, 204);
    assert.equal(s.model.calls[0][1], 'gemini');
    assert.equal(s.model.calls[0][4], 'AfterAgent');
});

test('a hook with an empty body is treated as an empty payload', async t => {
    const s = await boot();
    t.after(s.close);
    const r = await s.request('POST', '/hook/claude', {headers: s.noti});
    assert.equal(r.status, 204);
    assert.deepEqual(s.model.calls[0][2], {});
});

test('hooks answer 404 for an app the model does not know and 400 for bad input', async t => {
    const s = await boot();
    t.after(s.close);
    assert.equal((await s.request('POST', '/hook/unknown-app', {headers: s.noti, body: {}})).status, 404);
    assert.equal((await s.request('POST', '/hook/claude', {headers: s.noti, raw: 'nope'})).status, 400);
    s.model.hookThrows = true;
    assert.equal((await s.request('POST', '/hook/claude', {headers: s.noti, body: {}})).status, 400, 'a model failure does not crash the server');
    s.model.hookThrows = false;
    assert.equal((await s.request('POST', '/hook/claude', {headers: s.noti, body: {}})).status, 204, 'and the server keeps working');
    assert.equal((await s.request('GET', '/hook/claude', {headers: s.noti})).status, 403);
});

test('jobs: GET lists and POST creates, both through the model', async t => {
    const s = await boot();
    t.after(s.close);
    const list = await s.request('GET', '/jobs', {headers: s.noti});
    assert.equal(list.status, 200);
    assert.deepEqual(JSON.parse(list.text), {jobs: []});
    const post = await s.request('POST', '/jobs', {headers: s.noti, body: {name: 'build', state: 'running'}});
    assert.equal(post.status, 201);
    assert.deepEqual(JSON.parse(post.text).input, {name: 'build', state: 'running'});
    const bad = await s.request('POST', '/jobs', {headers: s.noti, raw: '{'});
    assert.equal(bad.status, 400);
    assert.deepEqual(JSON.parse(bad.text), {error: 'expected JSON'});
    assert.equal((await s.request('DELETE', '/jobs', {headers: s.noti})).status, 403);
    assert.equal((await s.request('PUT', '/jobs', {headers: s.noti, body: {}})).status, 403);
});

test('the TickTick callback shows the model message as HTML with markup escaped', async t => {
    const s = await boot();
    t.after(s.close);
    const r = await s.request('GET', '/ticktick/callback?code=abc');
    assert.equal(r.status, 200);
    assert.match(r.headers['content-type'], /text\/html/);
    assert.match(r.text, /<p[^>]*>abc<\/p>/);
    const xss = await s.request('GET', '/ticktick/callback?code=' + encodeURIComponent('<script>alert("x")</script>'));
    assert.ok(!xss.text.includes('<script>'));
    assert.match(xss.text, /&#60;script&#62;/);
    const none = await s.request('GET', '/ticktick/callback');
    assert.match(none.text, /&#60;b&#62;none/);
    assert.equal((await s.request('POST', '/ticktick/callback', {headers: s.noti, body: {}})).status, 404);
    assert.equal((await s.request('GET', '/ticktick/other')).status, 404);
    assert.equal((await s.request('GET', '/ticktick')).status, 404);
});

test('the TickTick callback still checks Host (DNS rebinding)', async t => {
    const s = await boot();
    t.after(s.close);
    const r = await s.request('GET', '/ticktick/callback?code=1', {host: `evil.com:${s.port}`});
    assert.equal(r.status, 403);
    assert.equal(s.model.calls.length, 0);
});

test('unknown paths answer 404 and never reach the model', async t => {
    const s = await boot();
    t.after(s.close);
    for (const path of ['/', '/nothing', '/events/x', '/hooks/claude', '/%zz']) {
        const r = await s.request('GET', path, {headers: s.noti});
        assert.ok([404, 400].includes(r.status), `${path} -> ${r.status}`);
    }
    assert.equal(s.model.calls.length, 0);
});

test('no CORS approval is ever given: no CORS headers, and OPTIONS cannot write', async t => {
    const s = await boot();
    t.after(s.close);
    const pre = await s.request('OPTIONS', '/state', {headers: {origin: 'https://evil.com', 'access-control-request-method': 'POST', 'access-control-request-headers': 'x-noti'}});
    assert.equal(pre.status, 403, 'the preflight is refused');
    for (const [method, path] of [['OPTIONS', '/jobs'], ['GET', '/jobs'], ['POST', '/state'], ['GET', '/ticktick/callback']]) {
        const r = await s.request(method, path, {headers: {origin: 'https://evil.com', ...s.noti}, body: method === 'POST' ? {} : undefined});
        for (const h of Object.keys(r.headers))
            assert.ok(!h.startsWith('access-control-'), `${method} ${path} leaked ${h}`);
    }
    assert.equal(s.model.calls.filter(c => c[0] === 'jobs' && c[1] === 'OPTIONS').length, 0);
});

// WebSocket

function wsOpen(port, {origin, host, path = '/events'} = {}) {
    return new Promise(resolve => {
        const headers = {};
        if (host !== undefined)
            headers.Host = host;
        const ws = new WebSocket(`ws://127.0.0.1:${port}${path}`, {origin, headers});
        ws.on('open', () => resolve({ws, ok: true}));
        ws.on('unexpected-response', (_r, res) => {
            res.resume();
            resolve({ok: false, status: res.statusCode});
        });
        ws.on('error', () => resolve({ok: false}));
    });
}

test('WebSocket: only browser extension origins on /events with a local Host get in', async t => {
    const s = await boot();
    t.after(s.close);
    for (const origin of ['chrome-extension://abcdef', 'moz-extension://9cc05d4d-a772-4eab-808e-484cd9aff674']) {
        const good = await wsOpen(s.port, {origin});
        assert.ok(good.ok, origin);
        good.ws.close();
    }
    for (const origin of ['https://evil.com', 'http://localhost:' + s.port, 'moz-extension://x', 'chrome-extension.evil.com', undefined]) {
        const r = await wsOpen(s.port, {origin});
        assert.equal(r.ok, false, `origin ${origin}`);
        assert.equal(r.status, 403);
    }
    const badHost = await wsOpen(s.port, {origin: 'chrome-extension://abc', host: `evil.com:${s.port}`});
    assert.equal(badHost.ok, false);
    assert.equal(badHost.status, 403);
    for (const path of ['/', '/state', '/events2', '/x/events']) {
        const r = await wsOpen(s.port, {origin: 'chrome-extension://abc', path});
        assert.equal(r.ok, false, path);
        assert.equal(r.status, 403);
    }
});

test('WebSocket: a query string on /events is fine', async t => {
    const s = await boot();
    t.after(s.close);
    const r = await wsOpen(s.port, {origin: 'chrome-extension://abc', path: '/events?x=1'});
    assert.ok(r.ok);
    r.ws.close();
});

test('WebSocket: a waiting Chrome command is sent on connect, and broadcast reaches all clients', async t => {
    const s = await boot();
    t.after(s.close);
    s.model.command = {open: 'tab-1'};
    const first = await new Promise(resolve => {
        const ws = new WebSocket(`ws://127.0.0.1:${s.port}/events`, {origin: 'chrome-extension://abc'});
        ws.on('message', m => resolve({ws, text: m.toString()}));
    });
    assert.deepEqual(JSON.parse(first.text), {open: 'tab-1'});
    const second = await wsOpen(s.port, {origin: 'chrome-extension://abc'});
    const got = [];
    first.ws.on('message', m => got.push(m.toString()));
    second.ws.on('message', m => got.push(m.toString()));
    assert.equal(s.server.broadcast('hello'), true);
    await new Promise(r => setTimeout(r, 100));
    assert.deepEqual(got, ['hello', 'hello']);
    first.ws.close();
    second.ws.close();
    await new Promise(r => setTimeout(r, 100));
    assert.equal(s.server.sockets.size, 0, 'closed clients are forgotten');
    assert.equal(s.server.broadcast('nobody'), false);
});

test('WebSocket: a message over 64 KB closes the connection', async t => {
    const s = await boot();
    t.after(s.close);
    const {ws} = await wsOpen(s.port, {origin: 'chrome-extension://abc'});
    const closed = new Promise(resolve => ws.on('close', code => resolve(code)));
    ws.send('x'.repeat(70 * 1024));
    assert.equal(await closed, 1009);
});

test('stop closes connected clients and the port', async () => {
    const s = await boot();
    const {ws} = await wsOpen(s.port, {origin: 'chrome-extension://abc'});
    const closed = new Promise(resolve => ws.on('close', code => resolve(code)));
    s.server.stop();
    assert.equal(await closed, 1001);
    await new Promise(r => setTimeout(r, 50));
    await assert.rejects(s.request('GET', '/jobs', {headers: s.noti}));
});

test('start rejects when the port is already taken', async t => {
    const s = await boot();
    t.after(s.close);
    const second = new Server(fakeModel(), s.port);
    await assert.rejects(second.start(), /EADDRINUSE/);
    clearInterval(second.keepalive);
});

test('the server listens on 127.0.0.1 only', async t => {
    const s = await boot();
    t.after(s.close);
    assert.equal(s.server.http.address().address, '127.0.0.1');
});

test('POST /settings opens Settings on a page, and ignores a page name that is not one', async t => {
    const s = await boot();
    t.after(s.close);
    assert.equal((await s.request('POST', '/settings', {headers: s.noti, body: {page: 'calendar'}})).status, 204);
    assert.equal((await s.request('POST', '/settings', {headers: s.noti, body: {page: '../x'}})).status, 204);
    assert.equal((await s.request('POST', '/settings', {headers: s.noti, body: {}})).status, 204);
    assert.deepEqual(s.model.calls, [['settings', 'calendar'], ['settings', null], ['settings', null]]);
});
