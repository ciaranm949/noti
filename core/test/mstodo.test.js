import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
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
    const end = new Date(2026, 11, 5).getTime();
    const now = new Date(2026, 11, 4, 10).getTime();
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

test('date only due dates compare as calendar dates west of UTC', () => {
    const script = `
        import * as m from ${JSON.stringify(new URL('../mstodo.js', import.meta.url).href)};
        const end = new Date(2026, 11, 5).getTime();
        const task = (id, day) => ({id, title: id, status: 'notStarted', dueDateTime: {dateTime: day + 'T00:00:00.0000000', timeZone: 'UTC'}});
        const out = m.parseTodo([{list: {}, tasks: [task('yesterday', '2026-12-03'), task('today', '2026-12-04'), task('tomorrow', '2026-12-05')]}], end - 3600000, end);
        console.log(out.items.map(i => i.id + ':' + i.status).join(','));`;
    const run = zone => execFileSync(process.execPath, ['--input-type=module', '-e', script], {env: {...process.env, TZ: zone}}).toString().trim();
    for (const zone of ['America/Los_Angeles', 'Pacific/Auckland', 'UTC'])
        assert.equal(run(zone), 'yesterday:failed,today:waiting', zone);
});
