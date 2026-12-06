// Programs that run coding agents in terminals, besides herdr's TUI. Noti
// lists each one's agents with its command line tool and shows them in the
// Agents row, one group per program and machine.
//
// An agent record is {source, machine, pane, agent, status, completion,
// focused, workspace, cwd}. source is the program's key, machine is null for
// this computer, pane is the program's id for the agent. completion changes
// each time the agent finishes a turn, or is null when the program does not
// say. focused means the program has shown the finished turn to the user.
// A record may carry pid, the agent's process, when the program can list
// agents that have already exited.

export const MUX_POLL_SECONDS = 5;
export const MUX_TIMEOUT_SECONDS = 8;
// An agent that finished longer ago than this counts as seen, so a program
// that keeps old sessions does not fill the row when Noti starts.
const RECENT_MS = 60 * 60 * 1000;

const HERDR_CORE_STATES = {idle: 'idle', working: 'working', done: 'done', blocked: 'blocked', error: 'blocked'};
// Orca's waiting is a question only Orca's own window can answer.
const ORCA_STATES = {working: 'working', blocked: 'blocked', waiting: 'blocked', done: 'done'};
// agent-deck's waiting is a stop nobody has acknowledged yet, and idle one
// that has been acknowledged. Neither asks the user a question.
const AGENT_DECK_STATES = {running: 'working', starting: 'working', waiting: 'done', error: 'blocked', idle: 'idle', queued: 'idle'};
const CMUX_STATES = {running: 'working', needsInput: 'blocked', idle: 'idle'};

function lastFolder(cwd) {
    return String(cwd ?? '').split(/[\\/]/).filter(Boolean).pop() ?? '';
}

// Milliseconds from epoch seconds, epoch milliseconds or an ISO date.
function timeMs(value) {
    if (typeof value === 'number')
        return value < 1e12 ? value * 1000 : value;
    const ms = Date.parse(value ?? '');
    return Number.isNaN(ms) ? null : ms;
}

// A completion stamp for a finish within the last hour, otherwise null.
function recentCompletion(value, now) {
    const ms = timeMs(value);
    return ms !== null && now - ms < RECENT_MS ? ms : null;
}

// herdr-core's terminal.list, through "hc connect". The Herdr desktop app
// labels each terminal with the space and tab it shows in ("where"), and with
// the last turn it showed the user ("herdr.seen"). Remote terminals have
// addresses such as box/t7.
export function parseHerdrCore(out) {
    const terminals = JSON.parse(out).result?.terminals ?? [];
    return terminals.filter(t => t.state === 'live' && !t.parent && HERDR_CORE_STATES[t.status?.state]).map(t => {
        const address = String(t.address);
        const slash = address.indexOf('/');
        const labels = t.labels ?? {};
        const turn = Number.isInteger(t.turn) && t.turn > 0 ? t.turn : null;
        const where = String(labels.where ?? '').split(' / ')[0];
        return {
            source: 'herdr-core',
            machine: slash > 0 ? address.slice(0, slash) : null,
            pane: address,
            agent: String(t.status.app ?? ''),
            status: HERDR_CORE_STATES[t.status.state],
            completion: turn ?? (HERDR_CORE_STATES[t.status.state] === 'done' ? 0 : null),
            focused: turn !== null && labels['herdr.seen'] === String(turn),
            workspace: where || lastFolder(t.cwd) || address,
            cwd: String(t.cwd ?? ''),
        };
    });
}

// "orca worktree ps --json": each worktree with its agents. address is the
// terminal handle that "orca terminal switch" takes. A worktree stops being
// unread once Orca has shown it.
export function parseOrca(out) {
    const worktrees = JSON.parse(out).result?.worktrees ?? [];
    const agents = [];
    for (const w of worktrees) {
        for (const a of w.agents ?? []) {
            // Without an address, nothing can show the agent.
            if (a.parentPaneKey || !ORCA_STATES[a.state] || !a.address)
                continue;
            const done = a.state === 'done';
            agents.push({
                source: 'orca', machine: null,
                pane: String(a.address),
                agent: String(a.agentType ?? ''),
                status: ORCA_STATES[a.state],
                completion: done ? (timeMs(a.stateStartedAt ?? a.updatedAt) ?? 0) : null,
                focused: done && w.unread === false,
                workspace: String(w.displayName || w.branch || lastFolder(w.path) || w.repo || 'Orca'),
                cwd: String(w.path ?? ''),
                handle: String(a.address),
            });
        }
    }
    return agents;
}

// "agent-deck list --cached --json", read from agent-deck's database.
export function parseAgentDeck(out, now = Date.now()) {
    const sessions = JSON.parse(out).sessions ?? [];
    return sessions.filter(s => !s.archived && !s.parent_session_id && AGENT_DECK_STATES[s.status]).map(s => {
        // A stop nobody has seen is done, if it is recent enough to matter.
        const completion = s.status === 'waiting' ? recentCompletion(s.status_changed_at, now) : null;
        return {
            source: 'agent-deck', machine: null,
            pane: String(s.id),
            agent: String(s.tool ?? ''),
            status: s.status === 'waiting' && completion === null ? 'idle' : AGENT_DECK_STATES[s.status],
            completion,
            focused: false,
            workspace: String(s.title || s.group || s.id),
            cwd: '',
        };
    });
}

// "cmux sessions --json", read from the files cmux's agent hooks write. It
// needs no access to cmux's socket, which by default only answers programs
// started inside cmux. Sessions whose process has exited may still be listed.
export function parseCmux(out, now = Date.now()) {
    const value = JSON.parse(out);
    const sessions = Array.isArray(value) ? value : (value.sessions ?? value.result?.sessions ?? []);
    return sessions.filter(s => CMUX_STATES[s.agent_lifecycle]).map(s => ({
        source: 'cmux', machine: null,
        // Several sessions can have run on one surface.
        pane: String(s.session_id ?? s.surface_id),
        surface: String(s.surface_id ?? s.session_id),
        agent: String(s.agent ?? ''),
        status: CMUX_STATES[s.agent_lifecycle],
        completion: s.agent_lifecycle === 'idle' ? recentCompletion(s.updated_at, now) : null,
        focused: false,
        workspace: lastFolder(s.cwd) || String(s.agent_display_name ?? s.agent ?? 'cmux'),
        cwd: String(s.cwd ?? ''),
        pid: Number.isInteger(s.pid) && s.pid > 0 ? s.pid : null,
        workspaceId: s.workspace_id ? String(s.workspace_id) : null,
    }));
}

// The root status record of a Rex terminal block: the one without an id.
function rexRecord(out) {
    const value = JSON.parse(out);
    const records = Array.isArray(value) ? value : (value.records ?? value.result?.records ?? value.result ?? []);
    const list = Array.isArray(records) ? records : Object.values(records);
    return list.find(r => r && !r.id) ?? null;
}

// Rex lists sessions, then each session's blocks, then each terminal block's
// program status, which agents report with OSC 7501 like herdr-core.
async function loadRex(execRex) {
    // A command must not start Rex's server: it would stay up for as long as
    // Noti keeps asking.
    const exec = args => execRex(['--autostart=false', ...args]);
    const sessions = JSON.parse(await exec(['ls', '--json'])).sessions ?? [];
    const agents = [];
    for (const session of sessions) {
        if (!session.session_id)
            continue;
        let listed;
        try {
            listed = JSON.parse(await exec(['block', 'ls', '-s', session.session_id, '--json']));
        } catch (e) {
            // Stopped: no more commands. Otherwise the session closed since the listing.
            if (e.stopped)
                throw e;
            continue;
        }
        const blocks = Array.isArray(listed) ? listed : (listed.blocks ?? []);
        for (const block of blocks) {
            const id = block.block_id ?? block.id;
            if (!id)
                continue;
            let record = null;
            try {
                record = rexRecord(await exec(['block', 'call', '-s', session.session_id, '-b', id, 'program_status']));
            } catch (e) {
                if (e.stopped)
                    throw e;
                // Not a terminal.
            }
            if (!record || !HERDR_CORE_STATES[record.state])
                continue;
            agents.push({
                source: 'rex', machine: null, pane: String(id),
                agent: String(record.app ?? ''),
                status: HERDR_CORE_STATES[record.state],
                // Rex reports no time, so a finish is told apart by clearing seen
                // while the agent works.
                completion: HERDR_CORE_STATES[record.state] === 'done' ? 0 : null, focused: false,
                workspace: String(session.label || block.title || 'Rex'),
                cwd: '',
                session: String(session.session_id),
            });
        }
    }
    return agents;
}

// Each program: per platform, the command names or full paths to try, in
// order; how to list its agents (list and parse, or load for a program that
// needs several commands); optionally a command that prints a line on each
// change; and the steps that show an agent. A step runs a command, or opens
// a terminal running it when terminal is set. app is the Mac app to bring
// forward afterwards.
export const MULTIPLEXERS = [
    {
        key: 'herdr-core', name: 'herdr desktop', site: 'https://herdr.dev', app: 'Herdr',
        bins: {darwin: ['hc', 'herdr-core'], linux: ['hc', 'herdr-core'], win32: ['hc', 'herdr-core']},
        list: {args: ['connect'], input: '{"jsonrpc":"2.0","id":1,"method":"terminal.list","params":{}}\n'},
        watch: ['events'],
        parse: parseHerdrCore,
        focus: agent => [{bins: ['herdr-app'], args: ['do', 'agent.focus', '--terminal', agent.pane]}],
    },
    {
        // On Linux the command is orca-ide: /usr/bin/orca is GNOME's screen reader.
        key: 'orca', name: 'Orca', site: 'https://orca.dev', app: 'Orca',
        bins: {darwin: ['orca', '/Applications/Orca.app/Contents/Resources/bin/orca'], linux: ['orca-ide'], win32: ['orca']},
        list: {args: ['worktree', 'ps', '--json']},
        parse: parseOrca,
        focus: agent => (agent.handle ? [{args: ['terminal', 'switch', '--terminal', agent.handle, '--json']}] : []),
    },
    {
        key: 'agent-deck', name: 'agent-deck', site: 'https://github.com/asheshgoplani/agent-deck',
        bins: {darwin: ['agent-deck'], linux: ['agent-deck']},
        list: {args: ['list', '--cached', '--json', '--no-archived']},
        parse: parseAgentDeck,
        // An id that began with a dash would be read as an option.
        focus: agent => (agent.pane.startsWith('-') ? [] : [{terminal: true, args: ['session', 'attach', agent.pane]}]),
    },
    {
        key: 'cmux', name: 'cmux', site: 'https://cmux.com', app: 'cmux',
        bins: {darwin: ['cmux', '/Applications/cmux.app/Contents/Resources/bin/cmux']},
        list: {args: ['sessions', '--json']},
        parse: parseCmux,
        focus: agent => [
            ...(agent.workspaceId ? [{args: ['select-workspace', '--workspace', agent.workspaceId]}] : []),
            {args: ['focus-panel', '--panel', agent.surface]},
        ],
    },
    {
        key: 'rex', name: 'Rex', site: 'https://superlogical.com/rex', app: 'Rex',
        bins: {darwin: ['rex', '/Applications/Rex.app/Contents/MacOS/rex'], win32: ['rex']},
        load: loadRex,
        focus: agent => [{args: ['focus', '-s', agent.session, agent.pane]}],
    },
];

// The programs Noti can take agents from. Noti uses one at a time: the one
// picked in Settings, or with "auto", the first of these that is installed.
export const MULTIPLEXER_CHOICES = ['herdr-core', 'herdr-tui', 'orca', 'cmux', 'agent-deck', 'rex'];

// The multiplexer Noti uses, or null for none. setting is "auto", "none" or
// one of MULTIPLEXER_CHOICES; installed maps those keys to whether the program
// is installed on this computer. A program picked by hand is used even when
// it is not installed, so Settings can say so.
export function chosenMultiplexer(setting, installed) {
    if (setting === 'none')
        return null;
    if (MULTIPLEXER_CHOICES.includes(setting))
        return setting;
    return MULTIPLEXER_CHOICES.find(key => installed[key]) ?? null;
}

// The setting as it applies on this system. offered lists the keys of the
// programs this system can use (herdr-tui and the ones multiplexersFor
// returns). A saved program this system does not offer, for example cmux from
// a macOS backup restored on Linux, means "auto" here.
export function effectiveMultiplexerSetting(setting, offered) {
    if (MULTIPLEXER_CHOICES.includes(setting) && !offered.includes(setting))
        return 'auto';
    return setting;
}

export function multiplexersFor(platform) {
    return MULTIPLEXERS.filter(m => m.bins[platform]);
}

export function seenKey(agent) {
    return `${agent.machine ?? ''}|${agent.pane}`;
}

// A finished turn is done until the program shows it or Noti's item is
// clicked, then idle. seen maps seenKey to the last completion shown, and
// keys of agents that are gone are forgotten. Returns whether seen changed.
export function applySeen(agents, seen) {
    let changed = false;
    for (const agent of agents) {
        // A new turn starts: its finish is not the one that was shown.
        if ((agent.status === 'working' || agent.status === 'blocked') && seen.delete(seenKey(agent)))
            changed = true;
        if ((agent.status !== 'idle' && agent.status !== 'done') || agent.completion === null)
            continue;
        const key = seenKey(agent);
        if (agent.focused && seen.get(key) !== agent.completion) {
            seen.set(key, agent.completion);
            changed = true;
        }
        agent.status = seen.get(key) === agent.completion ? 'idle' : 'done';
    }
    const live = new Set(agents.map(seenKey));
    for (const key of [...seen.keys()]) {
        if (!live.has(key)) {
            seen.delete(key);
            changed = true;
        }
    }
    return changed;
}
