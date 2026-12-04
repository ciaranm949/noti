// Jobs that scripts report with the noti command, such as a long build.

export const JOB_STATUSES = ['working', 'waiting', 'done', 'failed', 'idle'];
const MAX_JOBS = 50;
// A finished job clears itself after a day if nobody looks at it.
export const JOB_FINISHED_TTL_SECONDS = 24 * 3600;

function text(value, max) {
    return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : '';
}

// Checks a job sent to Noti. Returns {job} or {error}.
export function parseJob(input, now) {
    if (!input || typeof input !== 'object')
        return {error: 'expected a JSON object'};
    const id = text(input.id, 60);
    if (!/^[\w.:@/-]+$/.test(id))
        return {error: 'id must be letters, digits or . _ - : @ /'};
    const status = input.status ?? 'working';
    if (!JOB_STATUSES.includes(status))
        return {error: `status must be one of ${JOB_STATUSES.join(', ')}`};
    const url = text(input.url, 500);
    if (url && !/^https?:\/\//.test(url))
        return {error: 'url must start with http:// or https://'};
    let ttl = Number.isFinite(input.ttl) && input.ttl > 0 ? Math.min(input.ttl, 30 * 24 * 3600) : 0;
    // A job whose script died never reports again, so even a running one clears itself.
    if (!ttl)
        ttl = JOB_FINISHED_TTL_SECONDS;
    return {
        job: {
            id,
            title: text(input.title, 80) || id,
            status,
            detail: text(input.detail, 200),
            url,
            expires: ttl ? now + ttl * 1000 : 0,
            seen: !(status === 'done' || status === 'failed' || status === 'waiting'),
            at: now,
        },
    };
}

// Adds or replaces a job, keeping the title of an earlier report when a
// later one only changes the status.
export function setJob(jobs, job, input) {
    const before = jobs.get(job.id);
    if (before && !input.title)
        job.title = before.title;
    if (before && !input.url)
        job.url = before.url;
    jobs.set(job.id, job);
    while (jobs.size > MAX_JOBS)
        jobs.delete(jobs.keys().next().value);
}

export function expireJobs(jobs, now) {
    let changed = false;
    for (const [id, job] of jobs) {
        if (job.expires && job.expires < now) {
            jobs.delete(id);
            changed = true;
        }
    }
    return changed;
}

// Looking at a finished job clears it; a waiting one is marked seen.
export function seeJob(jobs, id) {
    const job = jobs.get(id);
    if (!job)
        return false;
    if (job.status === 'done' || job.status === 'failed')
        return jobs.delete(id);
    if (job.seen)
        return false;
    job.seen = true;
    return true;
}

export function summarizeJobs(jobs) {
    const order = {failed: 0, waiting: 1, done: 2, working: 3, idle: 4};
    const list = [...jobs.values()].sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || b.at - a.at);
    return {
        jobs: list,
        working: list.filter(j => j.status === 'working').length,
        attention: list.filter(j => !j.seen).length,
    };
}
