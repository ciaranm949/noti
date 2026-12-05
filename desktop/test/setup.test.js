import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {setShell} from '../lib/setup.js';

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
