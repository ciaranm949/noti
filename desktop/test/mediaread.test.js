import assert from 'node:assert/strict';
import {writeFile} from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import {pathToFileURL} from 'node:url';

import {mediaArtwork, readMedia} from '../lib/mediaread.js';
import {tmpDir} from './model-fakes.js';

test('artwork is read through the platform file URL and returned as image data', async () => {
    const file = path.join(tmpDir(), 'track art.png');
    const bytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    await writeFile(file, bytes);
    assert.equal(await mediaArtwork(pathToFileURL(file).href), `data:image/png;base64,${bytes.toString('base64')}`);
    assert.equal(await mediaArtwork(null, Buffer.from('<svg></svg>').toString('base64')), null);
    assert.equal(await mediaArtwork('http://127.0.0.1/art'), null);
});

test('Windows PowerShell can enumerate system media sessions', {skip: process.platform !== 'win32', timeout: 30000}, async () => {
    assert.ok(Array.isArray(await readMedia()));
});
