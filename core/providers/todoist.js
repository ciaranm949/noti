// Todoist: tasks that are due today or overdue.
//
// Uses API v1 (https://developer.todoist.com/api/v1/), which replaced the
// old REST v2 and Sync v9 APIs. GET /api/v1/tasks/filter takes a Todoist
// filter and answers {results: [...], next_cursor}. Tasks have no url field,
// so the link is built from the id.

import {QueryParams, answerList} from '../query.js';

const todoistDEFAULT_FILTER = 'today | overdue';

function todoistLocalDay(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function todoistToday() {
    return todoistLocalDay(new Date());
}

// The local calendar day of a due value. A date or a floating time is
// already local; a time with Z or an offset is parsed and converted.
function todoistDueDay(value) {
    const text = String(value ?? '');
    if (/T.*(?:[zZ]|[+-]\d\d:?\d\d)$/.test(text)) {
        const time = Date.parse(text);
        return Number.isNaN(time) ? text.slice(0, 10) : todoistLocalDay(new Date(time));
    }
    return text.slice(0, 10);
}

export const todoistProvider = {
    key: 'todoist',
    name: 'Todoist',
    icon: 'tasks',
    unit: 'tasks',
    empty: 'nothing due today',
    poll: 300,
    required: ['token'],
    tokenUrl: 'https://app.todoist.com/app/settings/integrations/developer',
    guide: [
        'Open [your Todoist developer settings](https://app.todoist.com/app/settings/integrations/developer).',
        'Copy the API token shown there.',
        'Paste it below. Tasks due today and overdue tasks show up here.',
        'Optionally change the filter, for example `today | overdue | p1`.',
    ],
    fields: [
        {key: 'token', label: 'API token', secret: true},
        {key: 'filter', label: 'Filter', hint: 'Todoist filter query.', default: todoistDEFAULT_FILTER},
    ],
    requests(config) {
        const params = new QueryParams({query: String(config.filter || '').trim() || todoistDEFAULT_FILTER, limit: '50'});
        return [{
            url: `https://api.todoist.com/api/v1/tasks/filter?${params}`,
            headers: {Authorization: `Bearer ${config.token}`},
        }];
    },
    parse(responses) {
        const answer = responses[0];
        const list = answerList(Array.isArray(answer) ? answer : answer?.results, answer, 'Todoist');
        const day = todoistToday();
        const items = list.filter(t => t?.id && !t.checked).map(task => {
            const due = todoistDueDay(task.due?.datetime ?? task.due?.date);
            const overdue = Boolean(due) && due < day;
            const today = due === day;
            return {
                id: String(task.id),
                title: String(task.content ?? 'Task').slice(0, 100),
                note: overdue ? `overdue ${due}` : today ? 'due today' : due ? `due ${due}` : '',
                status: overdue ? 'failed' : 'waiting',
                url: `https://app.todoist.com/app/task/${task.id}`,
            };
        });
        // next_cursor: there are more tasks than this page.
        return {items: items.sort((a, b) => (a.status === 'failed' ? 0 : 1) - (b.status === 'failed' ? 0 : 1)), more: Boolean(answer?.next_cursor)};
    },
};
