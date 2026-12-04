import assert from 'node:assert/strict';
import {test} from 'node:test';

import {applyHookEvent, forgetOldSessions, markSessionSeen, summarizeApp, SESSION_FORGET_MS} from '../sessions.js';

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
