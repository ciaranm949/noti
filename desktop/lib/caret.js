// Out of the way of typing: the widget fades while the text cursor of the
// app you are typing in is behind it, and comes back when the cursor moves
// away or you move the pointer. The cursor's place on screen comes from a
// small helper for each system, in native/: on macOS through Accessibility
// (caret.swift, built into noti-caret), on Windows from the system caret and
// the caret object apps offer to screen magnifiers (caret.ps1), and on Linux
// under X11 from the accessibility bus (caret.py).
import {spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import {parseCaret} from '../shared/core/typing.js';

export {TypingDodge, parseCaret} from '../shared/core/typing.js';

// How to run the helper on this system, or null where there is none.
// native is the folder with the helpers, bin the folder with noti-caret.
export function caretCommand(native, bin, platform = process.platform, env = process.env) {
    if (platform === 'darwin') {
        const helper = path.join(bin, 'noti-caret');
        return fs.existsSync(helper) ? {file: helper, args: [String(process.pid)]} : null;
    }
    if (platform === 'win32') {
        const shell = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        return {file: shell, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(native, 'caret.ps1'), '-Parent', String(process.pid)]};
    }
    if (platform === 'linux') {
        // Under Wayland an app cannot know where its window is on screen.
        if (env.XDG_SESSION_TYPE === 'wayland' || !env.DISPLAY)
            return null;
        if (!linuxReady())
            return null;
        return {file: 'python3', args: [path.join(native, 'caret.py')]};
    }
    return null;
}

// python3 with the accessibility bus bindings, as most Linux desktops have.
let linuxChecked = null;
function linuxReady() {
    linuxChecked ??= spawnSync('python3', ['-c', "import gi; gi.require_version('Atspi', '2.0'); from gi.repository import Atspi"], {timeout: 5000}).status === 0;
    return linuxChecked;
}

// Runs the helper and keeps the latest cursor rectangle. The helper exits
// when its input closes or Noti ends, so it never outlives Noti. A helper
// that stops is started again a few times, then left off.
export class CaretWatcher {
    // restartMs: the wait before a stopped helper starts again (shorter in tests).
    constructor(command, restartMs = 2000) {
        this.restartMs = restartMs;
        this.command = command;
        this.caret = null;
        this.child = null;
        this.restarts = 0;
    }

    start() {
        if (this.child || !this.command)
            return;
        this.caret = null;
        const child = spawn(this.command.file, this.command.args, {stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true});
        this.child = child;
        let rest = '';
        child.stdout.on('data', chunk => {
            const lines = (rest + chunk).split(/\r?\n/);
            rest = lines.pop();
            if (lines.length) {
                this.caret = parseCaret(lines[lines.length - 1]);
                // It works, so a later stop is a new failure, not the third in a row.
                this.restarts = 0;
            }
        });
        // A helper that cannot start only gives 'error'; one that stops gives 'exit', maybe after 'error'.
        const ended = () => {
            if (this.child !== child)
                return;
            this.child = null;
            this.caret = null;
            if (this.restarts++ < 3)
                setTimeout(() => this.wanted && this.start(), this.restartMs);
        };
        child.on('exit', ended);
        child.on('error', ended);
        this.wanted = true;
    }

    stop() {
        this.wanted = false;
        this.restarts = 0;
        if (!this.child)
            return;
        const child = this.child;
        this.child = null;
        this.caret = null;
        child.stdin.end();
        child.kill();
    }
}
