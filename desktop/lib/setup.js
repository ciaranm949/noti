// Setup Noti can do for the user: the terminal hook in the shell's startup
// file, and the GitHub token from the GitHub CLI when it is signed in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {documentsFolder, hasBlock, shellPlan, withBlock, withoutBlock} from '../shared/core/shellsetup.js';
import {run, which} from './util.js';

// AppImage files disappear when the mount closes. Keep the unpacked CLI and
// its runtime modules together in the data directory.
export function copyAppImageCli(source, destination) {
    fs.mkdirSync(destination, {recursive: true});
    fs.copyFileSync(path.join(source, 'cli.js'), path.join(destination, 'cli.js'));
    for (const folder of ['shared', 'lib'])
        fs.rmSync(path.join(destination, folder), {recursive: true, force: true});
    for (const folder of [['shared', 'core'], ['lib']])
        fs.cpSync(path.join(source, ...folder), path.join(destination, ...folder), {recursive: true});
    fs.writeFileSync(path.join(destination, 'package.json'), '{"type": "module"}\n');
}

// The shell's startup file, or null for an unsupported shell.
export function currentShell(home = os.homedir(), env = process.env, platform = process.platform) {
    // Documents may be redirected to OneDrive. PowerShell 7 keeps its profile
    // in Documents\\PowerShell.
    const documents = platform === 'win32' ? documentsFolder(home, env, fs.existsSync) : '';
    const pwsh = platform === 'win32' && fs.existsSync(`${documents}\\PowerShell`);
    return shellPlan(env.SHELL, home, platform, {...env, pwsh, documents, exists: fs.existsSync});
}

export function shellInstalled(plan = currentShell()) {
    try {
        return Boolean(plan) && hasBlock(fs.readFileSync(plan.file, 'utf8'));
    } catch (_e) {
        return false;
    }
}

// Windows PowerShell runs no scripts until the user allows them, and a
// profile would then only show an error in every new window.
export async function profileBlocked(plan = currentShell()) {
    if (process.platform !== 'win32' || plan?.shell !== 'powershell')
        return false;
    const exe = plan.file.includes('\\WindowsPowerShell\\')
        ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
        : which('pwsh');
    if (!exe)
        return false;
    try {
        const policy = (await run(exe, ['-NoProfile', '-NonInteractive', '-Command', 'Get-ExecutionPolicy'], {timeout: 20})).trim();
        return policy === 'Restricted' || policy === 'AllSigned';
    } catch (_e) {
        return false;
    }
}

// Adds or removes the terminal hook. Keeps one backup of the file as it was.
export function setShell(install, plan = currentShell(), binDir = '') {
    if (!plan)
        throw new Error('Only zsh, bash and fish are supported');
    const before = fs.existsSync(plan.file) ? fs.readFileSync(plan.file, 'utf8') : '';
    const after = install ? withBlock(before, plan.shell, binDir) : withoutBlock(before);
    if (after === before)
        return;
    // An empty profile is still a script that PowerShell may refuse to run.
    // It held only the hook, so it needs no backup either.
    if (after === '' && plan.shell === 'powershell') {
        fs.rmSync(plan.file, {force: true});
        return;
    }
    const backup = `${plan.file}.noti-backup`;
    if (fs.existsSync(plan.file) && !fs.existsSync(backup))
        fs.copyFileSync(plan.file, backup);
    fs.mkdirSync(path.dirname(plan.file), {recursive: true});
    fs.writeFileSync(plan.file, after);
}

// The token the GitHub CLI is signed in with, or ''. Tests pass their own
// lookup so a real gh that is signed in can never be found.
export async function ghToken(find = which) {
    const gh = find('gh');
    if (!gh)
        return '';
    try {
        return (await run(gh, ['auth', 'token'], {timeout: 10})).trim();
    } catch (_e) {
        return '';
    }
}
