import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {hookFile, setHooks} from '../cli.js';
import {removeIntegrations} from '../lib/cleanup.js';
import {findRollout, readCodexMeta} from '../lib/codexmeta.js';
import {HOOK_APPS, HOOK_APP_KEYS, hasHooks} from '../shared/core/hooks.js';
import {codexAppFromMeta} from '../shared/core/sessions.js';

function fakeHome() {
    return fs.mkdtempSync(path.join(os.tmpdir(), 'noti-agents-'));
}

test('connecting each agent writes its hooks, and disconnecting removes them', () => {
    const home = fakeHome();
    for (const app of HOOK_APP_KEYS) {
        fs.mkdirSync(path.join(home, ...HOOK_APPS[app].dir), {recursive: true});
        const file = setHooks(app, true, {home, platform: 'linux'});
        assert.equal(file, hookFile(app, home));
        assert.ok(hasHooks(fs.readFileSync(file, 'utf8'), app), app);
        setHooks(app, false, {home, platform: 'linux'});
        if (HOOK_APPS[app].own)
            assert.ok(!fs.existsSync(file), app);
        else
            assert.ok(!hasHooks(fs.readFileSync(file, 'utf8'), app), app);
    }
    fs.rmSync(home, {recursive: true});
});

test('an agent that is not installed cannot be connected', () => {
    const home = fakeHome();
    assert.throws(() => setHooks('gemini', true, {home}), /Gemini CLI/);
    fs.rmSync(home, {recursive: true});
});

test('removing Noti takes out every agent\'s hooks', () => {
    const home = fakeHome();
    for (const app of HOOK_APP_KEYS) {
        fs.mkdirSync(path.join(home, ...HOOK_APPS[app].dir), {recursive: true});
        setHooks(app, true, {home, platform: 'linux'});
    }
    const {removed, problems} = removeIntegrations({home, env: {}, platform: 'linux'});
    assert.deepEqual(problems, []);
    assert.equal(removed.length, HOOK_APP_KEYS.length);
    for (const app of HOOK_APP_KEYS) {
        const file = hookFile(app, home);
        assert.ok(!fs.existsSync(file) || !hasHooks(fs.readFileSync(file, 'utf8'), app), app);
    }
    fs.rmSync(home, {recursive: true});
});

// A fake Codex home with rollout files, as Codex writes them.
function rollout(home, day, id, originator, source = 'vscode') {
    const dir = path.join(home, '.codex', 'sessions', ...day);
    fs.mkdirSync(dir, {recursive: true});
    const file = path.join(dir, `rollout-${day.join('-')}T10-00-00-${id}.jsonl`);
    // The first line carries long instructions, as the real files do.
    const meta = {type: 'session_meta', payload: {id, originator, source, base_instructions: 'x'.repeat(40000)}};
    fs.writeFileSync(file, `${JSON.stringify(meta)}\n{"type":"event_msg"}\n`);
    return file;
}

test('the rollout file gives the ChatGPT app away, by transcript_path or by session id', () => {
    const home = fakeHome();
    const now = new Date(2026, 9, 12, 12).getTime();
    const appId = '01a13157-91b5-7752-8932-b831cc1da4fb';
    const cliId = '019aaaaa-0000-7000-8000-000000000001';
    const appFile = rollout(home, ['2026', '10', '12'], appId, 'Codex Desktop');
    rollout(home, ['2026', '10', '11'], cliId, 'codex-tui', 'cli');
    // By the path the hook names.
    assert.equal(codexAppFromMeta(readCodexMeta({session_id: appId, transcript_path: appFile}, home, now)), 'chatgpt');
    // By the session id, found in today's or an earlier day's folder.
    assert.equal(codexAppFromMeta(readCodexMeta({session_id: appId}, home, now)), 'chatgpt');
    assert.equal(codexAppFromMeta(readCodexMeta({session_id: cliId}, home, now)), 'codex');
    assert.ok(findRollout(path.join(home, '.codex'), cliId, now).endsWith(`${cliId}.jsonl`));
    // Not written yet, or not a session id: nothing is guessed.
    assert.equal(readCodexMeta({session_id: '019bbbbb-0000-7000-8000-000000000002'}, home, now), null);
    assert.equal(readCodexMeta({session_id: '../etc'}, home, now), null);
    assert.equal(readCodexMeta({}, home, now), null);
    fs.rmSync(home, {recursive: true});
});

test('a transcript_path outside the Codex folder is not read', () => {
    const home = fakeHome();
    const elsewhere = path.join(home, 'rollout-x-abc.jsonl');
    fs.writeFileSync(elsewhere, JSON.stringify({type: 'session_meta', payload: {originator: 'Codex Desktop'}}));
    assert.equal(readCodexMeta({session_id: 'abc', transcript_path: elsewhere}, home), null);
    fs.rmSync(home, {recursive: true});
});
