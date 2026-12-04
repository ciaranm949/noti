// Jenkins jobs: failed builds need attention, running builds are counted.

export const JENKINS_TREE = 'name,fullName,url,color,lastBuild[number,result,building,url]';

// The API URL for the configured jobs, or for every top level job.
// Job paths look like "folder/job" and become /job/folder/job/job/.
export function jenkinsUrls(config) {
    const base = String(config?.url ?? '').replace(/\/+$/, '');
    if (!/^https?:\/\//.test(base))
        return [];
    const jobs = Array.isArray(config.jobs) ? config.jobs.filter(j => typeof j === 'string' && j.trim()) : [];
    if (jobs.length === 0)
        return [`${base}/api/json?tree=jobs[${JENKINS_TREE}]`];
    return jobs.map(path => `${base}/${path.split('/').filter(Boolean).map(p => `job/${encodeURIComponent(p)}`).join('/')}/api/json?tree=${JENKINS_TREE}`);
}

function statusOf(job) {
    const color = String(job.color ?? '');
    if (job.lastBuild?.building || color.endsWith('_anime'))
        return ['working', 'building'];
    if (color.startsWith('red'))
        return ['failed', 'failed'];
    if (color.startsWith('yellow'))
        return ['failed', 'unstable'];
    if (color.startsWith('blue') || color.startsWith('green'))
        return ['done', 'passing'];
    if (color === 'disabled')
        return ['idle', 'disabled'];
    return ['idle', color === 'notbuilt' ? 'not built' : (color || 'folder')];
}

// Turns one or more API responses into list items, most urgent first.
export function parseJenkins(responses) {
    const items = [];
    for (const data of responses) {
        const jobs = Array.isArray(data?.jobs) ? data.jobs : [data];
        for (const job of jobs) {
            if (!job?.url || !job.color)
                continue;
            const [status, note] = statusOf(job);
            items.push({id: job.url, title: String(job.fullName || job.name || job.url), url: job.lastBuild?.url || job.url, status, note});
        }
    }
    const order = {failed: 0, working: 1, done: 2, idle: 3};
    items.sort((a, b) => order[a.status] - order[b.status] || a.title.localeCompare(b.title));
    return {
        items,
        working: items.filter(i => i.status === 'working').length,
        attention: items.filter(i => i.status === 'failed').length,
    };
}
