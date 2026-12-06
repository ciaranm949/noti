import assert from 'node:assert/strict';
import {test} from 'node:test';

import {applyHookEvent, forgetOldSessions, herdrCorePanes, herdrPanes, hookPane, linkSessionsToHerdr, markSessionSeen, seeSessionsInHerdr, summarizeApp, SESSION_FORGET_MS} from '../sessions.js';

const event = (name, extra = {}) => ({hook_event_name: name, session_id: 's1', cwd: '/home/u/src/api', ...extra});

test('a turn goes working, waiting, working, done, then idle once seen', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', event('SessionStart'), 1);
    assert.equal(summarizeApp(sessions, 'claude').sessions[0].shown, 'idle');
    applyHookEvent(sessions, 'claude', event('UserPromptSubmit'), 2);
    assert.equal(summarizeApp(sessions, 'claude').working, 1);
    applyHookEvent(sessions, 'claude', event('PermissionRequest'), 3);
    assert.equal(summarizeApp(sessions, 'claude').attention, 1);
    applyHookEvent(sessions, 'claude', event('PostToolUse'), 4);
    assert.equal(summarizeApp(sessions, 'claude').sessions[0].shown, 'working');
    applyHookEvent(sessions, 'claude', event('Stop'), 5);
    const done = summarizeApp(sessions, 'claude');
    assert.equal(done.sessions[0].shown, 'done');
    assert.equal(done.attention, 1);
    assert.equal(done.sessions[0].title, 'api');
    markSessionSeen(sessions, 'claude|s1');
    assert.equal(summarizeApp(sessions, 'claude').sessions[0].shown, 'idle');
    assert.equal(summarizeApp(sessions, 'claude').attention, 0);
});

test('a new finished turn needs attention again after being seen', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'codex', event('Stop'), 1);
    markSessionSeen(sessions, 'codex|s1');
    applyHookEvent(sessions, 'codex', event('UserPromptSubmit'), 2);
    applyHookEvent(sessions, 'codex', event('Stop'), 3);
    assert.equal(summarizeApp(sessions, 'codex').attention, 1);
});

test('only permission notifications count as waiting', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', event('UserPromptSubmit'), 1);
    applyHookEvent(sessions, 'claude', event('Notification', {message: 'Claude is waiting for your input'}), 2);
    assert.equal(summarizeApp(sessions, 'claude').sessions[0].shown, 'working');
    applyHookEvent(sessions, 'claude', event('Notification', {message: 'Claude needs your permission to use Bash'}), 3);
    assert.equal(summarizeApp(sessions, 'claude').sessions[0].shown, 'blocked');
});

test('apps are kept apart, sessions end, old ones are forgotten', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', event('UserPromptSubmit'), 1);
    applyHookEvent(sessions, 'codex', event('UserPromptSubmit', {session_id: 's2'}), 1);
    assert.equal(summarizeApp(sessions, 'claude').sessions.length, 1);
    assert.equal(summarizeApp(sessions, 'codex').sessions.length, 1);
    applyHookEvent(sessions, 'claude', event('SessionEnd'), 2);
    assert.equal(summarizeApp(sessions, 'claude').sessions.length, 0);
    assert.equal(forgetOldSessions(sessions, 2 + SESSION_FORGET_MS), true);
    assert.equal(sessions.size, 0);
});

test('bad input is ignored', () => {
    const sessions = new Map();
    assert.equal(applyHookEvent(sessions, 'other', event('Stop'), 1), false);
    assert.equal(applyHookEvent(sessions, 'claude', {hook_event_name: 'Stop'}, 1), false);
    assert.equal(applyHookEvent(sessions, 'claude', null, 1), false);
    assert.equal(sessions.size, 0);
});

test('an unrelated hook event does not make a seen done session unseen again', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', {hook_event_name: 'Stop', session_id: 's', cwd: '/x'}, 1);
    markSessionSeen(sessions, 'claude|s');
    applyHookEvent(sessions, 'claude', {hook_event_name: 'Notification', notification_type: 'idle_prompt', session_id: 's', cwd: '/x'}, 2);
    assert.equal(sessions.get('claude|s').seen, true);
});

test('the herdr pane counts only from the herdr session Noti watches', () => {
    const watched = '/home/u/.config/herdr/herdr.sock';
    assert.equal(hookPane('w1:p1', watched, watched), 'w1:p1');
    assert.equal(hookPane('w1:p1', '', watched), 'w1:p1');
    assert.equal(hookPane('w1:p1', '/tmp/other.sock', watched), '');
    assert.equal(hookPane('', watched, watched), '');
    assert.equal(hookPane(undefined, undefined, watched), '');
});

test('a session in a herdr desktop terminal is left out of its row', () => {
    const watched = '/tmp/herdr.sock';
    assert.equal(hookPane('', '', watched, 't9'), 'hc:t9');
    assert.equal(hookPane('w1:p1', '', watched, 't9'), 'w1:p1');
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', {session_id: 'a', hook_event_name: 'Stop', cwd: '/w'}, 1000, hookPane('', '', watched, 't9'));
    applyHookEvent(sessions, 'codex', {session_id: 'b', hook_event_name: 'Stop', cwd: '/w'}, 1000, hookPane('', '', watched, 't3'));
    applyHookEvent(sessions, 'claude', {session_id: 'c', hook_event_name: 'Stop', cwd: '/w'}, 1000, '');
    const agents = [
        {source: 'herdr-core', machine: null, pane: 't9', agent: 'claude-code', cwd: '/w'},
        {source: 'herdr-core', machine: null, pane: 't3', agent: 'codex', cwd: '/w'},
        {source: 'herdr-core', machine: 'box', pane: 'box/t9', agent: 'claude-code', cwd: '/w'},
        {source: 'orca', machine: null, pane: 't9', agent: 'claude', cwd: '/w'},
    ];
    const open = herdrPanes(herdrCorePanes(agents));
    assert.deepEqual([...open].sort(), ['claude|hc:t9', 'codex|hc:t3']);
    assert.deepEqual(summarizeApp(sessions, 'claude', open).sessions.map(s => s.key), ['claude|c']);
    assert.equal(summarizeApp(sessions, 'codex', open).sessions.length, 0);
});

test('a session open in herdr is left out of its row, and shown again once its pane is gone', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', event('Stop'), 1, 'w1:p1');
    applyHookEvent(sessions, 'claude', event('Stop', {session_id: 's2'}), 1);
    applyHookEvent(sessions, 'codex', event('Stop', {session_id: 's3'}), 1, 'w1:p1');
    const open = herdrPanes([
        {machine: null, pane: 'w1:p1', agent: 'claude'},
        {machine: 'server', pane: 'w2:p1', agent: 'claude'},
        {machine: null, pane: 'w3:p1', agent: 'pi'},
    ]);
    assert.deepEqual([...open], ['claude|w1:p1']);
    const claude = summarizeApp(sessions, 'claude', open);
    assert.deepEqual(claude.sessions.map(s => s.id), ['s2']);
    assert.equal(claude.attention, 1);
    // A Codex session in the same pane is not the agent herdr shows there.
    assert.equal(summarizeApp(sessions, 'codex', open).sessions.length, 1);
    assert.equal(seeSessionsInHerdr(sessions, open), true);
    assert.equal(seeSessionsInHerdr(sessions, open), false);
    const back = summarizeApp(sessions, 'claude', new Set());
    assert.deepEqual(back.sessions.map(s => [s.id, s.shown]).sort(), [['s1', 'idle'], ['s2', 'done']]);
});

test('a session resumed outside herdr loses its pane', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', event('UserPromptSubmit'), 1, 'w1:p1');
    assert.equal(applyHookEvent(sessions, 'claude', event('UserPromptSubmit'), 2), true);
    assert.equal(sessions.get('claude|s1').pane, '');
});

test('a Codex session whose hook names a stale pane joins the herdr pane in its folder', () => {
    // Codex hooks run from its app server, which keeps the pane it started in.
    const sessions = new Map();
    applyHookEvent(sessions, 'codex', {session_id: 's', hook_event_name: 'Stop', cwd: '/work/a'}, 1, 'w16:p1');
    const agents = [
        {machine: null, agent: 'codex', pane: 'w1Z:p1', cwd: '/work/a'},
        {machine: null, agent: 'codex', pane: 'wW:p1', cwd: '/work/b'},
    ];
    assert.equal(linkSessionsToHerdr(sessions, agents), true);
    assert.equal(sessions.get('codex|s').pane, 'w1Z:p1');
    assert.equal(summarizeApp(sessions, 'codex', herdrPanes(agents)).sessions.length, 0);
    // Two panes in the same folder are left alone, as is a pane herdr knows.
    sessions.get('codex|s').pane = 'gone:p1';
    assert.equal(linkSessionsToHerdr(sessions, [...agents, {machine: null, agent: 'codex', pane: 'x:p1', cwd: '/work/a'}]), false);
    sessions.get('codex|s').pane = 'wW:p1';
    assert.equal(linkSessionsToHerdr(sessions, agents), false);
});
