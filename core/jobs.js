// Jobs that scripts report with the noti command, such as a long build,
// and builds, tests and Python scripts that the shell hooks report.

import {classifyCommand} from './shelljobs.js';

export const JOB_STATUSES = ['working', 'waiting', 'done', 'failed', 'idle'];
const MAX_JOBS = 50;
// A finished job clears itself after a day if nobody looks at it.
export const JOB_FINISHED_TTL_SECONDS = 24 * 3600;
// The Jobs settings, config.jobs.
export const JOBS_DEFAULTS = {builds: true, python: true, watch: true, minSeconds: 5, also: '', never: '', notify: 'all', keepHours: 24};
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
        // A terminal command shows once it has run long enough.
        if (job.showAt && job.showAt <= now) {
            delete job.showAt;
            changed = true;
        }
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

// Drops terminal commands the Jobs settings do not track, such as ones an
// older hook reported, and builds seen running when Noti last closed, whose
// end it cannot know. Returns whether any went.
export function dropUntrackedShellJobs(jobs, settings) {
    const options = {...JOBS_DEFAULTS, ...settings};
    let changed = false;
    for (const [id, job] of jobs) {
        if ((/^shell-\d+-\d+$/.test(id) && !classifyCommand(job.title, options)) || (id.startsWith('proc-') && job.status === 'working'))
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
// {clearFinished: true}. A report from the shell hooks (source "shell") is
// kept only for a build, test, install or Python script, by the Jobs
// settings, and shows once it has run minSeconds. Returns {error} or
// {changed, notice, showIn}: notice is [title, body] when a finish should
// notify, and showIn the milliseconds until a terminal command shows.
export function reportJob(jobs, input, settings, now) {
    const options = {...JOBS_DEFAULTS, ...settings};
    if (!input || typeof input !== 'object' || Array.isArray(input))
        return {error: 'expected a JSON object'};
    if (input.clearFinished === true)
        return {changed: clearFinishedJobs(jobs) > 0, notice: null};
    if (typeof input.clear === 'string')
        return {changed: jobs.delete(input.clear), notice: null};
    const keep = Number.isFinite(options.keepHours) && options.keepHours > 0 ? options.keepHours * 3600 : JOB_FINISHED_TTL_SECONDS;
    const {job, error} = parseJob({...input, ttl: input.ttl ?? keep}, now);
    if (error)
        return {error};
    const before = jobs.get(job.id);
    const finished = job.status === 'done' || job.status === 'failed';
    // Hooks from before 0.5.25, still loaded in terminals opened earlier,
    // send no source, but their ids look like shell-PID-N. They report after
    // 10 seconds, so with no start time a command counts as long enough.
    // A source of "process" is a build another program started, already
    // judged by the process watcher (core/processes.js).
    if (input.source === 'process') {
        job.started = Number.isFinite(input.started) ? input.started * 1000 : before?.started ?? now;
        if (finished)
            job.detail = [job.detail, `took ${duration((now - job.started) / 1000)}`].filter(Boolean).join(' · ');
    } else if (input.source === 'shell' || /^shell-\d+-\d+$/.test(job.id)) {
        const command = typeof input.title === 'string' ? input.title : before?.title ?? '';
        const started = Number.isFinite(input.started) ? input.started * 1000 : before?.started ?? now - 3600 * 1000;
        const ranFor = (now - started) / 1000;
        const minSeconds = Number.isFinite(options.minSeconds) ? options.minSeconds : JOBS_DEFAULTS.minSeconds;
        // Not a build or a script, or done before it was worth showing.
        if (!classifyCommand(command, options) || (finished && ranFor < minSeconds))
            return {changed: jobs.delete(job.id), notice: null};
        job.started = started;
        if (!finished && ranFor < minSeconds)
            job.showAt = started + minSeconds * 1000;
        if (finished)
            job.detail = [job.detail, `took ${duration(ranFor)}`].filter(Boolean).join(' · ');
    }
    setJob(jobs, job, input);
    const notify = options.notify === 'all' || (options.notify === 'failed' && job.status === 'failed');
    const notice = finished && before?.status !== job.status && input.notify !== false && notify
        ? [`${job.title} ${job.status === 'done' ? 'finished' : 'failed'}`, job.detail] : null;
    return {changed: true, notice, showIn: job.showAt ? job.showAt - now : 0};
}

export function summarizeJobs(jobs) {
    const order = {failed: 0, waiting: 1, done: 2, working: 3, idle: 4};
    const list = [...jobs.values()].filter(j => !j.showAt).sort((a, b) => (order[a.status] ?? 9) - (order[b.status] ?? 9) || b.at - a.at);
    return {
        jobs: list,
        working: list.filter(j => j.status === 'working').length,
        attention: list.filter(j => !j.seen).length,
    };
}
