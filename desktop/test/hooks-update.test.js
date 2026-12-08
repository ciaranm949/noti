// The start-up rewrite of hooks an older Noti wrote (main.js updateHooks),
// run in a throwaway home.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import {hookFile, setHooks, updateOutdatedHooks} from '../cli.js';
import {HOOK_APPS, HOOK_APP_KEYS, hasHooks, hooksOutdated} from '../shared/core/hooks.js';

// The folders made here are removed when the test file's process ends.
const made = [];
process.on('exit', () => made.forEach(dir => fs.rmSync(dir, {recursive: true, force: true})));
const tmp = () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-hookupd-'));
    made.push(dir);
    return dir;
};

// The apps rewritten, failing the test on any error.
function updateHooks(home, platform) {
    const {updated, failed} = updateOutdatedHooks({home, platform});
    assert.deepEqual(failed, []);
    return updated;
}

// A hook file as an older Noti wrote it: the terminal headers are not in it.
function age(file) {
    const text = fs.readFileSync(file, 'utf8');
    const old = text
        .replace(/ ?-H \\?"X-(?!Noti)[A-Za-z]+(?:-[A-Za-z]+)*: [^"\\]*\\?"/g, '')
        .replace(/^ *'X-(?!Noti)[A-Za-z]+(?:-[A-Za-z]+)*': .*\n/gm, '');
    assert.notEqual(old, text, file);
    fs.writeFileSync(file, old);
}

for (const platform of ['linux', 'darwin']) {
    test(`outdated hooks of every connected agent are rewritten on ${platform}, and current ones left alone`, () => {
        const home = tmp();
        for (const app of HOOK_APP_KEYS) {
            fs.mkdirSync(path.join(home, ...HOOK_APPS[app].dir), {recursive: true});
            setHooks(app, true, {home, platform});
        }
        assert.deepEqual(updateHooks(home, platform), [], 'current hooks are not rewritten');
        for (const app of HOOK_APP_KEYS)
            age(hookFile(app, home));
        for (const app of HOOK_APP_KEYS)
            assert.equal(hooksOutdated(fs.readFileSync(hookFile(app, home), 'utf8'), app, platform), true, app);
        assert.deepEqual(updateHooks(home, platform), HOOK_APP_KEYS);
        for (const app of HOOK_APP_KEYS) {
            const text = fs.readFileSync(hookFile(app, home), 'utf8');
            assert.ok(hasHooks(text, app), app);
            assert.equal(hooksOutdated(text, app, platform), false, app);
            assert.match(text, /X-Hc-Terminal/, app);
        }
        assert.deepEqual(updateHooks(home, platform), []);
        fs.rmSync(home, {recursive: true});
    });
}

test('an agent that is not installed or not connected is not touched', () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, '.claude'));
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({model: 'x', hooks: {Stop: [{hooks: [{type: 'command', command: 'mine'}]}]}}));
    assert.deepEqual(updateHooks(home, 'linux'), []);
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8')).hooks.Stop.length, 1);
    fs.rmSync(home, {recursive: true});
});

// Covers H1: Windows hooks send the terminal headers too, so a hook written
// before that is outdated there as well and is rewritten.
test('a Windows hook without the terminal headers is outdated and gets rewritten (H1)', () => {
    const home = tmp();
    fs.mkdirSync(path.join(home, '.claude'));
    const file = hookFile('claude', home);
    // What 0.5.19 wrote on Windows: no X-Herdr or X-Hc headers at all.
    fs.writeFileSync(file, JSON.stringify({hooks: {Stop: [{hooks: [{type: 'command', timeout: 5,
        command: 'curl.exe -s -m 2 -o NUL -H "X-Noti: 1" -H "Content-Type: application/json" --data-binary @- http://127.0.0.1:47821/hook/claude || exit 0'}]}]}}));
    assert.equal(hooksOutdated(fs.readFileSync(file, 'utf8'), 'claude', 'win32'), true);
    assert.deepEqual(updateHooks(home, 'win32'), ['claude']);
    const text = fs.readFileSync(file, 'utf8');
    assert.match(text, /X-Hc-Terminal/);
    assert.equal(hooksOutdated(text, 'claude', 'win32'), false);
    fs.rmSync(home, {recursive: true});
});

test('a hook that cannot be rewritten is reported, and the others are still rewritten', {skip: process.platform === 'win32' || process.getuid?.() === 0}, () => {
    const home = tmp();
    for (const app of ['claude', 'codex']) {
        fs.mkdirSync(path.join(home, ...HOOK_APPS[app].dir), {recursive: true});
        setHooks(app, true, {home, platform: 'linux'});
        age(hookFile(app, home));
    }
    // Claude Code's folder is read only, so its settings cannot be replaced.
    const claudeDir = path.join(home, ...HOOK_APPS.claude.dir);
    fs.chmodSync(claudeDir, 0o500);
    try {
        const {updated, failed} = updateOutdatedHooks({home, platform: 'linux'});
        assert.deepEqual(updated, ['codex']);
        assert.deepEqual(failed.map(f => f.app), ['claude']);
    } finally {
        fs.chmodSync(claudeDir, 0o700);
    }
});
