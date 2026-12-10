// Picks the meetings to show from calendar events, and finds join links.

const JOIN_PATTERNS = [
    /https:\/\/teams\.microsoft\.com\/l\/meetup-join\/[^\s"'<>]+/i,
    /https:\/\/teams\.live\.com\/meet\/[^\s"'<>]+/i,
    /https:\/\/(?:[\w-]+\.)*zoom\.us\/[jw]\/[^\s"'<>]+/i,
    /https:\/\/meet\.google\.com\/[a-z-]+/i,
    /https:\/\/(?:[\w-]+\.)*webex\.com\/[^\s"'<>]+/i,
];

export function joinLink(event) {
    if (event.joinUrl)
        return event.joinUrl;
    const text = `${event.url ?? ''} ${event.location ?? ''} ${event.description ?? ''}`;
    for (const pattern of JOIN_PATTERNS) {
        const m = text.match(pattern);
        if (m)
            return m[0].replace(/[).,>]+$/, '');
    }
    return '';
}

// Meetings still to come or in progress before `until`, without all day
// events, cancelled ones and duplicates from several sources.
export function upcomingMeetings(events, now, until) {
    return calendarMeetings(events.filter(e => !e.allDay), now, until);
}

export function todaysEvents(events, now) {
    const date = new Date(now);
    const start = date.setHours(0, 0, 0, 0);
    const end = date.setHours(24, 0, 0, 0);
    return calendarMeetings(events, start, end);
}

function calendarMeetings(events, from, until) {
    const seen = new Map();
    const list = [];
    for (const e of [...events].sort((a, b) => a.start - b.start)) {
        const ended = e.end === e.start ? e.end < from : e.end <= from;
        if (e.cancelled || ended || e.start >= until)
            continue;
        const key = `${e.title.toLowerCase()}|${e.start}|${Boolean(e.allDay)}`;
        const join = joinLink(e);
        const existing = seen.get(key);
        if (existing) {
            if (!existing.join)
                existing.join = join;
            continue;
        }
        const meeting = {...e, join};
        seen.set(key, meeting);
        list.push(meeting);
    }
    return list;
}

export function calendarEventNote(event, now, formatTime) {
    if (event.allDay)
        return 'all day';
    if (event.start <= now && (now < event.end || now === event.start))
        return 'now';
    return formatTime(event.start);
}

// What the row badge says: "now", "in 5m", or a clock time for later.
export function meetingWhen(meeting, now, formatTime) {
    if (meeting.start <= now)
        return 'now';
    const minutes = Math.ceil((meeting.start - now) / 60000);
    return minutes < 60 ? `${minutes}m` : formatTime(meeting.start);
}

// A meeting this close is highlighted, and gets one reminder.
export const MEETING_SOON_MINUTES = 10;
export const MEETING_REMIND_MINUTES = 5;
