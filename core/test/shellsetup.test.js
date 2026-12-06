import test from 'node:test';
import assert from 'node:assert/strict';
import {BLOCK_END, BLOCK_START, documentsFolder, hasBlock, shellPlan, withBlock, withoutBlock} from '../shellsetup.js';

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

test('the hook lines send the errors of a missing app nowhere', () => {
    assert.match(withBlock('', 'zsh'), /eval "\$\(noti shell-hook zsh 2>\/dev\/null\)"/);
    assert.match(withBlock('', 'bash'), /shell-hook bash 2>\/dev\/null\)"/);
    assert.match(withBlock('', 'fish'), /shell-hook fish 2>\/dev\/null \| source/);
    assert.match(withBlock('', 'powershell'), /shell-hook powershell 2>\$null/);
});

test('a block whose end line was deleted keeps the user lines', () => {
    const broken = `export A=1\n${BLOCK_START}\nexport PATH="$PATH:/x"\nexport B=2\nalias x=y\n`;
    assert.equal(hasBlock(broken), false);
    assert.equal(withoutBlock(broken), broken);
    const added = withBlock(broken, 'zsh');
    assert.equal(added.split(BLOCK_START).length - 1, 1, 'one start line only');
    assert.ok(hasBlock(added));
    const removed = withoutBlock(added);
    assert.match(removed, /export B=2\n/);
    assert.match(removed, /alias x=y\n/);
    assert.doesNotMatch(removed, /noti shell hook/);
    // A stray end line before a start is not a block either.
    assert.equal(withoutBlock(`${BLOCK_END}\nexport B=2\n${BLOCK_START}\n`), `${BLOCK_END}\nexport B=2\n${BLOCK_START}\n`);
});

test('bash on macOS uses the first login file that exists', () => {
    const has = names => ({exists: file => names.map(n => `/h/${n}`).includes(file)});
    assert.equal(shellPlan('/bin/bash', '/h', 'darwin', has([])).file, '/h/.bash_profile');
    assert.equal(shellPlan('/bin/bash', '/h', 'darwin', has(['.profile'])).file, '/h/.profile');
    assert.equal(shellPlan('/bin/bash', '/h', 'darwin', has(['.profile', '.bash_login'])).file, '/h/.bash_login');
    assert.equal(shellPlan('/bin/bash', '/h', 'darwin', has(['.profile', '.bash_profile'])).file, '/h/.bash_profile');
    assert.equal(shellPlan('/bin/bash', '/h', 'linux', has(['.profile'])).file, '/h/.bashrc');
});

test('the PowerShell profile follows a Documents folder moved to OneDrive', () => {
    const home = 'C:\\Users\\a';
    const onedrive = 'C:\\Users\\a\\OneDrive';
    const exists = paths => file => paths.includes(file);
    assert.equal(documentsFolder(home, {}, exists([])), `${home}\\Documents`);
    assert.equal(documentsFolder(home, {OneDrive: onedrive}, exists([])), `${home}\\Documents`);
    assert.equal(documentsFolder(home, {OneDrive: onedrive}, exists([`${onedrive}\\Documents\\WindowsPowerShell`])), `${onedrive}\\Documents`);
    assert.equal(documentsFolder(home, {OneDrive: onedrive}, exists([`${onedrive}\\Documents\\PowerShell`])), `${onedrive}\\Documents`);
    const documents = `${onedrive}\\Documents`;
    assert.equal(shellPlan(undefined, home, 'win32', {documents}).file, `${documents}\\WindowsPowerShell\\Microsoft.PowerShell_profile.ps1`);
    assert.equal(shellPlan(undefined, home, 'win32', {documents, pwsh: true}).file, `${documents}\\PowerShell\\Microsoft.PowerShell_profile.ps1`);
});

test('the PowerShell prompt hook puts back the user NOTI_TITLE, even when noti fails', async () => {
    // Regression: the hook overwrote and then cleared NOTI_TITLE, and a terminating error left the command line in it.
    // PowerShell cannot run here; this guards the source, and a Windows run covers the behaviour.
    const {readFileSync} = await import('node:fs');
    const source = readFileSync(new URL('../../gnome-extension/shell/noti.ps1', import.meta.url), 'utf8');
    const saved = source.indexOf('$notiSavedTitle = $env:NOTI_TITLE');
    const set = source.indexOf('$env:NOTI_TITLE = $notiHistory.CommandLine');
    const finallyAt = source.indexOf('finally {');
    const restore = source.indexOf('$env:NOTI_TITLE = $notiSavedTitle');
    assert.ok(saved > 0 && saved < source.indexOf('try {', saved) && source.indexOf('try {', saved) < set, 'saved before the try');
    assert.ok(finallyAt > set && restore > finallyAt, 'restored in finally');
    assert.doesNotMatch(source, /\$env:NOTI_TITLE = \$null/);
});
