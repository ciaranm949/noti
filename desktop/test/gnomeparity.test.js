import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {Herdr} from '../lib/herdr.js';

const widget = fs.readFileSync(new URL('../../gnome-extension/widget.js', import.meta.url), 'utf8');

test('the GNOME widget and the desktop app look for herdr\'s socket in the same place', () => {
    const expected = path.join(os.homedir(), '.config', 'herdr', 'herdr.sock');
    assert.equal(new Herdr(os.tmpdir()).socketPath(), expected);
    const body = widget.match(/function herdrSocketPath\(\) \{([^}]*)\}/)[1];
    assert.match(body, /get_home_dir\(\), '\.config', 'herdr', 'herdr\.sock'/);
    assert.doesNotMatch(body, /get_user_config_dir/);
});

test('the GNOME widget keeps the System row\'s seen marks only while a problem shows', () => {
    assert.match(widget, /key === 'system' && this\._localData\.system === null\)\s*items = \[\]/);
});

test('the GNOME widget places the corner and clamps drags in the work area', () => {
    assert.match(widget, /_area\(monitor\) \{\s*return Main\.layoutManager\.getWorkAreaForMonitor\(monitor\.index\)/);
    assert.match(widget, /const monitor = this\._area\(this\._monitor\(\)\);\s*const savedX/);
    assert.match(widget, /const monitor = area \?\? this\._area\(this\._monitorNear\(x \+ w \/ 2, y \+ h \/ 2\)\);\s*return \[/);
});

test('the GNOME widget can record a settings file error before it first reads the file', () => {
    // Regression: 0.5.20 read config.json in enable() before creating
    // _integrationErrors, so the extension never loaded once the file existed.
    const enable = widget.slice(widget.indexOf('\n    enable() {'), widget.indexOf('\n    disable() {'));
    const created = enable.indexOf('this._integrationErrors = {};');
    const read = enable.indexOf('this._loadConfig()');
    assert.ok(created > 0 && read > 0);
    assert.ok(created < read, '_integrationErrors must exist before _loadConfig() runs');
});

test('the GNOME loader takes down a widget whose start failed and does not keep it', () => {
    const loader = fs.readFileSync(new URL('../../gnome-extension/extension.js', import.meta.url), 'utf8');
    const load = loader.slice(loader.indexOf('async _load()'));
    assert.match(load, /catch \(e\) \{[\s\S]*impl\.disable\(\)[\s\S]*throw e;[\s\S]*\}\s*this\._impl = impl;/);
});

// The GNOME widget mirrors the desktop app's multiplexer handling. Its code
// cannot run here, so these check the source for the same behaviour.
test('the GNOME widget passes the chosen multiplexer to hookPane and treats an unoffered saved one as auto', () => {
    // Regression: hooks with several identities were filed under the first, not the chosen program's.
    assert.match(widget, /rex: headers\.get_one\('X-Rex-Block'\),\s*\}, this\._muxKey \?\? ''\);/);
    assert.match(widget, /effectiveMultiplexerSetting\(this\._settings\.get_string\('multiplexer'\), this\._muxAvailable\(\)\)/);
    const prefs = fs.readFileSync(new URL('../../gnome-extension/prefs.js', import.meta.url), 'utf8');
    assert.match(prefs, /effectiveMultiplexerSetting\(saved, this\._muxChoices\(\)\)/);
    assert.match(prefs, /keys\.indexOf\(this\._muxSetting\(\)\)/);
});

test('the GNOME widget drops the polls of a program that is no longer in use', () => {
    // Regression: a pending first command finished after a switch and started more commands.
    assert.match(widget, /this\._muxGeneration\+\+;/);
    const remotes = widget.slice(widget.indexOf('async _pollRemotes()'), widget.indexOf('_herdrConnect() {'));
    assert.match(remotes, /await run\(\[herdr, 'machine', 'list'[^\n]*\n\s*if \(generation === this\._muxGeneration\)/);
    assert.match(remotes, /no more commands\.\s*if \(generation !== this\._muxGeneration\)\s*return;/);
    const mux = widget.slice(widget.indexOf('async _pollMux(mux)'), widget.indexOf('_watchMux(mux, bin) {'));
    assert.match(mux, /if \(generation !== this\._muxGeneration\)\s*throw stop\(\);\s*const out = await run/);
});
