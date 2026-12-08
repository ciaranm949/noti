const extensionApi = globalThis.browser ?? chrome;
// Reads unread counts from the page itself. The selectors are best effort
// because Microsoft changes these pages often. Each reading logs how it was
// found, so check the page console for "[noti]" when a count looks wrong.
const app = /teams/.test(location.hostname) ? 'teams' : 'outlook';

// The count in a title such as "(3) Chat | Microsoft Teams", or null when
// the title has none, as a title without one does not prove there is none.
function titleBadge() {
    const match = document.title.match(/^\s*\((\d+)\+?\)/);
    return match ? parseInt(match[1], 10) : null;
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
    const match = label.match(/(\d[\d,]*)\+?\s*(unread|new|notification)/i);
    return match ? parseInt(match[1].replace(/,/g, ''), 10) : null;
}

// The inbox folder. Its folder name and link stay the same in every
// language; the English label is a last resort.
function isInbox(el) {
    const folder = el.getAttribute('data-folder-name') ?? '';
    const href = el.getAttribute('href') ?? el.querySelector('a[href]')?.getAttribute('href') ?? '';
    return /^inbox$/i.test(folder) || /\/mail\/(?:\d+\/)?inbox\/?(?:[?#]|$)/i.test(href) ||
        /^inbox\b/i.test(el.getAttribute('aria-label') ?? '') || /^inbox$/i.test(el.getAttribute('title') ?? '');
}

function outlookCount() {
    for (const el of document.querySelectorAll('[role="treeitem"]')) {
        if (!isInbox(el))
            continue;
        const label = el.getAttribute('aria-label') ?? '';
        const fromLabel = labelCount(label);
        if (fromLabel !== null)
            return [fromLabel, 'inbox label'];
        const fromBadge = leafNumber(el);
        if (fromBadge !== null)
            return [fromBadge, 'inbox badge'];
        return [0, 'inbox without badge'];
    }
    // Unread rows are told apart by their English label, so in another
    // language they cannot be counted.
    const rows = document.querySelectorAll('[role="listbox"] [role="option"]');
    if (rows.length > 0 && /^en\b/i.test(document.documentElement.lang || 'en')) {
        const unread = [...rows].filter(r => /^unread\b/i.test(r.getAttribute('aria-label') ?? ''));
        return [unread.length, 'visible rows'];
    }
    return [null, 'nothing found'];
}

// The Teams app bar: Activity, Chat, Calls and so on, each with a number
// badge or a dot badge, such as the dot Calls shows for a missed call.
const APP_BAR = '[data-tid="app-bar-wrapper"], [data-tid*="app-bar" i], nav, [role="navigation"], [aria-label*="app bar" i], [role="tablist"]';
const BADGE = '[class*="badge" i], [data-tid*="badge" i], [class*="dot" i], [class*="indicator" i], [class*="unread" i]';
const NEW_WORDS = /\b(new|unread|missed)\b/i;
const PRESENCE = /presence|avatar|status/i;

// "Activity (Ctrl+Shift+1)" and "Chat, 3 unread messages" become Activity and Chat.
function sectionName(label) {
    const name = label.split(/[,(\n:]/)[0].replace(/\s+\d+\+?$/, '').trim();
    return name.length > 0 && name.length <= 24 && name.split(/\s+/).length <= 3 ? name : null;
}

// A dot badge is a small visible round mark with no text. Size rules out the
// bar that marks the selected section.
function hasDot(element) {
    for (const node of element.querySelectorAll(BADGE)) {
        // Presence dots on profile pictures look the same, so skip them.
        if ((node.textContent ?? '').trim() !== '' || PRESENCE.test(`${node.className} ${node.closest('[class]')?.className ?? ''}`))
            continue;
        const box = node.getBoundingClientRect();
        if (box.width >= 4 && box.width <= 16 && box.height >= 4 && Math.abs(box.width - box.height) <= 3)
            return true;
    }
    return false;
}

function appBarButtons() {
    const buttons = new Set();
    for (const root of document.querySelectorAll(APP_BAR)) {
        for (const el of root.querySelectorAll('button, [role="tab"], [role="menuitem"], [role="button"]'))
            buttons.add(el);
    }
    return [...buttons].filter(isShown);
}

// Returns [sections, how found], or [null, why] when there is no app bar.
function teamsSections() {
    const sections = new Map();
    for (const el of appBarButtons()) {
        const label = labelOf(el);
        const name = sectionName(label);
        if (!name || sections.has(name.toLowerCase()))
            continue;
        // The badge can sit beside the button rather than inside it.
        const item = el.closest('li, [role="listitem"]') ?? el.parentElement ?? el;
        const count = labelCount(label) ?? leafNumber(el) ?? leafNumber(item) ?? 0;
        // Only the words after the section name count, so a filter tab called
        // "Unread" or a "New chat" button is not a dot forever.
        const extra = label.slice(label.indexOf(name) + name.length);
        const dot = count === 0 && (hasDot(item) || (NEW_WORDS.test(extra) && !/\b0\b/.test(extra)));
        sections.set(name.toLowerCase(), {name, count, dot});
    }
    if (sections.size === 0)
        return [null, 'nothing found'];
    return [[...sections.values()].filter(s => s.count > 0 || s.dot), 'app bar'];
}

// A dot counts as one, so a missed call alone still lights up the row.
function teamsCount(sections) {
    return sections.reduce((sum, s) => sum + (s.count || (s.dot ? 1 : 0)), 0);
}

// Noti asks for a section when it is clicked in the widget's Teams list.
function openSection(name) {
    const button = appBarButtons().find(el => sectionName(labelOf(el))?.toLowerCase() === name.toLowerCase());
    button?.click();
    console.debug(`[noti] open ${name}: ${button ? 'clicked' : 'not found'}`);
}

extensionApi.runtime.onMessage.addListener(message => {
    if (app === 'teams' && typeof message?.open === 'string')
        openSection(message.open);
});

// Upcoming meetings from Outlook on the web, for Noti's meeting row. This
// asks Outlook's own service for today's and tomorrow's calendar, the way
// the Outlook calendar page does, using the signed in session.
const CALENDAR_EVERY_MS = 10 * 60 * 1000;
let meetings = null;
let meetingsText = 'null';
// After this many failed fetches in a row, such as after signing out, the
// old meetings are dropped rather than shown as if they were current.
const CALENDAR_FAILURES = 3;
let calendarFailures = 0;

// Outlook's service answers 401 to cookies alone: it wants the bearer token
// the page itself holds, kept in the page's sign-in cache (MSAL) in local
// storage. This reads the longest-lived unexpired token that covers the
// calendar. It stays in this function: it is never logged or sent to Noti.
function outlookToken() {
    let best = null;
    for (const storage of [localStorage, sessionStorage]) {
        for (let i = 0; i < storage.length; i++) {
            const key = storage.key(i);
            if (!/accesstoken/i.test(key))
                continue;
            let entry;
            try {
                entry = JSON.parse(storage.getItem(key));
            } catch {
                continue;
            }
            const expires = Number(entry?.expiresOn) * 1000;
            if (!entry?.secret || !(expires > Date.now() + 60000))
                continue;
            if (!/outlook\.(office|office365)\.com\/Calendars\.(Read|ReadWrite)(\s|$)/i.test(String(entry.target)))
                continue;
            if (!best || expires > best.expires)
                best = {secret: entry.secret, expires};
        }
    }
    return best?.secret ?? null;
}

// The calendar view has no join field, but a Teams meeting's invite text is
// in the preview. A link running to the end of the preview may be cut off.
function previewJoinUrl(preview) {
    const match = /https:\/\/teams\.(?:microsoft|live)\.com\/(?:meet|l\/meetup-join)\/[^\s<>"')\]]+(?=[\s<>"')\]])/.exec(String(preview ?? ''));
    return match ? match[0] : '';
}

async function outlookMeetings() {
    const canary = document.cookie.match(/(?:^|;\s*)X-OWA-CANARY=([^;]+)/i)?.[1];
    const token = outlookToken();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const end = new Date(start.getTime() + 2 * 24 * 3600 * 1000);
    const iso = d => d.toISOString().replace('Z', '');
    const body = {
        __type: 'GetCalendarViewJsonRequest:#Exchange',
        Header: {
            __type: 'JsonRequestHeaders:#Exchange',
            RequestServerVersion: 'V2018_01_08',
            TimeZoneContext: {__type: 'TimeZoneContext:#Exchange', TimeZoneDefinition: {__type: 'TimeZoneDefinitionType:#Exchange', Id: 'UTC'}},
        },
        Body: {
            __type: 'GetCalendarViewRequest:#Exchange',
            CalendarId: {__type: 'TargetFolderId:#Exchange', BaseFolderId: {__type: 'DistinguishedFolderId:#Exchange', Id: 'calendar'}},
            RangeStart: iso(start),
            RangeEnd: iso(end),
        },
    };
    const response = await fetch(`${location.origin}/owa/service.svc?action=GetCalendarView&app=Calendar`, {
        method: 'POST',
        credentials: 'include',
        headers: {
            'action': 'GetCalendarView',
            'content-type': 'application/json; charset=utf-8',
            'x-req-source': 'Calendar',
            ...(token ? {authorization: `Bearer ${token}`} : {}),
            ...(canary ? {'x-owa-canary': canary} : {}),
        },
        body: JSON.stringify(body),
    });
    if (!response.ok)
        throw new Error(`Outlook answered ${response.status}${token ? '' : ' (no Outlook sign-in token found)'}`);
    const data = await response.json();
    const items = data?.Body?.Items ?? data?.Body?.ResponseMessages?.Items?.[0]?.Items ?? [];
    const utc = text => (typeof text === 'string' && !/[zZ]|[+-]\d\d:\d\d$/.test(text) ? `${text}Z` : text);
    return items.map(item => ({
        title: item.Subject ?? '',
        start: utc(item.Start),
        end: utc(item.End),
        location: item.Location?.DisplayName ?? '',
        joinUrl: item.OnlineMeetingJoinUrl || item.SkypeTeamsMeetingUrl || previewJoinUrl(item.Preview),
        allDay: item.IsAllDayEvent === true,
        cancelled: item.IsCancelled === true,
        declined: item.ResponseType === 'Decline',
    }));
}

async function refreshMeetings() {
    try {
        meetings = await outlookMeetings();
        calendarFailures = 0;
        console.debug(`[noti] calendar: ${meetings.length} events today and tomorrow`);
    } catch (e) {
        console.debug(`[noti] calendar: ${e.message}`);
        if (++calendarFailures >= CALENDAR_FAILURES)
            meetings = null;
    }
    meetingsText = JSON.stringify(meetings);
    tick();
}

if (app === 'outlook') {
    setTimeout(refreshMeetings, 5000);
    setInterval(refreshMeetings, CALENDAR_EVERY_MS);
}

let lastSent = null;
let lastSections = '[]';
let lastMeetings = 'null';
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
    let sections = [];
    let dom;
    let via;
    if (app === 'teams') {
        const [found, how] = teamsSections();
        sections = found ?? [];
        dom = found === null ? null : teamsCount(found);
        via = how;
    } else {
        [dom, via] = outlookCount();
    }
    // null when nothing on the page gives a count, so Noti shows it as unknown, not 0.
    const count = dom ?? titleBadge();
    const sectionText = JSON.stringify(sections);
    const how = dom === null ? 'title fallback' : via;
    const [call, callVia] = app === 'teams' ? incomingCall() : [null, null];
    const now = Date.now();
    if (count !== lastSent)
        console.debug(`[noti] ${app} unread ${count} (${how})`);
    if (sectionText !== lastSections) {
        console.debug(`[noti] teams sections ${sections.map(s => `${s.name}=${s.count || (s.dot ? 'dot' : 0)}`).join(' ') || 'none'}`);
        console.debug('[noti] app bar buttons:', appBarButtons().map(labelOf));
    }
    if (call !== lastCall) {
        console.debug(call === null ? '[noti] call ended' : `[noti] incoming call (${callVia})`);
    }
    // Resend unchanged values now and then so the worker keeps a fresh
    // reading, every second while a call rings.
    const resendAfter = call === null ? 20000 : 1000;
    if (count !== lastSent || sectionText !== lastSections || meetingsText !== lastMeetings || call !== lastCall ||
        now - lastSentAt > resendAfter) {
        report({app, count, call, sections, meetings});
        lastSent = count;
        lastSections = sectionText;
        lastMeetings = meetingsText;
        lastCall = call;
        lastSentAt = now;
    }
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
