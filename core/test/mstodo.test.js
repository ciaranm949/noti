import test from 'node:test';
import assert from 'node:assert/strict';
import * as m from '../mstodo.js';

test('sign in requests', () => {
    assert.match(m.mstodoDeviceBody('abc'), /client_id=abc&scope=Tasks\.Read\+offline_access/);
    assert.match(m.mstodoPollBody('abc', 'dev'), /grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Adevice_code&device_code=dev/);
    assert.match(m.mstodoRefreshBody('abc', 'r'), /grant_type=refresh_token&refresh_token=r/);
    assert.match(m.mstodoTasksUrl('a/b'), /lists\/a%2Fb\/tasks\?\$filter=status%20ne%20'completed'|status%20ne%20%27completed%27/);
});

test('device code and token replies', () => {
    const code = m.parseDeviceCode({device_code: 'd', user_code: 'ABC123', verification_uri: 'https://microsoft.com/devicelogin', interval: 1, expires_in: 900});
    assert.deepEqual([code.userCode, code.interval], ['ABC123', 2]);
    assert.throws(() => m.parseDeviceCode({error_description: 'AADSTS70002: bad\r\nTrace'}), /AADSTS70002: bad/);
    assert.throws(() => m.parseDeviceCode({device_code: 'd', user_code: 'x', verification_uri: 'http://evil'}), /no sign in code/);
    assert.equal(m.parseTokenReply({error: 'authorization_pending'}).state, 'pending');
    assert.equal(m.parseTokenReply({error: 'slow_down'}).state, 'slow');
    assert.equal(m.parseTokenReply({error: 'expired_token', error_description: 'gone'}).message, 'gone');
    const ok = m.parseTokenReply({access_token: 'a', refresh_token: 'r', expires_in: 3599});
    assert.deepEqual([ok.state, ok.accessToken, ok.refreshToken], ['ok', 'a', 'r']);
});

test('tasks due today or earlier', () => {
    const end = Date.parse('2026-12-05T00:00:00Z');
    const now = Date.parse('2026-12-04T10:00:00Z');
    const lists = [{list: {displayName: 'Work'}, tasks: [
        {id: '1', title: 'Late', status: 'notStarted', dueDateTime: {dateTime: '2026-12-02T00:00:00.0000000', timeZone: 'UTC'}},
        {id: '2', title: 'Today', status: 'notStarted', dueDateTime: {dateTime: '2026-12-04T00:00:00.0000000', timeZone: 'UTC'}},
        {id: '3', title: 'Tomorrow', status: 'notStarted', dueDateTime: {dateTime: '2026-12-05T00:00:00.0000000', timeZone: 'UTC'}},
        {id: '4', title: 'Done', status: 'completed', dueDateTime: {dateTime: '2026-12-01T00:00:00.0000000', timeZone: 'UTC'}},
        {id: '5', title: 'No date', status: 'notStarted'},
    ]}];
    const out = m.parseTodo(lists, now, end);
    assert.deepEqual(out.items.map(i => `${i.title}:${i.status}`), ['Late:failed', 'Today:waiting']);
    assert.equal(out.overdue, 1);
});
