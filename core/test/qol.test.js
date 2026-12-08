import test from 'node:test';
import assert from 'node:assert/strict';
import * as q from '../qol.js';

const at = (h, m = 0) => new Date(2026, 0, 5, h, m);

test('a saved order from before Weather gets it first, and an empty one stays empty', () => {
    assert.deepEqual(q.putRowFirst(['teams', 'outlook'], 'weather'), ['weather', 'teams', 'outlook']);
    assert.deepEqual(q.putRowFirst(['teams', 'weather'], 'weather'), ['teams', 'weather']);
    assert.deepEqual(q.putRowFirst([], 'weather'), []);
    assert.deepEqual(q.orderRows(['weather', 'teams'], []), ['weather', 'teams']);
});

test('old size becomes layout', () => {
    assert.equal(q.layoutFromSize('small'), 'compact');
    assert.equal(q.layoutFromSize('big'), 'standard');
    assert.equal(q.layoutFromSize(undefined), 'standard');
});

test('a docked widget stays against its selected edge when the panel expands', () => {
    const area = {x: -1200, y: 30, width: 1200, height: 900};
    assert.deepEqual(q.dockPosition('top', 0, area, {width: 200, height: 20}), [-1200, 30]);
    assert.deepEqual(q.dockPosition('bottom', 3, area, {width: 200, height: 20}), [-200, 910]);
    assert.deepEqual(q.dockPosition('bottom', 3, area, {width: 300, height: 220}), [-300, 710]);
    assert.equal(q.widgetDockEdge('compact', 'bottom'), 'bottom');
    assert.equal(q.widgetDockEdge('tray', 'bottom'), null);
    assert.equal(q.widgetDockEdge('docked', 'top'), null);
    assert.deepEqual(q.PLACEMENT_CORNERS[q.placementCornerIndex('bottom', 1)], {
        label: 'Bottom right (docked)', corner: 3, placement: 'bottom',
    });
});

test('windows, including overnight', () => {
    assert.equal(q.inWindow(at(12, 30), '12:00', '13:00'), true);
    assert.equal(q.inWindow(at(13, 0), '12:00', '13:00'), false);
    assert.equal(q.inWindow(at(23, 0), '22:00', '07:00'), true);
    assert.equal(q.inWindow(at(6, 59), '22:00', '07:00'), true);
    assert.equal(q.inWindow(at(7, 0), '22:00', '07:00'), false);
    assert.equal(q.inWindow(at(12), '12:00', '12:00'), false);
    assert.equal(q.inWindow(at(12), 'x', '13:00'), false);
    assert.equal(q.minutesOf('24:00'), null);
});

test('do not disturb', () => {
    assert.equal(q.dndActive({on: true}, at(3)), true);
    assert.equal(q.dndActive({schedule: true, from: '12:00', to: '13:00'}, at(12, 5)), true);
    assert.equal(q.dndActive({schedule: false, from: '12:00', to: '13:00'}, at(12, 5)), false);
    assert.equal(q.dndActive({followFocus: true}, at(3), true), true);
    assert.equal(q.dndActive({followFocus: false}, at(3), true), false);
    assert.equal(q.dndActive(null, at(3)), false);
});

test('quiet hours', () => {
    assert.equal(q.quietActive({on: true, from: '18:00', to: '08:00'}, at(19)), true);
    assert.equal(q.quietActive({on: false, from: '18:00', to: '08:00'}, at(19)), false);
});

test('snooze', () => {
    const now = at(10).getTime();
    assert.equal(q.snoozeEnd('hour', now), now + 3600000);
    const tomorrow = new Date(q.snoozeEnd('tomorrow', now));
    assert.equal(tomorrow.getDate(), 6);
    assert.equal(tomorrow.getHours(), 8);
    // Early in the morning, tomorrow means 8:00 the same morning.
    const early = new Date(q.snoozeEnd('tomorrow', at(3).getTime()));
    assert.equal(early.getDate(), 5);
    assert.equal(early.getHours(), 8);
    assert.equal(q.isSnoozed({a: now + 1}, 'a', now), true);
    assert.equal(q.isSnoozed({a: now}, 'a', now), false);
    assert.deepEqual(q.pruneSnoozed({a: now - 1, b: now + 5}, now), {b: now + 5});
});

test('alert rules', () => {
    assert.equal(q.mayAlert({}, 'x', false), true);
    assert.equal(q.mayAlert({x: 'urgent'}, 'x', false), false);
    assert.equal(q.mayAlert({x: 'urgent'}, 'x', true), true);
    assert.equal(q.mayAlert({x: 'off'}, 'x', true), false);
});

test('row order', () => {
    const keys = ['a', 'b', 'c', 'd'];
    assert.deepEqual(q.orderRows(keys, ['c', 'zzz', 'a']), ['c', 'a', 'b', 'd']);
    assert.deepEqual(q.moveRow(keys, [], 'c', -1), ['a', 'c', 'b', 'd']);
    assert.deepEqual(q.moveRow(keys, [], 'a', -1), keys);
    assert.deepEqual(q.moveRow(keys, [], 'b', 1), ['a', 'c', 'b', 'd']);
    assert.deepEqual(q.moveRow(keys, [], 'd', 1), keys);
    // With a search showing only a, c and d, c moves past a, and a past c.
    assert.deepEqual(q.moveRow(keys, [], 'c', -1, ['a', 'c', 'd']), ['c', 'a', 'b', 'd']);
    assert.deepEqual(q.moveRow(keys, [], 'a', 1, ['a', 'c', 'd']), ['b', 'c', 'a', 'd']);
    assert.deepEqual(q.moveRow(keys, [], 'd', 1, ['a', 'c', 'd']), keys);
});

test('urgency and waiting', () => {
    assert.equal(q.mostUrgent([{kind: 'idle'}, {kind: 'urgent'}, {kind: 'active'}]), 'urgent');
    assert.equal(q.mostUrgent([{kind: 'idle'}]), 'idle');
    const waiting = q.waitingRows([{key: 'a', kind: 'active'}, {key: 'b', kind: 'idle'}, {key: 'c', kind: 'urgent'}, {key: 'd', kind: 'urgent', closed: true}]);
    assert.deepEqual(waiting.map(r => r.key), ['c', 'a']);
});

test('digest', () => {
    assert.equal(q.digestText({teams: 'Teams'}, {teams: 3, x: 0}), 'Today: 3 Teams.');
    assert.equal(q.digestText({}, {}), 'Nothing new today.');
    assert.ok(q.digestDue(at(18), 17, ''));
    assert.equal(q.digestDue(at(16), 17, ''), null);
    assert.equal(q.digestDue(at(18), 17, '2026-1-5'), null);
});

test('row shortcuts: Teams and Agents keep their old names, other rows are row-<key>', () => {
    assert.equal(q.rowShortcutName('teams'), 'toggle-teams');
    assert.equal(q.rowShortcutName('agents'), 'toggle-agents');
    assert.equal(q.rowShortcutName('github'), 'row-github');
    for (const key of ['teams', 'agents', 'github', 'weather'])
        assert.equal(q.shortcutRow(q.rowShortcutName(key)), key);
    for (const [name] of q.SHORTCUT_ACTIONS)
        assert.equal(q.shortcutRow(name), null, name);
});

test('next layout steps through the layouts on screen, and leaves the tray for Standard', () => {
    assert.equal(q.nextLayout('standard'), 'compact');
    assert.equal(q.nextLayout('compact'), 'strip');
    assert.equal(q.nextLayout('strip'), 'standard');
    assert.equal(q.nextLayout('tray'), 'standard');
});

test('a key given to one shortcut is taken from any other, and an empty key turns one off', () => {
    const values = {quick: 'Control+Alt+Q', 'toggle-dnd': 'Control+Alt+D'};
    assert.deepEqual(q.assignShortcut(values, 'row-github', 'Control+Alt+Q'), {quick: '', 'toggle-dnd': 'Control+Alt+D', 'row-github': 'Control+Alt+Q'});
    assert.deepEqual(q.assignShortcut(values, 'quick', ''), {quick: '', 'toggle-dnd': 'Control+Alt+D'});
});

test('the widget hides while hidden or over a fullscreen window, and a call still shows it when set to', () => {
    const shown = (over) => q.widgetShown({hidden: false, fullscreen: false, ringing: null, showForCalls: true, ...over});
    assert.equal(shown({}), true);
    assert.equal(shown({hidden: true}), false);
    assert.equal(shown({fullscreen: true}), false);
    assert.equal(shown({fullscreen: true, ringing: {key: 'teams'}}), true);
    assert.equal(shown({hidden: true, ringing: {key: 'teams'}}), true);
    assert.equal(shown({hidden: true, ringing: {key: 'teams'}, showForCalls: false}), false);
});
