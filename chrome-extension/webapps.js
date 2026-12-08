const extensionApi = globalThis.browser ?? chrome;
// Reads the unread count from Gmail, Slack, Discord, WhatsApp Web and
// Telegram Web. Best effort: Gmail's inbox link is read first, and every app
// falls back to the number or bullet in the tab title. The hosts repeat
// core/webapps.js; a test keeps them the same.
const APPS = {
    'mail.google.com': 'gmail',
    'app.slack.com': 'slack',
    'discord.com': 'discord',
    'web.whatsapp.com': 'whatsapp',
    'web.telegram.org': 'telegram',
};
const app = APPS[location.hostname];

function titleCount(title) {
    // The number must start the title, after a bullet or Gmail's "Inbox", so
    // "Q3 (2024) - Slack" is not a count. Gmail names the inbox in the
    // account's language, as in "Posteingang (12) - me@example.com - Gmail",
    // so any label of letters counts when an email address follows.
    const number = title.match(/^\s*(?:[•*!]\s*)?(?:Inbox\s*)?\((\d[\d,]{0,6})\+?\)/i) ??
        title.match(/^\s*(?:[•*!]\s*)?\p{L}[\p{L}\s]{0,40}\((\d[\d,]{0,6})\+?\)\s+-\s+[^\s@]+@[^\s@]+/u) ??
        title.match(/^\s*(?:[•*!]\s*)?(?:Inbox\s*)?\[(\d[\d,]{0,6})\+?\]/i) ??
        title.match(/^\s*(?:[•*!]\s*)?(\d[\d,]{0,6})\+?\s+(?:new|unread)\b/i);
    if (number)
        return parseInt(number[1].replace(/,/g, ''), 10);
    return /^\s*[•*!]/.test(title) ? 1 : 0;
}

// Gmail's inbox link says "Inbox 12 unread" whichever view is open, and the
// title only shows the count in the inbox itself. The link is found by its
// address, and its number read, so this works in any language.
function gmailCount() {
    const link = document.querySelector('a[href$="#inbox"][aria-label]');
    if (!link)
        return null;
    const match = (link.getAttribute('aria-label') ?? '').match(/\d[\d,.]*/);
    return match ? parseInt(match[0].replace(/[,.]/g, ''), 10) : 0;
}

// Without its inbox link, a Gmail title with no number may be another view,
// so the count is unknown rather than 0.
function readCount() {
    const fromTitle = titleCount(document.title);
    if (app !== 'gmail')
        return fromTitle;
    return gmailCount() ?? (fromTitle > 0 ? fromTitle : null);
}

// An incoming WhatsApp Web call: the nearest panel holding both an Accept and
// a Decline button, small enough to be a call prompt, whose own text mentions
// a voice or video call. Returns the caller, '' when the name is unknown, or
// null when nothing rings.
const CALL_WORDS = /\b(incoming|voice call|video call|calling)\b/i;
const NOT_A_CALL = /message request|invit|join (the )?(group|community)/i;
const ACCEPT = /^(accept|answer)\b/i;
const DECLINE = /^(decline|reject)\b/i;
const MAX_PANEL_BUTTONS = 6;
const MAX_LABEL_TEXT = 40;
const MAX_PANEL_TEXT = 400;

// The aria-label or title first, and the text only for a short element, so a
// large container is never read.
function labelOf(element) {
    const label = (element.getAttribute('aria-label') || element.getAttribute('title') || '').trim();
    if (label)
        return label;
    const text = element.textContent ?? '';
    return text.length <= MAX_LABEL_TEXT ? text.trim() : '';
}

function whatsappCall() {
    const buttons = [...document.querySelectorAll('button, [role="button"]')];
    for (const accept of buttons) {
        if (!ACCEPT.test(labelOf(accept)))
            continue;
        const box = accept.getBoundingClientRect();
        if (box.width === 0 || box.height === 0)
            continue;
        for (let panel = accept.parentElement, depth = 0; panel && depth < 10; panel = panel.parentElement, depth++) {
            const controls = [...panel.querySelectorAll('button, [role="button"]')].map(labelOf);
            if (!controls.some(text => DECLINE.test(text)))
                continue;
            // This is the nearest panel with both buttons; it either is the call or nothing is.
            const dialog = panel.matches('[role="dialog"], [role="alertdialog"]') || Boolean(panel.closest('[role="dialog"], [role="alertdialog"]'));
            const panelText = panel.textContent ?? '';
            if ((controls.length > MAX_PANEL_BUTTONS && !dialog) || panelText.length > MAX_PANEL_TEXT || NOT_A_CALL.test(panelText))
                break;
            const texts = [...panel.querySelectorAll('*')].filter(n => n.children.length === 0)
                .map(n => (n.textContent ?? '').trim()).filter(Boolean);
            if (!CALL_WORDS.test(`${texts.join(' ')} ${controls.join(' ')}`))
                break;
            return texts.find(t => t.length > 1 && t.length < 60 && !CALL_WORDS.test(t) && !ACCEPT.test(t) && !DECLINE.test(t) &&
                !/whatsapp|end-to-end|encrypted/i.test(t)) ?? '';
        }
    }
    return null;
}

// After the extension reloads, this page's script is orphaned and sendMessage
// throws. Quietly do nothing then; the page needs a reload to read again.
function report(message) {
    try {
        extensionApi.runtime.sendMessage(message).catch(() => {});
    } catch (_e) {
        // Extension context invalidated.
    }
}

let lastSent = -1;
let lastSentAt = 0;
let lastCall = null;
// WhatsApp is only scanned for a call when the page changed since the last
// scan, or while a call is ringing so its end is noticed.
let pageChanged = true;
function tick() {
    const count = readCount();
    let call = lastCall;
    if (app !== 'whatsapp') {
        call = null;
    } else if (pageChanged || lastCall !== null) {
        pageChanged = false;
        call = whatsappCall();
    }
    const now = Date.now();
    // Every second while a call rings, so the widget knows when it stops.
    if (count !== lastSent || call !== lastCall || now - lastSentAt > (call === null ? 20000 : 1000)) {
        report({app, count, call});
        lastSent = count;
        lastCall = call;
        lastSentAt = now;
    }
}

if (app) {
    // The title changes with the count, and the page changes around it.
    new MutationObserver(tick).observe(document.querySelector('title') ?? document.documentElement,
        {subtree: true, childList: true, characterData: true});
    if (app === 'gmail') {
        new MutationObserver(() => {
            clearTimeout(globalThis.notiGmailTimer);
            globalThis.notiGmailTimer = setTimeout(tick, 500);
        }).observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['aria-label']});
    }
    if (app === 'whatsapp') {
        // Chrome slows timers in background tabs to about one a minute, but
        // observer callbacks still run, so a ringing call is caught from them.
        // At most one scan every 500 ms.
        let lastScan = 0;
        let scanTimer = null;
        new MutationObserver(() => {
            pageChanged = true;
            const wait = 500 - (Date.now() - lastScan);
            if (wait <= 0) {
                lastScan = Date.now();
                tick();
            } else if (scanTimer === null) {
                scanTimer = setTimeout(() => {
                    scanTimer = null;
                    lastScan = Date.now();
                    tick();
                }, wait);
            }
        }).observe(document.body ?? document.documentElement, {subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['aria-label', 'title']});
    }
    // A timer still checks every second while a call rings, and every so
    // often otherwise, so the report is renewed.
    setInterval(tick, app === 'whatsapp' ? 1000 : 30000);
    tick();
}
