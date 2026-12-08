import assert from 'node:assert/strict';
import {test} from 'node:test';

import {applyHookEvent, forgetOldSessions, herdrPanes, hookPane, hookValue, linkSessionsToHerdr, markSessionSeen, muxPanes, seeSessionsInHerdr, summarizeApp, SESSION_FORGET_MS} from '../sessions.js';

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

test('a working or blocked session back at the prompt goes idle, a done one stays done', () => {
    const idle = event('Notification', {notification_type: 'idle_prompt', message: 'Claude is waiting for your input'});
    for (const start of ['UserPromptSubmit', 'PermissionRequest']) {
        const sessions = new Map();
        applyHookEvent(sessions, 'claude', event(start), 1);
        applyHookEvent(sessions, 'claude', idle, 2);
        assert.equal(summarizeApp(sessions, 'claude').sessions[0].shown, 'idle');
    }
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', event('Stop'), 1);
    applyHookEvent(sessions, 'claude', idle, 2);
    assert.equal(summarizeApp(sessions, 'claude').sessions[0].shown, 'done');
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
        {source: 'herdr-tui', machine: null, pane: 't9', agent: 'claude', cwd: '/w'},
    ];
    const open = herdrPanes(muxPanes(agents));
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

test('sessions in Orca, agent-deck, cmux and Rex terminals are left out of their row', () => {
    const watched = '/tmp/herdr.sock';
    const ids = {orca: 'term_1', 'agent-deck': 'ad-7', cmux: 'S-UUID', rex: 'blk9'};
    assert.equal(hookPane('', '', watched, '', {orca: 'term_1'}), 'orca:term_1');
    assert.equal(hookPane('', '', watched, '', {'agent-deck': 'ad-7'}), 'agent-deck:ad-7');
    assert.equal(hookPane('', '', watched, '', {cmux: 'S-UUID'}), 'cmux:S-UUID');
    assert.equal(hookPane('', '', watched, '', {rex: 'blk9'}), 'rex:blk9');
    assert.equal(hookPane('', '', watched, '', {}), '');
    assert.equal(hookPane('w1:p1', '', watched, 't9', ids), 'w1:p1');
    const sessions = new Map();
    for (const [i, source] of Object.keys(ids).entries())
        applyHookEvent(sessions, 'claude', {session_id: `s${i}`, hook_event_name: 'Stop', cwd: '/w'}, 1, hookPane('', '', watched, '', {[source]: ids[source]}));
    applyHookEvent(sessions, 'claude', {session_id: 'plain', hook_event_name: 'Stop', cwd: '/w'}, 1, '');
    const agents = [
        {source: 'orca', machine: null, pane: 'term_1', handle: 'term_1', agent: 'claude', cwd: '/w'},
        {source: 'agent-deck', machine: null, pane: 'ad-7', agent: 'claude', cwd: ''},
        // cmux's agent is the session, its terminal is the surface.
        {source: 'cmux', machine: null, pane: 'sess-1', surface: 'S-UUID', agent: 'claude-code', cwd: '/w'},
        {source: 'rex', machine: null, pane: 'blk9', agent: 'claude', cwd: ''},
        {source: 'orca', machine: 'box', pane: 'term_2', handle: 'term_2', agent: 'claude', cwd: '/w'},
    ];
    const open = herdrPanes(muxPanes(agents));
    assert.deepEqual([...open].sort(), ['claude|agent-deck:ad-7', 'claude|cmux:S-UUID', 'claude|orca:term_1', 'claude|rex:blk9']);
    assert.deepEqual(summarizeApp(sessions, 'claude', open).sessions.map(s => s.key), ['claude|plain']);
    assert.equal(seeSessionsInHerdr(sessions, open), true);
    assert.equal([...sessions.values()].filter(s => s.seen).length, 4);
});

test('another program\'s terminal id does not match a herdr desktop one', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', {session_id: 'a', hook_event_name: 'Stop', cwd: '/w'}, 1, hookPane('', '', '', 't1', {}));
    const open = herdrPanes(muxPanes([{source: 'rex', machine: null, pane: 't1', agent: 'claude', cwd: ''}]));
    assert.equal(summarizeApp(sessions, 'claude', open).sessions.length, 1);
});

test('hook values keep only what the shell expanded', () => {
    // The Windows hook names the variable for Git Bash, cmd and PowerShell.
    assert.equal(hookValue('t9|%HC_TERMINAL_ID%|$env:HC_TERMINAL_ID'), 't9');
    assert.equal(hookValue('$HC_TERMINAL_ID|t9|$env:HC_TERMINAL_ID'), 't9');
    assert.equal(hookValue('|%HC_TERMINAL_ID%|t9'), 't9');
    assert.equal(hookValue('|%HC_TERMINAL_ID%|:HC_TERMINAL_ID'), '');
    assert.equal(hookValue('$HC_TERMINAL_ID|%HC_TERMINAL_ID%|$env:HC_TERMINAL_ID'), '');
    assert.equal(hookValue('C:\\Users\\a b\\herdr.sock|%X%|'), 'C:\\Users\\a b\\herdr.sock');
    assert.equal(hookPane('', '', '/s', '|%HC_TERMINAL_ID%|t9'), 'hc:t9');
});

test('a stale pane is only replaced for Codex, and Claude never moves', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'claude', {session_id: 'c', hook_event_name: 'Stop', cwd: '/w'}, 1, 'w1:p1');
    applyHookEvent(sessions, 'codex', {session_id: 'x', hook_event_name: 'Stop', cwd: '/w'}, 1, 'w1:p1');
    const agents = [
        {machine: null, agent: 'claude', pane: 'hc:t5', cwd: '/w'},
        {machine: null, agent: 'codex', pane: 'hc:t5', cwd: '/w'},
    ];
    // Claude sends the pane it runs in, so it is never moved.
    assert.equal(linkSessionsToHerdr(sessions, agents), true);
    assert.equal(sessions.get('claude|c').pane, 'w1:p1');
    // Codex hooks name the pane its app server started in, which can be any program's.
    assert.equal(sessions.get('codex|x').pane, 'hc:t5');
});

// Regression, 0.5.20: Codex's app server started in herdr TUI pane w16:p1 on
// an earlier day, so every Codex hook named that pane. Sessions resumed in
// herdr desktop terminals showed in the Codex row as unread, because the
// stale TUI pane could only be linked to another TUI pane.
test('a Codex session whose app server names an old herdr TUI pane joins its herdr desktop terminal', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'codex', {session_id: 'diss', hook_event_name: 'Stop', cwd: '/College-Notes'}, 1, 'w16:p1');
    applyHookEvent(sessions, 'codex', {session_id: 'ce', hook_event_name: 'Stop', cwd: '/CE5021'}, 1, 'w16:p1');
    const agents = muxPanes([
        {source: 'herdr-core', machine: null, pane: 't1c', agent: 'codex', cwd: '/College-Notes'},
        {source: 'herdr-core', machine: null, pane: 't1d', agent: 'codex', cwd: '/CE5021'},
    ]);
    assert.equal(linkSessionsToHerdr(sessions, agents), true);
    assert.equal(sessions.get('codex|diss').pane, 'hc:t1c');
    assert.equal(sessions.get('codex|ce').pane, 'hc:t1d');
    const open = herdrPanes(agents);
    assert.equal(seeSessionsInHerdr(sessions, open), true);
    assert.equal(summarizeApp(sessions, 'codex', open).sessions.length, 0);
});

test('a Codex session whose app server started outside every multiplexer joins the agent in its folder', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'codex', {session_id: 'x', hook_event_name: 'Stop', cwd: '/w'}, 1, '');
    const agents = [{machine: null, agent: 'codex', pane: 'orca:h1', cwd: '/w'}];
    assert.equal(linkSessionsToHerdr(sessions, agents), true);
    assert.equal(sessions.get('codex|x').pane, 'orca:h1');
    // No agent in its folder, or two, and it stays as it was.
    const alone = new Map();
    applyHookEvent(alone, 'codex', {session_id: 'y', hook_event_name: 'Stop', cwd: '/w'}, 1, '');
    assert.equal(linkSessionsToHerdr(alone, [...agents, {machine: null, agent: 'codex', pane: 'hc:t2', cwd: '/w'}]), false);
    assert.equal(linkSessionsToHerdr(alone, [{machine: null, agent: 'codex', pane: 'hc:t2', cwd: '/other'}]), false);
    assert.equal(alone.get('codex|y').pane, '');
});

// Regression: the folder fallback took a pane another session already matches
// exactly, so a blocked standalone Codex session vanished into a working one's pane.
test('the folder fallback does not take a pane another session already matches', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'codex', {session_id: 'work', hook_event_name: 'UserPromptSubmit', cwd: '/w'}, 1, 'hc:t1');
    applyHookEvent(sessions, 'codex', {session_id: 'solo', hook_event_name: 'PermissionRequest', cwd: '/w'}, 2, '');
    const agents = [{machine: null, agent: 'codex', pane: 'hc:t1', cwd: '/w'}];
    assert.equal(linkSessionsToHerdr(sessions, agents), false);
    assert.equal(sessions.get('codex|solo').pane, '');
    const open = herdrPanes(agents);
    const row = summarizeApp(sessions, 'codex', open);
    assert.deepEqual(row.sessions.map(s => [s.id, s.shown]), [['solo', 'blocked']]);
    assert.equal(row.attention, 1);
});

test('two unmatched sessions do not both link to the one pane in their folder', () => {
    const sessions = new Map();
    applyHookEvent(sessions, 'codex', {session_id: 'a', hook_event_name: 'Stop', cwd: '/w'}, 1, '');
    applyHookEvent(sessions, 'codex', {session_id: 'b', hook_event_name: 'Stop', cwd: '/w'}, 2, '');
    linkSessionsToHerdr(sessions, [{machine: null, agent: 'codex', pane: 'hc:t1', cwd: '/w'}]);
    assert.equal([...sessions.values()].filter(s => s.pane === 'hc:t1').length, 1);
});

// Regression: a hook with several identities must use the chosen multiplexer's.
test('a hook with several identities prefers the chosen multiplexer', () => {
    const ids = {orca: 'term_1', rex: 'blk9'};
    assert.equal(hookPane('', '', '/s', 't7', ids), 'hc:t7');
    assert.equal(hookPane('', '', '/s', 't7', ids, 'orca'), 'orca:term_1');
    assert.equal(hookPane('', '', '/s', 't7', ids, 'herdr-core'), 'hc:t7');
    assert.equal(hookPane('', '', '/s', 't7', ids, 'rex'), 'rex:blk9');
    // The chosen program's identity missing: the usual order.
    assert.equal(hookPane('', '', '/s', 't7', ids, 'cmux'), 'hc:t7');
    assert.equal(hookPane('w1:p1', '', '/s', 't7', ids, 'herdr-tui'), 'w1:p1');
});
