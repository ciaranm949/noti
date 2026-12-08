const firefox = typeof globalThis.browser?.runtime.getBrowserInfo === 'function';
const extensionApi = firefox ? globalThis.browser : chrome;
const ENDPOINT = 'http://127.0.0.1:47821/state';
const EVENTS = 'ws://127.0.0.1:47821/events';
const MEDIA_HOSTS = new Set(['www.youtube.com', 'music.youtube.com', 'open.spotify.com']);
const MEDIA_STALE_MS = 45000;

function webOrigin(url) {
    try {
        const {protocol, hostname} = new URL(url);
        return protocol === 'http:' || protocol === 'https:' ? `${protocol}//${hostname}/*` : null;
    } catch (_e) {
        return null;
    }
}

// These sites ship enabled. The toolbar button lets the user grant access to
// any other site's Media Session without giving Noti access to every page.
extensionApi.action.onClicked.addListener(async tab => {
    const origin = webOrigin(tab.url);
    if (!origin || MEDIA_HOSTS.has(new URL(tab.url).hostname))
        return;
    if (!await extensionApi.permissions.request({origins: [origin]}))
        return;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(origin)));
    const id = 'media-' + [...hash].map(byte => byte.toString(16).padStart(2, '0')).join('');
    const existing = await extensionApi.scripting.getRegisteredContentScripts({ids: [id + '-page', id + '-content']});
    if (existing.length === 0) {
        await extensionApi.scripting.registerContentScripts([
            {id: id + '-page', matches: [origin], js: ['media-page.js'], runAt: 'document_start', world: 'MAIN'},
            {id: id + '-content', matches: [origin], js: ['media-content.js'], runAt: 'document_idle'},
        ]);
    }
    const target = {tabId: tab.id};
    await extensionApi.scripting.executeScript({target, files: ['media-page.js'], world: 'MAIN'}).catch(() => {});
    await extensionApi.scripting.executeScript({target, files: ['media-content.js']}).catch(() => {});
});
async function mediaClient() {
    return (await extensionApi.storage.session.get('mediaClient')).mediaClient;
}
const mediaReady = (async () => {
    if (!await mediaClient())
        await extensionApi.storage.session.set({mediaClient: crypto.randomUUID().replaceAll('-', '')});
})();
const PATTERNS = {
    teams: [
        'https://teams.microsoft.com/*',
        'https://teams.cloud.microsoft/*',
        'https://teams.live.com/*',
    ],
    outlook: [
        'https://outlook.office.com/*',
        'https://outlook.office365.com/*',
        'https://outlook.live.com/*',
        'https://outlook.cloud.microsoft/*',
    ],
    // Mail and chat apps, as in core/webapps.js.
    gmail: ['https://mail.google.com/*'],
    slack: ['https://app.slack.com/*'],
    discord: ['https://discord.com/*'],
    whatsapp: ['https://web.whatsapp.com/*'],
    telegram: ['https://web.telegram.org/*'],
};

// Service workers sleep, so per tab readings live in session storage.
async function loadReadings() {
    return (await extensionApi.storage.session.get('readings')).readings ?? {};
}

// A ringing tab reports every second, so an older call reading is stale,
// for example from a tab that was closed or reloaded mid ring.
const CALL_STALE_MS = 5000;

// Content scripts resend their reading at least every minute or so, even in
// a background tab. A reading much older than that comes from a discarded tab
// or a script that stopped, so its count is dropped. An open tab with no
// fresh count reports null, which Noti shows as unknown rather than 0.
const READING_STALE_MS = 2 * 60 * 1000;

// The hosts of PATTERNS, to tell a tab Noti watches from any other tab.
const WATCHED_HOSTS = new Set(Object.values(PATTERNS).flat().map(pattern => new URL(pattern.replace('/*', '/')).hostname));

function isWatchedUrl(url) {
    try {
        return WATCHED_HOSTS.has(new URL(url).hostname);
    } catch (_e) {
        return false;
    }
}

async function report() {
    const readings = await loadReadings();
    const state = {};
    for (const [app, urls] of Object.entries(PATTERNS)) {
        const tabs = await extensionApi.tabs.query({url: urls});
        let count = null;
        let call = null;
        let sections = [];
        let meetings = null;
        for (const tab of tabs) {
            const reading = readings[tab.id];
            if (!reading || reading.app !== app || Date.now() - reading.callAt > READING_STALE_MS)
                continue;
            if (app === 'teams' && (sections.length === 0 || reading.count > (count ?? 0)))
                sections = reading.sections ?? [];
            if (reading.count !== null)
                count = Math.max(count ?? 0, reading.count);
            if (Array.isArray(reading.meetings))
                meetings = reading.meetings;
            if (typeof reading.call === 'string' && Date.now() - reading.callAt < CALL_STALE_MS && !call)
                call = {caller: reading.call};
        }
        state[app] = {open: tabs.length > 0, count, call, sections};
        if (meetings)
            state[app].meetings = meetings;
    }
    await mediaReady;
    state.mediaClient = await mediaClient();
    const mediaTabs = Object.values(readings).some(entry => entry.media) ? await extensionApi.tabs.query({}) : [];
    state.media = mediaTabs.flatMap(({id, url}) => {
        const entry = readings[id]?.media;
        if (!entry || entry.url !== url || Date.now() - entry.at > MEDIA_STALE_MS)
            return [];
        const {artData, ...player} = entry.player;
        return [{...player, tab: id, artData,
            position: Number.isFinite(player.position) && player.playing ? player.position + (Date.now() - entry.at) / 1000 * (player.rate || 1) : player.position}];
    }).sort((a, b) => Number(b.playing) - Number(a.playing) || b.activeAt - a.activeAt).slice(0, 8);
    state.version = extensionApi.runtime.getManifest().version;
    let reply;
    try {
        // The custom header makes this request fail CORS preflight when a web
        // page sends it, so only this extension can update the widget.
        const response = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', 'X-Noti': '1'},
            body: JSON.stringify(state),
        });
        reply = await response.json();
    } catch (_e) {
        // The widget is not running, or is too old to reply. Try again later.
        return;
    }
    await runCommand(reply ?? {}).catch(() => {});
    await updateIfOutdated(reply?.version);
    connect();
}

// Commands from the widget: focusApp with an app name when its row is
// clicked, focusCall when its ringing Teams or WhatsApp row is clicked,
// openTeams with a section name, such as Calls, when one is clicked in its
// Teams list, or an empty name to just show Teams.
async function runCommand(command) {
    if (command.media?.client && command.media.client === await mediaClient() &&
        Number.isInteger(command.media.tab) && ['Previous', 'PlayPause', 'Next'].includes(command.media.command)) {
        const {tab, command: action} = command.media;
        const reading = (await loadReadings())[tab]?.media;
        const current = await extensionApi.tabs.get(tab).catch(() => null);
        if (reading && current && reading.url === current.url && Date.now() - reading.at <= MEDIA_STALE_MS)
            await extensionApi.tabs.sendMessage(tab, {mediaCommand: action}).catch(() => {});
    }
    if (command.focusCall) {
        const tab = await ringingTab();
        if (tab)
            await focusTab(tab);
    }
    // focusApp brings the open Teams or Outlook tab forward, and never opens a new one.
    if (Object.hasOwn(PATTERNS, command.focusApp)) {
        const tab = await appTab(command.focusApp);
        if (tab)
            await focusTab(tab);
    }
    if (typeof command.openTeams === 'string') {
        const tab = await teamsTab();
        if (!tab)
            return;
        await focusTab(tab);
        if (command.openTeams)
            extensionApi.tabs.sendMessage(tab.id, {open: command.openTeams}).catch(() => {});
    }
}

async function ringingTab() {
    const readings = await loadReadings();
    // Teams and WhatsApp Web can ring.
    const tabs = await extensionApi.tabs.query({url: [...PATTERNS.teams, ...PATTERNS.whatsapp]});
    return tabs.find(tab => typeof readings[tab.id]?.call === 'string' &&
        Date.now() - readings[tab.id].callAt < CALL_STALE_MS) ?? null;
}

// The open tab for Teams or Outlook with the most unread, or the first one.
async function appTab(app) {
    const readings = await loadReadings();
    const tabs = await extensionApi.tabs.query({url: PATTERNS[app]});
    return [...tabs].sort((a, b) => (readings[b.id]?.count ?? 0) - (readings[a.id]?.count ?? 0))[0] ?? null;
}

// The Teams tab with the most unread, or the first one.
async function teamsTab() {
    const readings = await loadReadings();
    const tabs = await extensionApi.tabs.query({url: PATTERNS.teams});
    return [...tabs].sort((a, b) => (readings[b.id]?.count ?? 0) - (readings[a.id]?.count ?? 0))[0] ?? null;
}

// A socket to the widget delivers its commands at once. Chrome keeps this
// worker alive while the socket is active, and the widget pings it every 20
// seconds. If the worker stops anyway, the next report reconnects.
let socket = null;
function connect() {
    if (socket && socket.readyState <= WebSocket.OPEN)
        return;
    let connection;
    try {
        connection = new WebSocket(EVENTS);
    } catch (_e) {
        return;
    }
    socket = connection;
    connection.onmessage = async event => {
        try {
            await runCommand(JSON.parse(event.data));
        } catch (_e) {
            // A command can arrive after the target tab or window has closed.
        }
    };
    connection.onclose = () => {
        if (socket === connection)
            socket = null;
    };
}

// The widget asks for this when its Teams row is clicked during a call, or a
// Teams section is clicked in its list.
async function focusTab(tab) {
    await extensionApi.tabs.update(tab.id, {active: true});
    await extensionApi.windows.update(tab.windowId, {focused: true});
}

// After Noti updates, the widget reports a newer version than this one.
// From the Chrome Web Store, the extension asks Chrome to look for the new
// version now rather than hours later. Loaded by hand from a folder, it
// reloads to pick up the new files in that folder. Each is tried once per
// version, so an extension loaded from a folder that never changes does not
// reload forever.
async function updateIfOutdated(widgetVersion) {
    if (firefox || !widgetVersion || widgetVersion === extensionApi.runtime.getManifest().version)
        return;
    const {triedFor} = await extensionApi.storage.local.get('triedFor');
    if (triedFor === widgetVersion)
        return;
    await extensionApi.storage.local.set({triedFor: widgetVersion});
    if (extensionApi.runtime.getManifest().update_url)
        extensionApi.runtime.requestUpdateCheck().catch(() => {});
    else
        extensionApi.runtime.reload();
}

// Chrome waits for an idle moment to apply an update unless told otherwise.
if (!firefox)
    extensionApi.runtime.onUpdateAvailable.addListener(() => extensionApi.runtime.reload());

// Changes to the stored readings run one after another, so two tabs
// reporting together cannot overwrite each other.
let writing = Promise.resolve();
function changeReadings(change) {
    writing = writing.then(async () => {
        const readings = await loadReadings();
        change(readings);
        await extensionApi.storage.session.set({readings});
    }).catch(() => {});
    return writing;
}

extensionApi.runtime.onMessage.addListener((message, sender) => {
    if (sender.tab && sender.frameId === 0 && message && Object.hasOwn(message, 'media')) {
        const url = sender.url;
        if (!webOrigin(url))
            return;
        const player = message.media;
        if (player && typeof player.title !== 'string')
            return;
        changeReadings(readings => {
            if (player)
                readings[sender.tab.id] = {...readings[sender.tab.id], media: {url, player, at: Date.now()}};
            else if (readings[sender.tab.id]?.app)
                delete readings[sender.tab.id].media;
            else
                delete readings[sender.tab.id];
        }).then(report);
        return;
    }
    // Only a content script in a supported page may report, and only what it should.
    if (!sender.tab || !message || !Object.hasOwn(PATTERNS, message.app))
        return;
    // null: the page could not find a count.
    const count = message.count === null ? null : (Number.isInteger(message.count) && message.count > 0 ? message.count : 0);
    changeReadings(readings => {
        readings[sender.tab.id] = {...readings[sender.tab.id], app: message.app, count, call: message.call ?? null, callAt: Date.now(),
            sections: Array.isArray(message.sections) ? message.sections.slice(0, 12) : [],
            meetings: Array.isArray(message.meetings) ? message.meetings.slice(0, 50) : null};
    }).then(report);
});

// A closed tab's reading goes with it.
extensionApi.tabs.onRemoved.addListener(id => {
    changeReadings(readings => {
        delete readings[id];
    }).then(report);
});
// Other tabs are skipped, unless Noti had a reading for the tab, so
// navigating away from a watched page still updates the widget.
async function reportForTab(tab) {
    if (isWatchedUrl(tab.url || tab.pendingUrl) || (await loadReadings())[tab.id])
        report();
}
extensionApi.tabs.onCreated.addListener(reportForTab);
extensionApi.tabs.onUpdated.addListener((_id, change, tab) => {
    if (change.url) {
        changeReadings(readings => {
            if (readings[tab.id]?.media && readings[tab.id].media.url !== change.url)
                delete readings[tab.id].media;
        }).then(() => reportForTab(tab));
    } else if (change.status === 'complete') {
        reportForTab(tab);
    }
});
extensionApi.alarms.create('heartbeat', {periodInMinutes: 0.5});
extensionApi.alarms.onAlarm.addListener(report);
extensionApi.runtime.onStartup.addListener(report);
// Chrome does not run content scripts in tabs that were open before the
// extension was installed or updated, and the old ones stop working, so
// they are started again in those tabs. Firefox does this itself.
async function injectOpenTabs() {
    const scripts = [['content.js', [...PATTERNS.teams, ...PATTERNS.outlook]],
        ['webapps.js', Object.entries(PATTERNS).filter(([app]) => app !== 'teams' && app !== 'outlook').flatMap(([, urls]) => urls)]];
    for (const [file, urls] of scripts) {
        for (const tab of await extensionApi.tabs.query({url: urls}))
            await extensionApi.scripting.executeScript({target: {tabId: tab.id}, files: [file]}).catch(() => {});
    }
}
extensionApi.runtime.onInstalled.addListener(async () => {
    if (!firefox)
        await injectOpenTabs().catch(() => {});
    report();
});
connect();
