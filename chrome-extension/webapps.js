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
    const number = title.match(/\((\d[\d,]{0,6})\+?\)/) ?? title.match(/\[(\d[\d,]{0,6})\+?\]/) ??
        title.match(/\b(\d[\d,]{0,6})\+?\s+(?:new|unread)\b/i);
    if (number)
        return parseInt(number[1].replace(/,/g, ''), 10);
    return /^\s*[•*!]/.test(title) ? 1 : 0;
}

// Gmail's inbox link says "Inbox 12 unread" whichever view is open, and the
// title only shows the count in the inbox itself.
function gmailCount() {
    for (const link of document.querySelectorAll('a[href$="#inbox"][aria-label], a[aria-label^="Inbox"]')) {
        const match = (link.getAttribute('aria-label') ?? '').match(/(\d[\d,]*)\+?\s+unread/i);
        if (match)
            return parseInt(match[1].replace(/,/g, ''), 10);
        if (/^inbox$/i.test((link.getAttribute('aria-label') ?? '').trim()))
            return 0;
    }
    return null;
}

// An incoming WhatsApp Web call: a panel with Accept and Decline buttons
// that mentions a voice or video call. Returns the caller, '' when the name
// is unknown, or null when nothing rings.
const CALL_WORDS = /\b(incoming|voice call|video call|calling)\b/i;
const ACCEPT = /^(accept|answer)\b/i;
const DECLINE = /^(decline|reject)\b/i;

function labelOf(element) {
    return (element.getAttribute('aria-label') || element.getAttribute('title') || element.textContent || '').trim();
}

function whatsappCall() {
    for (const accept of document.querySelectorAll('button, [role="button"]')) {
        if (!ACCEPT.test(labelOf(accept)))
            continue;
        const box = accept.getBoundingClientRect();
        if (box.width === 0 || box.height === 0)
            continue;
        for (let panel = accept.parentElement, depth = 0; panel && depth < 10; panel = panel.parentElement, depth++) {
            const controls = [...panel.querySelectorAll('button, [role="button"]')].map(labelOf);
            if (!controls.some(text => DECLINE.test(text)))
                continue;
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
        chrome.runtime.sendMessage(message).catch(() => {});
    } catch (_e) {
        // Extension context invalidated.
    }
}

let lastSent = -1;
let lastSentAt = 0;
let lastCall = null;
function tick() {
    const count = (app === 'gmail' ? gmailCount() : null) ?? titleCount(document.title);
    const call = app === 'whatsapp' ? whatsappCall() : null;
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
    // WhatsApp is checked every second for an incoming call.
    setInterval(tick, app === 'whatsapp' ? 1000 : 30000);
    tick();
}
