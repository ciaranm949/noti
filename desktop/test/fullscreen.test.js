import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';

import {parseRectangle} from '../lib/fullscreen-watcher.js';
import {coversDisplay, fullscreenCommand} from '../lib/fullscreen.js';

const left = {x: 0, y: 0, width: 1920, height: 1080};
const right = {x: 1920, y: 0, width: 2560, height: 1440};

test('a fullscreen window counts only on the screen the widget is on', () => {
    assert.equal(coversDisplay(parseRectangle('0 0 1920 1080'), left), true);
    assert.equal(coversDisplay(parseRectangle('1920 0 2560 1440'), left), false);
    assert.equal(coversDisplay(parseRectangle('1920 0 2560 1440'), right), true);
    assert.equal(coversDisplay(parseRectangle('none'), left), false);
    assert.equal(coversDisplay(null, left), false);
});

test('the fullscreen helper runs on Windows, on Linux only under X11, and not on the Mac', () => {
    const win = fullscreenCommand('C:\\noti\\native', 'win32', {SystemRoot: 'C:\\Windows'});
    assert.match(win.file, /powershell\.exe$/);
    assert.ok(win.args.some(a => a.endsWith('fullscreen.ps1')));
    assert.ok(win.args.includes('-Parent'));
    assert.equal(fullscreenCommand('/x', 'linux', {XDG_SESSION_TYPE: 'wayland', DISPLAY: ':0'}), null);
    assert.equal(fullscreenCommand('/x', 'linux', {}), null);
    assert.equal(fullscreenCommand('/x', 'darwin', {}), null);
});

// Regression: a fullscreen video played with the widget on top of it.
// Whether it shows is widgetShown in core/qol.js, tested there; this checks
// both apps watch for fullscreen windows and ship the helpers.
test('the widget watches for fullscreen windows on every platform', () => {
    const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
    assert.match(main, /visibleOnFullScreen: false/);
    const gnome = readFileSync(new URL('../../gnome-extension/widget.js', import.meta.url), 'utf8');
    assert.match(gnome, /'in-fullscreen-changed'/);
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    for (const file of ['native/fullscreen.ps1', 'native/fullscreen.sh'])
        assert.ok(pkg.build.files.includes(file), file);
});

test('the Linux helper prints the fullscreen window from xprop and xwininfo', () => {
    const script = readFileSync(new URL('../native/fullscreen.sh', import.meta.url), 'utf8');
    assert.match(script, /_NET_WM_STATE_FULLSCREEN/);
    assert.match(script, /kill -0 "\$parent"/);
});

// Hide is off while auto hide is on, in the tray menu, the shortcut and on GNOME.
test('Hide is unavailable while auto hide controls the floating widget', () => {
    const main = readFileSync(new URL('../main.js', import.meta.url), 'utf8');
    assert.match(main, /if \(key === 'hidden' && !this\.dockEdge\(\) && this\.settings\.get\('autoHide'\)\)\r?\n\s+return;/);
    assert.match(main, /label: 'Show widget', type: 'checkbox', visible: !tray, enabled: Boolean\(this\.dockEdge\(\)\) \|\| !s\.get\('autoHide'\)/);
    const gnome = readFileSync(new URL('../../gnome-extension/widget.js', import.meta.url), 'utf8');
    assert.match(gnome, /if \(key === 'hidden' && !this\._dockEdge\(\) && this\._settings\.get_boolean\('auto-hide'\)\)\r?\n\s+return;/);
    assert.match(gnome, /switches\.show\.setSensitive\(docked \|\| !this\._settings\.get_boolean\('auto-hide'\)\)/);
});
