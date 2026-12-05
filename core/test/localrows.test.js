import test from 'node:test';
import assert from 'node:assert/strict';
import * as l from '../localrows.js';

test('battery readings', () => {
    assert.deepEqual(l.parsePmset("Now drawing from 'Battery Power'\n -InternalBattery-0 (id=1)\t87%; discharging; 4:12 remaining"), {percent: 87, charging: false});
    assert.deepEqual(l.parsePmset(" -InternalBattery-0\t100%; charged; 0:00 remaining"), {percent: 100, charging: true});
    assert.equal(l.parsePmset('no battery'), null);
    assert.deepEqual(l.batteryFromSysfs('15\n', 'Discharging\n'), {percent: 15, charging: false});
    assert.deepEqual(l.batteryFromSysfs('15', 'Charging'), {percent: 15, charging: true});
    assert.equal(l.batteryFromSysfs('x', 'Full'), null);
});

test('vpn detection', () => {
    assert.deepEqual(l.vpnFromInterfaces(['lo', 'eth0', 'wlan0', 'tun0', 'wg-home', 'tailscale0', 'docker0', 'Ethernet', 'Wi-Fi', 'OpenVPN TAP-Windows']), ['tun0', 'wg-home', 'tailscale0', 'OpenVPN TAP-Windows']);
    assert.deepEqual(l.parseScutil('* (Connected)  ABC "Work VPN" [IPSec]\n* (Disconnected) DEF "Old" [IPSec]'), ['Work VPN']);
    assert.deepEqual(l.droppedVpns(['a', 'b'], ['b']), ['a']);
});

test('system items', () => {
    const none = l.systemItems({battery: {percent: 80, charging: false}, disks: [{name: '/', freePercent: 40, freeGb: 200}], vpn: []});
    assert.equal(none.items.length, 0);
    const bad = l.systemItems({battery: {percent: 8, charging: false}, disks: [{name: '/', freePercent: 3, freeGb: 12}, {name: '/data', freePercent: 8, freeGb: 4.2}],
        vpn: ['wg0'], vpnDropped: ['Work']});
    assert.deepEqual(bad.items.map(i => `${i.id}:${i.status}`), ['battery:failed', 'disk-/:failed', 'disk-/data:waiting', 'vpn-Work:failed', 'vpn-up-wg0:idle']);
    assert.equal(bad.attention, 4);
    assert.equal(l.systemItems({battery: {percent: 5, charging: true}}).items.length, 0);
    assert.equal(l.systemItems({battery: {percent: 5, charging: false}}, {battery: false}).items.length, 0);
});

test('reminders', () => {
    const now = Date.parse('2026-12-04T10:00:00Z');
    const end = Date.parse('2026-12-04T23:59:00Z');
    const text = JSON.stringify([
        {id: 'a', title: 'Late', list: 'Home', due: '2026-12-03T09:00:00Z'},
        {id: 'b', title: 'Later today', list: 'Work', due: '2026-12-04T15:00:00Z'},
        {id: 'c', title: 'Tomorrow', list: 'Work', due: '2026-12-05T09:00:00Z'},
        {id: 'd', title: 'Bad', due: 'nope'},
    ]);
    const out = l.parseReminders(text, now, end);
    assert.deepEqual(out.items.map(i => `${i.id}:${i.status}`), ['a:failed', 'b:waiting']);
    assert.equal(out.overdue, 1);
    assert.throws(() => l.parseReminders('oops', now, end), /unexpected/);
    assert.equal(l.parseReminders('', now, end).items.length, 0);
});

test('all day reminders are overdue only before today', () => {
    const end = new Date(2026, 11, 5).getTime();
    const now = new Date(2026, 11, 4, 10).getTime();
    const day = d => new Date(2026, 11, d).toISOString();
    const text = JSON.stringify([
        {id: 'a', title: 'Yesterday', due: day(3), allDay: true},
        {id: 'b', title: 'Today', due: day(4), allDay: true},
    ]);
    const out = l.parseReminders(text, now, end);
    assert.deepEqual(out.items.map(i => `${i.id}:${i.status}`), ['a:failed', 'b:waiting']);
});
