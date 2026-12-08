import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {macUpdateScript} from '../lib/update.js';
import {fakeBin, sandbox} from './support.js';

test('the macOS updater replaces the bundle or restores it if the new bundle cannot be moved', {skip: process.platform === 'win32'}, t => {
    const box = sandbox();
    t.after(box.restore);
    fakeBin(box.bin, 'open', 'cat "$1/version"');
    const bundle = path.join(box.root, "Noti's App.app");
    const stale = `${bundle}.old`;
    const folder = path.join(box.root, 'download');
    const fresh = path.join(folder, 'Noti.app');
    const versioned = (dir, version) => {
        fs.mkdirSync(dir, {recursive: true});
        fs.writeFileSync(path.join(dir, 'version'), version);
    };
    const update = () => execFileSync('/bin/sh', ['-c', macUpdateScript, 'noti-update', '2147483647', bundle, fresh, folder], {encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'pipe']});

    versioned(bundle, 'old');
    versioned(stale, 'stale');
    versioned(fresh, 'new');
    assert.equal(update(), 'new');
    assert.deepEqual(fs.readdirSync(stale), ['version']);
    assert.equal(fs.readFileSync(path.join(stale, 'version'), 'utf8'), 'stale');
    assert.equal(fs.existsSync(folder), false);

    fs.mkdirSync(folder);
    assert.equal(update(), 'new');
    assert.deepEqual(fs.readdirSync(box.root).filter(name => name.startsWith(path.basename(bundle))).sort(), [path.basename(bundle), path.basename(stale)].sort());
    assert.equal(fs.existsSync(folder), false);
});
