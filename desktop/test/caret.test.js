import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {caretCommand} from '../lib/caret.js';

test('the text cursor helper for each system', t => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-bin-'));
    // Regression: the folder was left behind on every run.
    t.after(() => fs.rmSync(bin, {recursive: true, force: true}));
    assert.equal(caretCommand('/n', bin, 'darwin'), null, 'macOS without the built helper');
    fs.writeFileSync(path.join(bin, 'noti-caret'), '');
    assert.equal(caretCommand('/n', bin, 'darwin').file, path.join(bin, 'noti-caret'));
    const windows = caretCommand('/n', bin, 'win32', {SystemRoot: 'C:\\Windows'});
    assert.match(windows.file, /powershell\.exe$/);
    assert.deepEqual(windows.args.slice(-4), ['-File', path.join('/n', 'caret.ps1'), '-Parent', String(process.pid)]);
    assert.equal(caretCommand('/n', bin, 'linux', {XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0'}), null, 'Wayland');
    assert.equal(caretCommand('/n', bin, 'linux', {}), null, 'no display');
    assert.equal(caretCommand('/n', bin, 'freebsd'), null);
});

test('the Windows caret helper accepts an accessibility caret at the screen origin', () => {
    // Regression: x=0,y=0 with a positive height was dropped as "no caret". PowerShell cannot run here; this guards the source, and a Windows run covers the behaviour.
    const source = fs.readFileSync(path.join(import.meta.dirname, '..', 'native', 'caret.ps1'), 'utf8');
    assert.match(source, /if \(h > 0\) return Line\(x, y, w, h\);/);
    assert.doesNotMatch(source, /x != 0 \|\| y != 0/);
});
