import assert from 'node:assert/strict';
import test from 'node:test';
import {countsNew, newOnly, seenMarks} from '../unseen.js';
import {rowIsEmpty} from '../common.js';

const pr = (id, status) => ({id, status, title: id});
const summary = items => ({items, attention: items.filter(i => i.status === 'failed' || i.status === 'waiting').length, working: 0});

test('list rows count new things; the others keep their own rules', () => {
    for (const key of ['prs', 'jenkins', 'system', 'gitlab', 'sentry', 'jira'])
        assert.ok(countsNew(key), key);
    for (const key of ['teams', 'outlook', 'claude', 'agents', 'jobs', 'meeting'])
        assert.ok(!countsNew(key), key);
});

test('to do lists keep their badges until a task is done', () => {
    for (const key of ['tasks', 'mstodo', 'reminders', 'todoist', 'asana', 'notion'])
        assert.ok(!countsNew(key), key);
});

test('an item counts until its list has been open, and stays in the list', () => {
    const now = summary([pr('a', 'failed'), pr('b', 'waiting'), pr('c', 'done')]);
    assert.equal(newOnly(now, []).attention, 2);
    const seen = seenMarks([], now.items, true);
    const after = newOnly(now, seen);
    assert.equal(after.attention, 0);
    assert.equal(after.items.length, 3);
});

test('a closed list sees nothing, and a new item counts on its own', () => {
    const first = summary([pr('a', 'failed')]);
    const seen = seenMarks([], first.items, true);
    assert.deepEqual(seenMarks(seen, first.items, false), seen);
    const second = summary([pr('a', 'failed'), pr('b', 'waiting')]);
    assert.equal(newOnly(second, seenMarks(seen, second.items, false)).attention, 1);
});

test('a change of status is new again', () => {
    let seen = seenMarks([], [pr('a', 'waiting')], true);
    // It passes, so it no longer needs you and is forgotten...
    seen = seenMarks(seen, [pr('a', 'done')], false);
    assert.deepEqual(seen, []);
    // ...and when it fails, it counts.
    assert.equal(newOnly(summary([pr('a', 'failed')]), seen).attention, 1);
});

test('overdue counts only new overdue tasks', () => {
    const tasks = {items: [pr('t1', 'failed'), pr('t2', 'waiting')], attention: 2, overdue: 1};
    const seen = seenMarks([], [pr('t1', 'failed')], true);
    const after = newOnly(tasks, seen);
    assert.equal(after.attention, 1);
    assert.equal(after.overdue, 0);
});

test('a row with no data is left alone', () => {
    assert.equal(newOnly(null, ['x']), null);
});

test('a row whose things were all seen is not empty, so its list stays in reach', () => {
    assert.equal(rowIsEmpty({count: 0, kind: 'idle', seen: 2}), false);
    assert.equal(rowIsEmpty({count: 0, kind: 'idle', seen: 0}), true);
});

test('damaged saved marks are treated as nothing seen', () => {
    const items = [pr('a', 'failed')];
    for (const bad of [null, 'x', 5, {a: 1}]) {
        assert.deepEqual(seenMarks(bad, items, true), ['a|failed']);
        assert.equal(newOnly(summary(items), bad).attention, 1);
    }
});
