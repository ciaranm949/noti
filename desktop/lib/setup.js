// Setup Noti can do for the user: the terminal hook in the shell's startup
// file, and the GitHub token from the GitHub CLI when it is signed in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {hasBlock, shellPlan, withBlock, withoutBlock} from '../shared/core/shellsetup.js';
import {run, which} from './util.js';

// The shell's startup file, or null for an unsupported shell.
export function currentShell(home = os.homedir(), env = process.env, platform = process.platform) {
    // PowerShell 7 keeps its profile in Documents\\PowerShell.
    const pwsh = platform === 'win32' && fs.existsSync(path.join(home, 'Documents', 'PowerShell'));
    return shellPlan(env.SHELL, home, platform, {...env, pwsh});
}

export function shellInstalled(plan = currentShell()) {
    try {
        return Boolean(plan) && hasBlock(fs.readFileSync(plan.file, 'utf8'));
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
    const backup = `${plan.file}.noti-backup`;
    if (fs.existsSync(plan.file) && !fs.existsSync(backup))
        fs.copyFileSync(plan.file, backup);
    fs.mkdirSync(path.dirname(plan.file), {recursive: true});
    fs.writeFileSync(plan.file, after);
}

// The token the GitHub CLI is signed in with, or ''.
export async function ghToken() {
    const gh = which('gh');
    if (!gh)
        return '';
    try {
        return (await run(gh, ['auth', 'token'], {timeout: 10})).trim();
    } catch (_e) {
        return '';
    }
}
