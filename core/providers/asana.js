// Asana: incomplete tasks assigned to you in one workspace.
// Overdue is failed, due today is waiting; later or undated tasks are idle
// and only shown when "Show all" is on.

import {QueryParams, answerList} from '../query.js';

function asanaDay(now) {
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function asanaToday() {
    return asanaDay(new Date());
}

export const asanaProvider = {
    key: 'asana',
    name: 'Asana',
    icon: 'tasks',
    unit: 'tasks',
    empty: 'nothing due',
    poll: 300,
    required: ['token', 'workspace'],
    tokenUrl: 'https://app.asana.com/0/my-apps',
    guide: [
        'Open [your Asana developer console](https://app.asana.com/0/my-apps) and create a personal access token.',
        'Paste it below.',
        'Find your workspace ID: open [the workspaces list](https://app.asana.com/api/1.0/workspaces) while signed in and copy the `gid` number.',
        'Turn on Show all to also list tasks that are not due yet.',
    ],
    fields: [
        {key: 'token', label: 'Personal access token', secret: true},
        {key: 'workspace', label: 'Workspace ID', placeholder: '1200000000000000', hint: 'The gid of your workspace.'},
        {key: 'showAll', type: 'toggle', label: 'Show all', default: false},
    ],
    // The user task list of the workspace holds the tasks assigned to you.
    // Its id comes first, then its tasks are read up to three pages of 100.
    async fetch(config, get) {
        const workspace = String(config.workspace ?? '').trim();
        if (!/^\d+$/.test(workspace))
            throw new Error('The Asana workspace ID must be a number');
        const headers = {Authorization: `Bearer ${config.token}`, Accept: 'application/json'};
        const list = await get({url: `https://app.asana.com/api/1.0/users/me/user_task_list?${new QueryParams({workspace})}`, headers});
        const gid = list?.data?.gid;
        if (!gid)
            throw new Error('Asana did not return your task list');
        const params = new QueryParams({
            completed_since: 'now',
            opt_fields: 'name,due_on,due_at,permalink_url,completed',
            limit: '100',
        });
        let url = `https://app.asana.com/api/1.0/user_task_lists/${encodeURIComponent(gid)}/tasks?${params}`;
        const data = [];
        for (let page = 0; url && page < 3; page++) {
            const response = await get({url, headers});
            data.push(...answerList(response?.data, response, 'Asana'));
            const next = response?.next_page?.uri;
            // The token is only ever sent to Asana.
            url = typeof next === 'string' && next.startsWith('https://app.asana.com/api/1.0/') ? next : '';
        }
        // more: there were tasks past the last page read.
        return [{data, more: Boolean(url)}];
    },
    parse(responses, config) {
        const day = asanaToday();
        const list = Array.isArray(responses[0]?.data) ? responses[0].data : [];
        const items = [];
        for (const task of list) {
            if (!task?.gid || task.completed)
                continue;
            // A task with a time has due_at and no due_on.
            const due = task.due_on ?? (task.due_at ? asanaDay(new Date(task.due_at)) : '');
            let status = 'idle';
            let note = due ? `due ${due}` : 'no due date';
            if (due && due < day) {
                status = 'failed';
                note = `overdue ${due}`;
            } else if (due === day) {
                status = 'waiting';
                note = 'due today';
            }
            if (status === 'idle' && config.showAll !== true)
                continue;
            items.push({id: String(task.gid), title: String(task.name ?? 'Task').slice(0, 100), note, status, url: task.permalink_url});
        }
        const order = {failed: 0, waiting: 1, idle: 2};
        return {items: items.sort((a, b) => order[a.status] - order[b.status]), more: responses[0]?.more === true};
    },
};
