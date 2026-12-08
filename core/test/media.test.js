import test from 'node:test';
import assert from 'node:assert/strict';
import {browserMedia, mediaPosition, mediaTime, mediaTitle, mprisMedia, pickMedia, updateMedia} from '../media.js';

test('playing wins and paused heartbeats preserve recent activity', () => {
    const a = {id: 'a', title: 'First', artist: 'Artist', position: 4, duration: 10, playing: true};
    const b = {id: 'b', title: 'Second', position: 2};
    let native = updateMedia(new Map(), [a], 1000);
    const browser = updateMedia(new Map(), [b], 3000);
    assert.equal(pickMedia(native, browser).id, 'a');
    assert.equal(mediaTitle(pickMedia(native)), 'First · Artist');
    native = updateMedia(native, [{...a, playing: false, position: 7}], 4000);
    native = updateMedia(native, [{...a, playing: false, position: 7}], 9000);
    assert.equal(pickMedia(native, browser).id, 'a');
    assert.equal(mediaPosition(pickMedia(native), 12000), 7);
    assert.equal(pickMedia(updateMedia(native, [], 13000), browser).id, 'b');
});

test('progress advances locally and clamps at the track length', () => {
    const player = pickMedia(updateMedia(new Map(), [{id: 'a', title: 'Song', position: 58, duration: 61, rate: 1.5, playing: true}], 1000));
    assert.equal(mediaPosition(player, 2000), 59.5);
    assert.equal(mediaTime(mediaPosition(player, 10000)), '1:01');
    assert.equal(mediaTime(3661), '1:01:01');
    assert.equal(mediaTime(null), '–:––');
});

test('MPRIS metadata and controls share the media model', () => {
    const player = mprisMedia('player', {Metadata: {'xesam:title': ' Song ', 'xesam:artist': ['One', 'Two'], 'mpris:length': 120e6},
        Position: 30e6, PlaybackStatus: 'Paused', CanControl: true, CanPlay: true, CanGoNext: true});
    assert.equal(mediaTitle(pickMedia(updateMedia(new Map(), [player]))), 'Song · One, Two');
    assert.equal(player.duration, 120);
    assert.deepEqual(player.commands, ['PlayPause', 'Next']);
    assert.equal(mprisMedia('player', {PlaybackStatus: 'Stopped'}), null);
});

test('browser IDs isolate tabs in different browser sessions', () => {
    const player = {tab: 1, title: 'Song'};
    assert.deepEqual(browserMedia({mediaClient: 'unknown', media: [player]}), []);
    const a = browserMedia({mediaClient: 'a'.repeat(32), media: [player]})[0];
    const b = browserMedia({mediaClient: 'b'.repeat(32), media: [player]})[0];
    assert.notEqual(a.id, b.id);
});
