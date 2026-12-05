import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {Model, sha256File} from '../lib/model.js';

// A model whose downloads are written from a table, so nothing goes online.
function modelWith(files) {
    const model = Object.create(Model.prototype);
    model.fetchAsset = async (_release, name, folder) => {
        if (!(name in files))
            throw new Error('no assets match the pattern');
        const file = path.join(folder, name);
        fs.writeFileSync(file, files[name]);
        return file;
    };
    return model;
}

const hex = text => createHash('sha256').update(text).digest('hex');

test('sha256File streams the digest', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-sum-'));
    fs.writeFileSync(path.join(dir, 'a'), 'hello');
    assert.equal(await sha256File(path.join(dir, 'a')), hex('hello'));
    fs.rmSync(dir, {recursive: true});
});

test('a download that matches SHA256SUMS is accepted', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-sum-'));
    const model = modelWith({'Noti.zip': 'app', SHA256SUMS: `${hex('app')}  Noti.zip\n`});
    const file = await model.downloadAsset({assets: []}, 'Noti.zip', dir);
    assert.equal(fs.readFileSync(file, 'utf8'), 'app');
    fs.rmSync(dir, {recursive: true});
});

test('a download that does not match is refused and removed', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-sum-'));
    const model = modelWith({'Noti.zip': 'tampered', SHA256SUMS: `${hex('app')}  Noti.zip\n`});
    await assert.rejects(model.downloadAsset({assets: []}, 'Noti.zip', dir), /does not match the checksum/);
    assert.ok(!fs.existsSync(path.join(dir, 'Noti.zip')));
    fs.rmSync(dir, {recursive: true});
});

test('a release without SHA256SUMS installs as before', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-sum-'));
    const old = modelWith({'Noti.zip': 'app'});
    assert.ok(await old.downloadAsset({assets: []}, 'Noti.zip', dir));
    const listed = modelWith({'Noti.zip': 'app'});
    assert.ok(await listed.downloadAsset({assets: [{name: 'Noti.zip'}]}, 'Noti.zip', dir));
    fs.rmSync(dir, {recursive: true});
});

test('SHA256SUMS that does not list the asset is refused', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-sum-'));
    const model = modelWith({'Noti.zip': 'app', SHA256SUMS: `${hex('x')}  Other.zip\n`});
    await assert.rejects(model.downloadAsset({assets: []}, 'Noti.zip', dir), /does not list/);
    fs.rmSync(dir, {recursive: true});
});
