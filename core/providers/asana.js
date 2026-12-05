// Asana: incomplete tasks assigned to you in one workspace.
// Overdue is failed, due today is waiting; later or undated tasks are idle
// and only shown when "Show all" is on.

function asanaToday() {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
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
    requests(config) {
        if (!/^\d+$/.test(String(config.workspace ?? '').trim()))
            return [];
        const params = new URLSearchParams({
            assignee: 'me',
            workspace: String(config.workspace).trim(),
            completed_since: 'now',
            opt_fields: 'name,due_on,permalink_url',
            limit: '100',
        });
        return [{
            url: `https://app.asana.com/api/1.0/tasks?${params}`,
            headers: {Authorization: `Bearer ${config.token}`, Accept: 'application/json'},
        }];
    },
    parse(responses, config) {
        const day = asanaToday();
        const list = Array.isArray(responses[0]?.data) ? responses[0].data : [];
        const items = [];
        for (const task of list) {
            if (!task?.gid)
                continue;
            const due = task.due_on ?? '';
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
        return {items: items.sort((a, b) => order[a.status] - order[b.status])};
    },
};
