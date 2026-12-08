import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

test('the browser bridge reads Media Session progress and sends controls to the page handler', () => {
    const source = readFileSync(new URL('../../chrome-extension/media-page.js', import.meta.url), 'utf8');
    const document = new EventTarget();
    document.querySelectorAll = () => [];
    let now = 100;
    let next = 0;
    const session = {
        metadata: {title: 'Song', artist: 'Artist', artwork: []},
        playbackState: 'playing', setActionHandler() {}, setPositionState() {},
    };
    runInNewContext(source, {document, navigator: {mediaSession: session}, performance: {now: () => now}, CustomEvent});
    session.setActionHandler('nexttrack', () => next++);
    session.setPositionState({duration: 120, position: 15, playbackRate: 1.5});

    let state;
    document.addEventListener('noti-media-state', event => { state = JSON.parse(event.detail); });
    const read = () => document.dispatchEvent(new Event('noti-media-read'));
    now = 2100;
    read();
    assert.equal(state.title, 'Song');
    assert.equal(state.position, 18);
    assert.deepEqual(state.commands, ['Next']);
    document.dispatchEvent(new CustomEvent('noti-media-command', {detail: 'Next'}));
    assert.equal(next, 1);

    session.playbackState = 'paused';
    read();
    now = 9100;
    read();
    assert.equal(state.position, 18);
});
