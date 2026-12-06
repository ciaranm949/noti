import assert from 'node:assert/strict';
import test from 'node:test';

import {parseAge, parseProcesses, watchProcesses} from '../processes.js';

test('ps ages and lines are read', () => {
    assert.equal(parseAge('00:07'), 7);
    assert.equal(parseAge('01:02:03'), 3723);
    assert.equal(parseAge('2-00:00:01'), 172801);
    assert.equal(parseAge('45'), 45);
    assert.equal(parseAge('nope'), null);
    const list = parseProcesses('  101     1    12:30 /usr/bin/make -j8 all\n  102   101       05 cc -c x.c\nbad line\n');
    assert.deepEqual(list.map(p => [p.pid, p.ppid, p.age, p.command]), [[101, 1, 750, '/usr/bin/make -j8 all'], [102, 101, 5, 'cc -c x.c']]);
});

test('builds started by other programs are found once, and end when the process goes', () => {
    const state = new Map();
    const now = 10_000_000;
    const list = [
        {pid: 1, ppid: 0, age: 9999, command: '/sbin/launchd'},
        {pid: 10, ppid: 1, age: 900, command: '/Applications/Qt Creator.app/qtcreator'},
        {pid: 11, ppid: 10, age: 20, command: '/usr/bin/make -j8'},
        {pid: 12, ppid: 11, age: 19, command: 'make -C sub'},
        {pid: 13, ppid: 10, age: 0, command: 'cargo build'},
        {pid: 14, ppid: 10, age: 60, command: 'cargo run'},
        {pid: 15, ppid: 10, age: 60, command: 'python3 server.py'},
        {pid: 16, ppid: 10, age: 60, command: 'jest --watch'},
    ];
    const first = watchProcesses(list, state, {}, new Set(), now);
    assert.deepEqual(first.started.map(j => [j.id, j.title]), [['proc-11-9980', '/usr/bin/make -j8']]);
    const later = list.map(p => ({...p, age: p.age + 4}));
    assert.deepEqual(watchProcesses(later, state, {}, new Set(), now + 4000).started, []);
    const gone = watchProcesses(later.filter(p => p.pid !== 11 && p.pid !== 12), state, {}, new Set(), now + 8000);
    assert.deepEqual(gone.ended.map(j => j.id), ['proc-11-9980']);
    assert.equal(state.size, 0);
});

test('builds under a terminal with the hook or under the noti command are left to them', () => {
    const list = [
        {pid: 20, ppid: 1, age: 900, command: '-zsh'},
        {pid: 21, ppid: 20, age: 20, command: 'make'},
        {pid: 30, ppid: 1, age: 20, command: 'node /x/cli.js run -- npm run dev'},
        {pid: 31, ppid: 30, age: 20, command: 'npm test'},
        {pid: 40, ppid: 1, age: 20, command: 'zsh -c gradle build'},
        {pid: 41, ppid: 40, age: 20, command: 'gradle build'},
    ];
    const found = watchProcesses(list, new Map(), {}, new Set([20]), 1_000_000).started;
    assert.deepEqual(found.map(j => j.title), ['gradle build']);
});

test('the Jobs lists apply, and a reused pid is a new process', () => {
    const state = new Map();
    const list = age => [{pid: 5, ppid: 1, age, command: 'deploy.sh prod'}];
    assert.equal(watchProcesses(list(30), state, {}, new Set(), 1_000_000).started.length, 0);
    assert.equal(watchProcesses(list(30), state, {also: 'deploy.sh'}, new Set(), 1_000_000).started.length, 1);
    assert.equal(watchProcesses(list(30), state, {also: 'deploy.sh', never: 'deploy.sh'}, new Set(), 1_000_000).ended.length, 1);
    watchProcesses(list(30), state, {also: 'deploy.sh'}, new Set(), 1_000_000);
    const reused = watchProcesses(list(30), state, {also: 'deploy.sh'}, new Set(), 1_500_000);
    assert.equal(reused.ended.length, 1);
    assert.equal(reused.started.length, 1);
});
