// Microsoft To Do tasks that are due today or overdue, through Microsoft
// Graph. Signs in with the device code flow: Noti shows a short code, the
// person types it at microsoft.com/devicelogin, and Noti gets a token. That
// flow needs only a client ID (an app registered once, as a public client),
// no secret and no local web address.

import {QueryParams} from './query.js';

export const MSTODO_DEFAULTS = {enabled: true, clientId: ''};

const AUTHORITY = 'https://login.microsoftonline.com/common/oauth2/v2.0';
export const MSTODO_DEVICE_URL = `${AUTHORITY}/devicecode`;
export const MSTODO_TOKEN_URL = `${AUTHORITY}/token`;
export const MSTODO_SCOPE = 'Tasks.Read offline_access';
export const MSTODO_API = 'https://graph.microsoft.com/v1.0';
// Where a person registers the app, with the settings Noti needs.
export const MSTODO_REGISTER_URL = 'https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade/isMSAApp~/false';

const form = values => new QueryParams(values).toString();

export const mstodoDeviceBody = clientId => form({client_id: clientId, scope: MSTODO_SCOPE});
export const mstodoPollBody = (clientId, deviceCode) => form({
    client_id: clientId, grant_type: 'urn:ietf:params:oauth:grant-type:device_code', device_code: deviceCode,
});
export const mstodoRefreshBody = (clientId, refreshToken) => form({
    client_id: clientId, grant_type: 'refresh_token', refresh_token: refreshToken, scope: MSTODO_SCOPE,
});

export const mstodoListsUrl = () => `${MSTODO_API}/me/todo/lists?$top=50`;
export const mstodoTasksUrl = listId =>
    `${MSTODO_API}/me/todo/lists/${encodeURIComponent(listId)}/tasks?$filter=${encodeURIComponent("status ne 'completed'")}&$top=100`;

// The answer to the device code request, checked.
export function parseDeviceCode(json) {
    if (!json?.device_code || !json.user_code || !/^https:\/\//.test(json.verification_uri ?? ''))
        throw new Error(String(json?.error_description ?? 'Microsoft sent no sign in code').split('\r')[0].slice(0, 160));
    return {
        deviceCode: json.device_code, userCode: json.user_code, url: json.verification_uri,
        interval: Math.max(2, Number(json.interval) || 5), expiresIn: Number(json.expires_in) || 900,
    };
}

// What polling for the token can say: pending, slow down, or a verdict.
export function parseTokenReply(json) {
    if (json?.access_token)
        return {state: 'ok', accessToken: json.access_token, refreshToken: json.refresh_token ?? '', expiresIn: Number(json.expires_in) || 3600};
    const error = json?.error;
    if (error === 'authorization_pending')
        return {state: 'pending'};
    if (error === 'slow_down')
        return {state: 'slow'};
    return {state: 'failed', message: String(json?.error_description ?? error ?? 'Microsoft refused the sign in').split('\r')[0].slice(0, 160)};
}

// Graph dates are {dateTime: '2026-12-05T00:00:00.0000000', timeZone: 'UTC'}.
// A due date without a time comes as midnight UTC, so the calendar date is
// taken from the text and turned into local midnight of that date. That
// keeps "due today" right west of UTC.
function dueTime(task) {
    const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(task?.dueDateTime?.dateTime ?? '');
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : null;
}

// lists: [{list, tasks}]. Tasks due today or earlier count; one that was due
// before today is overdue. Dates are compared as local calendar dates.
export function parseTodo(lists, now, endOfToday) {
    const items = [];
    const startOfToday = new Date(new Date(endOfToday - 1).setHours(0, 0, 0, 0)).getTime();
    for (const {list, tasks} of lists) {
        for (const task of tasks ?? []) {
            const due = dueTime(task);
            if (!task?.id || task.status === 'completed' || due === null || due >= endOfToday)
                continue;
            items.push({
                id: task.id, title: String(task.title ?? 'Task').slice(0, 80), list: list?.displayName ?? '', due,
                url: 'https://to-do.live.com/tasks/', status: due < startOfToday ? 'failed' : 'waiting',
            });
        }
    }
    items.sort((a, b) => a.due - b.due);
    return {items, attention: items.length, overdue: items.filter(i => i.status === 'failed').length, working: 0};
}
