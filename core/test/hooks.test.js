import assert from 'node:assert/strict';
import test from 'node:test';

import {HOOK_EVENTS, hasHooks, hookCommand, withCodexHooksFeature, withHooks} from '../hooks.js';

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
    assert.doesNotMatch(command, /\/dev\/null|\|\|/);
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
