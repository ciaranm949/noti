// Takes Noti's hooks out of the user's own files: the Claude Code and Codex
// hooks and the terminal hook block. Used by "Remove Noti from this
// computer" in Settings and by `noti uninstall-cleanup`, which installers
// run. The folders are passed in, so a test can use a fake home.
import fs from 'node:fs';
import os from 'node:os';

import {hookFile, setHooks} from '../cli.js';
import {hasBlock, shellPlan} from '../shared/core/shellsetup.js';
import {hasHooks} from '../shared/core/hooks.js';
import {setShell} from './setup.js';

// Every terminal startup file Noti may have written to, whichever shell the
// user has now. An installer does not know the user's shell.
export function shellPlans(home, env, platform) {
    const plans = [];
    if (platform === 'win32') {
        const documents = env.USERPROFILE ? `${env.USERPROFILE}\\Documents` : `${home}\\Documents`;
        for (const pwsh of [false, true])
            plans.push(shellPlan('', home, platform, {...env, pwsh, documents}));
    } else {
        for (const shellPath of ['/bin/zsh', '/bin/bash', '/usr/bin/fish'])
            plans.push(shellPlan(shellPath, home, platform, {...env, exists: fs.existsSync}));
    }
    // The same file may be listed twice.
    return plans.filter((plan, i) => plan && plans.findIndex(p => p.file === plan.file) === i);
}

// Removes the hooks and the terminal hook blocks. Returns a list of what was
// removed, and the problems found, as plain sentences. Never throws.
export function removeIntegrations({home = os.homedir(), env = process.env, platform = process.platform} = {}) {
    const removed = [];
    const problems = [];
    for (const app of ['claude', 'codex']) {
        try {
            const file = hookFile(app, home);
            if (!fs.existsSync(file) || !hasHooks(fs.readFileSync(file, 'utf8'), app))
                continue;
            setHooks(app, false, {home, platform});
            removed.push(`the ${app} hooks`);
        } catch (e) {
            problems.push(`Could not remove the ${app} hooks: ${e.message}`);
        }
    }
    for (const plan of shellPlans(home, env, platform)) {
        try {
            if (!fs.existsSync(plan.file) || !hasBlock(fs.readFileSync(plan.file, 'utf8')))
                continue;
            setShell(false, plan);
            removed.push(`the terminal hook in ${plan.file}`);
        } catch (e) {
            problems.push(`Could not remove the terminal hook from ${plan.file}: ${e.message}`);
        }
    }
    return {removed, problems};
}
