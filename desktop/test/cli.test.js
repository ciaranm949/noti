// The noti command, run as a real process against a fake Noti server.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';

import {HOOK_APPS, HOOK_APP_KEYS, hasHooks} from '../shared/core/hooks.js';
import {sandbox} from './support.js';

const posixOnly = process.platform === 'win32' ? {skip: 'posix only'} : {};
const CLI = fileURLToPath(new URL('../cli.js', import.meta.url));

// A server that records every request and answers from a table.
async function fakeNoti({jobs = [], reject = null} = {}) {
    const requests = [];
    const server = http.createServer((req, res) => {
        let body = '';
        req.on('data', c => (body += c));
        req.on('end', () => {
            requests.push({method: req.method, url: req.url, headers: req.headers, body: body ? JSON.parse(body) : null});
            if (reject) {
                res.writeHead(reject.status, {'Content-Type': 'application/json'}).end(JSON.stringify({error: reject.error}));
                return;
            }
            res.writeHead(200, {'Content-Type': 'application/json'});
            res.end(req.method === 'GET' ? JSON.stringify(jobs) : '{"ok":true}');
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    return {requests, port: server.address().port, close: () => server.close()};
}

// Runs the command and collects what it printed and its exit code.
function noti(args, {port, home, env = {}, input = ''} = {}) {
    return new Promise(resolve => {
        const child = spawn(process.execPath, [CLI, ...args], {
            env: {PATH: process.env.PATH, HOME: home, USERPROFILE: home, SHELL: '/bin/zsh', NOTI_PORT: String(port ?? 1), ...env},
        });
        let stdout = '';
        let stderr = '';
        child.stdout.on('data', c => (stdout += c));
        child.stderr.on('data', c => (stderr += c));
        child.on('close', code => resolve({code, stdout, stderr}));
        child.stdin.on('error', () => {});
        child.stdin.end(input);
    });
}

async function withNoti(options, body) {
    const box = sandbox();
    const server = await fakeNoti(options);
    try {
        await body({box, server, run: (args, extra = {}) => noti(args, {port: server.port, home: box.home, ...extra})});
    } finally {
        server.close();
        box.restore();
    }
}

test('no command prints the usage and exits 2; help prints it and exits 0', async () => {
    await withNoti({}, async ({run}) => {
        const none = await run([]);
        assert.equal(none.code, 2);
        assert.match(none.stdout, /Usage:\n  noti set ID/);
        for (const word of ['--help', '-h', 'help']) {
            const help = await run([word]);
            assert.equal(help.code, 0, word);
            assert.match(help.stdout, /noti run \[ID\]/);
        }
        assert.match(none.stdout, new RegExp(HOOK_APP_KEYS.join('\\|')), 'every agent is named in the usage');
    });
});

test('an unknown command fails with a message and the usage', async () => {
    await withNoti({}, async ({run}) => {
        const result = await run(['frobnicate']);
        assert.equal(result.code, 2);
        assert.match(result.stderr, /noti: unknown command frobnicate/);
    });
});

test('noti set sends the job with the X-Noti header and every option', async () => {
    await withNoti({}, async ({run, server}) => {
        const result = await run(['set', 'build', '--title', 'Build site', '--status', 'failed', '--detail', 'exit 2', '--url', 'https://ci.example/1', '--ttl', '600']);
        assert.equal(result.code, 0);
        const [request] = server.requests;
        assert.equal(request.method, 'POST');
        assert.equal(request.url, '/jobs');
        assert.equal(request.headers['x-noti'], '1');
        assert.equal(request.headers.host, `127.0.0.1:${server.port}`);
        assert.deepEqual(request.body, {id: 'build', title: 'Build site', status: 'failed', detail: 'exit 2', url: 'https://ci.example/1', ttl: 600});
    });
});

test('noti set defaults to working, leaves out empty fields, and --quiet turns notifications off', async () => {
    await withNoti({}, async ({run, server}) => {
        await run(['set', 'a', '--title', '']);
        await run(['set', 'b', '--quiet']);
        assert.deepEqual(server.requests[0].body, {id: 'a', status: 'working'});
        assert.deepEqual(server.requests[1].body, {id: 'b', status: 'working', notify: false});
    });
});

test('a title can be passed as base64 or through NOTI_TITLE so quotes and operators cannot garble it', async () => {
    await withNoti({}, async ({run, server}) => {
        const title = `Tom & "Jerry" | 100% > done`;
        await run(['set', 'a', '--title-b64', Buffer.from(title).toString('base64')]);
        await run(['set', 'b', '--title', 'NOTI_TITLE_ENV'], {env: {NOTI_TITLE: title}});
        assert.equal(server.requests[0].body.title, title);
        assert.equal(server.requests[1].body.title, title);
    });
});

test('noti set rejects bad input before sending anything', async () => {
    await withNoti({}, async ({run, server}) => {
        for (const [args, message] of [
            [['set'], /set needs one job ID/],
            [['set', 'a', 'b'], /set needs one job ID/],
            [['set', 'a', '--status', 'sleeping'], /status must be one of working, waiting, done, failed, idle/],
            [['set', 'a', '--bogus', 'x'], /unknown option --bogus/],
            [['set', 'a', '--title'], /--title needs a value/],
        ]) {
            const result = await run(args);
            assert.equal(result.code, 2, args.join(' '));
            assert.match(result.stderr, message);
        }
        assert.deepEqual(server.requests, []);
    });
});

test('noti reports that Noti is not running, with exit 1, when nothing listens', async () => {
    const box = sandbox();
    try {
        const probe = http.createServer();
        await new Promise(resolve => probe.listen(0, '127.0.0.1', resolve));
        const {port} = probe.address();
        await new Promise(resolve => probe.close(resolve));
        for (const args of [['set', 'a'], ['clear', 'a'], ['list']]) {
            const result = await noti(args, {port, home: box.home});
            assert.equal(result.code, 1, args.join(' '));
            assert.match(result.stderr, /noti: Noti is not running/);
        }
    } finally {
        box.restore();
    }
});

test('when Noti refuses a job its own message is shown', async () => {
    await withNoti({reject: {status: 400, error: 'bad job id'}}, async ({run}) => {
        const result = await run(['set', 'a']);
        assert.equal(result.code, 1);
        assert.match(result.stderr, /noti: bad job id/);
    });
});

test('noti clear removes a job, and needs exactly one id', async () => {
    await withNoti({}, async ({run, server}) => {
        assert.equal((await run(['clear', 'build'])).code, 0);
        assert.deepEqual(server.requests[0].body, {clear: 'build'});
        assert.equal((await run(['clear'])).code, 2);
        assert.equal((await run(['clear', 'a', 'b'])).code, 2);
    });
});

test('noti list prints one aligned line per job', async () => {
    const jobs = [{id: 'build', status: 'working', title: 'Build site', detail: ''}, {id: 'deploy-production', status: 'failed', title: 'Deploy', detail: 'exit 2'}];
    await withNoti({jobs}, async ({run}) => {
        const result = await run(['list']);
        assert.equal(result.code, 0);
        assert.deepEqual(result.stdout.trimEnd().split('\n'), [
            `${'working'.padEnd(8)} ${'build'.padEnd(24)} Build site`,
            `${'failed'.padEnd(8)} ${'deploy-production'.padEnd(24)} Deploy  (exit 2)`,
        ]);
    });
});

test('noti run reports working, runs the command with its output, then done, and passes the exit code through', posixOnly, async () => {
    await withNoti({}, async ({run, server}) => {
        const result = await run(['run', 'tests', '--title', 'Test suite', '--url', 'https://x.example', '--', '/bin/sh', '-c', 'echo hello; exit 0']);
        assert.equal(result.code, 0);
        assert.match(result.stdout, /hello/);
        assert.deepEqual(server.requests.map(r => r.body.status), ['working', 'done']);
        assert.deepEqual(server.requests[0].body, {id: 'tests', title: 'Test suite', url: 'https://x.example', status: 'working', detail: ''});
        assert.equal(server.requests[1].body.detail, '');
    });
});

test('noti run with no job ID makes one, and the command is its own title', posixOnly, async () => {
    await withNoti({}, async ({run, server}) => {
        const result = await run(['run', '--', '/bin/sh', '-c', 'exit 0']);
        assert.equal(result.code, 0);
        assert.match(server.requests[0].body.id, /^run-\d+-[0-9a-z]+$/);
        assert.equal(server.requests[1].body.id, server.requests[0].body.id);
        assert.equal(server.requests[0].body.title, '/bin/sh -c exit 0');
    });
});

test('noti run of a failing command reports failed with the exit code and exits with it', posixOnly, async () => {
    await withNoti({}, async ({run, server}) => {
        const result = await run(['run', 'tests', '--', '/bin/sh', '-c', 'exit 7']);
        assert.equal(result.code, 7);
        assert.deepEqual(server.requests.map(r => r.body.status), ['working', 'failed']);
        assert.equal(server.requests[1].body.detail, 'exit code 7');
        // Without --title the command line is the title.
        assert.equal(server.requests[0].body.title, '/bin/sh -c exit 7');
    });
});

test('noti run of a command that does not exist reports failed and exits 127', posixOnly, async () => {
    await withNoti({}, async ({run, server}) => {
        const result = await run(['run', 'x', '--', '/no/such/command']);
        assert.equal(result.code, 127);
        assert.match(result.stderr, /noti: spawn \/no\/such\/command ENOENT/);
        assert.equal(server.requests.at(-1).body.status, 'failed');
    });
});

test('noti run still runs the command when Noti is not running', posixOnly, async () => {
    const box = sandbox();
    try {
        const result = await noti(['run', 'x', '--', '/bin/sh', '-c', 'echo still ran'], {port: 1, home: box.home});
        assert.equal(result.code, 0);
        assert.match(result.stdout, /still ran/);
    } finally {
        box.restore();
    }
});

test('noti run needs a command after --, and the job ID is optional', async () => {
    await withNoti({}, async ({run}) => {
        assert.match((await run(['run', 'x'])).stderr, /run needs -- and a command/);
        assert.match((await run(['run', 'a', 'b', '--', 'ls'])).stderr, /may have a job ID/);
    });
});

test('noti connect writes the agent hooks into the agent folder, and disconnect takes them out again', async () => {
    await withNoti({}, async ({run, box}) => {
        for (const app of HOOK_APP_KEYS) {
            fs.mkdirSync(path.join(box.home, ...HOOK_APPS[app].dir), {recursive: true});
            const connect = await run(['connect', app]);
            assert.equal(connect.code, 0, `${app}: ${connect.stderr}`);
            assert.match(connect.stdout, new RegExp(`^Connected ${app} `));
            const file = path.join(box.home, ...HOOK_APPS[app].file);
            assert.ok(hasHooks(fs.readFileSync(file, 'utf8'), app), app);
            const disconnect = await run(['disconnect', app]);
            assert.equal(disconnect.code, 0, `${app}: ${disconnect.stderr}`);
            assert.match(disconnect.stdout, /^Disconnected /);
            assert.ok(!fs.existsSync(file) || !hasHooks(fs.readFileSync(file, 'utf8'), app), app);
        }
    });
});

test('connect for Codex says hooks need approval and that Noti did not enable the feature', async () => {
    await withNoti({}, async ({run, box}) => {
        fs.mkdirSync(path.join(box.home, '.codex'), {recursive: true});
        fs.writeFileSync(path.join(box.home, '.codex', 'config.toml'), '[features]\nhooks = false\n');
        const result = await run(['connect', 'codex']);
        assert.match(result.stdout, /approve the new hooks/);
    });
});

test('connecting an agent that is not installed, or an unknown one, fails with a clear message and writes nothing', async () => {
    await withNoti({}, async ({run, box}) => {
        const missing = await run(['connect', 'claude']);
        assert.equal(missing.code, 2);
        assert.match(missing.stderr, /not found; is .* installed\?/);
        assert.deepEqual(fs.readdirSync(box.home), []);
        const unknown = await run(['connect', 'vim']);
        assert.equal(unknown.code, 2);
        assert.match(unknown.stderr, /connect needs one of/);
        assert.match((await run(['disconnect'])).stderr, /disconnect needs one of/);
    });
});

test('connect keeps the user\'s own hooks and a backup, and a settings file with a byte order mark still works', async () => {
    await withNoti({}, async ({run, box}) => {
        fs.mkdirSync(path.join(box.home, '.claude'), {recursive: true});
        const file = path.join(box.home, ...HOOK_APPS.claude.file);
        const own = '﻿{"theme":"dark","permissions":{"allow":["Bash(ls)"]}}';
        fs.writeFileSync(file, own);
        assert.equal((await run(['connect', 'claude'])).code, 0);
        const after = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(after.theme, 'dark');
        assert.deepEqual(after.permissions, {allow: ['Bash(ls)']});
        assert.equal(fs.readFileSync(`${file}.noti-backup`, 'utf8'), own);
        await run(['disconnect', 'claude']);
        const restored = JSON.parse(fs.readFileSync(file, 'utf8'));
        assert.equal(restored.theme, 'dark');
        assert.ok(!hasHooks(JSON.stringify(restored), 'claude'));
        assert.ok(!fs.existsSync(`${file}.noti-backup`), 'disconnect removes the backup');
    });
});

test('connect refuses a settings file that is not JSON instead of overwriting it', async () => {
    await withNoti({}, async ({run, box}) => {
        fs.mkdirSync(path.join(box.home, '.claude'), {recursive: true});
        const file = path.join(box.home, ...HOOK_APPS.claude.file);
        fs.writeFileSync(file, '{ not json');
        const result = await run(['connect', 'claude']);
        assert.notEqual(result.code, 0);
        assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
    });
});

test('noti setup status lists every agent', posixOnly, async () => {
    await withNoti({}, async ({run, box}) => {
        fs.mkdirSync(path.join(box.home, '.claude'), {recursive: true});
        await run(['connect', 'claude']);
        const status = JSON.parse((await run(['setup', 'status'])).stdout);
        assert.deepEqual(status.claude, {installed: true, connected: true});
        for (const app of HOOK_APP_KEYS.filter(a => a !== 'claude'))
            assert.deepEqual(status[app], {installed: false, connected: false}, app);
        assert.equal(status.shell, undefined);
    });
});

test('noti setup run connects installed agents once and leaves the shell alone; running it again does nothing', posixOnly, async () => {
    await withNoti({}, async ({run, box}) => {
        fs.mkdirSync(path.join(box.home, '.claude'), {recursive: true});
        fs.mkdirSync(path.join(box.home, '.codex'), {recursive: true});
        const first = JSON.parse((await run(['setup', 'run'])).stdout);
        assert.deepEqual(first.sort(), ['connected claude', 'connected codex'].sort());
        assert.equal(fs.existsSync(path.join(box.home, '.zshrc')), false);
        assert.deepEqual(JSON.parse((await run(['setup', 'run'])).stdout), []);
    });
});

test('noti setup no-shell removes the terminal hook an older Noti added; shell is no longer a setup step', posixOnly, async () => {
    await withNoti({}, async ({run, box}) => {
        const file = path.join(box.home, '.zshrc');
        fs.writeFileSync(file, 'export A=1\n\n# >>> noti shell hook >>>\neval "$(noti shell-hook zsh)"\n# <<< noti shell hook <<<\n');
        await run(['setup', 'no-shell']);
        assert.equal(fs.readFileSync(file, 'utf8'), 'export A=1\n');
        const old = await run(['setup', 'shell']);
        assert.equal(old.code, 2);
        assert.match(old.stderr, /setup takes status, run or no-shell/);
    });
});

test('noti shell-hook still runs, so an older Noti\'s line in a shell startup file does no harm, but prints only a comment', async () => {
    await withNoti({}, async ({run}) => {
        for (const shell of ['bash', 'zsh', 'fish', 'powershell']) {
            const result = await run(['shell-hook', shell]);
            assert.equal(result.code, 0, shell);
            assert.match(result.stdout, /^# Noti no longer tracks terminal commands by itself\. Use: noti run -- COMMAND\n$/, shell);
        }
    });
});

test('an older terminal hook\'s report is ignored by noti set, so nothing it sees becomes a job', async () => {
    await withNoti({}, async ({run, server}) => {
        const result = await run(['set', 'shell-1-1', '--title', 'make', '--source', 'shell', '--started', '1']);
        assert.equal(result.code, 0);
        assert.deepEqual(server.requests, []);
    });
});

test('noti uninstall-cleanup removes the hooks and terminal hook, and says what it removed', async () => {
    await withNoti({}, async ({run, box}) => {
        fs.mkdirSync(path.join(box.home, '.claude'), {recursive: true});
        await run(['setup', 'run']);
        const result = await run(['uninstall-cleanup']);
        assert.equal(result.code, 0, result.stderr);
        assert.match(result.stdout, /Removed/);
        const status = JSON.parse((await run(['setup', 'status'])).stdout);
        assert.equal(status.claude.connected, false);
    });
});

test('the old hook command forwards the agent\'s JSON and its terminal identity, and never fails the agent', async () => {
    await withNoti({}, async ({run, server}) => {
        const result = await run(['hook', 'claude', 'Stop'], {
            input: '{"session_id":"s1"}',
            env: {HERDR_PANE_ID: 'p3', HC_TERMINAL_ID: 't9', CMUX_SURFACE_ID: 'sf1', REX_BLOCK: 'b2'},
        });
        assert.equal(result.code, 0);
        const request = server.requests[0];
        assert.equal(request.url, '/hook/claude/Stop');
        assert.deepEqual(request.body, {session_id: 's1'});
        assert.equal(request.headers['x-herdr-pane'], 'p3');
        assert.equal(request.headers['x-hc-terminal'], 't9');
        assert.equal(request.headers['x-cmux-surface'], 'sf1');
        assert.equal(request.headers['x-rex-block'], 'b2');
        assert.equal(request.headers['x-noti'], '1');
    });
    const box = sandbox();
    try {
        const down = await noti(['hook', 'claude'], {port: 1, home: box.home, input: 'garbage'});
        assert.equal(down.code, 0);
    } finally {
        box.restore();
    }
});

test('noti settings asks the running Noti to open Settings, and says so when Noti is not running', async () => {
    await withNoti({}, async ({run, server}) => {
        assert.equal((await run(['settings', 'calendar'])).code, 0);
        assert.equal(server.requests[0].url, '/settings');
        assert.deepEqual(server.requests[0].body, {page: 'calendar'});
        assert.equal((await run(['settings'])).code, 0);
        assert.deepEqual(server.requests[1].body, {page: null});
        const none = await run(['settings'], {port: 1});
        assert.equal(none.code, 1);
        assert.match(none.stderr, /Noti is not running/);
    });
});
