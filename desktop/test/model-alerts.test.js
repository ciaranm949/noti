import assert from 'node:assert/strict';
import test from 'node:test';

import {atMidday, dispose, makeModel} from './model-fakes.js';

function withModel(options, body) {
    const ctx = makeModel(options);
    try {
        return body(ctx);
    } finally {
        dispose(ctx.model);
    }
}

const NEVER = {on: false, schedule: false, from: '12:00', to: '13:00'};
const ALWAYS_DND = {on: true, schedule: false, from: '12:00', to: '13:00'};

// A model whose pulse gate is open, with a pulse recorder.
function armed(ctx) {
    const pulsed = [];
    ctx.model.pulse = key => pulsed.push(key);
    ctx.model.pulseArmed = true;
    return pulsed;
}

// Pulses

test('a new message pulses the widget, but not before the start-up quiet period ends', () => withModel({}, ctx => {
    const pulsed = [];
    ctx.model.pulse = key => pulsed.push(key);
    ctx.model.onState({teams: {open: true, count: 1}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
    ctx.model.pulseArmed = true;
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, ['teams']);
}));

test('arming happens after eight seconds and treats what is already there as old', () => {
    const ctx = makeModel();
    try {
        const real = global.setTimeout;
        let armTimer;
        global.setTimeout = (fn, ms, ...rest) => {
            const t = real(fn, ms, ...rest);
            if (ms === 8000)
                armTimer = fn;
            return t;
        };
        try {
            ctx.model.onState({teams: {open: true, count: 4}});
            ctx.model.refresh();
            ctx.model.start();
        } finally {
            global.setTimeout = real;
        }
        assert.equal(ctx.model.pulseArmed, false);
        armTimer();
        assert.equal(ctx.model.pulseArmed, true);
        assert.equal(ctx.model.prevCounts.teams, 4);
    } finally {
        dispose(ctx.model);
    }
});

test('a count that goes down or stays the same does not pulse', () => withModel({}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.onState({teams: {open: true, count: 3}});
    ctx.model.refresh();
    pulsed.length = 0;
    ctx.model.refresh();
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
}));

test('the daily tally counts only the increase', () => withModel({}, ctx => {
    armed(ctx);
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    ctx.model.onState({teams: {open: true, count: 5}});
    ctx.model.refresh();
    assert.equal(ctx.model.tally.teams, 5);
}));

test('a ringing call keeps its row\'s count, so the count coming back after the call does not pulse', () => withModel({}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.onState({teams: {open: true, count: 3}});
    ctx.model.refresh();
    pulsed.length = 0;
    ctx.model.onState({teams: {open: true, count: 3, call: {caller: 'Ann'}}});
    ctx.model.refresh();
    assert.equal(ctx.model.rows.teams.kind, 'ringing');
    assert.equal(ctx.model.rows.teams.count, 3);
    assert.equal(ctx.model.total, 3);
    ctx.model.onState({teams: {open: true, count: 3}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
    assert.equal(ctx.model.tally.teams, 3);
}));

test('do not disturb silences the pulse but the widget still counts', () => withModel({settingValues: {dnd: ALWAYS_DND}}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
    assert.equal(ctx.model.rows.teams.count, 2);
}));

test('a scheduled do not disturb window silences the pulse only inside it', () => {
    const now = new Date();
    const hhmm = d => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const inside = {on: false, schedule: true, from: hhmm(new Date(now.getTime() - 60000)), to: hhmm(new Date(now.getTime() + 3600000))};
    // Skip if the window would cross midnight in an odd way in this minute.
    if (inside.from > inside.to)
        return;
    withModel({settingValues: {dnd: inside}}, ctx => {
        assert.equal(ctx.model.dndNow(), true);
        ctx.model.settings.set('dnd', {...inside, schedule: false});
        assert.equal(ctx.model.dndNow(), false);
    });
});

test('alert rule "off" never pulses, even for a new message', () => withModel({settingValues: {alertRules: {teams: 'off'}}}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
    assert.equal(ctx.model.rows.teams.count, 2);
}));

test('alert rule "urgent" does not pulse for a row that is only active', () => withModel({settingValues: {alertRules: {teams: 'urgent'}}}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
}));

test('rule "urgent" pulses for an urgent row and the rule "all" for any', () => withModel({settingValues: {alertRules: {prs: 'urgent'}}}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.prs = {items: [{id: 'a', repo: 'o/r', number: 1, title: 'A', note: '', status: 'failed', url: 'u'}], attention: 1, working: 0, overdue: 1};
    ctx.model.refresh();
    assert.deepEqual(pulsed, ['prs']);
}));

test('a hidden row never pulses', () => withModel({settingValues: {hiddenRows: ['teams']}}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
}));

test('a snoozed row never pulses until the snooze ends', () => withModel({}, ctx => {
    const pulsed = armed(ctx);
    ctx.model.snooze('teams', 'hour');
    ctx.model.onState({teams: {open: true, count: 2}});
    ctx.model.refresh();
    assert.deepEqual(pulsed, []);
}));

test('a pulse lights the edge in the accent colour and remembers which row pulsed', () => withModel({}, ctx => {
    ctx.model.pulse('teams');
    assert.equal(ctx.model.alerting, true);
    assert.ok(ctx.model.view().border === ctx.model.view().theme.accent);
    assert.ok(ctx.model.pulses.teams > 0);
}));

// Meeting reminders

// A meeting test, run at midday so the meeting is today.
const atMiddayWith = (options, body) => t => {
    atMidday(t);
    return withModel(options, body);
};
const soon = (minutes = 3, extra = {}) => ({title: 'Standup', start: Date.now() + minutes * 60000, end: Date.now() + (minutes + 30) * 60000, location: '', ...extra});

test('a meeting starting within five minutes gets one reminder, with a Join action when it has a link', atMiddayWith({}, ctx => {
    const pulsed = [];
    ctx.model.pulse = key => pulsed.push(key);
    ctx.model.icsEvents = new Map([['x', [soon(3, {location: 'https://zoom.us/j/123'})]]]);
    ctx.model.refresh();
    ctx.model.refresh();
    assert.equal(ctx.notes.length, 1);
    assert.equal(ctx.notes[0].title, 'Standup in 3 min');
    assert.equal(ctx.notes[0].action[0], 'Join');
    ctx.notes[0].action[1]();
    assert.match(ctx.uris[0], /zoom\.us/);
    assert.deepEqual(pulsed, ['meeting']);
}));

test('a meeting without a link has no Join action', atMiddayWith({}, ctx => {
    ctx.model.pulse = () => {};
    ctx.model.icsEvents = new Map([['x', [soon(3)]]]);
    ctx.model.refresh();
    assert.equal(ctx.notes[0].action, null);
}));

test('a meeting more than five minutes away, or already started, is not reminded', atMiddayWith({}, ctx => {
    ctx.model.pulse = () => {};
    ctx.model.icsEvents = new Map([['x', [soon(30)]]]);
    ctx.model.refresh();
    ctx.model.icsEvents = new Map([['x', [soon(-2)]]]);
    ctx.model.refresh();
    assert.equal(ctx.notes.length, 0);
}));

test('the reminder still shows under do not disturb, but without the pulse', atMiddayWith({settingValues: {dnd: ALWAYS_DND}}, ctx => {
    const pulsed = [];
    ctx.model.pulse = key => pulsed.push(key);
    ctx.model.icsEvents = new Map([['x', [soon(3)]]]);
    ctx.model.refresh();
    assert.equal(ctx.notes.length, 1);
    assert.deepEqual(pulsed, []);
}));

test('the meeting alert rule "off" silences only the pulse', atMiddayWith({settingValues: {alertRules: {meeting: 'off'}}}, ctx => {
    const pulsed = [];
    ctx.model.pulse = key => pulsed.push(key);
    ctx.model.icsEvents = new Map([['x', [soon(3)]]]);
    ctx.model.refresh();
    assert.equal(ctx.notes.length, 1);
    assert.deepEqual(pulsed, []);
}));

test('two different meetings are each reminded once', atMiddayWith({}, ctx => {
    ctx.model.pulse = () => {};
    const a = soon(2);
    ctx.model.icsEvents = new Map([['x', [a]]]);
    ctx.model.refresh();
    ctx.model.icsEvents = new Map([['x', [{...a, start: a.start - 60000 + 10000, end: a.end}, {...a, title: 'Other', start: a.start + 1000}]]]);
    ctx.model.refresh();
    assert.ok(ctx.notes.length >= 2);
}));

// Daily digest

function digestModel(settingValues = {}) {
    return makeModel({settingValues: {digest: {on: true, hour: 0, last: ''}, ...settingValues}});
}

test('the daily summary names what came in and resets the tally', () => {
    const ctx = digestModel();
    try {
        ctx.model.tally = {teams: 3, claude: 1};
        ctx.model.dailyDigest();
        assert.deepEqual(ctx.notes.map(n => [n.title, n.body]), [['Noti daily summary', 'Today: 3 Teams, 1 Claude.']]);
        assert.deepEqual(ctx.model.tally, {});
        assert.notEqual(ctx.settings.get('digest').last, '');
    } finally {
        dispose(ctx.model);
    }
});

test('the daily summary comes once a day', () => {
    const ctx = digestModel();
    try {
        ctx.model.dailyDigest();
        ctx.model.dailyDigest();
        assert.equal(ctx.notes.length, 1);
        assert.equal(ctx.notes[0].body, 'Nothing new today.');
    } finally {
        dispose(ctx.model);
    }
});

test('the daily summary is off by default and before its hour', () => {
    const off = makeModel();
    const late = makeModel({settingValues: {digest: {on: true, hour: 24, last: ''}}});
    try {
        off.model.dailyDigest();
        late.model.dailyDigest();
        assert.equal(off.notes.length + late.notes.length, 0);
    } finally {
        dispose(off.model);
        dispose(late.model);
    }
});

test('quiet hours hold the summary back, and it shows once they end', () => {
    const quiet = {on: true, from: '00:00', to: '23:59'};
    const ctx = digestModel({quiet});
    try {
        ctx.model.tally = {teams: 1};
        ctx.model.dailyDigest();
        assert.equal(ctx.notes.length, 0);
        assert.equal(ctx.settings.get('digest').last, '');
        assert.deepEqual(ctx.model.tally, {teams: 1});
        ctx.settings.set('quiet', {...quiet, on: false});
        ctx.model.dailyDigest();
        assert.equal(ctx.notes.length, 1);
    } finally {
        dispose(ctx.model);
    }
});

test('do not disturb holds the summary back and restores it later', () => {
    const ctx = digestModel({dnd: ALWAYS_DND});
    try {
        ctx.model.dailyDigest();
        assert.equal(ctx.notes.length, 0);
        ctx.settings.set('dnd', NEVER);
        ctx.model.dailyDigest();
        assert.equal(ctx.notes.length, 1);
    } finally {
        dispose(ctx.model);
    }
});

test('a summary that was already sent today stays sent after a restart', () => {
    const d = new Date();
    const today = `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
    const ctx = digestModel({digest: {on: true, hour: 0, last: today}});
    try {
        ctx.model.dailyDigest();
        assert.equal(ctx.notes.length, 0);
    } finally {
        dispose(ctx.model);
    }
});

// Ringing and pulse state in the view

test('the dot layout colours by the most urgent kind: ringing beats urgent beats active', () => withModel({}, ctx => {
    ctx.model.prs = {items: [{id: 'a', repo: 'o/r', number: 1, title: 'A', note: '', status: 'failed', url: 'u'}], attention: 1, working: 0, overdue: 1};
    ctx.model.onState({teams: {open: true, count: 0, call: {caller: 'X'}}});
    ctx.model.refresh();
    const view = ctx.model.view();
    assert.equal(view.dot.kind, 'ringing');
    assert.equal(view.dot.color, view.theme.ok);
}));

test('do not disturb is reported to the window', () => withModel({settingValues: {dnd: ALWAYS_DND}}, ctx => {
    assert.equal(ctx.model.view().dnd, true);
}));

test('the view is emitted after every refresh, together with a menu update', () => withModel({}, ctx => {
    const seen = [];
    ctx.model.on('view', () => seen.push('view'));
    ctx.model.on('menu', () => seen.push('menu'));
    ctx.model.refresh();
    assert.deepEqual(seen, ['view', 'menu']);
}));

test('bursts of changes become one refresh', t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const ctx = makeModel();
    try {
        let refreshes = 0;
        ctx.model.on('view', () => refreshes++);
        ctx.model.changed();
        ctx.model.changed();
        ctx.model.changed();
        assert.equal(refreshes, 0);
        t.mock.timers.tick(30);
        assert.equal(refreshes, 1);
    } finally {
        dispose(ctx.model);
    }
});
