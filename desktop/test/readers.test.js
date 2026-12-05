import assert from 'node:assert/strict';
import test from 'node:test';

import {badgeCount, rowFor} from '../lib/desktop/base.js';
import {parseCallBanner, parseDock} from '../lib/desktop/mac.js';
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
    const chat = '<toast><visual><binding><text>Mum</text><text>mum is calling you later</text></binding></visual></toast>';
    assert.equal(parseCallToast(chat, 'whatsapp'), null);
    assert.deepEqual(parseCallToast('<toast scenario="incomingCall"><visual><binding><text>Mum</text></binding></visual></toast>', 'whatsapp'), {caller: 'Mum'});
    const buttons = '<toast><visual><binding><text>Mum</text><text>Incoming voice call</text></binding></visual><actions><action content="Accept" arguments="a"/><action content="Decline" arguments="d"/></actions></toast>';
    assert.deepEqual(parseCallToast(buttons, 'whatsapp'), {caller: 'Mum'});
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
    assert.equal(rowFor('WhatsApp'), 'whatsapp');
    assert.equal(rowFor('Messages'), 'imessage');
    assert.equal(rowFor('FaceTime'), 'facetime');
    assert.equal(rowFor('Messages for Web'), null);
});

test('Mac call banners: FaceTime, iPhone and WhatsApp, but not messages', () => {
    assert.deepEqual(parseCallBanner({texts: ['Ann Smith', 'FaceTime Video'], buttons: ['Accept', 'Decline']}), {key: 'facetime', caller: 'Ann Smith'});
    assert.deepEqual(parseCallBanner({texts: ['iPhone', 'Mum'], buttons: ['Accept', 'Decline']}), {key: 'facetime', caller: 'Mum'});
    assert.deepEqual(parseCallBanner({texts: ['WhatsApp', 'Sam Lee', 'Incoming voice call'], buttons: ['Decline', 'Accept']}), {key: 'whatsapp', caller: 'Sam Lee'});
    assert.equal(parseCallBanner({texts: ['WhatsApp', 'Sam Lee', 'Can you call me later?'], buttons: ['Reply']}), null);
    assert.equal(parseCallBanner({texts: ['Messages', 'Jo', 'Running late'], buttons: ['Reply', 'Close']}), null);
    assert.equal(parseCallBanner({texts: ['Microsoft Teams', 'Jane is calling'], buttons: ['Accept', 'Decline']}), null);
    assert.equal(parseCallBanner({texts: ['Jane is calling'], buttons: []}), null);
    assert.equal(parseCallBanner({texts: ['Messages', 'Sam', 'Sam: incoming call later?'], buttons: ['Reply', 'Close']}), null);
    assert.equal(parseCallBanner({texts: ['Slack', 'Ann', 'incoming call'], buttons: ['Accept', 'Decline']}), null);
    assert.equal(parseCallBanner({texts: ['Ann', 'Accept the call?'], buttons: ['Accept', 'Decline']}), null);
    assert.equal(parseCallBanner({texts: []}), null);
});

test('Mac Dock badges and banners fill Messages, FaceTime and WhatsApp', () => {
    const state = parseDock(JSON.stringify({
        running: ['Messages', 'WhatsApp'],
        dock: [{name: 'Messages', label: '3'}, {name: 'FaceTime', label: '1'}, {name: 'WhatsApp', label: '2'}],
        windows: [],
        banners: [{texts: ['Ann Smith', 'FaceTime Audio'], buttons: ['Accept', 'Decline']}],
    }));
    assert.deepEqual(state.imessage, {running: true, count: 3, call: null});
    assert.deepEqual(state.facetime, {running: false, count: 1, call: {caller: 'Ann Smith'}});
    assert.deepEqual(state.whatsapp, {running: true, count: 2, call: null});
    assert.deepEqual(state.apps, []);
});
