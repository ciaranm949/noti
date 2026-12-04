// Todoist: tasks that are due today or overdue.
//
// Uses API v1 (https://developer.todoist.com/api/v1/), which replaced the
// old REST v2 and Sync v9 APIs. GET /api/v1/tasks/filter takes a Todoist
// filter and answers {results: [...], next_cursor}. Tasks have no url field,
// so the link is built from the id.

const todoistDEFAULT_FILTER = 'today | overdue';

function todoistToday() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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
        const params = new URLSearchParams({query: String(config.filter || '').trim() || todoistDEFAULT_FILTER, limit: '50'});
        return [{
            url: `https://api.todoist.com/api/v1/tasks/filter?${params}`,
            headers: {Authorization: `Bearer ${config.token}`},
        }];
    },
    parse(responses) {
        const list = Array.isArray(responses[0]) ? responses[0] : responses[0]?.results;
        const day = todoistToday();
        const items = (Array.isArray(list) ? list : []).filter(t => t?.id && !t.checked).map(task => {
            const due = String(task.due?.date ?? '').slice(0, 10);
            const overdue = Boolean(due) && due < day;
            return {
                id: String(task.id),
                title: String(task.content ?? 'Task').slice(0, 100),
                note: overdue ? `overdue ${due}` : 'due today',
                status: overdue ? 'failed' : 'waiting',
                url: `https://app.todoist.com/app/task/${task.id}`,
            };
        });
        return {items: items.sort((a, b) => (a.status === 'failed' ? 0 : 1) - (b.status === 'failed' ? 0 : 1))};
    },
};
