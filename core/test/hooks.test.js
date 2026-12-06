import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {HOOK_EVENTS, hasHooks, hookCommand, hooksOutdated, opencodePlugin, codexHooksOn, withCodexHooksFeature, withHooks} from '../hooks.js';

test('connecting adds one hook per event and keeps other hooks', () => {
    const own = {hooks: [{type: 'command', command: 'echo mine'}]};
    const before = {model: 'x', hooks: {Stop: [own]}};
    const after = withHooks(before, 'claude', true, 'linux');
    assert.equal(after.model, 'x');
    assert.deepEqual(after.hooks.Stop[0], own);
    assert.equal(after.hooks.Stop.length, 2);
    for (const event of HOOK_EVENTS.claude)
        assert.ok(hasHooks(JSON.stringify(after.hooks[event]), 'claude'), event);
    // Connecting twice does not add a second copy.
    assert.equal(withHooks(after, 'claude', true, 'linux').hooks.Stop.length, 2);
});

test('disconnecting removes only Noti, and an empty hooks key', () => {
    const connected = withHooks({}, 'codex', true, 'darwin');
    assert.deepEqual(withHooks(connected, 'codex', false, 'darwin'), {});
    const mixed = withHooks({hooks: {Stop: [{hooks: [{command: 'echo mine'}]}]}}, 'codex', true, 'darwin');
    assert.deepEqual(withHooks(mixed, 'codex', false, 'darwin'), {hooks: {Stop: [{hooks: [{command: 'echo mine'}]}]}});
    // Hooks added by the Linux noti command are recognised too.
    const linux = {hooks: {Stop: [{hooks: [{command: 'python3 /x/noti-cli.py hook claude'}]}]}};
    assert.deepEqual(withHooks(linux, 'claude', false, 'linux'), {});
});

test('the Windows hook names curl.exe and avoids shell redirects', () => {
    const command = hookCommand('claude', 'win32');
    assert.match(command, /^curl\.exe /);
    assert.doesNotMatch(command, /\/dev\/null|\|\| true/);
    assert.match(command, / \|\| exit 0$/, 'a missing Noti never fails the tool call');
    assert.match(hookCommand('codex', 'darwin'), /\|\| true$/);
});

test('the Codex hooks feature is turned on in config.toml', () => {
    assert.equal(withCodexHooksFeature(''), '[features]\nhooks = true\n');
    assert.equal(withCodexHooksFeature('model = "o3"\n'), 'model = "o3"\n\n[features]\nhooks = true\n');
    const on = '[features]\nhooks = true\n';
    assert.equal(withCodexHooksFeature(on), on);
    assert.equal(withCodexHooksFeature('[features]\nhooks = false\n[other]\na = 1\n'), '[features]\nhooks = true\n[other]\na = 1\n');
    assert.equal(withCodexHooksFeature('[features]\nweb = true\n\n[other]\na = 1\n'),
        '[features]\nweb = true\nhooks = true\n\n[other]\na = 1\n');
});

test('Codex hooks go into an existing features table with a comment or spaces', () => {
    for (const header of ['[features] # on', '[ features ]']) {
        const out = withCodexHooksFeature(`${header}\nfoo = 1\n`);
        assert.equal(out.match(/features/g).length, 1, out);
        assert.match(out, /hooks = true/);
    }
});

test('disconnecting removes only Noti commands from a group that also holds others', () => {
    const connected = withHooks({hooks: {Stop: [{hooks: [{type: 'command', command: 'echo mine'}]}]}}, 'claude', true, 'linux');
    // A group with both, as a hand edit might make.
    connected.hooks.Stop[0].hooks.push(...connected.hooks.Stop[1].hooks);
    connected.hooks.Stop.splice(1, 1);
    const out = withHooks(connected, 'claude', false, 'linux');
    assert.equal(out.hooks.Stop.length, 1);
    assert.deepEqual(out.hooks.Stop[0].hooks.map(h => h.command), ['echo mine']);
});

test('hooks send the herdr pane and terminal, and older hooks are found to be outdated', () => {
    const command = hookCommand('claude', 'darwin');
    assert.match(command, /-H "X-Herdr-Pane: \$HERDR_PANE_ID" -H "X-Herdr-Socket: \$HERDR_SOCKET_PATH" -H "X-Hc-Terminal: \$HC_TERMINAL_ID"/);
    const written = JSON.stringify(withHooks({}, 'claude', true, 'darwin'), null, 2);
    assert.equal(hooksOutdated(written, 'claude', 'darwin'), false);
    const old = JSON.stringify({hooks: {Stop: [{hooks: [{type: 'command', timeout: 5, command:
        "curl -s -m 2 -H 'X-Noti: 1' -H 'Content-Type: application/json' --data-binary @- http://127.0.0.1:47821/hook/claude >/dev/null 2>&1 || true"}]}]}});
    assert.equal(hasHooks(old, 'claude'), true);
    assert.equal(hooksOutdated(old, 'claude', 'darwin'), true);
    // Hooks from 0.5.18 send the herdr pane but not the herdr desktop terminal.
    const pane = JSON.stringify({hooks: {Stop: [{hooks: [{type: 'command', timeout: 5, command:
        `curl -s -m 2 -H 'X-Noti: 1' -H 'Content-Type: application/json' -H "X-Herdr-Pane: $HERDR_PANE_ID" -H "X-Herdr-Socket: $HERDR_SOCKET_PATH" --data-binary @- http://127.0.0.1:47821/hook/claude >/dev/null 2>&1 || true`}]}]}});
    assert.equal(hooksOutdated(pane, 'claude', 'darwin'), true);
    assert.equal(hooksOutdated('', 'claude', 'darwin'), false);
    // Hooks from 0.5.19 send the herdr desktop terminal but not Orca, agent-deck, cmux or Rex.
    const v19 = JSON.stringify({hooks: {Stop: [{hooks: [{type: 'command', timeout: 5, command:
        `curl -s -m 2 -H 'X-Noti: 1' -H "X-Hc-Terminal: $HC_TERMINAL_ID" --data-binary @- http://127.0.0.1:47821/hook/claude >/dev/null 2>&1 || true`}]}]}});
    assert.equal(hooksOutdated(v19, 'claude', 'darwin'), true);
});

test('every platform sends the terminal of each program that runs there, and old Windows hooks are rewritten', () => {
    const vars = ['HERDR_PANE_ID', 'HERDR_SOCKET_PATH', 'HC_TERMINAL_ID', 'ORCA_TERMINAL_HANDLE', 'AGENTDECK_INSTANCE_ID', 'CMUX_SURFACE_ID', 'REX_BLOCK'];
    for (const platform of ['darwin', 'linux', 'win32']) {
        for (const app of ['claude', 'cursor', 'codex']) {
            const command = hookCommand(app, platform);
            for (const name of vars)
                assert.ok(command.includes(`$${name}`), `${platform} ${app} ${name}`);
        }
    }
    // Windows names the variable for Git Bash, cmd and PowerShell, whichever runs the hook.
    const win = hookCommand('claude', 'win32');
    assert.ok(win.includes('-H "X-Hc-Terminal: $HC_TERMINAL_ID|%HC_TERMINAL_ID%|$env:HC_TERMINAL_ID"'));
    assert.ok(win.includes('-H "X-Rex-Block: $REX_BLOCK|%REX_BLOCK%|$env:REX_BLOCK"'));
    assert.equal(hooksOutdated(JSON.stringify(withHooks({}, 'claude', true, 'win32')), 'claude', 'win32'), false);
    const old = JSON.stringify({hooks: {Stop: [{hooks: [{type: 'command', timeout: 5, command:
        'curl.exe -s -m 2 -o NUL -H "X-Noti: 1" -H "Content-Type: application/json" --data-binary @- http://127.0.0.1:47821/hook/claude || exit 0'}]}]}});
    assert.equal(hooksOutdated(old, 'claude', 'win32'), true);
});

test('the opencode plugin sends every terminal header', () => {
    for (const header of ['X-Herdr-Pane', 'X-Hc-Terminal', 'X-Orca-Terminal', 'X-Agentdeck-Instance', 'X-Cmux-Surface', 'X-Rex-Block'])
        assert.ok(opencodePlugin().includes(`'${header}': process.env.`), header);
});

test('Copilot on Windows gets a powershell command that Windows PowerShell 5.1 can parse', () => {
    const entry = withHooks({}, 'copilot', true, 'win32').hooks.sessionStart[0];
    assert.ok(entry.bash.endsWith(' || exit 0'));
    assert.ok(!entry.powershell.includes('||'));
    assert.ok(entry.powershell.endsWith('; exit 0'));
});

test('the Codex hooks feature in the dotted and inline forms', () => {
    const off = 'model = "o3"\nfeatures.hooks = false\nfeatures.web = true\n';
    assert.equal(withCodexHooksFeature(off), 'model = "o3"\nfeatures.hooks = true\nfeatures.web = true\n');
    assert.equal(codexHooksOn(withCodexHooksFeature(off)), true);
    const on = 'features.hooks = true\n';
    assert.equal(withCodexHooksFeature(on), on);
    // Other dotted keys and inline tables are left alone, never given a second [features].
    const other = 'features.web = true\nmodel = "o3"\n';
    assert.equal(withCodexHooksFeature(other), other);
    assert.equal(codexHooksOn(other), false);
    const inline = 'features = { web = true }\n';
    assert.equal(withCodexHooksFeature(inline), inline);
    assert.equal(codexHooksOn(inline), false);
    assert.equal(codexHooksOn('features = { hooks = true }\n'), true);
    assert.equal(codexHooksOn('[features]\nhooks = true\n'), true);
    assert.equal(codexHooksOn(withCodexHooksFeature('')), true);
});

test('Codex hooks go into a quoted or indented features table, never a second one', () => {
    // Regression: ["features"] and an indented [features] were missed, so a second [features] table made config.toml invalid.
    assert.equal(withCodexHooksFeature('["features"]\nmemories = true\n'), '["features"]\nmemories = true\nhooks = true\n');
    assert.equal(withCodexHooksFeature("['features']\nmemories = true\n"), "['features']\nmemories = true\nhooks = true\n");
    assert.equal(withCodexHooksFeature('  [features]\n  memories = true\n'), '  [features]\n  memories = true\nhooks = true\n');
    assert.equal(withCodexHooksFeature('["features"]\nhooks = false\n  [other]\na = 1\n'), '["features"]\nhooks = true\n  [other]\na = 1\n');
    for (const text of ['["features"]\nmemories = true\n', '  [features]\nmemories = true\n']) {
        const once = withCodexHooksFeature(text);
        assert.equal(once.match(/features/g).length, 1, once);
        assert.equal(codexHooksOn(once), true);
        assert.equal(withCodexHooksFeature(once), once, 'connecting twice changes nothing');
    }
    assert.equal(codexHooksOn('["features"]\nhooks = true\n'), true);
    assert.equal(codexHooksOn('  [features]\nhooks = false\n'), false);
});

test('the Windows Cursor hook keeps stdin for curl under a POSIX shell such as Git Bash', {skip: process.platform === 'win32'}, () => {
    // Regression: "curl & echo {}" put curl in the background, where a non-interactive shell gives it empty stdin.
    const command = hookCommand('cursor', 'win32');
    assert.doesNotMatch(command, /[^&]&[^&]/, 'no single & that would background curl');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-hook-'));
    try {
        fs.writeFileSync(path.join(dir, 'curl.exe'), `#!/bin/sh\ncat > "${dir}/body"\n`, {mode: 0o755});
        const out = execFileSync('sh', ['-c', command], {input: '{"event":"stop"}', env: {...process.env, PATH: `${dir}:${process.env.PATH}`}}).toString();
        assert.equal(out.trim(), '{}');
        assert.equal(fs.readFileSync(path.join(dir, 'body'), 'utf8'), '{"event":"stop"}');
        // A failing curl still answers once and does not fail the hook.
        fs.writeFileSync(path.join(dir, 'curl.exe'), '#!/bin/sh\nexit 7\n', {mode: 0o755});
        const failed = execFileSync('sh', ['-c', command], {input: '{}', env: {...process.env, PATH: `${dir}:${process.env.PATH}`}}).toString();
        assert.equal(failed.trim(), '{}');
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});
