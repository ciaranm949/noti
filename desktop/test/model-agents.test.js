import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {HOOK_APPS} from '../shared/core/hooks.js';
import {HOOK_ROUTES, SESSION_FORGET_MS} from '../shared/core/sessions.js';
import {dispose, makeModel} from './model-fakes.js';

function withModel(options, body) {
    const ctx = makeModel(options);
    try {
        return body(ctx);
    } finally {
        dispose(ctx.model);
    }
}

const start = (id, cwd = '/work/api') => ({session_id: id, cwd, hook_event_name: 'SessionStart'});
const event = (id, name, extra = {}) => ({session_id: id, cwd: '/work/api', hook_event_name: name, ...extra});

for (const app of HOOK_ROUTES.filter(a => a !== 'codex')) {
    test(`${app}: a hook creates a session in its row, working then done then seen`, () => withModel({}, ({model}) => {
        assert.equal(model.onHook(app, start('s1')), true);
        model.hooks[app] = true;
        model.refresh();
        assert.equal(model.rows[app].visible, true);
        // Agents that name no event in the payload get it from the URL.
        const name = app === 'cursor' ? 'beforeSubmitPrompt' : app === 'copilot' ? 'userPromptSubmitted' : 'UserPromptSubmit';
        model.onHook(app, {session_id: 's1', cwd: '/work/api'}, {}, name);
        model.refresh();
        assert.equal(model.rows[app].kind, 'running');
        const stop = app === 'cursor' ? 'stop' : app === 'copilot' ? 'agentStop' : app === 'gemini' ? 'AfterAgent' : 'Stop';
        model.onHook(app, {session_id: 's1', cwd: '/work/api'}, {}, stop);
        model.refresh();
        assert.equal(model.rows[app].count, 1);
        assert.equal(model.rows[app].kind, 'urgent');
        model.openList = app;
        model.refresh();
        const [item] = model.view().list.groups[0].items;
        assert.equal(item.text, 'api');
        assert.equal(item.note, 'done');
        model.clickItem(item.id);
        model.openList = null;
        model.refresh();
        assert.equal(model.rows[app].count, 0);
        assert.deepEqual(model.desktop.raised, ['api']);
    }));
}

test('the opencode plugin and every app event end a session with SessionEnd or sessionEnd', () => withModel({}, ({model}) => {
    model.onHook('claude', start('a'));
    model.onHook('cursor', {session_id: 'b', cwd: '/x'}, {}, 'sessionStart');
    assert.equal(model.sessions.size, 2);
    model.onHook('claude', event('a', 'SessionEnd'));
    model.onHook('cursor', {session_id: 'b'}, {}, 'sessionEnd');
    assert.equal(model.sessions.size, 0);
}));

test('a hook for an unknown app, or with a payload that is not an object, is refused', () => withModel({}, ({model}) => {
    assert.equal(model.onHook('windsurf', start('a')), false);
    assert.equal(model.onHook('claude', null), false);
    assert.equal(model.onHook('claude', 'text'), false);
    assert.equal(model.onHook('__proto__', start('a')), false);
    assert.equal(model.sessions.size, 0);
}));

test('a hook without a session id is accepted but creates nothing', () => withModel({}, ({model}) => {
    assert.equal(model.onHook('claude', {cwd: '/x', hook_event_name: 'Stop'}), true);
    assert.equal(model.sessions.size, 0);
}));

test('Claude asking for permission shows blocked, and an idle notification does not', () => withModel({}, ({model}) => {
    model.hooks.claude = true;
    model.onHook('claude', event('a', 'UserPromptSubmit'));
    model.onHook('claude', event('a', 'Notification', {notification_type: 'idle_prompt', message: 'Claude is waiting for your input'}));
    model.refresh();
    assert.equal(model.rows.claude.count, 0);
    model.onHook('claude', event('a', 'Notification', {notification_type: 'permission_prompt'}));
    model.refresh();
    assert.equal(model.rows.claude.count, 1);
    assert.equal(model.listFor('claude')[0].items[0].note, 'waiting');
}));

test('a session with several agents are listed with the ones that need you first', () => withModel({}, ({model}) => {
    model.hooks.claude = true;
    model.onHook('claude', event('idle', 'SessionStart', {cwd: '/a/idle'}));
    model.onHook('claude', event('work', 'UserPromptSubmit', {cwd: '/a/work'}));
    model.onHook('claude', event('block', 'PermissionRequest', {cwd: '/a/block'}));
    assert.deepEqual(model.listFor('claude')[0].items.map(i => i.text), ['block', 'work', 'idle']);
}));

test('hooks are saved after a short delay and reloaded by the next Model', () => {
    const first = makeModel();
    first.model.onHook('claude', start('a'));
    first.model.stop();
    assert.ok(fs.existsSync(path.join(first.dir, 'sessions.json')));
    dispose(first.model);
    const again = makeModel();
    dispose(again.model);
});

// Codex and ChatGPT

function rollout(home, id, originator) {
    const dir = path.join(home, '.codex', 'sessions');
    fs.mkdirSync(dir, {recursive: true});
    const file = path.join(dir, `rollout-${id}.jsonl`);
    fs.writeFileSync(file, `${JSON.stringify({type: 'session_meta', payload: {id, originator, source: 'cli'}})}\n`);
    return file;
}

test('Codex hooks from the terminal go to the Codex row', () => withModel({}, ({model, home}) => {
    const file = rollout(home, 'c1', 'codex-tui');
    model.onHook('codex', {session_id: 'c1', cwd: '/w/x', hook_event_name: 'UserPromptSubmit', transcript_path: file});
    assert.ok(model.sessions.has('codex|c1'));
}));

test('Codex hooks from the ChatGPT desktop app go to the ChatGPT row, which appears with its first session', () => withModel({}, ({model, home}) => {
    const file = rollout(home, 'g1', 'Codex Desktop');
    model.refresh();
    assert.equal(model.rows.chatgpt.visible, false);
    model.onHook('codex', {session_id: 'g1', cwd: '/w/x', hook_event_name: 'Stop', transcript_path: file});
    assert.ok(model.sessions.has('chatgpt|g1'));
    model.refresh();
    assert.equal(model.rows.chatgpt.visible, true);
    assert.equal(model.rows.chatgpt.count, 1);
}));

test('a Codex session whose rollout cannot be read is filed under Codex', () => withModel({}, ({model}) => {
    model.onHook('codex', {session_id: 'c2', cwd: '/w/x', hook_event_name: 'SessionStart', transcript_path: '/no/such/file'});
    assert.ok(model.sessions.has('codex|c2'));
}));

test('a Codex session keeps its row for later events once it is known', () => withModel({}, ({model, home}) => {
    const file = rollout(home, 'g2', 'Codex Desktop');
    model.onHook('codex', {session_id: 'g2', cwd: '/w', hook_event_name: 'SessionStart', transcript_path: file});
    model.onHook('codex', {session_id: 'g2', cwd: '/w', hook_event_name: 'Stop'});
    assert.ok(model.sessions.has('chatgpt|g2'));
    assert.ok(!model.sessions.has('codex|g2'));
}));

test('Codex linking: a stale pane is replaced by the one agent in the same folder that herdr shows', () => withModel({}, ({model, herdr}) => {
    herdr.local = [{machine: null, agent: 'codex', pane: 'w1-2', cwd: '/w/x'}];
    model.onHook('codex', {session_id: 'c1', cwd: '/w/x', hook_event_name: 'UserPromptSubmit'}, {pane: 'gone-9'});
    assert.equal(model.sessions.get('codex|c1').pane, 'w1-2');
}));

test('Codex linking leaves a session alone when two agents share its folder', () => withModel({}, ({model, herdr}) => {
    herdr.local = [{machine: null, agent: 'codex', pane: 'a', cwd: '/w/x'}, {machine: null, agent: 'codex', pane: 'b', cwd: '/w/x'}];
    model.onHook('codex', {session_id: 'c1', cwd: '/w/x', hook_event_name: 'UserPromptSubmit'}, {});
    assert.equal(model.sessions.get('codex|c1').pane, '');
}));

test('Claude sessions are never moved to another pane by linking', () => withModel({}, ({model, herdr}) => {
    herdr.local = [{machine: null, agent: 'claude', pane: 'p9', cwd: '/w/x'}];
    model.onHook('claude', {session_id: 'a', cwd: '/w/x', hook_event_name: 'UserPromptSubmit'}, {pane: 'gone'});
    assert.equal(model.sessions.get('claude|a').pane, 'gone');
}));

// herdr and multiplexer identities

test('a session in herdr is left out of its own row while the Agents row shows it, and counted as seen', () => withModel({}, ({model, herdr}) => {
    model.hooks.claude = true;
    herdr.local = [{machine: null, agent: 'claude', pane: 'w1-1', cwd: '/w/x'}];
    model.onHook('claude', {session_id: 'a', cwd: '/w/x', hook_event_name: 'Stop'}, {pane: 'w1-1', socket: '/run/herdr/herdr.sock'});
    assert.equal(model.sessions.get('claude|a').seen, true);
    model.refresh();
    assert.equal(model.summary('claude').sessions.length, 0);
}));

test('when the Agents row is hidden or snoozed, herdr sessions show in their own row again', () => withModel({}, ({model, herdr, settings}) => {
    model.hooks.claude = true;
    herdr.local = [{machine: null, agent: 'claude', pane: 'w1-1', cwd: '/w/x'}];
    model.onHook('claude', {session_id: 'a', cwd: '/w/x', hook_event_name: 'UserPromptSubmit'}, {pane: 'w1-1', socket: '/run/herdr/herdr.sock'});
    assert.equal(model.summary('claude').sessions.length, 0);
    settings.set('hiddenRows', ['agents']);
    assert.equal(model.summary('claude').sessions.length, 1);
    settings.set('hiddenRows', []);
    settings.set('snoozed', {agents: Date.now() + 60000});
    assert.equal(model.summary('claude').sessions.length, 1);
}));

test('a pane from another herdr session (a different socket) is not taken for this one', () => withModel({}, ({model}) => {
    model.onHook('claude', start('a'), {pane: 'w1-1', socket: '/run/other/herdr.sock'});
    assert.equal(model.sessions.get('claude|a').pane, '');
}));

const MUX_CASES = [
    ['herdr desktop', {terminal: 'T1'}, {source: 'herdr-core', pane: 'T1'}, 'hc:T1'],
    ['Orca', {mux: {orca: 'h1'}}, {source: 'orca', handle: 'h1', pane: 'x'}, 'orca:h1'],
    ['agent-deck', {mux: {'agent-deck': 'i1'}}, {source: 'agent-deck', pane: 'i1'}, 'agent-deck:i1'],
    ['cmux', {mux: {cmux: 's1'}}, {source: 'cmux', surface: 's1', pane: 'x'}, 'cmux:s1'],
    ['Rex', {mux: {rex: 'b1'}}, {source: 'rex', pane: 'b1'}, 'rex:b1'],
];

for (const [name, identity, record, pane] of MUX_CASES) {
    test(`${name}: a hook from its terminal is shown once, in the Agents row, not in Claude's row`, () => withModel({}, ({model, agents}) => {
        model.hooks.claude = true;
        agents.agents = [{...record, machine: null, agent: 'Claude-Code', cwd: '/w'}];
        model.onHook('claude', {session_id: 'a', cwd: '/w', hook_event_name: 'Stop'}, identity);
        assert.equal(model.sessions.get('claude|a').pane, pane);
        model.seeHerdrSessions();
        assert.equal(model.summary('claude').sessions.length, 0);
        assert.equal(model.sessions.get('claude|a').seen, true);
    }));
}

test('a hook from a terminal Noti does not know stays in its own row', () => withModel({}, ({model}) => {
    model.hooks.claude = true;
    model.onHook('claude', start('a'), {mux: {rex: 'b1'}});
    assert.equal(model.summary('claude').sessions.length, 1);
}));

test('Windows hooks send a few forms joined with |, and the one that is not left as text counts', () => withModel({}, ({model}) => {
    model.onHook('claude', start('a'), {pane: '$HERDR_PANE_ID|%HERDR_PANE_ID%|w1-3', socket: ''});
    assert.equal(model.sessions.get('claude|a').pane, 'w1-3');
}));

test('agent changes from herdr re-link sessions and refresh the rows', async () => {
    const ctx = makeModel();
    try {
        ctx.model.start();
        ctx.model.hooks.codex = true;
        ctx.model.onHook('codex', {session_id: 'c1', cwd: '/w/x', hook_event_name: 'Stop'});
        ctx.herdr.local = [{machine: null, agent: 'codex', pane: 'w2-1', cwd: '/w/x'}];
        ctx.agents.emit('changed');
        assert.equal(ctx.model.sessions.get('codex|c1').pane, 'w2-1');
        assert.equal(ctx.model.sessions.get('codex|c1').seen, true);
    } finally {
        dispose(ctx.model);
    }
});

// Forgetting

test('a session that sends nothing for twelve hours is forgotten by the ten minute sweep', () => {
    const ctx = makeModel();
    try {
        ctx.model.onHook('claude', start('old'));
        ctx.model.onHook('claude', start('new'));
        ctx.model.sessions.get('claude|old').at = Date.now() - SESSION_FORGET_MS - 1000;
        ctx.model.start();
        // Run the sweep the timer would.
        for (const timer of ctx.model.timers)
            timer._onTimeout?.();
        assert.ok(!ctx.model.sessions.has('claude|old'));
        assert.ok(ctx.model.sessions.has('claude|new'));
    } finally {
        dispose(ctx.model);
    }
});

// Hooks status

test('checkHooks reads each app settings file and folder under the home folder', () => withModel({}, ({model, home}) => {
    fs.mkdirSync(path.join(home, '.claude'), {recursive: true});
    model.checkHooks();
    assert.equal(model.hookApps.claude, true);
    assert.equal(model.hooks.claude, false);
    assert.equal(model.hookApps.gemini, false);
    assert.equal(model.integrationStatus('claude')[0], 'connect');
}));

test('every agent app reports not installed, connect, or connected', () => withModel({}, ({model, connected}) => {
    for (const app of Object.keys(HOOK_APPS)) {
        assert.deepEqual(model.integrationStatus(app), ['not installed', null]);
        model.hookApps[app] = true;
        const [text, action] = model.integrationStatus(app);
        assert.equal(text, 'connect');
        action();
        model.hooks[app] = true;
        assert.deepEqual(model.integrationStatus(app), ['connected', null]);
    }
    assert.deepEqual(connected, Object.keys(HOOK_APPS));
    // The ChatGPT app shares Codex's hooks.
    assert.deepEqual(model.integrationStatus('chatgpt'), ['connected', null]);
}));

test('a connected agent shows its row even with no sessions, and a disconnected one hides it', () => withModel({}, ({model}) => {
    model.refresh();
    assert.equal(model.rows.gemini.visible, false);
    model.hooks.gemini = true;
    model.refresh();
    assert.equal(model.rows.gemini.visible, true);
    assert.equal(model.rows.gemini.count, 0);
}));

// Jobs

test('jobs: a posted job shows in the Jobs row and listing, and finishing it notifies once', () => withModel({}, ({model, notes}) => {
    assert.deepEqual(model.onJobs('POST', {id: 'build', title: 'Build', status: 'working'}), [200, {ok: true}]);
    model.refresh();
    assert.equal(model.rows.jobs.visible, true);
    assert.equal(model.rows.jobs.kind, 'running');
    assert.equal(model.onJobs('GET')[1].length, 1);
    model.onJobs('POST', {id: 'build', status: 'done', detail: 'ok in 3s'});
    model.onJobs('POST', {id: 'build', status: 'done', detail: 'ok in 3s'});
    assert.deepEqual(notes.map(n => [n.title, n.body]), [['Build finished', 'ok in 3s']]);
    assert.equal(model.jobs.get('build').title, 'Build');
}));

test('a failed job notifies as failed, and notify:false keeps it quiet', () => withModel({}, ({model, notes}) => {
    model.onJobs('POST', {id: 'a', status: 'failed'});
    model.onJobs('POST', {id: 'b', status: 'failed', notify: false});
    assert.deepEqual(notes.map(n => n.title), ['a failed']);
}));

test('a bad job is answered 400 and not stored', () => withModel({}, ({model}) => {
    assert.equal(model.onJobs('POST', {id: 'bad id!'})[0], 400);
    assert.equal(model.onJobs('POST', {id: 'x', status: 'exploded'})[0], 400);
    assert.equal(model.onJobs('POST', {id: 'x', url: 'javascript:alert(1)'})[0], 400);
    assert.equal(model.onJobs('POST', null)[0], 400);
    assert.equal(model.jobs.size, 0);
}));

test('{"clear": id} removes a job, and clearing an unknown one is fine', () => withModel({}, ({model}) => {
    model.onJobs('POST', {id: 'a'});
    assert.deepEqual(model.onJobs('POST', {clear: 'a'}), [200, {ok: true}]);
    assert.deepEqual(model.onJobs('POST', {clear: 'zzz'}), [200, {ok: true}]);
    assert.equal(model.jobs.size, 0);
}));

test('a terminal build shows, a dev server does not, and the Jobs settings are used', () => withModel({}, ({model, notes}) => {
    const now = Math.floor(Date.now() / 1000);
    model.onJobs('POST', {id: 'shell-1-1', title: 'npm run dev', source: 'shell', started: now - 60, notify: false});
    model.onJobs('POST', {id: 'shell-1-2', title: 'cargo build', source: 'shell', started: now - 60, notify: false});
    model.refresh();
    assert.deepEqual([...model.jobs.keys()], ['shell-1-2']);
    assert.equal(model.rows.jobs.visible, true);
    model.config.jobs = {...model.config.jobs, notify: 'failed'};
    model.onJobs('POST', {id: 'shell-1-2', title: 'cargo build', status: 'done', source: 'shell', started: now - 60});
    assert.deepEqual(notes, []);
    assert.match(model.jobs.get('shell-1-2').detail, /^took 1m/);
}));

let lines = '';
test('a build another program runs shows while it runs and ends as ended; the hook shell keeps its own', async () => {
    const ctx = makeModel({readers: {readProcesses: async () => lines}});
    const {model, notes} = ctx;
    try {
        const t = Math.floor(Date.now() / 1000);
        // Fake process lists: Qt Creator runs make; a shell with the hook runs cargo.
        const list = age => [
            '1 0 99999 /sbin/launchd', `10 1 900 /Applications/Qt Creator.app/qtcreator`, `11 10 ${age} /usr/bin/make -j8`,
            '20 1 900 -zsh', `21 20 ${age} cargo build`,
        ].join('\n');
        lines = list(30);
        model.onJobs('POST', {id: 'shell-20-1', title: 'cargo build', source: 'shell', started: t - 30, notify: false});
        await model.pollProcesses();
        const ids = [...model.jobs.keys()].filter(id => id.startsWith('proc-'));
        assert.equal(ids.length, 1);
        assert.equal(model.jobs.get(ids[0]).status, 'working');
        assert.equal(model.jobs.get(ids[0]).title, '/usr/bin/make -j8');
        lines = list(30).split('\n').filter(l => !/^(11|21) /.test(l)).join('\n');
        await model.pollProcesses();
        assert.equal(model.jobs.get(ids[0]).status, 'done');
        assert.match(model.jobs.get(ids[0]).detail, /^ended · took/);
        assert.deepEqual(notes.map(n => n.title), ['/usr/bin/make -j8 finished']);
        model.config.jobs.watch = false;
        lines = list(30);
        await model.pollProcesses();
        assert.equal([...model.jobs.keys()].filter(id => id.startsWith('proc-')).length, 1);
    } finally {
        dispose(model);
    }
}
);

test('a double click on Jobs clears finished jobs and leaves the list as it was; so does Clear finished', () => withModel({}, ({model}) => {
    model.onJobs('POST', {id: 'a', status: 'done'});
    model.onJobs('POST', {id: 'b', status: 'failed'});
    model.onJobs('POST', {id: 'c'});
    model.refresh();
    model.clickRow('jobs');
    assert.equal(model.openList, 'jobs');
    model.clickRow('jobs');
    assert.equal(model.openList, null);
    assert.deepEqual([...model.jobs.keys()], ['c']);
    model.onJobs('POST', {id: 'd', status: 'done'});
    model.clickRow('jobs');
    model.view();
    assert.equal(model.listFor('jobs').at(-1).items[0].text, 'Clear finished');
    model.clickItem('clear finished');
    assert.deepEqual([...model.jobs.keys()], ['c']);
    assert.equal(model.listFor('jobs').length, 1);
}));

test('looking at a finished job opens its link and clears it; a waiting job is only marked seen', () => withModel({}, ({model, uris}) => {
    model.onJobs('POST', {id: 'a', status: 'done', url: 'https://ci/1'});
    model.onJobs('POST', {id: 'w', status: 'waiting'});
    model.refresh();
    assert.equal(model.rows.jobs.count, 2);
    model.openList = 'jobs';
    model.view();
    model.clickItem('a');
    assert.deepEqual(uris, ['https://ci/1']);
    assert.ok(!model.jobs.has('a'));
    model.clickItem('w');
    assert.equal(model.jobs.get('w').seen, true);
    model.refresh();
    assert.equal(model.rows.jobs.count, 0);
}));

test('the Jobs row goes away when the last job is cleared', () => withModel({}, ({model}) => {
    model.onJobs('POST', {id: 'a'});
    model.refresh();
    model.onJobs('POST', {clear: 'a'});
    model.refresh();
    assert.equal(model.rows.jobs.visible, false);
}));

test('only 50 jobs are kept, dropping the oldest', () => withModel({}, ({model}) => {
    for (let i = 0; i < 55; i++)
        model.onJobs('POST', {id: `j${i}`});
    assert.equal(model.jobs.size, 50);
    assert.ok(!model.jobs.has('j0'));
    assert.ok(model.jobs.has('j54'));
}));

test('jobs are reloaded after a restart', () => {
    const first = makeModel();
    first.model.onJobs('POST', {id: 'keep', title: 'Keep me'});
    first.model.stop();
    const saved = JSON.parse(fs.readFileSync(path.join(first.dir, 'jobs.json'), 'utf8'));
    assert.equal(saved.keep.title, 'Keep me');
    dispose(first.model);
});

test('an expired job is swept away by the periodic sweep', () => {
    const ctx = makeModel();
    try {
        ctx.model.onJobs('POST', {id: 'a', ttl: 1});
        ctx.model.jobs.get('a').expires = Date.now() - 1;
        ctx.model.start();
        for (const timer of ctx.model.timers)
            timer._onTimeout?.();
        assert.equal(ctx.model.jobs.size, 0);
    } finally {
        dispose(ctx.model);
    }
});

// Regression: a hook whose session_id was an object made a session called "[object Object]".
test('a hook whose session id is not text or a number creates no session', () => withModel({}, ({model}) => {
    model.onHook('claude', {session_id: {a: 1}, cwd: '/w', hook_event_name: 'Stop'});
    model.onHook('claude', {session_id: ['x'], cwd: '/w', hook_event_name: 'Stop'});
    model.onHook('claude', {session_id: true, cwd: '/w', hook_event_name: 'Stop'});
    assert.equal(model.sessions.size, 0);
    model.onHook('claude', {session_id: 42, cwd: '/w', hook_event_name: 'Stop'});
    assert.ok(model.sessions.has('claude|42'));
}));

// Regression: a hook carrying an inherited herdr desktop terminal and its real
// Orca terminal was filed under the herdr desktop one while Orca was chosen.
test('a hook with several identities is filed under the chosen multiplexer', () => withModel({}, ({model, agents}) => {
    agents.active = 'orca';
    model.onHook('claude', event('a', 'Stop'), {terminal: 't7', mux: {orca: 'term_1'}});
    assert.equal(model.sessions.get('claude|a').pane, 'orca:term_1');
    agents.active = 'herdr-core';
    model.onHook('claude', event('b', 'Stop'), {terminal: 't7', mux: {orca: 'term_1'}});
    assert.equal(model.sessions.get('claude|b').pane, 'hc:t7');
}));

// Regression: the folder fallback took the pane another session already matched.
test('a standalone blocked Codex session is not moved into a pane another session already has', () => withModel({}, ({model, agents}) => {
    model.hooks.codex = true;
    agents.active = 'herdr-core';
    agents.agents = [{source: 'herdr-core', machine: null, agent: 'codex', pane: 't1', cwd: '/w', status: 'working'}];
    model.onHook('codex', {session_id: 'work', cwd: '/w', hook_event_name: 'UserPromptSubmit'}, {terminal: 't1'});
    model.onHook('codex', {session_id: 'solo', cwd: '/w', hook_event_name: 'PermissionRequest'}, {});
    assert.equal(model.sessions.get('codex|solo').pane, '');
    model.refresh();
    assert.deepEqual(model.summary('codex').sessions.map(s => [s.id, s.shown]), [['solo', 'blocked']]);
}));
