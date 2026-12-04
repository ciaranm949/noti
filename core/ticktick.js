// TickTick tasks that are due today or overdue, through TickTick's open API.

export const TICKTICK_AUTHORIZE = 'https://ticktick.com/oauth/authorize';
export const TICKTICK_TOKEN = 'https://ticktick.com/oauth/token';
export const TICKTICK_API = 'https://api.ticktick.com/open/v1';

// TickTick dates look like 2026-12-04T09:00:00.000+0000.
function parseDate(text) {
    if (typeof text !== 'string')
        return null;
    const fixed = text.replace(/([+-]\d\d)(\d\d)$/, '$1:$2');
    const time = Date.parse(fixed);
    return Number.isNaN(time) ? null : time;
}

// projects: [{project, tasks}] from /project/{id}/data. now and endOfToday
// are times in milliseconds; tasks due before the end of today count.
export function dueTasks(projects, now, endOfToday) {
    const items = [];
    for (const {project, tasks} of projects) {
        for (const task of tasks ?? []) {
            if (!task?.id || task.status !== 0)
                continue;
            const due = parseDate(task.dueDate);
            if (due === null || due >= endOfToday)
                continue;
            items.push({
                id: task.id,
                title: String(task.title ?? 'Task').slice(0, 80),
                project: project?.name ?? '',
                url: `https://ticktick.com/webapp/#p/${task.projectId}/tasks/${task.id}`,
                status: due < now && !(task.isAllDay && due >= endOfToday - 24 * 3600 * 1000) ? 'failed' : 'waiting',
                due,
            });
        }
    }
    items.sort((a, b) => a.due - b.due);
    return {items, attention: items.length, overdue: items.filter(i => i.status === 'failed').length};
}
