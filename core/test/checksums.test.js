import test from 'node:test';
import assert from 'node:assert/strict';
import {isMissingAsset, lacksSums, missingSumsMessage, parseSums, sumsProblem} from '../checksums.js';

const A = 'a'.repeat(64);
const B = 'B'.repeat(64);

test('parses sha256sum lines into a map', () => {
    const sums = parseSums(`${A}  Noti-1.0.0-win-x64.exe\n${B} *Noti 1.0.0.zip\n`);
    assert.equal(sums.size, 2);
    assert.equal(sums.get('Noti-1.0.0-win-x64.exe'), A);
    assert.equal(sums.get('Noti 1.0.0.zip'), 'b'.repeat(64));
});

test('handles Windows line endings and skips bad lines', () => {
    const sums = parseSums(`# comment\r\n${A}  one.zip\r\nnot a sum\r\n${A.slice(1)}  short.zip\r\n\r\n`);
    assert.deepEqual([...sums.keys()], ['one.zip']);
});

test('empty or missing text gives an empty map', () => {
    assert.equal(parseSums('').size, 0);
    assert.equal(parseSums(undefined).size, 0);
});

test('a release that lists its assets without SHA256SUMS lacks them; one with no list is not known to', () => {
    assert.equal(lacksSums({assets: [{name: 'Noti.zip'}]}), true);
    assert.equal(lacksSums({assets: [{name: 'Noti.zip'}, {name: 'SHA256SUMS'}]}), false);
    assert.equal(lacksSums({assets: []}), false);
});

test('the GitHub CLI saying no asset matched means the file is missing', () => {
    assert.equal(isMissingAsset(new Error('no assets match the file pattern')), true);
    assert.equal(isMissingAsset(new Error('release not found')), true);
    assert.equal(isMissingAsset(new Error('connection refused')), false);
    assert.match(missingSumsMessage('Noti.zip'), /has no SHA256SUMS, so Noti\.zip/);
});

test('a download is accepted only when SHA256SUMS lists it with the same digest', () => {
    const sums = `${A}  Noti.zip\n`;
    assert.equal(sumsProblem(sums, 'Noti.zip', A), null);
    assert.equal(sumsProblem(sums, 'Noti.zip', A.toUpperCase()), null);
    assert.match(sumsProblem(sums, 'Noti.zip', 'c'.repeat(64)), /does not match the checksum/);
    assert.match(sumsProblem(sums, 'Other.zip', A), /does not list Other\.zip/);
    assert.match(sumsProblem('', 'Noti.zip', A), /does not list/);
});
