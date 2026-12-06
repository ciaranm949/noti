import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {caretCommand} from '../lib/caret.js';

test('the text cursor helper for each system', () => {
    const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-bin-'));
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
