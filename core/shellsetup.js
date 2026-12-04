// Adds Noti's terminal hook to the shell's startup file for the user, and
// takes it out again. The block is marked, so it is found and removed
// exactly, and the rest of the file is never touched.

export const BLOCK_START = '# >>> noti shell hook >>>';
export const BLOCK_END = '# <<< noti shell hook <<<';

// Which startup file to use for a shell: {shell, file, whole}. whole means
// the file is Noti's own, as fish reads every file in conf.d.
export function shellPlan(shellPath, home, platform = 'linux', env = {}) {
    // Windows has PowerShell whatever SHELL says. env.pwsh says PowerShell 7
    // is installed, which keeps its profile in a different folder.
    if (platform === 'win32') {
        const folder = env.pwsh ? 'PowerShell' : 'WindowsPowerShell';
        return {shell: 'powershell', file: `${home}\\Documents\\${folder}\\Microsoft.PowerShell_profile.ps1`, whole: false};
    }
    const name = String(shellPath ?? '').split('/').pop();
    if (name === 'zsh')
        return {shell: 'zsh', file: `${env.ZDOTDIR || home}/.zshrc`, whole: false};
    if (name === 'bash')
        return {shell: 'bash', file: `${home}/${platform === 'darwin' ? '.bash_profile' : '.bashrc'}`, whole: false};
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
        ? 'if (Get-Command noti -ErrorAction SilentlyContinue) { noti shell-hook powershell | Out-String | Invoke-Expression }'
        : shell === 'fish'
            ? 'if command -q noti\n    noti shell-hook fish | source\nend'
            : `command -v noti >/dev/null 2>&1 && eval "$(noti shell-hook ${shell})"`;
    return `${BLOCK_START}\n${path}${line}\n${BLOCK_END}\n`;
}

export function hasBlock(text) {
    return text.includes(BLOCK_START) && text.includes(BLOCK_END);
}

export function withBlock(text, shell, binDir = '') {
    if (hasBlock(text))
        return text;
    const gap = text === '' || text.endsWith('\n\n') ? '' : (text.endsWith('\n') ? '\n' : '\n\n');
    return `${text}${gap}${shellBlock(shell, binDir)}`;
}

export function withoutBlock(text) {
    const start = text.indexOf(BLOCK_START);
    const end = text.indexOf(BLOCK_END);
    if (start < 0 || end < start)
        return text;
    let after = end + BLOCK_END.length;
    if (text[after] === '\n')
        after++;
    // Also the blank line that was added before the block.
    const before = text.slice(0, start).replace(/\n\n$/, '\n');
    return before + text.slice(after);
}
