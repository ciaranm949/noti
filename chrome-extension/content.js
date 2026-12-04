// Reads unread counts from the page itself. The selectors are best effort
// because Microsoft changes these pages often. Each reading logs how it was
// found, so check the page console for "[noti]" when a count looks wrong.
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

// Incoming Teams calls. Teams shows a popup with Accept and Decline buttons
// while a call rings. Meeting invites also have Accept and Decline, so the
// popup must also mention a call and must not offer Tentative.
const ACCEPT = /^(accept|answer)\b/i;
const DECLINE = /^(decline|reject)\b/i;
const CALL_WORDS = /\b(call|calling)\b/i;
const CALLER_PATTERNS = [
    /\bcall(?:ing)? from\s+(.+)/i,
    /^(.+?)\s+is calling\b/i,
    /^(.+?)\s+(?:wants to|would like to) (?:call|talk)\b/i,
];

function labelOf(element) {
    return (element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent || '').trim();
}

function isShown(element) {
    const box = element.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
}

function leafTexts(element) {
    const texts = [];
    for (const node of element.querySelectorAll('*')) {
        if (node.children.length === 0) {
            const text = (node.textContent ?? '').trim();
            if (text)
                texts.push(text);
        }
    }
    return texts;
}

function callerIn(popup, accept) {
    const candidates = [popup.getAttribute('aria-label') ?? '', accept.getAttribute('aria-label') ?? '', ...leafTexts(popup)];
    for (const text of candidates) {
        for (const pattern of CALLER_PATTERNS) {
            const match = text.match(pattern);
            if (match)
                return match[1].replace(/[.…]+$/, '').trim();
        }
    }
    // Otherwise the first plain line of text that is not part of the controls.
    return leafTexts(popup).find(text => text.length > 1 && text.length < 60 &&
        !CALL_WORDS.test(text) && !ACCEPT.test(text) && !DECLINE.test(text) &&
        !/\b(teams|video|audio|mute)\b/i.test(text)) ?? '';
}

// Returns [caller, how found], with caller '' when the name is unknown, or
// [null, null] when nothing is ringing.
function incomingCall() {
    const buttons = [...document.querySelectorAll('button, [role="button"]')];
    for (const accept of buttons) {
        if (!ACCEPT.test(labelOf(accept)) || !isShown(accept))
            continue;
        // The popup is the nearest ancestor that also holds a Decline button.
        for (let popup = accept.parentElement, depth = 0; popup && depth < 10; popup = popup.parentElement, depth++) {
            const controls = [...popup.querySelectorAll('button, [role="button"]')].map(labelOf);
            if (!controls.some(text => DECLINE.test(text)))
                continue;
            const words = `${popup.getAttribute('aria-label') ?? ''} ${controls.join(' ')} ${leafTexts(popup).join(' ')}`;
            if (!CALL_WORDS.test(words) || /\btentative\b/i.test(words))
                break;
            // The buttons may sit in their own row, with the name a level up.
            for (let box = popup, up = 0; box && up < 4; box = box.parentElement, up++) {
                const caller = callerIn(box, accept);
                if (caller)
                    return [caller, 'call popup'];
            }
            return ['', 'call popup'];
        }
    }
    const fromTitle = document.title.match(/^(.+?)\s+is calling\b/i);
    if (fromTitle)
        return [fromTitle[1].trim(), 'page title'];
    return [null, null];
}

let lastCall = null;

function tick() {
    const [dom, via] = app === 'teams' ? teamsCount() : outlookCount();
    const count = dom ?? titleBadge();
    const how = dom === null ? 'title fallback' : via;
    const [call, callVia] = app === 'teams' ? incomingCall() : [null, null];
    const now = Date.now();
    if (count !== lastSent)
        console.debug(`[noti] ${app} unread ${count} (${how})`);
    if (call !== lastCall) {
        console.debug(call === null ? '[noti] call ended' : `[noti] incoming call from "${call}" (${callVia})`);
    }
    // Resend unchanged values now and then so the worker keeps a fresh
    // reading, every second while a call rings.
    const resendAfter = call === null ? 20000 : 1000;
    if (count !== lastSent || call !== lastCall || now - lastSentAt > resendAfter) {
        chrome.runtime.sendMessage({app, count, call}).catch(() => {});
        lastSent = count;
        lastCall = call;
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
// A safety net, and the heartbeat that keeps a ringing call fresh.
setInterval(() => {
    if (lastCall !== null || Date.now() - lastSentAt > 30000)
        tick();
}, 1000);
tick();
