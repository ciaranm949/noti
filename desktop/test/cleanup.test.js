import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {setHooks} from '../cli.js';
import {removeIntegrations} from '../lib/cleanup.js';
import {setShell} from '../lib/setup.js';
import {hasHooks} from '../shared/core/hooks.js';
import {hasBlock} from '../shared/core/shellsetup.js';

function fakeHome() {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-cleanup-'));
    fs.mkdirSync(path.join(home, '.claude'));
    fs.mkdirSync(path.join(home, '.codex'));
    return home;
}

test('removes the hooks and the shell block from a fake home', () => {
    const home = fakeHome();
    setHooks('claude', true, {home, platform: 'linux'});
    setHooks('codex', true, {home, platform: 'linux'});
    const zshrc = path.join(home, '.zshrc');
    fs.writeFileSync(zshrc, 'alias ll="ls -l"\n');
    setShell(true, {shell: 'zsh', file: zshrc, whole: false});
    assert.ok(hasBlock(fs.readFileSync(zshrc, 'utf8')));

    const {removed, problems} = removeIntegrations({home, env: {}, platform: 'linux'});
    assert.deepEqual(problems, []);
    assert.equal(removed.length, 3);
    assert.ok(!hasHooks(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'), 'claude'));
    assert.ok(!hasHooks(fs.readFileSync(path.join(home, '.codex', 'hooks.json'), 'utf8'), 'codex'));
    assert.equal(fs.readFileSync(zshrc, 'utf8'), 'alias ll="ls -l"\n');
    fs.rmSync(home, {recursive: true});
});

test('does nothing, and does not fail, in a home without Noti', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-cleanup-'));
    const {removed, problems} = removeIntegrations({home, env: {}, platform: 'linux'});
    assert.deepEqual([removed, problems], [[], []]);
    assert.deepEqual(fs.readdirSync(home), []);
    fs.rmSync(home, {recursive: true});
});

test('leaves hooks that belong to other tools', () => {
    const home = fakeHome();
    const file = path.join(home, '.claude', 'settings.json');
    fs.writeFileSync(file, JSON.stringify({theme: 'dark'}));
    const {removed} = removeIntegrations({home, env: {}, platform: 'linux'});
    assert.deepEqual(removed, []);
    assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {theme: 'dark'});
    fs.rmSync(home, {recursive: true});
});
