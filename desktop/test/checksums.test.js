import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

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

test('a release without SHA256SUMS is refused, and its download removed', async () => {
    // Regression: a release with no SHA256SUMS installed without any check.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-sum-'));
    const old = modelWith({'Noti.zip': 'app'});
    await assert.rejects(old.downloadAsset({assets: []}, 'Noti.zip', dir), /has no SHA256SUMS/);
    assert.ok(!fs.existsSync(path.join(dir, 'Noti.zip')));
    const listed = modelWith({'Noti.zip': 'app'});
    await assert.rejects(listed.downloadAsset({assets: [{name: 'Noti.zip'}]}, 'Noti.zip', dir), /has no SHA256SUMS/);
    fs.rmSync(dir, {recursive: true});
});

test('SHA256SUMS that does not list the asset is refused', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-sum-'));
    const model = modelWith({'Noti.zip': 'app', SHA256SUMS: `${hex('x')}  Other.zip\n`});
    await assert.rejects(model.downloadAsset({assets: []}, 'Noti.zip', dir), /does not list/);
    fs.rmSync(dir, {recursive: true});
});

test('the install script refuses a release without SHA256SUMS', {skip: process.platform === 'win32'}, () => {
    // Regression: it installed without any check when the release had no SHA256SUMS.
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-get-'));
    const script = fileURLToPath(new URL('../../scripts/get.sh', import.meta.url));
    const release = assets => JSON.stringify({tag_name: 'v9.9.9', assets: assets.map(name => ({browser_download_url: `https://example.invalid/${name}`}))});
    const install = assets => {
        fs.writeFileSync(path.join(dir, 'latest'), release(assets));
        return spawnSync('sh', [script, '--app', '--dry-run'], {env: {...process.env, NOTI_API: `file://${dir}`, TMPDIR: dir}, encoding: 'utf8'});
    };
    try {
        const all = ['Noti-9.9.9-mac-arm64.zip', 'Noti-9.9.9-mac-x64.zip', 'Noti-9.9.9-linux-x86_64.AppImage', 'Noti-9.9.9-linux-arm64.AppImage', 'Noti-9.9.9-linux-amd64.deb', 'Noti-9.9.9-linux-arm64.deb'];
        const without = install(all);
        assert.notEqual(without.status, 0);
        assert.match(without.stderr, /has no SHA256SUMS/);
        const listed = install([...all, 'SHA256SUMS']);
        assert.doesNotMatch(listed.stderr, /has no SHA256SUMS/);
        assert.match(listed.stdout, /verify it against SHA256SUMS/);
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
});
