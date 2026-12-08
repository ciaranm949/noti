// Reads iCalendar (ICS) feeds, such as a published Outlook or Google
// calendar, and lists the events in a time window. Handles repeating
// events (RRULE, EXDATE, moved instances) and the time zones Outlook writes.

const DAY_MS = 24 * 3600 * 1000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const MAX_STEPS = 5000;
const MAX_COUNT_STEPS = 50000;
// Limits for a large or hostile feed, which GNOME reads on the shell's main
// thread: its size in characters, the steps of every repeating event
// together, and the events returned.
const MAX_ICS_LENGTH = 10e6;
const MAX_OCCURRENCES = 500000;
const MAX_EVENTS = 2000;

// Common Windows zone names, for feeds that name a zone without describing it.
const WINDOWS_ZONES = {
    'GMT Standard Time': 'Europe/London',
    'Greenwich Standard Time': 'Atlantic/Reykjavik',
    'W. Europe Standard Time': 'Europe/Berlin',
    'Romance Standard Time': 'Europe/Paris',
    'Central Europe Standard Time': 'Europe/Budapest',
    'Central European Standard Time': 'Europe/Warsaw',
    'E. Europe Standard Time': 'Europe/Chisinau',
    'FLE Standard Time': 'Europe/Kiev',
    'Eastern Standard Time': 'America/New_York',
    'Central Standard Time': 'America/Chicago',
    'Mountain Standard Time': 'America/Denver',
    'Pacific Standard Time': 'America/Los_Angeles',
    'India Standard Time': 'Asia/Kolkata',
    'China Standard Time': 'Asia/Shanghai',
    'Tokyo Standard Time': 'Asia/Tokyo',
    'AUS Eastern Standard Time': 'Australia/Sydney',
    'UTC': 'UTC',
};

function unfold(text) {
    return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '').split('\n');
}

// NAME;PARAM=a;PARAM2="b:c":value
function parseLine(line) {
    let inQuote = false;
    let colon = -1;
    for (let i = 0; i < line.length; i++) {
        if (line[i] === '"')
            inQuote = !inQuote;
        else if (line[i] === ':' && !inQuote) {
            colon = i;
            break;
        }
    }
    if (colon < 0)
        return null;
    const [name, ...rawParams] = line.slice(0, colon).split(';');
    const params = {};
    for (const p of rawParams) {
        const eq = p.indexOf('=');
        if (eq > 0)
            params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
    }
    return {name: name.toUpperCase(), params, value: line.slice(colon + 1)};
}

function unescapeText(value) {
    return value.replace(/\\([nN,;\\])/g, (_m, c) => (c === 'n' || c === 'N' ? '\n' : c));
}

// Splits the feed into nested components with their properties.
function parseComponents(text) {
    const root = {type: 'ROOT', props: [], children: []};
    const stack = [root];
    for (const line of unfold(text)) {
        const prop = parseLine(line);
        if (!prop)
            continue;
        const top = stack[stack.length - 1];
        if (prop.name === 'BEGIN') {
            const child = {type: prop.value.toUpperCase(), props: [], children: []};
            top.children.push(child);
            stack.push(child);
        } else if (prop.name === 'END') {
            if (stack.length > 1)
                stack.pop();
        } else {
            top.props.push(prop);
        }
    }
    return root;
}

function prop(component, name) {
    return component.props.find(p => p.name === name) ?? null;
}

function props(component, name) {
    return component.props.filter(p => p.name === name);
}

// 20261204T093000 -> local date-time fields; 20261204 -> a date.
function parseFields(value) {
    const m = value.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
    if (!m)
        return null;
    return {
        y: +m[1], mo: +m[2], d: +m[3],
        h: m[4] ? +m[4] : 0, mi: m[5] ? +m[5] : 0, s: m[6] ? +m[6] : 0,
        date: !m[4], utc: Boolean(m[7]),
    };
}

function fieldsToUtcGuess(f) {
    return Date.UTC(f.y, f.mo - 1, f.d, f.h, f.mi, f.s);
}

function fieldsFromUtcGuess(t, date) {
    const d = new Date(t);
    return {y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds(), date};
}

function parseOffset(value) {
    const m = String(value).match(/^([+-])(\d{2})(\d{2})/);
    return m ? (m[1] === '-' ? -1 : 1) * (+m[2] * 60 + +m[3]) * 60000 : 0;
}

// The nth weekday of a month: n = 1 first, -1 last.
function nthWeekday(year, month, weekday, n) {
    if (n > 0) {
        const first = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
        return 1 + ((weekday - first + 7) % 7) + (n - 1) * 7;
    }
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const last = new Date(Date.UTC(year, month - 1, lastDay)).getUTCDay();
    return lastDay - ((last - weekday + 7) % 7) + (n + 1) * 7;
}

function parseRule(value) {
    const rule = {};
    for (const part of String(value).split(';')) {
        const [k, v] = part.split('=');
        if (k && v !== undefined)
            rule[k.toUpperCase()] = v;
    }
    return rule;
}

// Offsets from a VTIMEZONE: each STANDARD or DAYLIGHT part starts at its
// DTSTART and then repeats on a yearly rule, such as the last Sunday of
// March, until the rule's UNTIL. Zones that changed their rules, or dropped
// daylight saving, list retired parts that end with an UNTIL.
function vtimezoneResolver(component) {
    const parts = component.children.filter(c => c.type === 'STANDARD' || c.type === 'DAYLIGHT').map(c => {
        const from = parseOffset(prop(c, 'TZOFFSETFROM')?.value);
        const rule = prop(c, 'RRULE') ? parseRule(prop(c, 'RRULE').value) : null;
        const until = rule?.UNTIL ? parseFields(rule.UNTIL) : null;
        // UNTIL is UTC, or local time before the change.
        const untilUtc = until ? fieldsToUtcGuess(until) - (until.utc ? 0 : from) : Infinity;
        return {start: parseFields(prop(c, 'DTSTART')?.value ?? ''), from, to: parseOffset(prop(c, 'TZOFFSETTO')?.value), rule, untilUtc};
    }).filter(p => p.start);
    if (parts.length === 0)
        return null;
    // When a part takes effect in one year, in UTC. The first time is DTSTART.
    const onset = (p, year) => {
        let {mo, d} = p.start;
        if (year !== p.start.y) {
            if (p.rule?.BYMONTH)
                mo = +p.rule.BYMONTH.split(',')[0];
            const byday = p.rule?.BYDAY?.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
            if (byday)
                d = nthWeekday(year, mo, WEEKDAYS.indexOf(byday[2]), byday[1] ? +byday[1] : 1);
        }
        return Date.UTC(year, mo - 1, d, p.start.h, p.start.mi, p.start.s) - p.from;
    };
    // The last time a part took effect at or before t, or null. It starts
    // from the year after t, or the year of UNTIL, and steps back. A yearly
    // change is found within three years.
    const lastOnset = (p, t) => {
        const lastYear = p.rule ? new Date(Math.min(p.untilUtc, 8.64e15)).getUTCFullYear() : p.start.y;
        const top = Math.min(new Date(t).getUTCFullYear() + 1, lastYear);
        for (let y = top; y >= Math.max(p.start.y, top - 2); y--) {
            const at = onset(p, y);
            if (at <= t && at <= p.untilUtc)
                return at;
        }
        return null;
    };
    const earliest = parts.reduce((a, b) => (fieldsToUtcGuess(b.start) < fieldsToUtcGuess(a.start) ? b : a));
    return t => {
        let best = null;
        for (const p of parts) {
            const at = lastOnset(p, t);
            if (at !== null && (!best || at > best.at))
                best = {at, offset: p.to};
        }
        // Before every part, the zone used the offset the earliest one changed from.
        return best ? best.offset : earliest.from;
    };
}

// Offsets for an IANA zone name, worked out with Intl.
function intlResolver(zone) {
    let format;
    try {
        format = new Intl.DateTimeFormat('en-US', {
            timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
        });
    } catch (_e) {
        return null;
    }
    return t => {
        const parts = Object.fromEntries(format.formatToParts(new Date(t)).map(p => [p.type, p.value]));
        const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour % 24, +parts.minute, +parts.second);
        return Math.round((asUtc - t) / 60000) * 60000;
    };
}

// Local fields in a zone to a UTC time. Floating times use this computer's zone.
function toUtc(fields, resolver) {
    if (fields.utc)
        return fieldsToUtcGuess(fields);
    if (!resolver) {
        return new Date(fields.y, fields.mo - 1, fields.d, fields.h, fields.mi, fields.s).getTime();
    }
    const guess = fieldsToUtcGuess(fields);
    let t = guess - resolver(guess);
    t = guess - resolver(t);
    return t;
}

function timeValue(p, zones) {
    if (!p)
        return null;
    const fields = parseFields(p.value.split(',')[0]);
    if (!fields)
        return null;
    const zone = p.params.TZID;
    const resolver = fields.date ? null : (zone ? zones(zone) : null);
    return {fields, resolver, utc: toUtc(fields, resolver)};
}

function eventBasics(component, zones) {
    const start = timeValue(prop(component, 'DTSTART'), zones);
    if (!start)
        return null;
    const endProp = timeValue(prop(component, 'DTEND'), zones);
    let duration = endProp ? endProp.utc - start.utc : (start.fields.date ? DAY_MS : 0);
    const dur = prop(component, 'DURATION')?.value.match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
    if (!endProp && dur)
        duration = ((+dur[1] || 0) * 7 * DAY_MS) + ((+dur[2] || 0) * DAY_MS) + ((+dur[3] || 0) * 3600000) + ((+dur[4] || 0) * 60000) + ((+dur[5] || 0) * 1000);
    // All day events last whole calendar days, which are not always 24 hours
    // long where clocks change.
    let days = 1;
    if (endProp)
        days = Math.round((fieldsToUtcGuess(endProp.fields) - fieldsToUtcGuess(start.fields)) / DAY_MS);
    else if (dur)
        days = Math.round(duration / DAY_MS);
    const text = name => unescapeText(prop(component, name)?.value ?? '');
    const status = text('STATUS').toUpperCase();
    return {
        uid: text('UID'),
        title: text('SUMMARY') || 'Busy',
        location: text('LOCATION'),
        description: text('DESCRIPTION').slice(0, 4000),
        url: text('URL'),
        allDay: start.fields.date,
        cancelled: status === 'CANCELLED' || /^cancel{1,2}ed:/i.test(text('SUMMARY')),
        start,
        duration,
        days,
    };
}

// Days from first to last (UTC midnights) on BYDAY's weekdays. A number,
// such as 2MO or -1FR, picks one of them within that span.
function weekdaysIn(byday, first, last) {
    const out = [];
    for (const b of byday) {
        const all = [];
        for (let t = first + ((b.day - new Date(first).getUTCDay() + 7) % 7) * DAY_MS; t <= last; t += 7 * DAY_MS)
            all.push(t);
        const picked = b.n ? [all[b.n > 0 ? b.n - 1 : all.length + b.n]] : all;
        out.push(...picked.filter(t => t !== undefined));
    }
    return out;
}

// Start times, as local fields, of a repeating event, in order. Each step is
// one period of FREQ (a day, week, month or year), and the BYxxx parts pick
// its days. DTSTART always comes first, as RFC 5545 counts it. budget.left is
// shared by every event in a feed, and the work stops when it runs out.
function* occurrences(start, rule, from, budget) {
    const f = start.fields;
    yield f;
    const freq = rule.FREQ;
    // A rule this reader does not know, such as HOURLY, shows only the first one.
    if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq))
        return;
    const interval = Math.max(1, +rule.INTERVAL || 1);
    const list = name => String(rule[name] ?? '').split(',').filter(Boolean);
    const byday = list('BYDAY').map(d => {
        const m = d.toUpperCase().match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
        return m ? {n: m[1] ? +m[1] : 0, day: WEEKDAYS.indexOf(m[2])} : null;
    }).filter(Boolean);
    const bymonth = list('BYMONTH').map(Number).filter(m => m >= 1 && m <= 12);
    const bymonthday = list('BYMONTHDAY').map(Number).filter(d => d && Math.abs(d) <= 31);
    const bysetpos = list('BYSETPOS').map(Number).filter(Boolean);
    const wkst = Math.max(0, WEEKDAYS.indexOf(String(rule.WKST ?? 'MO').toUpperCase()));
    const startDay = Date.UTC(f.y, f.mo - 1, f.d);
    const startGuess = fieldsToUtcGuess(f);
    const timeOfDay = startGuess - startDay;
    const startWeekday = new Date(startDay).getUTCDay();
    // The week that holds DTSTART starts on WKST, Monday unless the rule says.
    const weekStart = startDay - ((startWeekday - wkst + 7) % 7) * DAY_MS;

    const monthOf = t => new Date(t).getUTCMonth() + 1;
    const lastDayOf = (y, mo) => new Date(Date.UTC(y, mo, 0)).getUTCDate();
    const onMonthDay = t => {
        const d = new Date(t);
        const lastDay = lastDayOf(d.getUTCFullYear(), d.getUTCMonth() + 1);
        return bymonthday.some(x => x === d.getUTCDate() || lastDay + x + 1 === d.getUTCDate());
    };
    // The days of one month from BYDAY and BYMONTHDAY, or DTSTART's day.
    const monthDays = (y, mo) => {
        const lastDay = lastDayOf(y, mo);
        if (byday.length) {
            const days = weekdaysIn(byday, Date.UTC(y, mo - 1, 1), Date.UTC(y, mo - 1, lastDay));
            return bymonthday.length ? days.filter(onMonthDay) : days;
        }
        if (bymonthday.length)
            return bymonthday.map(d => (d < 0 ? lastDay + d + 1 : d)).filter(d => d >= 1 && d <= lastDay).map(d => Date.UTC(y, mo - 1, d));
        // A day the month does not have, such as 29 February, is skipped.
        return f.d <= lastDay ? [Date.UTC(y, mo - 1, f.d)] : [];
    };
    // The days of one step, as UTC midnights.
    const stepDays = step => {
        if (freq === 'DAILY') {
            const t = startDay + step * interval * DAY_MS;
            const keep = (!bymonth.length || bymonth.includes(monthOf(t)))
                && (!bymonthday.length || onMonthDay(t))
                && (!byday.length || byday.some(b => b.day === new Date(t).getUTCDay()));
            return keep ? [t] : [];
        }
        if (freq === 'WEEKLY') {
            const week = weekStart + step * interval * 7 * DAY_MS;
            const weekdays = byday.length ? byday.map(b => b.day) : [startWeekday];
            return weekdays.map(day => week + ((day - wkst + 7) % 7) * DAY_MS).filter(t => !bymonth.length || bymonth.includes(monthOf(t)));
        }
        if (freq === 'MONTHLY') {
            const total = (f.mo - 1) + step * interval;
            const mo = (total % 12) + 1;
            return !bymonth.length || bymonth.includes(mo) ? monthDays(f.y + Math.floor(total / 12), mo) : [];
        }
        const y = f.y + step * interval;
        // Weekdays without a month count within the whole year.
        if (byday.length && !bymonth.length) {
            const days = weekdaysIn(byday, Date.UTC(y, 0, 1), Date.UTC(y, 11, 31));
            return bymonthday.length ? days.filter(onMonthDay) : days;
        }
        const months = bymonth.length ? bymonth : (bymonthday.length ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [f.mo]);
        return months.flatMap(mo => monthDays(y, mo));
    };

    // Without COUNT, steps long before the window can be skipped. COUNT needs
    // every occurrence from the start counted.
    let first = 0;
    if (!rule.COUNT && Number.isFinite(from)) {
        const fromDate = new Date(from);
        if (freq === 'DAILY')
            first = Math.floor((from - startDay) / (interval * DAY_MS)) - 2;
        else if (freq === 'WEEKLY')
            first = Math.floor((from - weekStart) / (interval * 7 * DAY_MS)) - 2;
        else if (freq === 'MONTHLY')
            first = Math.floor((fromDate.getUTCFullYear() * 12 + fromDate.getUTCMonth() - (f.y * 12 + f.mo - 1)) / interval) - 2;
        else
            first = Math.floor((fromDate.getUTCFullYear() - f.y) / interval) - 2;
        first = Math.max(0, first);
    }
    const limit = rule.COUNT ? MAX_COUNT_STEPS : MAX_STEPS;
    for (let step = first; step < first + limit; step++) {
        if (--budget.left < 0)
            return;
        let days = [...new Set(stepDays(step))].sort((a, b) => a - b);
        if (bysetpos.length)
            days = [...new Set(bysetpos.map(p => days[p > 0 ? p - 1 : days.length + p]).filter(t => t !== undefined))].sort((a, b) => a - b);
        for (const day of days) {
            // DTSTART came first, and days before it are not occurrences.
            if (day + timeOfDay <= startGuess)
                continue;
            budget.left--;
            yield fieldsFromUtcGuess(day + timeOfDay, f.date);
        }
    }
}

// Lists events that overlap [from, to), as {uid, title, start, end, allDay,
// location, description, url, cancelled} with times in milliseconds. Throws
// for a feed too large to read.
export function eventsBetween(text, from, to) {
    text = String(text ?? '');
    if (text.length > MAX_ICS_LENGTH)
        throw new Error(`calendar is larger than ${MAX_ICS_LENGTH / 1e6} MB`);
    const root = parseComponents(text);
    const calendar = root.children.find(c => c.type === 'VCALENDAR') ?? root;
    const described = new Map();
    for (const tz of calendar.children.filter(c => c.type === 'VTIMEZONE')) {
        const id = prop(tz, 'TZID')?.value;
        const resolver = id ? vtimezoneResolver(tz) : null;
        if (resolver)
            described.set(id, resolver);
    }
    const cache = new Map();
    const zones = id => {
        if (described.has(id))
            return described.get(id);
        if (!cache.has(id))
            cache.set(id, intlResolver(WINDOWS_ZONES[id] ?? id));
        return cache.get(id);
    };

    const vevents = calendar.children.filter(c => c.type === 'VEVENT');
    // Moved or changed instances of repeating events replace the original.
    const overrides = new Map();
    for (const c of vevents) {
        const rid = timeValue(prop(c, 'RECURRENCE-ID'), zones);
        if (rid)
            overrides.set(`${unescapeText(prop(c, 'UID')?.value ?? '')}|${rid.utc}`, c);
    }

    const out = [];
    const add = (basics, startUtc) => {
        let end = startUtc + basics.duration;
        if (basics.allDay) {
            const s = new Date(startUtc);
            end = new Date(s.getFullYear(), s.getMonth(), s.getDate() + basics.days).getTime();
        }
        const overlaps = end === startUtc ? startUtc >= from : end > from;
        if (overlaps && startUtc < to && out.length < MAX_EVENTS) {
            const {start: _s, duration: _d, days: _n, ...rest} = basics;
            out.push({...rest, start: startUtc, end});
        }
    };
    const budget = {left: MAX_OCCURRENCES};
    for (const c of vevents) {
        if (out.length >= MAX_EVENTS)
            break;
        const basics = eventBasics(c, zones);
        if (!basics)
            continue;
        if (prop(c, 'RECURRENCE-ID')) {
            add(basics, basics.start.utc);
            continue;
        }
        const ruleProp = prop(c, 'RRULE');
        if (!ruleProp) {
            add(basics, basics.start.utc);
            continue;
        }
        const rule = parseRule(ruleProp.value);
        const until = rule.UNTIL ? parseFields(rule.UNTIL) : null;
        const untilUtc = until ? (until.date ? new Date(until.y, until.mo - 1, until.d + 1).getTime() - 1 : toUtc(until, basics.start.resolver)) : Infinity;
        const count = rule.COUNT ? +rule.COUNT : Infinity;
        const excluded = new Set();
        for (const ex of props(c, 'EXDATE')) {
            for (const value of ex.value.split(',')) {
                const v = timeValue({...ex, value}, zones);
                if (v)
                    excluded.add(v.utc);
            }
        }
        let n = 0;
        const lookback = basics.allDay ? basics.days * DAY_MS : basics.duration;
        for (const fields of occurrences(basics.start, rule, from - Math.max(0, lookback), budget)) {
            // All day occurrences start at local midnight, like a single all day event.
            const startUtc = fields.date ? new Date(fields.y, fields.mo - 1, fields.d).getTime()
                : basics.start.fields.utc ? fieldsToUtcGuess(fields) : toUtc(fields, basics.start.resolver);
            if (startUtc > untilUtc || n >= count || startUtc >= to)
                break;
            n++;
            if (excluded.has(startUtc) || overrides.has(`${basics.uid}|${startUtc}`))
                continue;
            add(basics, startUtc);
        }
    }
    return out.sort((a, b) => a.start - b.start);
}
