// The legacy "noti hook APP [EVENT]" command, kept for hooks written by older
// versions, sends the event name and the terminal the agent runs in.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'cli.js');

test('noti hook sends the event and the terminal ids of every multiplexer', async () => {
    const seen = [];
    const server = http.createServer((req, res) => {
        req.resume();
        req.on('end', () => {
            seen.push({url: req.url, headers: req.headers});
            res.statusCode = 204;
            res.end();
        });
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const env = {
        ...process.env, NOTI_PORT: String(server.address().port), HERDR_PANE_ID: '', HERDR_SOCKET_PATH: '', HC_TERMINAL_ID: 't9',
        ORCA_TERMINAL_HANDLE: 'term_1', AGENTDECK_INSTANCE_ID: 'ad-1', CMUX_SURFACE_ID: 'surf-1', REX_BLOCK: 'blk-1',
    };
    await new Promise(resolve => {
        const child = spawn(process.execPath, [cli, 'hook', 'copilot', 'agentStop'], {env, stdio: ['pipe', 'ignore', 'ignore']});
        child.on('close', resolve);
        child.stdin.end('{"sessionId": "a"}');
    });
    server.close();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, '/hook/copilot/agentStop');
    const h = seen[0].headers;
    assert.deepEqual([h['x-hc-terminal'], h['x-orca-terminal'], h['x-agentdeck-instance'], h['x-cmux-surface'], h['x-rex-block']],
        ['t9', 'term_1', 'ad-1', 'surf-1', 'blk-1']);
});
