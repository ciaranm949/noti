import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import test from 'node:test';

import {decryptText, encryptText} from '../lib/exportcrypt.js';
import {EXPORT_OPENSSL_ARGS, isEncryptedExport, makeBundle, readExport} from '../shared/core/transfer.js';
import {mergeConfig} from '../shared/core/common.js';

// Plain OpenSSL 3 or 1.1.1 has -pbkdf2; the LibreSSL that macOS ships may not.
function findOpenssl() {
    for (const bin of ['openssl', '/opt/homebrew/opt/openssl@3/bin/openssl', '/usr/local/opt/openssl@3/bin/openssl']) {
        const probe = spawnSync(bin, ['enc', '-aes-256-cbc', '-pbkdf2', '-pass', 'pass:x'], {input: 'x'});
        if (probe.status === 0)
            return bin;
    }
    return null;
}
const OPENSSL = findOpenssl();
// Only GNOME runs the openssl command, on Linux. On Windows a password in an
// environment variable reaches openssl in the ANSI code page, not UTF-8, so
// these checks do not apply there.
const skip = process.platform === 'win32' ? 'openssl is only used on Linux' : (OPENSSL ? false : 'no openssl with -pbkdf2 on this computer');

// CBC has no authentication: about one wrong password in 256 leaves valid
// padding, and decrypting then gives garbage instead of an error. What stops
// it is the format check on the text (readExport), which every import runs.
// So "refused" means the decrypt throws or the text is not an export.
async function refused(bytes, password) {
    let plain;
    try {
        plain = await decryptText(bytes, password);
    } catch (e) {
        assert.match(e.message, /Wrong password or not a Noti export/);
        return;
    }
    assert.throws(() => readExport(plain), /Wrong password or not a Noti export/);
}

const config = mergeConfig({github: {token: 'ghp_secret'}});
const text = `${JSON.stringify(makeBundle({theme: 'nord'}, config, '3.0.0', {'ticktick.json': {access_token: 't'}}))}\n`;

test('an encrypted export round trips and starts like an openssl file', async () => {
    const file = await encryptText(text, 'correct horse');
    assert.equal(isEncryptedExport(file), true);
    assert.equal(file.subarray(0, 8).toString(), 'Salted__');
    assert.equal((file.length - 16) % 16, 0);
    assert.ok(!file.toString('latin1').includes('ghp_secret'));
    assert.equal(await decryptText(file, 'correct horse'), text);
    const back = readExport(await decryptText(file, 'correct horse'));
    assert.equal(back.config.github.token, 'ghp_secret');
    assert.deepEqual(back.files['ticktick.json'], {access_token: 't'});
});

test('two exports of the same text differ, because the salt does', async () => {
    assert.notDeepEqual(await encryptText(text, 'pw pw pw pw'), await encryptText(text, 'pw pw pw pw'));
});

test('a wrong password or another file is refused', async () => {
    const file = await encryptText(text, 'correct horse');
    await refused(file, 'wrong horse!');
    await assert.rejects(decryptText(Buffer.from('{"kind":"noti-settings"}'), 'x'), /Wrong password or not a Noti export/);
    // A password that happens to leave valid padding still fails the format check.
    for (let i = 0; i < 8; i++)
        await refused(file, `guess number ${i}`);
    const cut = file.subarray(0, file.length - 5);
    await assert.rejects(decryptText(cut, 'correct horse'), /Wrong password/);
});

test('the real openssl decrypts what node encrypted', {skip}, async () => {
    const file = await encryptText(text, 'päss w0rd');
    const out = execFileSync(OPENSSL, ['enc', '-d', ...EXPORT_OPENSSL_ARGS], {input: file, env: {...process.env, NOTI_EXPORT_PASSWORD: 'päss w0rd'}});
    assert.equal(out.toString('utf8'), text);
});

test('node decrypts what the real openssl encrypted', {skip}, async () => {
    const file = execFileSync(OPENSSL, ['enc', '-e', ...EXPORT_OPENSSL_ARGS], {input: text, env: {...process.env, NOTI_EXPORT_PASSWORD: 'päss w0rd'}});
    assert.equal(await decryptText(file, 'päss w0rd'), text);
    await refused(file, 'nope nope');
});

test('the real openssl refuses a wrong password', {skip}, async () => {
    const file = await encryptText(text, 'right one 1');
    const run = spawnSync(OPENSSL, ['enc', '-d', ...EXPORT_OPENSSL_ARGS], {input: file, env: {...process.env, NOTI_EXPORT_PASSWORD: 'wrong one 1'}});
    // About one wrong password in 256 passes openssl's padding check; the
    // text it gives is then not an export, which readExport refuses.
    if (run.status === 0)
        assert.throws(() => readExport(run.stdout.toString('utf8')), /Wrong password or not a Noti export/);
});

