// Out of the way of typing: the widget fades while the text cursor of the
// app you are typing in is behind it, and comes back when the cursor moves
// away or you move the pointer. On macOS the cursor's place on screen comes
// from a small helper (native/caret.swift) that reads it through
// Accessibility.
import {spawn} from 'node:child_process';
import fs from 'node:fs';

// How far around the widget the cursor counts as behind it, in points.
export const CARET_MARGIN = 16;
// How far the pointer must move to bring the widget back, in points.
export const POINTER_MOVE = 4;
// How long the widget stays faded after the cursor leaves, so a cursor that
// moves along a line under the widget's edge does not make it flicker.
export const SHOW_DELAY_MS = 500;

// Parses a line of the helper's output: "x y width height" or "none".
export function parseCaret(line) {
    const parts = String(line).trim().split(/\s+/).map(Number);
    if (parts.length !== 4 || parts.some(n => !Number.isFinite(n)))
        return null;
    const [x, y, width, height] = parts;
    return {x, y, width, height};
}

function overlaps(a, b, margin) {
    return a.x < b.x + b.width + margin && a.x + a.width > b.x - margin &&
        a.y < b.y + b.height + margin && a.y + a.height > b.y - margin;
}

// Decides when the widget fades for typing. update() takes the cursor's
// rectangle (or null), the widget's bounds, the pointer and the time, and
// returns whether the widget should be faded.
export class TypingDodge {
    constructor() {
        this.reset();
    }

    reset() {
        this.faded = false;
        // Where the pointer was when the widget faded.
        this.pointer = null;
        // The cursor position the pointer brought the widget back at: the
        // widget stays until the cursor moves on, that is until the next key.
        this.keptAt = null;
        this.awaySince = null;
    }

    update(caret, bounds, pointer, now) {
        const key = caret ? `${caret.x},${caret.y}` : null;
        const behind = Boolean(caret) && overlaps(caret, bounds, CARET_MARGIN);
        if (this.faded) {
            if (Math.hypot(pointer.x - this.pointer.x, pointer.y - this.pointer.y) > POINTER_MOVE) {
                this.faded = false;
                this.keptAt = key;
                this.awaySince = null;
            } else if (!behind) {
                this.awaySince ??= now;
                if (now - this.awaySince >= SHOW_DELAY_MS) {
                    this.faded = false;
                    this.awaySince = null;
                }
            } else {
                this.awaySince = null;
            }
            return this.faded;
        }
        if (key !== this.keptAt)
            this.keptAt = null;
        if (behind && this.keptAt === null) {
            this.faded = true;
            this.pointer = {...pointer};
            this.awaySince = null;
        }
        return this.faded;
    }
}

// Runs the helper and keeps the latest cursor rectangle. The helper exits
// when its input closes, so it never outlives Noti.
export class CaretWatcher {
    constructor(helper) {
        this.helper = helper;
        this.caret = null;
        this.child = null;
    }

    static available(helper) {
        return process.platform === 'darwin' && fs.existsSync(helper);
    }

    start() {
        if (this.child)
            return;
        this.caret = null;
        const child = spawn(this.helper, [], {stdio: ['pipe', 'pipe', 'ignore']});
        this.child = child;
        let rest = '';
        child.stdout.on('data', chunk => {
            const lines = (rest + chunk).split('\n');
            rest = lines.pop();
            if (lines.length)
                this.caret = parseCaret(lines[lines.length - 1]);
        });
        child.on('exit', () => {
            if (this.child === child) {
                this.child = null;
                this.caret = null;
            }
        });
        child.on('error', () => {});
    }

    stop() {
        if (!this.child)
            return;
        const child = this.child;
        this.child = null;
        this.caret = null;
        child.stdin.end();
        child.kill();
    }
}
