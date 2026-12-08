import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';

// The GNOME widget and prefs window cannot import core/ files, so the build
// pastes each "// @include core/X.js" line in. A core file that imports
// another one only works if that one is pasted in before it; otherwise the
// mistake shows up as a ReferenceError inside gnome-shell.
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

for (const target of ['gnome-extension/widget.js', 'gnome-extension/prefs.js']) {
    test(`${target} includes every core file its included files import, before them`, () => {
        const text = fs.readFileSync(path.join(root, target), 'utf8');
        const included = [...text.matchAll(/^\s*\/\/ @include (core\/[\w/-]+\.js)\s*$/gm)].map(match => match[1]);
        assert.ok(included.length > 0);
        assert.equal(new Set(included).size, included.length, 'no file is included twice');
        for (const [index, file] of included.entries()) {
            const source = fs.readFileSync(path.join(root, file), 'utf8');
            for (const [, specifier] of source.matchAll(/^import\s[^;]*?from\s+'(\.[^']+)'/gms)) {
                const needed = path.posix.normalize(path.posix.join(path.posix.dirname(file), specifier));
                assert.ok(included.indexOf(needed) !== -1 && included.indexOf(needed) < index,
                    `${file} imports ${needed}, which ${target} does not include before it`);
            }
        }
    });
}
