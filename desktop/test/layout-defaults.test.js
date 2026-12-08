import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import {DEFAULT_CONFIG} from '../shared/core/common.js';
import {DEFAULT_SETTINGS} from '../lib/settings.js';

test('Media is on by default', () => {
    assert.equal(DEFAULT_CONFIG.media.enabled, true);
});

test('Next layout has a default shortcut in the app and in the GNOME extension', () => {
    assert.equal(DEFAULT_SETTINGS.shortcuts['next-layout'], 'Control+Alt+L');
    const schema = fs.readFileSync(new URL('../../gnome-extension/schemas/org.gnome.shell.extensions.noti.gschema.xml', import.meta.url), 'utf8');
    assert.match(schema, /<key name="more-shortcuts"[^>]*>\s*<default>\{'next-layout': '&lt;Super&gt;&lt;Shift&gt;l'\}<\/default>/);
});

test('Media is polled every 2 seconds, or every 8 where each read starts PowerShell', async () => {
    const {mediaPollSeconds} = await import('../shared/core/media.js');
    assert.equal(mediaPollSeconds('linux'), 2);
    assert.equal(mediaPollSeconds('darwin'), 2);
    assert.equal(mediaPollSeconds('win32'), 8);
});
