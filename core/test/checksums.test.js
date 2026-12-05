import test from 'node:test';
import assert from 'node:assert/strict';
import {parseSums} from '../checksums.js';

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
