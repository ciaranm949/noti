// Everything the widget shows, and what clicking it does. The same rows and
// lists as the GNOME widget (gnome-extension/widget.js), with Teams and
// Outlook read from the Chrome extension or from the desktop apps.
import {createHash, randomUUID} from 'node:crypto';
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    CHIP_ROWS, MAX_LIST_ITEMS, SOURCES, STATUS_WORDS, WEB_KEYS, byStatus, mergeConfig, newerThan,
    parseWebEntry, parseWebMeetings, rowIsEmpty, statusIcon,
} from '../shared/core/common.js';
import {
    GITHUB_API, actionsReposUrl, actionsRunsUrl, githubQuery, parseActionRepos, parseFailedRuns, parsePullRequests, withFailedRuns,
} from '../shared/core/github.js';
import {parseSums} from '../shared/core/checksums.js';
import {HOOK_APPS, hasHooks} from '../shared/core/hooks.js';
import {OLLAMA_POLL_SECONDS, OLLAMA_URL, modelSize, parseOllama, summarizeOllama} from '../shared/core/ollama.js';
import {eventsBetween} from '../shared/core/ics.js';
import {isIcsLink, localIcsPath} from '../shared/core/icssources.js';
import {jenkinsUrls, parseJenkins} from '../shared/core/jenkins.js';
import {WEB_APPS, parseWebAppEntry} from '../shared/core/webapps.js';
import {PROVIDER_LIST, PROVIDERS, parseProvider, providerConfigured, providerError, runProvider} from '../shared/core/providers.js';
import {clearFinishedJobs, dropAutoJobs, expireJobs, reportJob, seeJob, summarizeJobs} from '../shared/core/jobs.js';
import {MEETING_REMIND_MINUTES, MEETING_SOON_MINUTES, meetingWhen, upcomingMeetings} from '../shared/core/meetings.js';
import {HOOK_ROUTES, SESSION_APPS, applyHookEvent, forgetOldSessions, herdrPanes, hookApp, hookPane, linkSessionsToHerdr, markSessionSeen, muxPanes, resolveCodexApp, seeSessionsInHerdr, summarizeApp} from '../shared/core/sessions.js';
import {
    digestDue, digestText, dndActive, isSnoozed, mayAlert, mostUrgent, orderRows, pruneSnoozed, quietActive, snoozeEnd, waitingRows,
} from '../shared/core/qol.js';
import {controlMedia, mediaArtwork, readMedia} from './mediaread.js';
import {MEDIA_COMMANDS, MEDIA_POLL_SECONDS, browserMediaCommand, currentMedia, mediaTitle, updateBrowserMedia, updateMedia} from '../shared/core/media.js';
import {readReminders, readSystem} from './localread.js';
import {REMINDERS_SCRIPT, droppedVpns, parseReminders, systemItems} from '../shared/core/localrows.js';
import {
    MSTODO_DEVICE_URL, MSTODO_TOKEN_URL, mstodoDeviceBody, mstodoListsUrl, mstodoPollBody, mstodoRefreshBody, mstodoTasksUrl,
    parseDeviceCode, parseTodo, parseTokenReply,
} from '../shared/core/mstodo.js';
import {iconFor, tintFor} from '../shared/core/brands.js';
import {paletteFor} from '../shared/core/themes.js';
import {WEATHER_POLL_SECONDS, parseWeather, weatherDetail, weatherDetails, weatherPageUrl, weatherPlaceSet, weatherRotateSeconds, weatherText, weatherUrl} from '../shared/core/weather.js';
import {TICKTICK_API, TICKTICK_AUTHORIZE, TICKTICK_TOKEN, dueTasks} from '../shared/core/ticktick.js';
import {TOUR_LISTS, TOUR_ROWS} from '../shared/core/tour.js';
import {countsNew, newOnly, seenMarks} from '../shared/core/unseen.js';
import {readCodexMeta} from './codexmeta.js';
import {readIcsPath} from './icsfiles.js';
import {clock, endOfToday, fetchText, readJson, run, which, writePrivate} from './util.js';

export const PORT = 47821;
// Rows that can ring, in the order a call is looked for.
const CALL_KEYS = ['teams', 'facetime', 'whatsapp'];
const WEB_STALE_MS = 75 * 1000;
const WEB_MEETINGS_STALE_MS = 3 * 3600 * 1000;
const CALL_QUIET_MS = 5000;
const RING_PULSE_MS = 650;
const ARM_PULSE_MS = 8000;
const POLLS = {github: 120, jenkins: 60, ticktick: 300, calendar: 900};
const UPDATE_CHECK_SECONDS = 6 * 3600;
export const REPO = 'ciaranm949/noti';

// The SHA-256 of a file as lower case hex, read as a stream.
export function sha256File(file) {
    return new Promise((resolve, reject) => {
        const hash = createHash('sha256');
        fs.createReadStream(file).on('error', reject).on('data', chunk => hash.update(chunk)).on('end', () => resolve(hash.digest('hex')));
    });
}

// Two clicks on a row this close together are a double click.
const DOUBLE_CLICK_MS = 400;

export class Model extends EventEmitter {
    // settings: Settings. dir: the app's data folder. desktop: the reader for
    // the Teams and Outlook desktop apps. host: notify, openUri, editConfig
    // and the other things only the Electron side can do.
    // offline skips the polled integrations, for the self-test.
    constructor({settings, dir, version, desktop, herdr, agents, host, port = PORT, offline = false, readers = {readSystem, readReminders, readMedia, controlMedia, mediaArtwork}}) {
        super();
        // How System and Reminders are read from this computer; tests give fakes.
        this.readers = readers;
        this.settings = settings;
        this.dir = dir;
        this.version = version;
        this.desktop = desktop;
        this.herdr = herdr;
        this.agents = agents;
        this.host = host;
        this.port = port;
        this.offline = offline;
        this.configPath = path.join(dir, 'config.json');
        this.timers = [];
        // The polls every() runs, so resume() can run them again after sleep.
        this.pollers = [];
        this.web = {teams: {open: false, count: 0, sections: [], call: null}, outlook: {open: false, count: 0, sections: [], call: null}};
        this.webSeen = 0;
        this.chromeVersion = null;
        this.chromeCommand = null;
        this.sessions = this.loadMap('sessions.json');
        // Items seen in each row's list, so its badge counts only new ones.
        const seenItems = this.readData('seen-items.json');
        this.seenItems = seenItems && typeof seenItems === 'object' && !Array.isArray(seenItems) ? seenItems : {};
        this.jobs = this.loadMap('jobs.json');
        this.hooks = Object.fromEntries(Object.keys(HOOK_APPS).map(app => [app, false]));
        this.hookApps = {...this.hooks};
        // Which row each Codex session belongs to, so its rollout file is read once.
        this.codexApps = new Map();
        // The models Ollama has loaded, or null while it does not answer.
        this.ollama = null;
        this.prs = null;
        this.jenkins = null;
        // The forecast for the chosen place, from Open-Meteo.
        this.weather = null;
        this.nativeMedia = new Map();
        this.browserMedia = new Map();
        this.mediaArt = null;
        this.providerData = {};
        // System and Reminders, read from this computer.
        this.localData = {};
        this.vpnSeen = {};
        this.vpnDown = {};
        this.tasks = null;
        this.icsEvents = new Map();
        this.webMeetings = [];
        this.webMeetingsAt = 0;
        this.reminded = new Set();
        this.errors = {};
        this.busy = {};
        // When a rate limited integration may ask again, in ms.
        this.waitUntil = {};
        this.update = {state: 'idle', latest: null};
        this.openList = null;
        this.rows = {};
        this.counts = {};
        this.prevCounts = {};
        this.pulseArmed = false;
        this.ringing = null;
        this.ringPhase = false;
        this.alerting = false;
        this.hover = false;
        this.expanded = false;
        // In the System tray layout: whether the rows are open under the icon.
        this.trayOpen = false;
        this.total = 0;
        this.tally = {};
        this.glow = 0;
        this.actions = new Map();
        this.config = this.loadConfig();
        // Jobs that 0.5.25 to 0.5.31 found by themselves are not jobs now.
        if (dropAutoJobs(this.jobs))
            this.saveLater('jobs.json', this.jobs);
    }

    start() {
        this.checkHooks();
        this.watchConfig();
        this.agents.on('changed', () => {
            this.seeHerdrSessions();
            this.changed();
        });
        this.desktop.on('changed', () => this.changed());
        this.settings.on('changed', () => this.changed());
        if (!this.offline) {
            this.every(POLLS.github, () => this.pollGitHub());
            this.every(POLLS.jenkins, () => this.pollJenkins());
            for (const provider of PROVIDER_LIST)
                this.every(provider.poll, () => this.pollProvider(provider.key));
            this.every(POLLS.ticktick, () => this.pollTickTick());
            this.every(60, () => this.pollSystem());
            this.every(MEDIA_POLL_SECONDS, () => this.pollMedia());
            this.every(OLLAMA_POLL_SECONDS, () => this.pollOllama());
            this.every(WEATHER_POLL_SECONDS, () => this.pollWeather());
            this.every(300, () => this.pollMsTodo());
            if (process.platform === 'darwin')
                this.every(120, () => this.pollReminders());
            this.every(POLLS.calendar, () => this.pollCalendars());
            this.every(60, () => this.pollLocalCalendars());
            this.every(UPDATE_CHECK_SECONDS, () => this.checkForUpdates());
        }
        this.every(15, () => this.changed());
        this.every(60, () => this.dailyDigest());
        this.every(600, () => {
            const now = Date.now();
            if (forgetOldSessions(this.sessions, now))
                this.saveLater('sessions.json', this.sessions);
            if (expireJobs(this.jobs, now))
                this.saveLater('jobs.json', this.jobs);
            this.changed();
        });
        this.timers.push(setTimeout(() => {
            this.pulseArmed = true;
            this.prevCounts = {...this.counts};
        }, ARM_PULSE_MS));
        this.refresh();
    }

    stop() {
        for (const timer of this.timers)
            clearInterval(timer);
        this.timers = [];
        this.pollers = [];
        clearInterval(this.ringTimer);
        // Nothing may fire or save after this: pending writes, the merged
        // refresh, the alert flash and the To Do sign in wait.
        for (const timer of Object.values(this.saveTimers ?? {}))
            clearTimeout(timer);
        this.saveTimers = {};
        clearTimeout(this.changeTimer);
        this.changeTimer = null;
        clearTimeout(this.alertTimer);
        clearTimeout(this.mstodoTimer);
        this.mstodoGeneration = (this.mstodoGeneration ?? 0) + 1;
        fs.unwatchFile(this.configPath);
        this.writeData('sessions.json', Object.fromEntries(this.sessions));
        this.writeData('jobs.json', Object.fromEntries(this.jobs));
    }

    every(seconds, fn) {
        fn();
        this.pollers.push(fn);
        this.timers.push(setInterval(fn, seconds * 1000));
    }

    // After the computer wakes, runs every poll again at once.
    resume() {
        for (const fn of this.pollers)
            fn();
    }

    // Merges bursts of changes into one refresh.
    changed() {
        if (this.changeTimer)
            return;
        this.changeTimer = setTimeout(() => {
            this.changeTimer = null;
            this.refresh();
        }, 30);
    }

    // Files

    loadConfig() {
        let config = {};
        try {
            config = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
            this.errors.config = null;
        } catch (e) {
            if (e.code !== 'ENOENT')
                this.errors.config = `settings file: ${e.message}`;
        }
        return mergeConfig(config);
    }

    watchConfig() {
        fs.watchFile(this.configPath, {interval: 2000}, () => this.reloadConfig());
    }

    reloadConfig() {
        this.config = this.loadConfig();
        // New settings, such as a new token, may not be rate limited.
        this.waitUntil = {};
        this.pollGitHub();
        this.pollJenkins();
        this.pollTickTick();
        this.pollCalendars();
        this.pollSystem();
        this.pollMedia();
        this.pollWeather();
        this.pollMsTodo();
        if (process.platform === 'darwin')
            this.pollReminders();
        for (const provider of PROVIDER_LIST)
            this.pollProvider(provider.key);
        this.changed();
    }

    // Polls one integration now, for the settings window's Test buttons.
    // Resolves to the error message, or null when it worked.
    async test(name) {
        const polls = {github: 'pollGitHub', jenkins: 'pollJenkins', ticktick: 'pollTickTick', calendar: 'pollCalendars', mstodo: 'pollMsTodo', weather: 'pollWeather'};
        if (!PROVIDERS[name] && !polls[name])
            return `unknown integration: ${name}`;
        while (this.busy[name])
            await new Promise(resolve => setTimeout(resolve, 200));
        await (PROVIDERS[name] ? this.pollProvider(name) : this[polls[name]]());
        return this.errors[name] ?? null;
    }

    dataPath(name) {
        return path.join(this.dir, name);
    }

    readData(name) {
        return readJson(this.dataPath(name));
    }

    writeData(name, value) {
        try {
            writePrivate(this.dataPath(name), JSON.stringify(value));
            return true;
        } catch (e) {
            console.error(`noti: cannot save ${name}: ${e.message}`);
            return false;
        }
    }

    loadMap(name) {
        const data = this.readData(name);
        return new Map(data && typeof data === 'object' ? Object.entries(data) : []);
    }

    saveLater(name, map) {
        clearTimeout(this.saveTimers?.[name]);
        this.saveTimers = {...this.saveTimers, [name]: setTimeout(() => this.writeData(name, Object.fromEntries(map)), 2000)};
    }

    // Teams and Outlook

    webLive() {
        return this.webSeen > 0 && Date.now() - this.webSeen < WEB_STALE_MS;
    }

    // Where a Teams or Outlook count comes from: the desktop app when it is
    // open, otherwise the Chrome tab. When both are open the desktop app
    // wins, so the same messages are not counted twice. Closed means Noti
    // knows neither is open.
    appState(key) {
        const live = this.webLive();
        const web = live && this.web[key].open;
        const app = this.desktop.state[key];
        const desktop = Boolean(app?.running);
        const count = desktop ? app.count : (web ? this.web[key].count ?? 0 : 0);
        // The tab is open but the extension has no fresh count from it.
        const unknown = !desktop && web && this.web[key].count === null;
        const known = live || this.desktop.supported || this.settings.get('browserExtSeen');
        return {web, desktop, count, unknown, closed: known && !web && !desktop, source: desktop ? 'desktop' : (web ? 'web' : null)};
    }

    // The ringing call: Teams first, then FaceTime and WhatsApp, each from
    // the desktop app or else from its page in Chrome. A hidden row's calls
    // are ignored, so WhatsApp calls show only once WhatsApp is switched on.
    currentCall() {
        const hidden = this.settings.get('hiddenRows');
        for (const key of CALL_KEYS) {
            if (hidden.includes(key))
                continue;
            const app = this.desktop.state[key];
            if (app?.call && (app.running || key === 'facetime'))
                return {...app.call, key, from: 'desktop'};
            const web = this.web[key];
            if (web?.call && web.open && this.webLive() && Date.now() - this.webSeen < CALL_QUIET_MS)
                return {...web.call, key, from: 'web'};
        }
        return null;
    }

    // Commands for the Chrome extension: sent at once over its socket, or in
    // the reply to its next report.
    tellChrome(command) {
        this.chromeCommand = {...this.chromeCommand, ...command};
        if (this.server?.broadcast(JSON.stringify(command)))
            this.chromeCommand = null;
    }

    takeChromeCommand() {
        const command = this.chromeCommand;
        this.chromeCommand = null;
        return command;
    }

    // The Chrome extension posts {"teams": {"open": true, "count": 2}, ...}.
    onState(data) {
        if (this.config.media.enabled) {
            updateBrowserMedia(this.browserMedia, data);
            this.loadMediaArtwork();
        }
        for (const key of WEB_KEYS)
            this.web[key] = parseWebEntry(data?.[key]);
        for (const key of Object.keys(WEB_APPS))
            this.web[key] = parseWebAppEntry(data?.[key]);
        if (Array.isArray(data?.outlook?.meetings)) {
            this.webMeetings = parseWebMeetings(data.outlook.meetings);
            this.webMeetingsAt = Date.now();
        }
        this.webSeen = Date.now();
        this.chromeVersion = typeof data?.version === 'string' ? data.version : null;
        if (!this.settings.get('browserExtSeen'))
            this.settings.set('browserExtSeen', true);
        this.changed();
        // The Chrome extension reloads itself when this version differs from its own.
        return {version: this.version, ...this.takeChromeCommand()};
    }

    // Brings the running app forward: the desktop app, or the Chrome tab that
    // is already open. Only when neither is running does it start one, the
    // desktop app if it is installed, otherwise the web app.
    openApp(key) {
        if (key === 'imessage' || key === 'facetime') {
            this.desktop.open(key);
            return;
        }
        if (key === 'whatsapp' && this.desktop.state.whatsapp?.running) {
            this.desktop.open(key);
            return;
        }
        if (!WEB_KEYS.includes(key)) {
            if (this.webLive() && this.web[key]?.open)
                this.tellChrome({focusApp: key});
            else if (this.desktop.installed?.[key])
                this.desktop.open(key);
            else
                this.host.openUri(SOURCES[key].uri);
            return;
        }
        const state = this.appState(key);
        if (state.desktop) {
            this.desktop.open(key);
        } else if (state.web) {
            this.tellChrome({focusApp: key});
        } else if (this.desktop.installed?.[key]) {
            this.desktop.open(key);
        } else {
            this.host.openUri(SOURCES[key].uri);
        }
    }

    showTeams(section) {
        this.tellChrome({openTeams: section});
    }

    showCall() {
        if (this.ringing?.from === 'web')
            this.tellChrome({focusCall: true});
        else
            this.desktop.open(this.ringing?.key ?? 'teams');
    }

    // Teams sections come from the Chrome extension only.
    teamsListAvailable() {
        const state = this.appState('teams');
        return state.web && !state.desktop;
    }

    // Coding agents: Claude Code, Codex, Gemini CLI and the others in HOOK_APPS

    hookFiles() {
        const home = this.host.home;
        return Object.fromEntries(Object.entries(HOOK_APPS).map(([app, spec]) => [app, path.join(home, ...spec.file)]));
    }

    checkHooks() {
        for (const [app, file] of Object.entries(this.hookFiles())) {
            let text = '';
            try {
                text = fs.readFileSync(file, 'utf8');
            } catch (_e) {
                // Not set up yet.
            }
            this.hooks[app] = hasHooks(text, app);
            this.hookApps[app] = fs.existsSync(path.join(this.host.home, ...HOOK_APPS[app].dir));
        }
    }

    // herdr is the HERDR_PANE_ID, HERDR_SOCKET_PATH and HC_TERMINAL_ID the hook ran with,
    // and mux the terminal ids of Orca, agent-deck, cmux and Rex.
    // event is the hook event named in the URL, for agents that do not send it.
    // Codex hooks are filed under codex or chatgpt by the session's rollout file.
    onHook(route, payload, herdr = {}, event = '') {
        if (!HOOK_ROUTES.includes(route) || !payload || typeof payload !== 'object')
            return false;
        const app = route === 'codex'
            ? resolveCodexApp(this.codexApps, this.sessions, payload, p => readCodexMeta(p, this.host.home))
            : route;
        const pane = hookPane(herdr.pane, herdr.socket, this.herdr.socketPath(), herdr.terminal, herdr.mux, this.agents.active ?? '');
        if (applyHookEvent(this.sessions, app, payload, Date.now(), pane, event)) {
            this.seeHerdrSessions();
            this.saveLater('sessions.json', this.sessions);
            this.changed();
        }
        return true;
    }

    // The agents herdr's TUI, herdr desktop, Orca, agent-deck, cmux and Rex show on this computer.
    herdrLocal() {
        return [...this.herdr.local, ...muxPanes(this.agents.agents)];
    }

    // The sessions open in those agents. They are left out of their app's row
    // only while the Agents row shows them: hidden or snoozed, it does not.
    openInAgents() {
        const hidden = this.settings.get('hiddenRows').includes('agents') || isSnoozed(this.settings.get('snoozed'), 'agents', Date.now());
        return hidden ? new Set() : herdrPanes(this.herdrLocal());
    }

    seeHerdrSessions() {
        const local = this.herdrLocal();
        const linked = linkSessionsToHerdr(this.sessions, local);
        if (seeSessionsInHerdr(this.sessions, this.openInAgents()) || linked)
            this.saveLater('sessions.json', this.sessions);
    }

    seeSession(session) {
        if (markSessionSeen(this.sessions, session.key)) {
            this.saveLater('sessions.json', this.sessions);
            this.changed();
        }
        this.desktop.raiseWindow?.(session.title);
    }

    // Jobs: POST /jobs with a job, {"clear": id} or {"clearFinished": true};
    // GET /jobs lists them.
    onJobs(method, input) {
        if (method === 'GET')
            return [200, summarizeJobs(this.jobs).jobs];
        const {error, changed, notice} = reportJob(this.jobs, input, this.config.jobs, Date.now());
        if (error)
            return [400, {error}];
        if (notice)
            this.host.notify(...notice);
        if (changed) {
            this.saveLater('jobs.json', this.jobs);
            this.changed();
        }
        return [200, {ok: true}];
    }

    // Clears done and failed jobs, from a double click on the Jobs row, its
    // list, a shortcut or Settings.
    clearFinishedJobs() {
        if (clearFinishedJobs(this.jobs) === 0)
            return;
        if (this.openList === 'jobs' && this.jobs.size === 0)
            this.openList = null;
        this.saveLater('jobs.json', this.jobs);
        this.refresh();
    }

    seeJob(job) {
        if (job.url)
            this.host.openUri(job.url);
        if (seeJob(this.jobs, job.id)) {
            this.saveLater('jobs.json', this.jobs);
            this.changed();
        }
    }

    // Polled integrations

    async poll(name, fn) {
        if (this.busy[name] || Date.now() < (this.waitUntil[name] ?? 0))
            return;
        this.busy[name] = true;
        try {
            await fn();
            this.errors[name] = null;
        } catch (e) {
            if (this.errors[name] !== e.message)
                console.error(`noti: ${name}: ${e.message}`);
            this.errors[name] = e.message;
            if (e.retryAfter)
                this.waitUntil[name] = Date.now() + e.retryAfter;
        } finally {
            this.busy[name] = false;
            this.changed();
        }
    }

    // Pull requests, from GitHub's API with the token set in the settings window.
    pollGitHub() {
        return this.poll('github', async () => {
            const {enabled, token} = this.config.github;
            if (enabled === false || !token) {
                this.prs = null;
                return;
            }
            const out = await fetchText(`${GITHUB_API}/graphql`, {
                method: 'POST', body: JSON.stringify({query: githubQuery(this.config.github)}),
                headers: {Authorization: `Bearer ${token}`, 'User-Agent': 'Noti'},
            }).catch(e => {
                throw /answered 401/.test(e.message) ? new Error('GitHub rejected the token') : e;
            });
            const prs = parsePullRequests(JSON.parse(out), this.config.github);
            this.prs = withFailedRuns(prs, await this.failedRuns(token, prs.login));
            if (prs.warning)
                throw new Error(prs.warning);
        });
    }

    // Failed GitHub Actions runs from your recently pushed repositories. A
    // failure here never hides the pull requests, so it only logs.
    async failedRuns(token, login) {
        if (this.config.github.actions === false || !login)
            return [];
        const headers = {Authorization: `Bearer ${token}`, 'User-Agent': 'Noti', Accept: 'application/vnd.github+json'};
        try {
            const repos = parseActionRepos(JSON.parse(await fetchText(actionsReposUrl(), {headers})));
            const runs = await Promise.all(repos.map(async repo =>
                ({repo, json: JSON.parse(await fetchText(actionsRunsUrl(repo, login, Date.now()), {headers}))})));
            return parseFailedRuns(runs);
        } catch (e) {
            console.error(`noti: GitHub Actions: ${e.message}`);
            return [];
        }
    }

    pollJenkins() {
        return this.poll('jenkins', async () => {
            const config = this.config.jenkins;
            const urls = jenkinsUrls(config);
            if (urls.length === 0) {
                this.jenkins = null;
                return;
            }
            const headers = {};
            if (config.user && config.token)
                headers.Authorization = `Basic ${Buffer.from(`${config.user}:${config.token}`).toString('base64')}`;
            const responses = await Promise.all(urls.map(async url => JSON.parse(await fetchText(url, {headers}))));
            this.jenkins = parseJenkins(responses);
        });
    }

    // One token based service, described in core/providers/.
    pollProvider(key) {
        const provider = PROVIDERS[key];
        return this.poll(key, async () => {
            const config = this.config[key];
            if (!providerConfigured(provider, config)) {
                this.providerData[key] = null;
                return;
            }
            try {
                const responses = await runProvider(provider, config, async r => JSON.parse(await fetchText(r.url, {
                    method: r.method ?? 'GET', headers: r.headers ?? {}, body: r.body ?? null,
                })));
                if (!responses) {
                    this.providerData[key] = null;
                    return;
                }
                this.providerData[key] = parseProvider(provider, responses, config);
            } catch (e) {
                throw Object.assign(new Error(providerError(provider, e)), {retryAfter: e.retryAfter});
            }
        });
    }

    // The models Ollama has loaded. Ollama not running is normal, not an error.
    async pollOllama() {
        try {
            const text = await fetch(OLLAMA_URL, {signal: AbortSignal.timeout(2000)}).then(r => (r.ok ? r.text() : null));
            this.ollama = text ? parseOllama(JSON.parse(text)) : null;
        } catch (_e) {
            this.ollama = null;
        }
        this.changed();
    }

    // The temperature and today's forecast. Only the place's coordinates are sent.
    pollWeather() {
        return this.poll('weather', async () => {
            const config = this.config.weather;
            const url = config.enabled === false ? '' : weatherUrl(config);
            if (!url) {
                this.weather = null;
                return;
            }
            const weather = parseWeather(JSON.parse(await fetchText(url)));
            if (!weather)
                throw new Error('no forecast for this place');
            this.weather = weather;
        });
    }

    // What the Test button shows: the current reading, or null without one.
    weatherReading() {
        return this.weather ? {text: weatherText(this.weather, this.config.weather), detail: weatherDetail(this.weather), place: this.config.weather.place} : null;
    }

    // Low battery, low disk space and a VPN that dropped.
    mediaPlayer() {
        return this.config.media.enabled ? currentMedia(this.nativeMedia, this.browserMedia) : null;
    }

    async loadMediaArtwork() {
        const player = this.mediaPlayer();
        const key = player?.artData || player?.artwork;
        if (this.mediaArt?.key === key)
            return;
        const entry = this.mediaArt = {key, image: null};
        if (key) {
            entry.image = await this.readers.mediaArtwork?.(player.artwork, player.artData).catch(() => null);
            if (this.mediaArt === entry && this.openList === 'media')
                this.changed();
        }
    }

    pollMedia() {
        return this.poll('media', async () => {
            if (!this.config.media.enabled) {
                this.nativeMedia.clear();
                this.browserMedia.clear();
                this.mediaArt = null;
                return;
            }
            const readings = await this.readers.readMedia?.().catch(() => []);
            this.nativeMedia = updateMedia(this.nativeMedia, readings ?? []);
            this.loadMediaArtwork();
        });
    }

    async mediaControl(id, command) {
        const player = this.mediaPlayer();
        if (player?.id !== id || !player.commands.includes(command))
            return;
        if (id.startsWith('browser:')) {
            this.tellChrome(browserMediaCommand(id, command));
        } else {
            await this.readers.controlMedia?.(id, command).catch(() => {});
            await this.pollMedia();
        }
    }

    pollSystem() {
        return this.poll('system', async () => {
            const config = this.config.system;
            if (config.enabled === false) {
                this.localData.system = null;
                return;
            }
            const info = await this.readers.readSystem();
            // A VPN counts as dropped once it has been seen and then goes, and
            // is remembered for 15 minutes so an intended disconnect fades.
            const now = Date.now();
            for (const name of info.vpn) {
                this.vpnSeen[name] = true;
                delete this.vpnDown[name];
            }
            for (const name of droppedVpns(Object.keys(this.vpnSeen), info.vpn)) {
                this.vpnDown[name] ??= now;
                if (now - this.vpnDown[name] > 15 * 60 * 1000) {
                    delete this.vpnSeen[name];
                    delete this.vpnDown[name];
                }
            }
            info.vpnDropped = Object.keys(this.vpnDown);
            const result = systemItems(info, config);
            // The row only appears when something needs a look.
            this.localData.system = result.attention > 0 ? result : null;
        });
    }

    // Apple Reminders due today or overdue. The first run asks macOS for permission.
    pollReminders() {
        return this.poll('reminders', async () => {
            if (this.config.reminders.enabled === false) {
                this.localData.reminders = null;
                return;
            }
            const now = Date.now();
            try {
                this.localData.reminders = parseReminders(await this.readers.readReminders(REMINDERS_SCRIPT), now, endOfToday());
            } catch (e) {
                throw new Error(/not allowed|-1743|authoriz/i.test(e.message) ? 'allow Noti to control Reminders in System Settings, Privacy & Security, Automation' : e.message.slice(0, 120));
            }
        });
    }

    // Microsoft To Do. Sign in uses the device code flow: Noti shows a code,
    // the person types it on Microsoft's page, and Noti polls until it has a
    // token. Returns {userCode, url} for the settings window to show.
    async mstodoSignIn() {
        const {clientId} = this.config.mstodo;
        if (!clientId) {
            this.host.openSettings('mstodo');
            return {error: 'Enter the application (client) ID first.'};
        }
        try {
            const login = parseDeviceCode(JSON.parse(await fetchText(MSTODO_DEVICE_URL, {
                method: 'POST', body: mstodoDeviceBody(clientId), contentType: 'application/x-www-form-urlencoded',
            // Microsoft explains a refusal in the body of its 400 answer.
            }).catch(e => {
                if (e.body)
                    return e.body;
                throw e;
            })));
            clearTimeout(this.mstodoTimer);
            // A newer sign in supersedes this one, even if a request of this one is still in flight.
            const generation = this.mstodoGeneration = (this.mstodoGeneration ?? 0) + 1;
            const until = Date.now() + login.expiresIn * 1000;
            let interval = login.interval;
            const poll = async () => {
                if (generation !== this.mstodoGeneration)
                    return;
                if (Date.now() > until) {
                    this.host.notify('Microsoft To Do sign in expired', 'Start again from Noti settings.');
                    return;
                }
                let reply;
                try {
                    reply = parseTokenReply(JSON.parse(await fetchText(MSTODO_TOKEN_URL, {
                        method: 'POST', body: mstodoPollBody(clientId, login.deviceCode), contentType: 'application/x-www-form-urlencoded',
                    }).catch(e => e.body ?? '{}')));
                } catch (_e) {
                    reply = {state: 'pending'};
                }
                if (generation !== this.mstodoGeneration)
                    return;
                if (reply.state === 'ok') {
                    if (!this.writeData('mstodo.json', {refresh_token: reply.refreshToken, access_token: reply.accessToken, expires: Date.now() + reply.expiresIn * 1000})) {
                        this.host.notify('Microsoft To Do sign in failed', 'Noti could not save the sign in. Check the Noti data folder.');
                        return;
                    }
                    this.host.notify('Microsoft To Do connected', 'Tasks due today and overdue show in the To Do row.');
                    this.pollMsTodo();
                    return;
                }
                if (reply.state === 'failed') {
                    this.host.notify('Microsoft To Do sign in failed', reply.message);
                    return;
                }
                if (reply.state === 'slow')
                    interval += 5;
                this.mstodoTimer = setTimeout(poll, interval * 1000);
            };
            this.mstodoTimer = setTimeout(poll, interval * 1000);
            this.host.openUri(login.url);
            this.host.copy?.(login.userCode);
            return {userCode: login.userCode, url: login.url};
        } catch (e) {
            return {error: e.message};
        }
    }

    // A working access token, refreshed when it is about to run out.
    async mstodoToken() {
        const saved = this.readData('mstodo.json');
        if (!saved?.refresh_token)
            return null;
        if (saved.access_token && saved.expires > Date.now() + 120000)
            return saved.access_token;
        let reply;
        try {
            reply = parseTokenReply(JSON.parse(await fetchText(MSTODO_TOKEN_URL, {
                method: 'POST', body: mstodoRefreshBody(this.config.mstodo.clientId, saved.refresh_token), contentType: 'application/x-www-form-urlencoded',
            })));
        } catch (e) {
            throw new Error(/answered 400/.test(e.message) ? 'sign in again' : e.message);
        }
        this.writeData('mstodo.json', {refresh_token: reply.refreshToken || saved.refresh_token, access_token: reply.accessToken, expires: Date.now() + reply.expiresIn * 1000});
        return reply.accessToken;
    }

    pollMsTodo() {
        return this.poll('mstodo', async () => {
            const config = this.config.mstodo;
            if (config.enabled === false || !config.clientId) {
                this.localData.mstodo = null;
                return;
            }
            const token = await this.mstodoToken();
            if (!token) {
                this.localData.mstodo = null;
                return;
            }
            const headers = {Authorization: `Bearer ${token}`};
            const lists = JSON.parse(await fetchText(mstodoListsUrl(), {headers})).value ?? [];
            const withTasks = await Promise.all(lists.map(async list => ({
                list, tasks: JSON.parse(await fetchText(mstodoTasksUrl(list.id), {headers}).catch(() => '{"value":[]}')).value ?? [],
            })));
            this.localData.mstodo = parseTodo(withTasks, Date.now(), endOfToday());
        });
    }

    ticktickRedirect() {
        return `http://127.0.0.1:${this.port}/ticktick/callback`;
    }

    ticktickSignIn() {
        const {clientId} = this.config.ticktick;
        if (!clientId) {
            this.host.openSettings('ticktick');
            return;
        }
        this.ticktickState = randomUUID();
        const params = new URLSearchParams({
            scope: 'tasks:read', client_id: clientId, state: this.ticktickState,
            redirect_uri: this.ticktickRedirect(), response_type: 'code',
        });
        this.host.openUri(`${TICKTICK_AUTHORIZE}?${params}`);
    }

    // The browser comes back here after signing in to TickTick. Returns the
    // status and the text of the page to show.
    async onTickTick(query) {
        if (!query.get('code') || !this.ticktickState || query.get('state') !== this.ticktickState)
            return [400, 'This sign in link has expired. Start again from the Noti menu.'];
        this.ticktickState = null;
        const {clientId, clientSecret} = this.config.ticktick;
        try {
            const body = new URLSearchParams({
                client_id: clientId, client_secret: clientSecret, code: query.get('code'),
                grant_type: 'authorization_code', scope: 'tasks:read', redirect_uri: this.ticktickRedirect(),
            }).toString();
            const token = JSON.parse(await fetchText(TICKTICK_TOKEN, {method: 'POST', body, contentType: 'application/x-www-form-urlencoded'}));
            if (!token.access_token)
                throw new Error('TickTick sent no token');
            this.writeData('ticktick.json', {access_token: token.access_token, saved: Date.now()});
            this.pollTickTick();
            return [200, 'TickTick is connected to Noti. You can close this tab.'];
        } catch (e) {
            return [500, `TickTick sign in failed: ${e.message}`];
        }
    }

    pollTickTick() {
        return this.poll('ticktick', async () => {
            const token = this.readData('ticktick.json')?.access_token;
            if (!token) {
                this.tasks = null;
                return;
            }
            const headers = {Authorization: `Bearer ${token}`};
            const get = async p => JSON.parse(await fetchText(`${TICKTICK_API}${p}`, {headers}));
            const projects = [{id: 'inbox', name: 'Inbox'}, ...(await get('/project')).filter(p => !p.closed)];
            const data = await Promise.all(projects.map(async project => {
                const result = await get(`/project/${encodeURIComponent(project.id)}/data`).catch(() => ({tasks: []}));
                return {project, tasks: result.tasks ?? []};
            }));
            this.tasks = dueTasks(data, Date.now(), endOfToday());
        });
    }

    // The calendars in Settings: links, and local files and folders. Links are
    // read every 15 minutes; local ones every minute (pollLocalCalendars).
    pollCalendars() {
        return this.poll('calendar', () => this.readCalendars(true));
    }

    // Local files change when you save them, so they are read more often. Only
    // the local ones are read, and the row changes only when they differ.
    pollLocalCalendars() {
        const entries = this.config.calendar.ics ?? [];
        if (!entries.some(entry => localIcsPath(entry, os.homedir())) && ![...this.icsEvents.keys()].some(key => localIcsPath(key, os.homedir())))
            return Promise.resolve();
        return this.poll('calendar', () => this.readCalendars(false));
    }

    async readCalendars(remote) {
        const entries = [...new Set((this.config.calendar.ics ?? []).filter(e => typeof e === 'string' && e.trim()).map(e => e.trim()))];
        const now = Date.now();
        const window = text => eventsBetween(text, now - 86400000, now + 2 * 86400000);
        const wanted = entries.filter(entry => isIcsLink(entry) ? remote : localIcsPath(entry, os.homedir()));
        // One bad entry must not freeze the others.
        const results = await Promise.allSettled(wanted.map(async entry => {
            if (isIcsLink(entry))
                return [entry, window(await fetchText(entry.replace(/^webcal:/i, 'https:')))];
            const texts = await readIcsPath(entry);
            return [entry, texts.flatMap(text => window(text))];
        }));
        const read = new Map(results.filter(r => r.status === 'fulfilled').map(r => r.value));
        // Keep what the other kind read last time, and drop entries taken out of the list.
        const next = new Map();
        for (const entry of entries) {
            if (read.has(entry))
                next.set(entry, read.get(entry));
            else if (this.icsEvents.has(entry) && !wanted.includes(entry))
                next.set(entry, this.icsEvents.get(entry));
        }
        this.icsEvents = next;
        const bad = results.find(r => r.status === 'rejected');
        // A failed link stays reported until the next read of the links, not cleared by the local reads in between.
        if (remote)
            this.calendarLinkError = results.some(r => r.status === 'rejected' && !localIcsPath(wanted[results.indexOf(r)], os.homedir())) ? bad.reason : null;
        const failure = bad?.reason ?? (!remote ? this.calendarLinkError : null);
        if (failure)
            throw failure;
    }

    upcoming() {
        const events = [...this.icsEvents.values()].flat();
        if (this.config.calendar.outlook !== false && Date.now() - this.webMeetingsAt < WEB_MEETINGS_STALE_MS)
            events.push(...this.webMeetings);
        return upcomingMeetings(events, Date.now(), endOfToday());
    }

    meetingRow() {
        const [next] = this.upcoming();
        if (!next)
            return {available: false, count: 0, kind: 'idle'};
        const now = Date.now();
        const minutes = (next.start - now) / 60000;
        const key = `${next.title}|${next.start}`;
        if (minutes > 0 && minutes <= MEETING_REMIND_MINUTES && !this.reminded.has(key)) {
            this.reminded.add(key);
            this.host.notify(`${next.title} in ${Math.ceil(minutes)} min`, next.location,
                next.join ? ['Join', () => this.joinMeeting(next)] : null);
            if (!this.dndNow() && mayAlert(this.settings.get('alertRules'), 'meeting', false))
                this.pulse('meeting');
        }
        return {
            available: true, count: 0, name: next.title,
            badge: meetingWhen(next, now, clock),
            kind: minutes <= MEETING_SOON_MINUTES ? 'active' : 'idle',
        };
    }

    joinMeeting(meeting) {
        this.host.openUri(meeting.join || 'https://outlook.office.com/calendar');
    }

    // Other apps with a badge on their taskbar or Dock icon.
    badgeApps() {
        const config = this.config.appBadges;
        if (config.enabled === false)
            return [];
        const ignore = new Set((Array.isArray(config.ignore) ? config.ignore : []).map(s => String(s).toLowerCase()));
        return (this.desktop.state.apps ?? [])
            .filter(a => a.count > 0 && !ignore.has(a.id.toLowerCase()) && !ignore.has(a.name.toLowerCase()))
            .sort((a, b) => b.count - a.count);
    }

    // Rows and lists

    summary(key) {
        if (SESSION_APPS[key]) {
            // Sessions open in herdr are in the Agents row. Without herdr the list is empty and every session shows here.
            const summary = summarizeApp(this.sessions, key, this.openInAgents());
            // The ChatGPT row appears with its first session; it shares Codex's hooks.
            const connected = key !== 'chatgpt' && this.hooks[hookApp(key)];
            return connected || summary.sessions.length > 0 ? summary : null;
        }
        if (key === 'ollama')
            return summarizeOllama(this.ollama);
        if (key === 'jobs') {
            const summary = summarizeJobs(this.jobs);
            return summary.jobs.length > 0 ? summary : null;
        }
        if (key === 'prs')
            return this.prs;
        if (key === 'jenkins')
            return this.jenkins;
        if (key === 'tasks')
            return this.tasks ? {...this.tasks, working: 0} : null;
        if (PROVIDERS[key])
            return this.providerData[key] ?? null;
        if (key === 'system' || key === 'reminders' || key === 'mstodo')
            return this.localData[key] ?? null;
        if (key === 'apps') {
            const apps = this.badgeApps();
            return apps.length > 0 ? {apps, working: 0, attention: apps.reduce((sum, a) => sum + a.count, 0)} : null;
        }
        return null;
    }

    rowState(key, call) {
        if (key === 'media') {
            const player = this.mediaPlayer();
            return player ? {available: true, count: 0, kind: 'info', noCount: true, hasContent: true, name: mediaTitle(player),
                mediaTrack: player.playing ? JSON.stringify([player.id, player.title, player.artist]) : null} :
                {available: false, count: 0, kind: 'idle'};
        }
        // A ringing call takes over its row, with the caller's name.
        if (call?.key === key)
            return {available: true, count: 0, kind: 'ringing', badge: 'CALL', name: call.caller || 'Incoming call', icon: 'call'};
        if (key === 'teams' || key === 'outlook') {
            const {count, closed, unknown} = this.appState(key);
            // Shown only while its app or tab is open, even when set to show
            // while empty: a closed app has nothing to say.
            return {available: !closed, closed, count: closed ? 0 : count, kind: closed ? 'closed' : (count > 0 ? 'active' : 'idle'),
                ...(unknown ? {badge: '?'} : {})};
        }
        // Messages shows while the app runs or has unread messages; FaceTime
        // only for missed calls. Both are Mac only.
        if (key === 'imessage' || key === 'facetime') {
            const app = this.desktop.state[key];
            const count = app?.count ?? 0;
            const available = key === 'imessage' ? Boolean(app && (app.running || count > 0)) : count > 0;
            return {available, count, kind: count > 0 ? 'active' : 'idle'};
        }
        // WhatsApp's desktop app wins over its tab, as with Teams.
        if (key === 'whatsapp' && this.desktop.state.whatsapp?.running) {
            const count = this.desktop.state.whatsapp.count;
            return {available: true, count, kind: count > 0 ? 'active' : 'idle'};
        }
        if (WEB_APPS[key]) {
            const web = this.web[key];
            const open = Boolean(this.webLive() && web?.open);
            return {available: open, count: open ? web.count ?? 0 : 0, kind: open && web.count > 0 ? 'active' : 'idle',
                ...(open && web.count === null ? {badge: '?'} : {})};
        }
        if (key === 'meeting')
            return this.meetingRow();
        // Weather shows its text as the row's name, with a rotating detail where a count would be.
        // The renderer rotates the details, so the view only lists them.
        if (key === 'weather') {
            const w = this.weather;
            if (!w)
                return {available: false, count: 0, kind: 'idle'};
            return {
                available: true, count: 0, kind: 'info', noCount: true, name: weatherText(w, this.config.weather), icon: w.icon, label: `${w.temp}°`,
                details: weatherDetails(this.config.weather, w), rotate: weatherRotateSeconds(this.config.weather),
            };
        }
        if (key === 'agents') {
            const n = this.agents.attention.length;
            return {
                available: this.agents.available, count: n, running: this.agents.working,
                kind: n > 0 ? 'urgent' : (this.agents.working > 0 ? 'running' : 'idle'),
            };
        }
        const raw = this.summary(key);
        const summary = countsNew(key) ? newOnly(raw, this.seenItems[key]) : raw;
        if (!summary)
            return {available: false, count: 0, kind: 'idle'};
        const n = summary.attention;
        let kind = summary.working > 0 ? 'running' : 'idle';
        if (n > 0)
            kind = key === 'apps' || ((key === 'tasks' || key === 'reminders' || key === 'mstodo') && summary.overdue === 0) ? 'active' : 'urgent';
        // seen: things still in the list that were already looked at. A service
        // with more than were read shows the count as at least that many.
        return {available: true, count: n, kind, running: summary.working, seen: raw.attention - n, ...(raw.more && n > 0 ? {badge: `${n}+`} : {})};
    }

    // The list shown under the rows for a row, as groups of items, or null
    // when the row has no list. Items: {id, text, note, status, icon, action}.
    listFor(key) {
        const item = (id, text, note, status, action, icon) =>
            ({id, text, note, status, icon: icon ?? statusIcon(status), action});
        if (this.tour && key !== 'quick') {
            const lines = TOUR_LISTS[key];
            return lines && [{title: null, items: lines.map(([text, note, status]) => item(text, text, note, status, () => {}))}];
        }
        switch (key) {
        case 'media': {
            const player = this.mediaPlayer();
            if (!player)
                return null;
            const {id, title, artist, duration, position, playing, rate, sampledAt, commands} = player;
            const image = this.mediaArt?.key === (player.artData || player.artwork) ? this.mediaArt?.image : null;
            return [{title: null, items: [{id: 'now-playing', text: title, status: 'idle', icon: 'media', image,
                media: {artist, duration, position, playing, rate, sampledAt, commands},
                control: command => this.mediaControl(id, command)}]}];
        }
        case 'weather': {
            if (!this.weather)
                return null;
            const open = () => this.host.openUri(weatherPageUrl(this.config.weather.place));
            return [{
                title: this.config.weather.place,
                items: [
                    item('detail', 'Today', weatherDetail(this.weather), 'idle', open, this.weather.icon),
                    item('open', 'Open forecast', '', 'idle', open, 'weather'),
                ],
            }];
        }
        case 'quick': {
            const waiting = waitingRows(Object.keys(SOURCES).filter(k => this.rows[k]?.visible).map(k => ({key: k, ...this.rows[k]})));
            return [{
                title: waiting.length > 0 ? 'Press Enter to jump to the first' : 'Nothing waiting',
                items: waiting.map(r => item(`quick-${r.key}`, r.name ?? SOURCES[r.key].name, r.badge ?? (r.count > 0 ? `${r.count}` : 'running'),
                    r.kind === 'ringing' || r.kind === 'urgent' ? 'blocked' : 'waiting', () => this.jumpTo(r.key), r.icon ?? SOURCES[r.key].icon)),
            }];
        }
        case 'teams': {
            if (!this.teamsListAvailable())
                return null;
            const sections = this.web.teams.sections ?? [];
            return [{
                title: sections.length > 0 ? 'Teams' : 'Teams · nothing new',
                items: [
                    ...sections.map(s => item(s.name, s.name, s.count > 0 ? `${s.count}` : 'new', 'waiting',
                        () => this.showTeams(s.name), 'dot')),
                    item('open', 'Open Teams', '', 'idle', () => this.showTeams(''), 'teams'),
                ],
            }];
        }
        case 'agents': {
            if (this.agents.agents.length === 0)
                return null;
            const groups = this.agents.groups();
            const headers = groups.length > 1;
            return groups.map(g => ({
                title: headers ? `${g.title}${!g.online ? ' · offline' : (g.agents.length === 0 ? ' · no agents' : '')}` : null,
                items: [...g.agents].sort(byStatus).map(a => item(`${g.source}|${a.machine}|${a.pane}`, a.workspace,
                    STATUS_WORDS[a.status] ?? a.status, a.status, () => this.agents.focus(a))),
            }));
        }
        case 'ollama': {
            const summary = this.summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.models.length > 0 ? null : 'Ollama · no model loaded',
                items: summary.models.map(m => item(m.name, m.name, m.size > 0 ? modelSize(m.size) : 'running', 'working', () => {})),
            }];
        }
        case 'claude':
        case 'codex':
        case 'chatgpt':
        case 'gemini':
        case 'copilot':
        case 'cursor':
        case 'opencode':
        case 'grok': {
            const summary = this.summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.sessions.length > 0 ? null : `${SESSION_APPS[key].name} · no sessions yet`,
                items: summary.sessions.map(sn => item(sn.key, sn.title, STATUS_WORDS[sn.shown], sn.shown,
                    () => this.seeSession(sn))),
            }];
        }
        case 'jobs': {
            const summary = this.summary(key);
            const finished = summary?.jobs.filter(j => j.status === 'done' || j.status === 'failed').length;
            return summary && [{
                title: null,
                items: summary.jobs.map(j => item(j.id, j.title, j.detail || STATUS_WORDS[j.status], j.status, () => this.seeJob(j))),
            }, ...(finished ? [{
                title: null,
                // Job ids have no spaces, so this id is never a job's.
                items: [item('clear finished', 'Clear finished', finished === 1 ? '1 job' : `${finished} jobs`, 'idle', () => this.clearFinishedJobs())],
            }] : [])];
        }
        case 'prs':
        case 'jenkins': {
            const summary = this.summary(key);
            if (!summary)
                return null;
            const empty = key === 'prs' ? 'GitHub · no open pull requests' : 'Jenkins · no jobs';
            return [{
                title: summary.items.length > 0 ? null : empty,
                items: summary.items.map(i => item(i.id, key === 'prs' ? `${i.repo.split('/').pop()}#${i.number} ${i.title}` : i.title,
                    i.note, i.status, () => this.host.openUri(i.url))),
            }];
        }
        case 'tasks': {
            const summary = this.summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.items.length > 0 ? null : 'Tasks · nothing due today',
                items: summary.items.map(i => item(i.id, i.title, i.status === 'failed' ? 'overdue' : clock(i.due),
                    i.status, () => this.host.openUri(i.url))),
            }];
        }
        case 'system':
        case 'reminders':
        case 'mstodo': {
            const summary = this.summary(key);
            return summary && [{
                title: null,
                items: summary.items.map(i => item(i.id, i.title, key === 'system' ? i.note : (i.status === 'failed' ? 'overdue' : clock(i.due)),
                    i.status, () => (i.url ? this.host.openUri(i.url) : null))),
            }];
        }
        case 'apps': {
            const summary = this.summary(key);
            return summary && [{
                title: null,
                items: summary.apps.map(a => ({...item(a.id, a.name, `${a.count}`, 'waiting', () => this.desktop.activate(a.id), 'apps'), image: a.icon})),
            }];
        }
        case 'meeting': {
            const meetings = this.upcoming();
            if (meetings.length === 0)
                return null;
            const now = Date.now();
            return [{
                title: 'Today',
                items: meetings.map(m => item(`${m.title}|${m.start}`, m.title,
                    m.start <= now ? 'now' : clock(m.start), m.start - now <= MEETING_SOON_MINUTES * 60000 ? 'waiting' : 'idle',
                    () => this.joinMeeting(m), 'meeting')),
            }];
        }
        default: {
            const provider = PROVIDERS[key];
            const summary = provider && this.summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.items.length > 0 ? null : `${provider.name} · ${provider.empty}`,
                items: summary.items.map(i => item(i.id, i.title, i.note, i.status, () => this.host.openUri(i.url))),
            }];
        }
        }
    }

    // An open list marks what it shows as seen, and items that went away
    // are forgotten. Rows without data yet keep what they had.
    updateSeen() {
        let changed = false;
        for (const key of Object.keys(SOURCES)) {
            let items = countsNew(key) ? this.summary(key)?.items : null;
            // The local rows are polled and have no summary once nothing is wrong. That is an empty list,
            // unlike a poll that failed, which keeps what the row had.
            if (!items && countsNew(key) && key in this.localData && this.localData[key] === null && !this.errors[key])
                items = [];
            if (!Array.isArray(items))
                continue;
            const before = Array.isArray(this.seenItems[key]) ? this.seenItems[key] : [];
            const after = seenMarks(before, items, this.openList === key);
            if (after.length !== before.length || after.some((mark, i) => mark !== before[i])) {
                this.seenItems[key] = after;
                changed = true;
            }
        }
        if (changed)
            this.writeData('seen-items.json', this.seenItems);
    }

    refresh() {
        if (!this.tour)
            this.updateSeen();
        const hiddenRows = this.settings.get('hiddenRows');
        const hideEmpty = this.settings.get('hideEmpty');
        const snoozed = pruneSnoozed(this.settings.get('snoozed'), Date.now());
        if (Object.keys(snoozed).length !== Object.keys(this.settings.get('snoozed')).length)
            this.settings.set('snoozed', snoozed);
        const call = this.currentCall();
        const wasRinging = Boolean(this.ringing);
        this.ringing = call;
        let total = 0;
        this.visibleRows = new Set();
        for (const key of Object.keys(SOURCES)) {
            // The tour shows its sample rows, whatever is hidden or snoozed.
            const state = this.tour ? TOUR_ROWS[key] ?? {available: false, count: 0, kind: 'idle'} : this.rowState(key, call);
            const visible = this.tour ? state.available : state.available && !hiddenRows.includes(key) && !isSnoozed(snoozed, key, Date.now()) &&
                !(hideEmpty.includes(key) && rowIsEmpty(state));
            this.rows[key] = {...state, visible};
            this.counts[key] = state.count;
            if (visible && !state.closed)
                total += state.count;
            if (visible)
                this.visibleRows.add(key);
            if (this.tour)
                continue;
            if (this.pulseArmed && visible && state.count > (this.prevCounts[key] ?? 0)) {
                this.tally[key] = (this.tally[key] ?? 0) + state.count - (this.prevCounts[key] ?? 0);
                if (!this.dndNow() && mayAlert(this.settings.get('alertRules'), key, state.kind === 'urgent' || state.kind === 'ringing'))
                    this.pulse(key);
            }
            if (key === 'media') {
                if (this.pulseArmed && visible && state.mediaTrack && state.mediaTrack !== this.mediaTrack &&
                    !this.dndNow() && mayAlert(this.settings.get('alertRules'), key, false))
                    this.pulse(key);
                if (state.mediaTrack || !state.available)
                    this.mediaTrack = state.mediaTrack;
            }
            this.prevCounts[key] = state.count;
        }
        this.total = total;
        if (call && !wasRinging) {
            this.ringTimer = setInterval(() => {
                // The call ended without a report, for example Chrome closed.
                if (!this.currentCall()) {
                    this.changed();
                    return;
                }
                this.ringPhase = !this.ringPhase;
                this.emit('view');
            }, RING_PULSE_MS);
        } else if (!call && wasRinging) {
            clearInterval(this.ringTimer);
            this.ringPhase = false;
        }
        if (this.openList && this.openList !== 'quick' && (!this.visibleRows.has(this.openList) || !this.listFor(this.openList) ||
            (call && this.openList === call.key)))
            this.openList = null;
        this.emit('view');
        this.emit('menu');
    }

    dndNow() {
        return dndActive(this.settings.get('dnd'), new Date());
    }

    quietNow() {
        return quietActive(this.settings.get('quiet'), new Date());
    }

    // Row snooze: the row disappears and stops alerting until the time ends.
    snooze(key, kind) {
        this.settings.set('snoozed', {...this.settings.get('snoozed'), [key]: snoozeEnd(kind, Date.now())});
    }

    unsnooze(key) {
        const {[key]: _gone, ...rest} = this.settings.get('snoozed');
        this.settings.set('snoozed', rest);
    }

    // Once a day, after the chosen hour, a notification with what came in.
    dailyDigest() {
        const digest = this.settings.get('digest');
        if (!digest?.on)
            return;
        const day = digestDue(new Date(), digest.hour, digest.last);
        // Held back under do not disturb or quiet hours; tried again until it can show.
        if (!day || this.dndNow() || this.quietNow())
            return;
        this.settings.set('digest', {...digest, last: day});
        const names = Object.fromEntries(Object.entries(SOURCES).map(([key, source]) => [key, source.name]));
        this.host.notify('Noti daily summary', digestText(names, this.tally));
        this.tally = {};
    }

    pulse(key) {
        this.pulses = {...this.pulses, [key]: Date.now()};
        this.glow = Date.now();
        this.alerting = true;
        clearTimeout(this.alertTimer);
        this.alertTimer = setTimeout(() => {
            this.alerting = false;
            this.emit('view');
        }, 1800);
    }

    // What the window draws. Colours come from the theme here, so the page
    // only lays things out.
    // The tour's sample rows in place of the real ones, or back again.
    setTour(on) {
        this.tour = on;
        this.openList = null;
        this.changed();
    }

    view() {
        const t = paletteFor(this.themePreview ?? this.settings.get('theme'), this.look());
        const ghost = this.settings.get('ghost');
        let border = ghost ? t.lockedBorder : t.border;
        if (this.alerting)
            border = t.accent;
        if (this.ringing && this.ringPhase)
            border = t.ok;
        // Icons are grey, in the theme's text colour, unless Colour icons is
        // on; the count beside them carries the colour of how urgent it is.
        const looks = {
            idle: {icon: t.dim, name: t.dim, badge: 'transparent', badgeText: t.dim},
            info: {icon: t.text, name: t.text, badge: 'transparent', badgeText: t.dim},
            running: {icon: t.text, name: t.text, badge: 'transparent', badgeText: t.dim},
            active: {icon: t.text, name: t.text, badge: t.accent, badgeText: t.accentText},
            urgent: {icon: t.text, name: t.text, badge: t.urgent, badgeText: t.urgentText},
            closed: {icon: t.faint, name: t.faint, badge: 'transparent', badgeText: t.faint, strike: true},
            ringing: {icon: this.ringPhase ? t.text : t.ok, name: t.text, badge: t.ok, badgeText: t.okText},
        };
        const rowKeys = orderRows(Object.keys(SOURCES), this.settings.get('rowOrder')).filter(key => this.rows[key]?.visible);
        const rows = rowKeys.map(key => {
            const state = this.rows[key];
            const number = state.count > 99 ? '99+' : `${state.count}`;
            // Brand icons keep their mark; a row's own icon, such as a call's, wins. With colour
            // icons on, the glyph takes the brand colour, except while urgent or ringing, where
            // the state's colour is the point.
            const own = state.icon !== undefined && state.icon !== null;
            const tinted = this.settings.get('colorIcons') && !own && !['ringing', 'closed'].includes(state.kind);
            return {
                key,
                name: state.name ?? SOURCES[key].name,
                icon: own ? state.icon : iconFor(key, SOURCES[key].icon),
                iconColor: tinted ? tintFor(key, t.bgHex, t.text) : null,
                count: state.closed ? '–' : state.badge ?? (state.noCount ? '' : number),
                // The text a small layout shows in place of a count, such as a temperature.
                label: state.label ?? '',
                // The details that rotate where a count would be, such as Weather's rain chance, and the seconds each stays.
                details: state.details ?? [],
                rotate: state.rotate ?? 0,
                miniCount: !state.closed && (state.badge ? true : state.count > 0),
                running: CHIP_ROWS.has(key) ? state.running ?? 0 : 0,
                open: this.openList === key,
                look: looks[state.kind],
                kind: state.kind,
                pulse: this.pulses?.[key] ?? 0,
            };
        });
        let list = null;
        this.actions = new Map();
        if (this.openList) {
            const groups = this.listFor(this.openList) ?? [];
            const out = [];
            let shown = 0;
            let hidden = 0;
            for (const group of groups) {
                const items = [];
                for (let entry of group.items) {
                    // Agents that need you stay reachable even when earlier groups filled the limit.
                    const urgent = this.openList === 'agents' && ['blocked', 'waiting', 'done'].includes(entry.status);
                    if (shown >= MAX_LIST_ITEMS && !urgent) {
                        hidden++;
                        continue;
                    }
                    shown++;
                    // Two items with one id would run each other's action.
                    if (this.actions.has(entry.id)) {
                        let n = 2;
                        while (this.actions.has(`${entry.id}#${n}`))
                            n++;
                        entry = {...entry, id: `${entry.id}#${n}`};
                    }
                    const color = entry.status === 'idle' && entry.icon !== 'status-idle' ? t.dim : this.statusColor(t, entry.status);
                    this.actions.set(entry.id, entry.action);
                    if (entry.media) {
                        for (const command of Object.keys(MEDIA_COMMANDS))
                            this.actions.set(`${entry.id}:${command}`, () => entry.control(command));
                    }
                    items.push({media: entry.media, id: entry.id, text: entry.text, note: entry.note ?? '', icon: entry.icon, image: entry.image ?? null, color});
                }
                out.push({title: group.title, items});
            }
            list = {key: this.openList, title: this.openList === 'quick' ? 'Waiting' : SOURCES[this.openList].name, groups: out, more: hidden};
        }
        return {
            theme: t, ghost, border, hover: this.hover && ghost, typing: Boolean(this.typing),
            // The tray layout shows the rows in full when they open under the icon.
            layout: (this.settings.get('layout') === 'dot' && this.expanded) || this.settings.get('layout') === 'tray' ? 'standard' : this.settings.get('layout'),
            size: this.settings.get('size'),
            expanded: this.settings.get('layout') === 'dot' && this.expanded,
            dnd: this.dndNow(),
            dot: this.dotLook(t, rows),
            glow: this.glow,
            rows, list,
        };
    }

    // The dot layout's colour: the most urgent state among the rows.
    dotLook(t, rows) {
        const kind = mostUrgent(rows);
        const look = {ringing: [t.ok, t.okText], urgent: [t.urgent, t.urgentText], active: [t.accent, t.accentText]}[kind] ?? [t.ghost, t.ghostText];
        return {kind, total: this.total, color: look[0], text: look[1]};
    }

    // The settings that change how the widget looks, for paletteFor.
    look() {
        const s = this.settings;
        return {opacity: s.get('opacity'), border: s.get('borderColor'), lockedBorder: s.get('lockedBorderColor')};
    }

    statusColor(t, status) {
        return {working: t.ghost, blocked: t.urgent, failed: t.urgent, waiting: t.accent, done: t.ok}[status] ?? t.dim;
    }

    // Clicks

    clickRow(key) {
        if (key === 'dot') {
            this.expanded = !this.expanded;
            this.openList = null;
            this.refresh();
            return;
        }
        if (this.ringing && this.ringing.key === key) {
            this.showCall();
            return;
        }
        // A double click on Jobs clears the finished ones; the first click's
        // open or close is undone.
        if (key === 'jobs') {
            const now = Date.now();
            if (this.jobsClick && now - this.jobsClick.at < DOUBLE_CLICK_MS) {
                this.openList = this.jobsClick.openList;
                this.jobsClick = null;
                this.clearFinishedJobs();
                this.refresh();
                return;
            }
            this.jobsClick = {at: now, openList: this.openList};
        }
        if (this.listFor(key)) {
            this.openList = this.openList === key ? null : key;
            this.refresh();
            return;
        }
        if (key === 'teams' || key === 'outlook' || key === 'imessage' || key === 'facetime' || WEB_APPS[key])
            this.openApp(key);
    }

    // Goes to what a row is about: its first item, or the row's own action.
    jumpTo(key) {
        if (key === 'media') {
            this.openList = this.mediaPlayer() ? key : null;
            this.refresh();
            return;
        }
        this.openList = null;
        const first = this.listFor(key)?.flatMap(g => g.items).find(i => i.id !== 'open');
        if (first)
            first.action?.();
        else
            this.clickRow(key);
        this.refresh();
    }

    // The quick list, with Enter bound to its first entry.
    toggleQuick() {
        this.openList = this.openList === 'quick' ? null : 'quick';
        this.refresh();
    }

    quickFirst() {
        const first = waitingRows(Object.keys(SOURCES).filter(k => this.rows[k]?.visible).map(k => ({key: k, ...this.rows[k]})))[0];
        return first?.key ?? null;
    }

    clickItem(id) {
        const action = this.actions.get(id);
        action?.();
    }

    // Updates, read from GitHub's releases. A public repository needs no
    // sign in; a private one uses the GitHub token from Settings, and the
    // GitHub CLI is the last fallback.

    setUpdate(state, extra = {}) {
        this.update = {...this.update, state, ...extra};
        this.emit('menu');
    }

    githubHeaders(accept = 'application/vnd.github+json') {
        return {Authorization: `Bearer ${this.config.github.token}`, 'User-Agent': 'Noti', Accept: accept};
    }

    // The newest release: {tag, assets: [{name, url, auth}]}. auth says the
    // download needs the token.
    async latestRelease() {
        const token = this.config.github.token;
        try {
            const headers = token ? this.githubHeaders() : {'User-Agent': 'Noti', Accept: 'application/vnd.github+json'};
            const release = JSON.parse(await fetchText(`${GITHUB_API}/repos/${REPO}/releases/latest`, {headers}));
            return {tag: release.tag_name, assets: (release.assets ?? []).map(a => ({name: a.name, url: token ? a.url : a.browser_download_url, auth: Boolean(token)}))};
        } catch (e) {
            // A private repository answers 404 to anyone without access.
            if (!/answered (401|403|404)/.test(e.message))
                throw e;
        }
        const gh = which('gh');
        if (!gh)
            throw Object.assign(new Error('no token'), {code: 'no-token'});
        let out;
        try {
            out = await run(gh, ['release', 'view', '--repo', REPO, '--json', 'tagName', '--jq', '.tagName']);
        } catch (e) {
            if (/gh auth login|not logged in|authentication|GH_TOKEN/i.test(e.message))
                throw Object.assign(new Error('no token'), {code: 'no-token'});
            throw e;
        }
        return {tag: out.trim(), assets: []};
    }

    // Saves a release asset into a folder, and returns its path. The
    // download must match the release's SHA256SUMS file.
    async downloadAsset(release, name, folder) {
        const expected = (await this.releaseSums(release, folder)).get(name);
        const file = await this.fetchAsset(release, name, folder);
        if (!expected || await sha256File(file) !== expected) {
            fs.rmSync(file, {force: true});
            throw new Error(expected ?
                `The downloaded ${name} does not match the checksum in SHA256SUMS, so it was not installed` :
                `SHA256SUMS does not list ${name}, so the download was not installed`);
        }
        return file;
    }

    // The checksums of a release as a Map of name to hex. A release without
    // them cannot be checked, so it is not installed.
    async releaseSums(release, folder) {
        const missing = new Error('The release has no SHA256SUMS, so it cannot be checked and was not installed');
        if (release.assets.length && !release.assets.some(a => a.name === 'SHA256SUMS'))
            throw missing;
        let file;
        try {
            file = await this.fetchAsset(release, 'SHA256SUMS', folder);
        } catch (e) {
            // Through the GitHub CLI, a release without the file says so.
            if (/no assets match|not found/i.test(e.message))
                throw missing;
            throw e;
        }
        return parseSums(fs.readFileSync(file, 'utf8'));
    }

    // Saves one release asset into a folder, without checking it.
    async fetchAsset(release, name, folder) {
        const file = path.join(folder, name);
        const asset = release.assets.find(a => a.name === name);
        if (asset) {
            const headers = asset.auth ? this.githubHeaders('application/octet-stream') : {'User-Agent': 'Noti'};
            const response = await fetch(asset.url, {headers, signal: AbortSignal.timeout(600000)});
            if (!response.ok)
                throw new Error(`download answered ${response.status}`);
            fs.writeFileSync(file, Buffer.from(await response.arrayBuffer()));
        } else {
            const gh = which('gh');
            if (!gh)
                throw Object.assign(new Error('no token'), {code: 'no-token'});
            try {
                await run(gh, ['release', 'download', release.tag, '--repo', REPO, '--pattern', name, '--dir', folder], {timeout: 600});
            } catch (e) {
                // A GitHub CLI that is not signed in is the same as no token.
                if (/gh auth login|not logged in|authentication|GH_TOKEN/i.test(e.message))
                    throw Object.assign(new Error('no token'), {code: 'no-token'});
                throw e;
            }
        }
        return file;
    }

    async checkForUpdates() {
        if (this.update.state === 'checking' || this.update.state === 'installing')
            return;
        this.setUpdate('checking');
        try {
            const release = await this.latestRelease();
            const latest = release.tag.replace(/^v/, '');
            if (!newerThan(latest, this.version)) {
                this.setUpdate('current');
                return;
            }
            this.setUpdate('available', {latest, release});
            if (this.settings.get('notifiedVersion') !== latest) {
                this.settings.set('notifiedVersion', latest);
                this.host.notify('Noti update', `Version ${latest} is available. Install it from the Noti menu.`);
            }
        } catch (e) {
            if (e.code === 'no-token') {
                this.setUpdate('no-token');
                return;
            }
            console.error(`noti: update check failed: ${e.message}`);
            this.setUpdate('error');
        }
    }

    // One line per integration for Settings: [status, action or null].
    integrationStatus(key) {
        const error = this.errors;
        switch (key) {
        case 'claude':
        case 'codex':
        case 'chatgpt':
        case 'gemini':
        case 'copilot':
        case 'cursor':
        case 'opencode':
        case 'grok': {
            // The ChatGPT app reports through Codex's hooks.
            const app = hookApp(key);
            if (this.hooks[app])
                return ['connected', null];
            if (!this.hookApps[app])
                return ['not installed', null];
            return ['connect', () => this.host.connectHooks(app)];
        }
        case 'ollama':
            return [this.ollama ? `running, ${this.ollama.length} loaded` : 'not running', null];
        case 'github':
            if (this.config.github.enabled === false)
                return ['off', () => this.host.openSettings('github')];
            if (!this.config.github.token)
                return ['add a token', () => this.host.openSettings('github')];
            if (error.github)
                return [error.github === 'GitHub rejected the token' ? 'token rejected' : 'cannot connect', () => this.host.openSettings('github')];
            return [this.prs ? `${this.prs.items.length} pull request${this.prs.items.length === 1 ? '' : 's'}` : 'checking…', null];
        case 'jenkins':
            if (!jenkinsUrls(this.config.jenkins).length)
                return ['set up', () => this.host.openSettings('jenkins')];
            if (error.jenkins)
                return ['cannot connect', () => this.host.openSettings('jenkins')];
            return [this.jenkins ? `${this.jenkins.items.length} job${this.jenkins.items.length === 1 ? '' : 's'}` : 'checking…', null];
        case 'calendar': {
            const entries = this.config.calendar.ics ?? [];
            const links = entries.filter(isIcsLink).length;
            const files = entries.filter(entry => localIcsPath(entry, os.homedir())).length;
            const parts = [];
            if (this.config.calendar.outlook !== false)
                parts.push('Outlook');
            if (links)
                parts.push(`${links} link${links > 1 ? 's' : ''}`);
            if (files)
                parts.push(`${files} file${files > 1 ? 's' : ''}`);
            if (error.calendar)
                return ['calendar failed', () => this.host.openSettings('calendar')];
            return [parts.join(' + ') || 'off', () => this.host.openSettings('calendar')];
        }
        case 'ticktick':
            if (!this.config.ticktick.clientId || !this.config.ticktick.clientSecret)
                return ['set up', () => this.host.openSettings('ticktick')];
            if (!this.readData('ticktick.json')?.access_token)
                return ['sign in', () => this.ticktickSignIn()];
            if (error.ticktick)
                return ['sign in again', () => this.ticktickSignIn()];
            return [this.tasks ? `${this.tasks.items.length} due` : 'checking…', null];
        case 'apps': {
            if (this.config.appBadges.enabled === false)
                return ['off', () => this.host.openSettings('apps')];
            const n = this.badgeApps().length;
            return [n ? `${n} with badges` : 'none yet', null];
        }
        case 'mstodo':
            if (!this.config.mstodo.clientId)
                return ['set up', () => this.host.openSettings('mstodo')];
            if (!this.readData('mstodo.json')?.refresh_token)
                return ['sign in', () => this.host.openSettings('mstodo')];
            if (error.mstodo)
                return [error.mstodo, () => this.host.openSettings('mstodo')];
            return [this.localData.mstodo ? `${this.localData.mstodo.items.length} due` : 'checking…', null];
        case 'weather':
            if (this.settings.get('hiddenRows').includes('weather'))
                return ['off', () => this.host.openSettings('weather')];
            return weatherPlaceSet(this.config.weather) && this.config.weather.enabled !== false ? ['on', () => this.host.openSettings('weather')] : ['set up', () => this.host.openSettings('weather')];
        case 'media':
            return [this.config.media.enabled ? 'on' : 'off', () => this.host.openSettings('media')];
        case 'system':
            return this.config.system.enabled === false ? ['off', () => this.host.openSettings('system')] : [this.localData.system ? `${this.localData.system.attention} to look at` : 'all fine', null];
        case 'reminders':
            if (process.platform !== 'darwin')
                return ['Mac only', null];
            if (this.config.reminders.enabled === false)
                return ['off', () => this.host.openSettings('system')];
            return error.reminders ? [error.reminders, null] : [this.localData.reminders ? `${this.localData.reminders.items.length} due` : 'none due', null];
        case 'desktop':
            return this.desktop.status();
        default: {
            const provider = PROVIDERS[key];
            if (!provider)
                return ['', null];
            const config = this.config[key];
            if (config.enabled === false)
                return ['off', () => this.host.openSettings(key)];
            if (!providerConfigured(provider, config))
                return ['set up', () => this.host.openSettings(key)];
            if (error[key])
                return [error[key], () => this.host.openSettings(key)];
            return [this.providerData[key] ? `${this.providerData[key].items.length} ${provider.unit}` : 'checking…', null];
        }
        }
    }
}
