// Mail and chat web apps the Chrome extension reads an unread count from.
// The count comes from the page itself, or from the tab title. Teams and
// Outlook are separate: they also read sections, calls and meetings.
//
// chrome-extension/webapps.js and background.js repeat the hosts, because
// extension scripts cannot import this file; a test keeps them in step.

export const WEB_APPS = {
    gmail: {name: 'Gmail', icon: 'mail', uri: 'https://mail.google.com', hosts: ['mail.google.com'], match: /gmail/i},
    slack: {name: 'Slack', icon: 'chat', uri: 'https://app.slack.com', hosts: ['app.slack.com'], match: /slack/i},
    discord: {name: 'Discord', icon: 'chat', uri: 'https://discord.com/app', hosts: ['discord.com'], match: /discord/i},
    whatsapp: {name: 'WhatsApp', icon: 'chat', uri: 'https://web.whatsapp.com', hosts: ['web.whatsapp.com'], match: /whatsapp/i},
    telegram: {name: 'Telegram', icon: 'chat', uri: 'https://web.telegram.org', hosts: ['web.telegram.org'], match: /telegram/i},
};

// Unread count in a tab title: "(3) WhatsApp", "[3] Chat", "3 new items",
// "Inbox (12) - me@example.com". A bullet or star prefix means "something
// unread" and counts as one.
export function titleCount(title) {
    const text = String(title ?? '');
    // The number must start the title, after a bullet or Gmail's "Inbox", so
    // "Q3 (2024) - Slack" is not a count. Gmail names the inbox in the
    // account's language, as in "Posteingang (12) - me@example.com - Gmail",
    // so any label of letters counts when an email address follows.
    const number = text.match(/^\s*(?:[•*!]\s*)?(?:Inbox\s*)?\((\d[\d,]{0,6})\+?\)/i) ??
        text.match(/^\s*(?:[•*!]\s*)?\p{L}[\p{L}\s]{0,40}\((\d[\d,]{0,6})\+?\)\s+-\s+[^\s@]+@[^\s@]+/u) ??
        text.match(/^\s*(?:[•*!]\s*)?(?:Inbox\s*)?\[(\d[\d,]{0,6})\+?\]/i) ??
        text.match(/^\s*(?:[•*!]\s*)?(\d[\d,]{0,6})\+?\s+(?:new|unread)\b/i);
    if (number)
        return parseInt(number[1].replace(/,/g, ''), 10);
    return /^\s*[•*!]/.test(text) ? 1 : 0;
}

// One app's entry in a Chrome extension report. WhatsApp also reports an
// incoming call. An open tab's count is null when it is not known.
export function parseWebAppEntry(entry) {
    const caller = entry?.call?.caller;
    const open = entry?.open === true;
    return {
        open,
        count: open && entry.count === null ? null : (Number.isInteger(entry?.count) && entry.count > 0 ? entry.count : 0),
        call: typeof caller === 'string' ? {caller: caller.slice(0, 80)} : null,
    };
}

// The browser supplies the origin for an extension's local WebSocket.
export function isBrowserExtensionOrigin(origin) {
    return /^chrome-extension:\/\/[a-z]+$/i.test(origin)
        || /^moz-extension:\/\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(origin);
}
