import assert from 'node:assert/strict';
import test from 'node:test';

import {FullscreenWatcher} from '../lib/fullscreen-watcher.js';
import {waitFor} from './support.js';

const node = (code) => ({file: process.execPath, args: ['-e', code]});

test('the watcher keeps the latest rectangle the helper printed', async () => {
    const w = new FullscreenWatcher(node(`console.log('10 20 2 16'); console.log('30 40 2 16'); setInterval(()=>{}, 1000)`));
    try {
        w.start();
        await waitFor(() => w.rectangle?.x === 30);
        assert.deepEqual(w.rectangle, {x: 30, y: 40, width: 2, height: 16});
    } finally {
        w.stop();
    }
});

test('a line that is not a rectangle means no fullscreen window', async () => {
    const w = new FullscreenWatcher(node(`console.log('10 20 2 16'); setTimeout(()=>console.log('none'), 50); setInterval(()=>{}, 1000)`));
    try {
        w.start();
        await waitFor(() => w.rectangle !== null);
        await waitFor(() => w.rectangle === null);
    } finally {
        w.stop();
    }
});

test('a line split over two chunks is read whole', async () => {
    const w = new FullscreenWatcher(node(`process.stdout.write('5 6 '); setTimeout(()=>process.stdout.write('7 8\\n'), 50); setInterval(()=>{}, 1000)`));
    try {
        w.start();
        await waitFor(() => w.rectangle?.height === 8);
        assert.deepEqual(w.rectangle, {x: 5, y: 6, width: 7, height: 8});
    } finally {
        w.stop();
    }
});

test('stop ends the helper, clears the cursor, and starting twice runs one helper', async () => {
    const w = new FullscreenWatcher(node(`console.log('1 2 3 4'); setInterval(()=>{}, 1000)`));
    w.start();
    const first = w.child;
    w.start();
    assert.equal(w.child, first);
    await waitFor(() => w.rectangle);
    w.stop();
    assert.equal(w.rectangle, null);
    assert.equal(w.child, null);
    await waitFor(() => first.exitCode !== null || first.signalCode !== null);
});

test('a helper that cannot start does not throw, and gives no cursor', async () => {
    const w = new FullscreenWatcher({file: '/no/such/helper', args: []});
    w.start();
    await waitFor(() => w.child === null);
    assert.equal(w.rectangle, null);
    w.stop();
});

test('a helper that stops is started again, a few times, then left off', async () => {
    const w = new FullscreenWatcher(node('process.exit(1)'), 100);
    const starts = [];
    w.start();
    starts.push(w.child);
    // Each restart waits 100 ms here.
    for (let round = 0; round < 3; round++) {
        await waitFor(() => w.child !== null && !starts.includes(w.child), {timeout: 6000});
        starts.push(w.child);
    }
    await waitFor(() => w.child === null, {timeout: 3000});
    await new Promise(resolve => setTimeout(resolve, 400));
    assert.equal(w.child, null, 'the fourth stop is not restarted');
    assert.equal(starts.length, 4);
    w.stop();
});

test('stop before the restart timer fires keeps the helper off', async () => {
    const w = new FullscreenWatcher(node('process.exit(1)'), 300);
    w.start();
    await waitFor(() => w.child === null, {timeout: 5000});
    w.stop();
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.equal(w.child, null);
});

test('with no command the watcher does nothing', () => {
    const w = new FullscreenWatcher(null);
    w.start();
    assert.equal(w.child, null);
    w.stop();
});
