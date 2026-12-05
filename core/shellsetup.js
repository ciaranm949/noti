// Adds Noti's terminal hook to the shell's startup file for the user, and
// takes it out again. The block is marked, so it is found and removed
// exactly, and the rest of the file is never touched.

export const BLOCK_START = '# >>> noti shell hook >>>';
export const BLOCK_END = '# <<< noti shell hook <<<';

// The Documents folder that holds the PowerShell profile folders. OneDrive
// can redirect Documents, so that folder wins when it has a PowerShell
// folder; otherwise it is Documents in the home folder. exists tells whether
// a path exists.
export function documentsFolder(home, env = {}, exists = () => false) {
    const oneDrive = env.OneDrive || env.OneDriveConsumer || env.OneDriveCommercial;
    if (oneDrive) {
        const redirected = `${oneDrive}\\Documents`;
        if (exists(`${redirected}\\WindowsPowerShell`) || exists(`${redirected}\\PowerShell`))
            return redirected;
    }
    return `${home}\\Documents`;
}

// Which startup file to use for a shell: {shell, file, whole}. whole means
// the file is Noti's own, as fish reads every file in conf.d. env.exists
// tells whether a path exists, which bash on macOS needs to pick its file.
export function shellPlan(shellPath, home, platform = 'linux', env = {}) {
    // Windows has PowerShell whatever SHELL says. env.pwsh says PowerShell 7
    // is installed, which keeps its profile in a different folder.
    if (platform === 'win32') {
        const folder = env.pwsh ? 'PowerShell' : 'WindowsPowerShell';
        return {shell: 'powershell', file: `${env.documents || `${home}\\Documents`}\\${folder}\\Microsoft.PowerShell_profile.ps1`, whole: false};
    }
    const name = String(shellPath ?? '').split('/').pop();
    if (name === 'zsh')
        return {shell: 'zsh', file: `${env.ZDOTDIR || home}/.zshrc`, whole: false};
    if (name === 'bash') {
        if (platform !== 'darwin')
            return {shell: 'bash', file: `${home}/.bashrc`, whole: false};
        // A bash login shell reads the first of these that exists, so creating
        // .bash_profile would hide an existing .profile.
        const names = ['.bash_profile', '.bash_login', '.profile'];
        const found = names.find(n => env.exists?.(`${home}/${n}`));
        return {shell: 'bash', file: `${home}/${found ?? '.bash_profile'}`, whole: false};
    }
    if (name === 'fish')
        return {shell: 'fish', file: `${home}/.config/fish/conf.d/noti.fish`, whole: true};
    return null;
}

// The lines to add. They do nothing when the noti command is missing. binDir
// is a folder holding the noti command that is not on the path yet, which
// the app writes so that no password is needed.
export function shellBlock(shell, binDir = '') {
    const quoted = `'${binDir.replace(/'/g, `'\\''`)}'`;
    const path = !binDir ? '' : (shell === 'fish' ? `fish_add_path -a ${quoted}\n` : `export PATH="$PATH:"${quoted}\n`);
    const line = shell === 'powershell'
        ? 'if (Get-Command noti -ErrorAction SilentlyContinue) { noti shell-hook powershell 2>$null | Out-String | Invoke-Expression }'
        : shell === 'fish'
            ? 'if command -q noti\n    noti shell-hook fish 2>/dev/null | source\nend'
            : `command -v noti >/dev/null 2>&1 && eval "$(noti shell-hook ${shell} 2>/dev/null)"`;
    return `${BLOCK_START}\n${path}${line}\n${BLOCK_END}\n`;
}

// The start and end of the first complete block, or null. A start with no
// end after it, such as when the user deleted the end line, is not a block.
function findBlock(text) {
    let from = 0;
    for (;;) {
        const start = text.indexOf(BLOCK_START, from);
        if (start < 0)
            return null;
        const end = text.indexOf(BLOCK_END, start + BLOCK_START.length);
        if (end < 0)
            return null;
        const next = text.indexOf(BLOCK_START, start + BLOCK_START.length);
        if (next >= 0 && next < end) {
            // This start is an orphan; the block starts at the next one.
            from = next;
            continue;
        }
        return {start, end};
    }
}

export function hasBlock(text) {
    return findBlock(text) !== null;
}

export function withBlock(text, shell, binDir = '') {
    if (hasBlock(text))
        return text;
    // Drop a start line that lost its end, or removing the new block later
    // would be confused by it.
    text = text.split('\n').filter(line => line.trim() !== BLOCK_START).join('\n');
    const gap = text === '' || text.endsWith('\n\n') ? '' : (text.endsWith('\n') ? '\n' : '\n\n');
    return `${text}${gap}${shellBlock(shell, binDir)}`;
}

export function withoutBlock(text) {
    const found = findBlock(text);
    if (!found)
        return text;
    const {start, end} = found;
    let after = end + BLOCK_END.length;
    if (text[after] === '\n')
        after++;
    // Also the blank line that was added before the block.
    const before = text.slice(0, start).replace(/\n\n$/, '\n');
    return before + text.slice(after);
}
