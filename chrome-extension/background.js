const ENDPOINT = 'http://127.0.0.1:47821/state';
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
};

// Service workers sleep, so per tab readings live in session storage.
async function loadReadings() {
    return (await chrome.storage.session.get('readings')).readings ?? {};
}

async function report() {
    const readings = await loadReadings();
    const state = {};
    for (const [app, urls] of Object.entries(PATTERNS)) {
        const tabs = await chrome.tabs.query({url: urls});
        let count = 0;
        for (const tab of tabs) {
            const reading = readings[tab.id];
            if (reading && reading.app === app)
                count = Math.max(count, reading.count);
        }
        state[app] = {open: tabs.length > 0, count};
    }
    state.version = chrome.runtime.getManifest().version;
    let reply;
    try {
        // The custom header makes this request fail CORS preflight when a web
        // page sends it, so only this extension can update the widget.
        const response = await fetch(ENDPOINT, {
            method: 'POST',
            headers: {'Content-Type': 'application/json', 'X-Ash-Notify': '1'},
            body: JSON.stringify(state),
        });
        reply = await response.json();
    } catch (_e) {
        // The widget is not running, or is too old to reply. Try again later.
        return;
    }
    await reloadIfUpdated(reply?.version);
}

// The widget ships this extension inside its own folder, so after a widget
// update the files on disk are newer than what Chrome is running. Reloading
// picks them up. It is tried once per version, because Chrome may have loaded
// the extension from some other folder that will never change.
async function reloadIfUpdated(widgetVersion) {
    if (!widgetVersion || widgetVersion === chrome.runtime.getManifest().version)
        return;
    const {reloadedFor} = await chrome.storage.local.get('reloadedFor');
    if (reloadedFor === widgetVersion)
        return;
    await chrome.storage.local.set({reloadedFor: widgetVersion});
    chrome.runtime.reload();
}

chrome.runtime.onMessage.addListener((message, sender) => {
    if (!sender.tab)
        return;
    loadReadings().then(readings => {
        readings[sender.tab.id] = {app: message.app, count: message.count};
        return chrome.storage.session.set({readings});
    }).then(report);
});

chrome.tabs.onRemoved.addListener(report);
chrome.tabs.onCreated.addListener(report);
chrome.tabs.onUpdated.addListener((_id, change) => {
    if (change.url || change.status === 'complete')
        report();
});
chrome.alarms.create('heartbeat', {periodInMinutes: 0.5});
chrome.alarms.onAlarm.addListener(report);
chrome.runtime.onStartup.addListener(report);
chrome.runtime.onInstalled.addListener(report);
