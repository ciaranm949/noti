// Jobs that you start on purpose: a command wrapped with `noti run`, or a
// script that reports with `noti set`. Noti never guesses what is a job.

export const JOB_STATUSES = ['working', 'waiting', 'done', 'failed', 'idle'];
const MAX_JOBS = 50;
// A finished job clears itself after a day if nobody looks at it.
export const JOB_FINISHED_TTL_SECONDS = 24 * 3600;
// The Jobs settings, config.jobs.
export const JOBS_DEFAULTS = {notify: 'all', keepHours: 24};
export const JOB_NOTIFY = ['all', 'failed', 'off'];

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

// Drops jobs that Noti 0.5.25 to 0.5.31 found by itself, from terminal hooks
// and from watching processes, which a job you start on purpose never is.
// Returns whether any went.
export function dropAutoJobs(jobs) {
    let changed = false;
    for (const id of [...jobs.keys()]) {
        if (/^(shell-\d+-\d+|proc-)/.test(id))
            changed = jobs.delete(id) || changed;
    }
    return changed;
}

// Clears every done and failed job. Returns how many went.
export function clearFinishedJobs(jobs) {
    let count = 0;
    for (const [id, job] of jobs) {
        if (job.status === 'done' || job.status === 'failed') {
            jobs.delete(id);
            count++;
        }
    }
    return count;
}

function duration(seconds) {
    const s = Math.max(0, Math.round(seconds));
    if (s < 60)
        return `${s}s`;
    if (s < 3600)
        return `${Math.floor(s / 60)}m ${s % 60}s`;
    return `${Math.floor(s / 3600)}h ${Math.floor(s % 3600 / 60)}m`;
}

// Handles POST /jobs on every platform: a job, {clear: id} or
// {clearFinished: true}. Returns {error} or {changed, notice}: notice is
// [title, body] when a finish should notify.
export function reportJob(jobs, input, settings, now) {
    const options = {...JOBS_DEFAULTS, ...settings};
    if (!input || typeof input !== 'object' || Array.isArray(input))
        return {error: 'expected a JSON object'};
    if (input.clearFinished === true)
        return {changed: clearFinishedJobs(jobs) > 0, notice: null};
    if (typeof input.clear === 'string')
        return {changed: jobs.delete(input.clear), notice: null};
    // Terminals opened before 0.5.32 still run the old hook, which reports
    // every long command. A job is something you start on purpose now.
    if (input.source === 'shell' || input.source === 'process' || /^(shell-\d+-\d+|proc-)/.test(String(input.id ?? '')))
        return {changed: false, notice: null};
    const keep = Number.isFinite(options.keepHours) && options.keepHours > 0 ? options.keepHours * 3600 : JOB_FINISHED_TTL_SECONDS;
    const {job, error} = parseJob({...input, ttl: input.ttl ?? keep}, now);
    if (error)
        return {error};
    const before = jobs.get(job.id);
    const finished = job.status === 'done' || job.status === 'failed';
    // How long it ran, from the first report of this job.
    job.started = before?.started ?? now;
    if (finished && before?.status === 'working')
        job.detail = [job.detail, `took ${duration((now - job.started) / 1000)}`].filter(Boolean).join(' · ');
    setJob(jobs, job, input);
    const notify = options.notify === 'all' || (options.notify === 'failed' && job.status === 'failed');
    const notice = finished && before?.status !== job.status && input.notify !== false && notify
        ? [`${job.title} ${job.status === 'done' ? 'finished' : 'failed'}`, job.detail] : null;
    return {changed: true, notice};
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
