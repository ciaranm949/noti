import test from 'node:test';
import assert from 'node:assert/strict';
import {hasBlock, shellPlan, withBlock, withoutBlock} from '../shellsetup.js';

test('the startup file for each shell', () => {
    assert.equal(shellPlan('/bin/zsh', '/h').file, '/h/.zshrc');
    assert.equal(shellPlan('/bin/zsh', '/h', 'linux', {ZDOTDIR: '/z'}).file, '/z/.zshrc');
    assert.equal(shellPlan('/usr/bin/bash', '/h', 'linux').file, '/h/.bashrc');
    assert.equal(shellPlan('/bin/bash', '/h', 'darwin').file, '/h/.bash_profile');
    assert.equal(shellPlan('/usr/bin/fish', '/h').whole, true);
    assert.equal(shellPlan('/bin/tcsh', '/h'), null);
    assert.equal(shellPlan(undefined, '/h'), null);
});

test('PowerShell on Windows', () => {
    assert.equal(shellPlan(undefined, 'C:\\Users\\a', 'win32').file, 'C:\\Users\\a\\Documents\\WindowsPowerShell\\Microsoft.PowerShell_profile.ps1');
    assert.equal(shellPlan(undefined, 'C:\\Users\\a', 'win32', {pwsh: true}).file, 'C:\\Users\\a\\Documents\\PowerShell\\Microsoft.PowerShell_profile.ps1');
    assert.match(withBlock('', 'powershell'), /Get-Command noti .*Invoke-Expression/);
});

test('adding and removing the block leaves the file as it was', () => {
    for (const original of ['', 'export A=1\n', 'export A=1', 'export A=1\n\nalias x=y\n']) {
        const added = withBlock(original, 'zsh');
        assert.ok(hasBlock(added));
        assert.equal(withBlock(added, 'zsh'), added, 'adding twice changes nothing');
        assert.equal(withoutBlock(added), original.endsWith('\n') || original === '' ? original : `${original}\n`);
    }
    assert.equal(withoutBlock('nothing here\n'), 'nothing here\n');
});
