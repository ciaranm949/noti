// Builds that other programs start, such as VS Code tasks, Qt Creator, an
// IDE's Gradle or a package manager, which the shell hook never sees. The
// computer's process list is read every few seconds and the same rules as
// for the terminal decide which processes are builds. A process that is not
// Noti's child gives no exit code, so these jobs end as "ended", not as
// passed or failed.
import {classifyCommand} from './shelljobs.js';

// Seconds in ps's etime, [[dd-]hh:]mm:ss, or in a plain number of seconds.
export function parseAge(text) {
    if (/^\d+$/.test(text))
        return Number(text);
    const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)$/.exec(text);
    return m ? ((Number(m[1] ?? 0) * 24 + Number(m[2] ?? 0)) * 60 + Number(m[3])) * 60 + Number(m[4]) : null;
}

// Lines of "PID PPID AGE COMMAND", from ps -axww -o pid=,ppid=,etime=,command=
// on macOS and Linux, and from Noti's PowerShell query on Windows.
export function parseProcesses(text) {
    const list = [];
    for (const line of String(text).split('\n')) {
        const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
        const age = m ? parseAge(m[3]) : null;
        if (age !== null)
            list.push({pid: Number(m[1]), ppid: Number(m[2]), age, command: m[4]});
    }
    return list;
}

// The noti command running a command for you reports it itself.
const NOTI_RUN = /\bnoti(-cli\.py)?\s+run\b|\bcli\.js\s+run\b/;

// Finds the builds in a process list. state is kept between calls: a Map
// from pid to {id, title, started}. hookShells holds the pids of shells whose
// hook reports their commands, which leaves their children to the hook.
// Returns {started, ended}: lists of {id, title, started}, with started in
// seconds since 1970, to give reportJob.
export function watchProcesses(list, state, options, hookShells, now) {
    const byPid = new Map(list.map(p => [p.pid, p]));
    const minAge = Math.max(3, Number.isFinite(options.minSeconds) ? options.minSeconds : 5);
    // Python is left to the terminal: servers and tools run as Python all day.
    const build = p => classifyCommand(p.command, {...options, python: false}) === 'build';
    const found = new Map();
    for (const p of list) {
        if (p.age < minAge || !build(p))
            continue;
        let outermost = true;
        const seen = new Set([p.pid]);
        for (let a = byPid.get(p.ppid); a && !seen.has(a.pid); a = byPid.get(a.ppid)) {
            seen.add(a.pid);
            // Only the outermost build counts: make under make, node under npm.
            if (build(a) || hookShells.has(a.pid) || NOTI_RUN.test(a.command))
                outermost = false;
        }
        if (outermost)
            found.set(p.pid, {p, started: Math.floor(now / 1000) - p.age});
    }
    const started = [];
    const ended = [];
    for (const [pid, job] of state) {
        const now_ = found.get(pid);
        if (!now_ || Math.abs(now_.started - job.started) > 2) {
            state.delete(pid);
            ended.push(job);
        }
    }
    for (const [pid, {p, started: at}] of found) {
        if (state.has(pid))
            continue;
        const job = {id: `proc-${pid}-${at}`, title: p.command.replace(/\s+/g, ' ').slice(0, 80), started: at};
        state.set(pid, job);
        started.push(job);
    }
    return {started, ended};
}
