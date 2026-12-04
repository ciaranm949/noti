// Reads unread counts from the page itself. The selectors are best effort
// because Microsoft changes these pages often. Each reading logs how it was
// found, so check the page console for "[ash-notify]" when a count looks wrong.
const app = /teams/.test(location.hostname) ? 'teams' : 'outlook';

function titleBadge() {
    const match = document.title.match(/\((\d+)\)/);
    return match ? parseInt(match[1], 10) : 0;
}

function asNumber(text) {
    const match = (text ?? '').trim().match(/^(\d+)\+?$/);
    return match ? parseInt(match[1], 10) : null;
}

function leafNumber(element) {
    for (const node of element.querySelectorAll('span, div')) {
        if (node.children.length === 0) {
            const n = asNumber(node.textContent);
            if (n !== null)
                return n;
        }
    }
    return null;
}

function labelCount(label) {
    const match = label.match(/(\d+)\+?\s*(unread|new|notification)/i);
    return match ? parseInt(match[1], 10) : null;
}

function outlookCount() {
    for (const el of document.querySelectorAll('[role="treeitem"]')) {
        const label = el.getAttribute('aria-label') ?? '';
        const name = el.getAttribute('data-folder-name') ?? el.getAttribute('title') ?? '';
        if (!/^inbox\b/i.test(label) && !/^inbox$/i.test(name))
            continue;
        const fromLabel = labelCount(label);
        if (fromLabel !== null)
            return [fromLabel, 'inbox label'];
        const fromBadge = leafNumber(el);
        if (fromBadge !== null)
            return [fromBadge, 'inbox badge'];
        return [0, 'inbox without badge'];
    }
    const rows = document.querySelectorAll('[role="listbox"] [role="option"]');
    if (rows.length > 0) {
        const unread = [...rows].filter(r => /^unread\b/i.test(r.getAttribute('aria-label') ?? ''));
        return [unread.length, 'visible rows'];
    }
    return [null, 'nothing found'];
}

function teamsCount() {
    const buttons = document.querySelectorAll(
        '[data-tid="app-bar-wrapper"] button, [role="tablist"] [role="tab"], nav button');
    let total = 0;
    let found = false;
    for (const el of buttons) {
        const label = (el.getAttribute('aria-label') ?? el.textContent ?? '').trim();
        if (!/^(chat|activity)\b/i.test(label))
            continue;
        found = true;
        total += labelCount(label) ?? leafNumber(el) ?? 0;
    }
    return found ? [total, 'app bar'] : [null, 'nothing found'];
}

let lastSent = null;
let lastSentAt = 0;

function tick() {
    const [dom, via] = app === 'teams' ? teamsCount() : outlookCount();
    const count = dom ?? titleBadge();
    const how = dom === null ? 'title fallback' : via;
    const now = Date.now();
    if (count !== lastSent) {
        console.debug(`[ash-notify] ${app} unread ${count} (${how})`);
    }
    // Resend unchanged values now and then so the worker keeps a fresh reading.
    if (count !== lastSent || now - lastSentAt > 20000) {
        chrome.runtime.sendMessage({app, count}).catch(() => {});
        lastSent = count;
        lastSentAt = now;
    }
}

// React to page changes instead of polling. Waiting on the observer callback
// itself, not a timer, keeps this working in background tabs where timers are
// throttled. A slow interval remains only as a safety net.
let lastRun = 0;
let trailing = null;
function schedule() {
    const now = Date.now();
    if (now - lastRun >= 300) {
        lastRun = now;
        tick();
    } else if (trailing === null) {
        trailing = setTimeout(() => {
            trailing = null;
            lastRun = Date.now();
            tick();
        }, 300);
    }
}

new MutationObserver(schedule).observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['aria-label', 'title'],
});
setInterval(tick, 30000);
tick();
