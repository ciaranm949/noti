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
function tick() {
    const count = (app === 'gmail' ? gmailCount() : null) ?? titleCount(document.title);
    const now = Date.now();
    if (count !== lastSent || now - lastSentAt > 20000) {
        report({app, count});
        lastSent = count;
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
    setInterval(tick, 30000);
    tick();
}
