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
    assert.match(widget, /const monitor = this\._area\(this\._monitorNear\(x \+ w \/ 2, y \+ h \/ 2\)\);\s*return \[/);
});
