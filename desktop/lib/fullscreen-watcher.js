// Runs the fullscreen helper and keeps the latest window rectangle.
// If the helper stops, the watcher tries to restart it a few times.
import {spawn} from 'node:child_process';

export function parseRectangle(line) {
    const parts = String(line).trim().split(/\s+/).map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isFinite(n)))
        return null;
    const [x, y, width, height] = parts;
    return {x, y, width, height};
}

export class FullscreenWatcher {
    // restartMs: the wait before a stopped helper starts again (shorter in tests).
    constructor(command, restartMs = 2000) {
        this.restartMs = restartMs;
        this.command = command;
        this.rectangle = null;
        this.child = null;
        this.restarts = 0;
    }

    start() {
        if (this.child || !this.command)
            return;
        this.rectangle = null;
        const child = spawn(this.command.file, this.command.args, {stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true});
        this.child = child;
        let rest = '';
        child.stdout.on('data', chunk => {
            const lines = (rest + chunk).split(/\r?\n/);
            rest = lines.pop();
            if (lines.length) {
                this.rectangle = parseRectangle(lines[lines.length - 1]);
                // It works, so a later stop is a new failure, not the third in a row.
                this.restarts = 0;
            }
        });
        // A helper that cannot start only gives 'error'; one that stops gives 'exit', maybe after 'error'.
        const ended = () => {
            if (this.child !== child)
                return;
            this.child = null;
            this.rectangle = null;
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
        this.rectangle = null;
        child.stdin.end();
        child.kill();
    }
}
