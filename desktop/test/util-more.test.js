import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';

import {clock, endOfToday, fetchText, pressTarget, rateLimitWait, readJson, run, terminalCommand, which, widgetSize, writePrivate} from '../lib/util.js';
import {fakeBin, sandbox} from './support.js';

const posix = process.platform !== 'win32' ? {} : {skip: 'posix only'};

test('a program in the PATH folders is found', posix, () => {
    const box = sandbox();
    try {
        const file = fakeBin(box.bin, 'mytool', 'exit 0');
        assert.equal(which('mytool'), file);
        assert.equal(which('no-such-tool-here'), null);
    } finally {
        box.restore();
    }
});

test('a program in ~/.local/bin is found when the app was started with a short PATH (Dock, Finder)', posix, () => {
    const box = sandbox();
    try {
        process.env.PATH = '/usr/bin:/bin';
        const file = fakeBin(path.join(box.home, '.local', 'bin'), 'herdr', 'exit 0');
        assert.equal(which('herdr'), file);
    } finally {
        box.restore();
    }
});

test('a file that is not executable, or is a folder, is not a program', posix, () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.bin, 'plain'), 'text', {mode: 0o644});
        fs.mkdirSync(path.join(box.bin, 'folder'), {mode: 0o755});
        assert.equal(which('plain'), null);
        assert.equal(which('folder'), null);
    } finally {
        box.restore();
    }
});

test('the PATH is searched before the fallback folders', posix, () => {
    const box = sandbox();
    try {
        const first = fakeBin(box.bin, 'dup', 'exit 0');
        fakeBin(path.join(box.home, '.local', 'bin'), 'dup', 'exit 1');
        assert.equal(which('dup'), first);
    } finally {
        box.restore();
    }
});

test('run returns the output and passes input and extra environment to the program', posix, async () => {
    const box = sandbox();
    try {
        fakeBin(box.bin, 'echoer', 'read line; echo "got $line $NOTI_TEST"');
        assert.equal(await run(which('echoer'), [], {input: 'hello\n', env: {NOTI_TEST: 'x'}}), 'got hello x\n');
    } finally {
        box.restore();
    }
});

test('run reports the first line the program wrote to stderr when it fails', posix, async () => {
    const box = sandbox();
    try {
        fakeBin(box.bin, 'failing', 'echo "boom happened" >&2; echo more >&2; exit 4');
        await assert.rejects(run(which('failing'), []), {message: 'failing: boom happened'});
    } finally {
        box.restore();
    }
});

test('run says timed out for a program that takes too long, and stops it', posix, async () => {
    const box = sandbox();
    try {
        fakeBin(box.bin, 'slow', 'sleep 5');
        const start = Date.now();
        await assert.rejects(run(which('slow'), [], {timeout: 0.2}), /slow: timed out/);
        assert.ok(Date.now() - start < 3000);
    } finally {
        box.restore();
    }
});

test('run does not fail when the program exits without reading its input', posix, async () => {
    const box = sandbox();
    try {
        fakeBin(box.bin, 'deaf', 'echo ok');
        assert.equal(await run(which('deaf'), [], {input: 'x'.repeat(1024 * 1024)}), 'ok\n');
    } finally {
        box.restore();
    }
});

test('run of a missing program fails instead of hanging', async () => {
    await assert.rejects(run('/no/such/program', []), /program/);
});

test('readJson gives null for a missing or broken file, never throws', () => {
    const box = sandbox();
    try {
        assert.equal(readJson(path.join(box.data, 'none.json')), null);
        fs.writeFileSync(path.join(box.data, 'bad.json'), '{"a":');
        assert.equal(readJson(path.join(box.data, 'bad.json')), null);
    } finally {
        box.restore();
    }
});

test('writePrivate creates missing folders, keeps the file private and leaves no temp file', posix, () => {
    const box = sandbox();
    try {
        const file = path.join(box.data, 'a', 'b', 'x.json');
        writePrivate(file, '{"v":1}');
        writePrivate(file, '{"v":2}');
        assert.deepEqual(readJson(file), {v: 2});
        assert.equal(fs.statSync(file).mode & 0o777, 0o600);
        assert.deepEqual(fs.readdirSync(path.dirname(file)), ['x.json']);
    } finally {
        box.restore();
    }
});

test('fetchText returns the body, sends JSON headers for a body, and names the host not the path on failure', async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', c => (body += c));
        req.on('end', () => {
            seen.push({method: req.method, url: req.url, type: req.headers['content-type'], auth: req.headers.authorization, body});
            if (req.url.startsWith('/bad')) {
                res.writeHead(401).end('{"error":"no"}');
                return;
            }
            res.end('{"ok":true}');
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = `http://127.0.0.1:${server.address().port}`;
    try {
        assert.equal(await fetchText(`${base}/get`, {headers: {Authorization: 'Bearer t'}}), '{"ok":true}');
        assert.equal(seen[0].type, undefined);
        assert.equal(seen[0].auth, 'Bearer t');
        await fetchText(`${base}/post`, {method: 'POST', body: '{"a":1}'});
        assert.equal(seen[1].type, 'application/json');
        assert.equal(seen[1].body, '{"a":1}');
        await assert.rejects(fetchText(`${base}/bad?token=secret`), error => {
            assert.equal(error.message, `${base} answered 401`);
            assert.equal(error.body, '{"error":"no"}');
            assert.ok(!error.message.includes('secret'));
            return true;
        });
    } finally {
        server.close();
    }
});

test('Mac: opening a terminal quotes every word and cannot be broken out of with quotes or line breaks', () => {
    const {file, args} = terminalCommand(['/bin/agent', 'session', "it's \"x\"\nnext\\"], 'darwin');
    assert.equal(file, '/usr/bin/osascript');
    assert.equal(args[0], '-e');
    const script = args[1];
    assert.match(script, /^tell application "Terminal"\nactivate\ndo script ".*"\nend tell$/s);
    const literal = /do script (".*")\nend tell/s.exec(script)[1];
    // The AppleScript string holds one line: no raw line break or unescaped quote inside.
    assert.ok(!literal.slice(1, -1).includes('\n'));
    assert.ok(!/(^|[^\\])(\\\\)*"/.test(literal.slice(1, -1)));
    // Undo the AppleScript escapes, then the shell quoting: the words come back.
    const shell = literal.slice(1, -1).replace(/\\(["\\])/g, '$1');
    assert.equal(shell, `'/bin/agent' 'session' 'it'\\''s "x" next\\'`);
});

test('Linux: the first installed terminal is used, with its own flag for the command', () => {
    const installed = new Set(['konsole', 'x-terminal-emulator']);
    const find = name => (installed.has(name) ? `/usr/bin/${name}` : null);
    assert.deepEqual(terminalCommand(['tmux', 'attach'], 'linux', find), {file: '/usr/bin/konsole', args: ['-e', 'tmux', 'attach']});
    installed.add('gnome-terminal');
    assert.deepEqual(terminalCommand(['tmux', 'attach'], 'linux', find), {file: '/usr/bin/gnome-terminal', args: ['--', 'tmux', 'attach']});
    installed.add('ptyxis');
    assert.equal(terminalCommand(['x'], 'linux', find).file, '/usr/bin/ptyxis');
});

test('no terminal on Linux without one installed, and none on Windows', () => {
    assert.equal(terminalCommand(['x'], 'linux', () => null), null);
    assert.equal(terminalCommand(['x'], 'win32', () => '/x'), null);
});

test('clock shows hours and minutes, and the end of today is the next local midnight', () => {
    assert.match(clock(Date.now()), /^\d{2}:\d{2}$/);
    const end = new Date(endOfToday(new Date(2026, 11, 6, 15, 30)));
    assert.deepEqual([end.getFullYear(), end.getMonth(), end.getDate(), end.getHours(), end.getMinutes()], [2026, 11, 7, 0, 0]);
});

test('a rate limited answer says how long to wait, from Retry-After, then the reset time, else a minute', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    const answer = (status, headers = {}) => new Response('', {status, headers});
    assert.equal(rateLimitWait(answer(500), now), null);
    assert.equal(rateLimitWait(answer(403), now), null, 'a plain refusal is not a rate limit');
    assert.equal(rateLimitWait(answer(429, {'Retry-After': '30'}), now), 30000);
    assert.equal(rateLimitWait(answer(429, {'Retry-After': 'Tue, 08 Dec 2026 12:02:00 GMT'}), now), 120000);
    assert.equal(rateLimitWait(answer(403, {'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': String(now / 1000 + 300)}), now), 300000);
    assert.equal(rateLimitWait(answer(429), now), 60000);
    assert.equal(rateLimitWait(answer(429, {'Retry-After': '999999'}), now), 3600000, 'capped at an hour');
    assert.equal(rateLimitWait(answer(429, {'Retry-After': '0'}), now), 1000);
});

test('the widget size and press from its page are checked before use', () => {
    // Regression: a size that was not a number gave the window NaN bounds.
    assert.deepEqual(widgetSize({width: 300.4, height: 5000}), {width: 300, height: 1200});
    assert.deepEqual(widgetSize({width: 1, height: 40}), {width: 20, height: 40});
    for (const bad of [null, undefined, 'big', {}, {width: '300', height: 40}, {width: NaN, height: 40}, {width: 300, height: Infinity}])
        assert.equal(widgetSize(bad), null, JSON.stringify(bad));
    assert.deepEqual(pressTarget({row: 'teams', item: null}), {row: 'teams', item: null});
    assert.deepEqual(pressTarget({row: 4, item: {x: 1}}), {row: null, item: null});
    assert.deepEqual(pressTarget('teams'), {row: null, item: null});
    assert.deepEqual(pressTarget(null), {row: null, item: null});
});
