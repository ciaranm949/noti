import assert from 'node:assert/strict';
import test from 'node:test';

import {badgeCount, rowFor} from '../lib/desktop/base.js';
import {parseDock} from '../lib/desktop/mac.js';
import {parseBadge, parseCallToast} from '../lib/desktop/windows.js';

test('Windows badges count numbers and new activity, not presence', () => {
    assert.equal(parseBadge('<badge value="7"/>'), 7);
    assert.equal(parseBadge('<badge version="1" value="newMessage"/>'), 1);
    assert.equal(parseBadge('<badge value="busy"/>'), 0);
    assert.equal(parseBadge('<badge value="none"/>'), 0);
});

test('Windows call toasts name the caller', () => {
    const toast = '<toast scenario="incomingCall"><visual><binding template="ToastGeneric"><text>Ann Smith</text><text>Incoming call</text></binding></visual></toast>';
    assert.deepEqual(parseCallToast(toast), {caller: 'Ann Smith'});
    assert.deepEqual(parseCallToast('<toast><visual><binding><text>Bob is calling</text></binding></visual></toast>'), {caller: 'Bob'});
    assert.equal(parseCallToast('<toast><visual><binding><text>New message from Ann</text></binding></visual></toast>'), null);
});

test('Mac Dock badges go to their rows', () => {
    const out = JSON.stringify({
        running: ['Finder', 'Microsoft Teams', 'Slack'],
        dock: [{name: 'Microsoft Teams', label: '4'}, {name: 'Microsoft Outlook', label: '9'}, {name: 'Slack', label: '•'}],
        windows: ['Microsoft Teams', 'Ann Smith is calling'],
    });
    const state = parseDock(out);
    assert.deepEqual(state.teams, {running: true, count: 4, call: {caller: 'Ann Smith'}});
    assert.equal(state.outlook.running, false);
    assert.deepEqual(state.apps, [{id: 'Slack', name: 'Slack', count: 1}]);
});

test('badge text and app names', () => {
    assert.equal(badgeCount(''), 0);
    assert.equal(badgeCount('12'), 12);
    assert.equal(badgeCount('99+'), 99);
    assert.equal(rowFor('MSTeams_8wekyb3d8bbwe!MSTeams'), 'teams');
    assert.equal(rowFor('Microsoft.OutlookForWindows_8wekyb3d8bbwe!Microsoft.OutlookforWindows'), 'outlook');
    assert.equal(rowFor('Slack'), null);
});
