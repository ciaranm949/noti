import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {copyAppImageCli, setShell} from '../lib/setup.js';
import {sandbox} from './support.js';

test('the AppImage CLI runs outside the mount with the shipped modules', t => {
    const box = sandbox();
    t.after(box.restore);
    const destination = path.join(box.data, 'cli');
    const oldShell = path.join(destination, 'shared', 'shell');
    fs.mkdirSync(oldShell, {recursive: true});
    copyAppImageCli(path.join(import.meta.dirname, '..'), destination);
    assert.equal(fs.existsSync(oldShell), false);
    const status = execFileSync(process.execPath, [path.join(destination, 'cli.js'), 'setup', 'status'], {encoding: 'utf8'});
    assert.deepEqual(JSON.parse(status).claude, {installed: false, connected: false});
});

test('a PowerShell profile that held only the hook is removed, with no backup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-setup-'));
    const plan = {shell: 'powershell', file: path.join(dir, 'Microsoft.PowerShell_profile.ps1'), whole: false};
    setShell(true, plan);
    assert.ok(fs.existsSync(plan.file));
    setShell(false, plan);
    assert.deepEqual(fs.readdirSync(dir), []);
    fs.rmSync(dir, {recursive: true});
});

test('a profile with other lines keeps them and a backup', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-setup-'));
    const plan = {shell: 'powershell', file: path.join(dir, 'Microsoft.PowerShell_profile.ps1'), whole: false};
    fs.writeFileSync(plan.file, 'Set-Alias ll Get-ChildItem\n');
    setShell(true, plan);
    setShell(false, plan);
    assert.equal(fs.readFileSync(plan.file, 'utf8'), 'Set-Alias ll Get-ChildItem\n');
    assert.ok(fs.existsSync(`${plan.file}.noti-backup`));
    fs.rmSync(dir, {recursive: true});
});
