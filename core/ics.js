// Reads iCalendar (ICS) feeds, such as a published Outlook or Google
// calendar, and lists the events in a time window. Handles repeating
// events (RRULE, EXDATE, moved instances) and the time zones Outlook writes.

const DAY_MS = 24 * 3600 * 1000;
const WEEKDAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const MAX_STEPS = 5000;
const MAX_COUNT_STEPS = 50000;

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

// Offsets from a VTIMEZONE: each STANDARD or DAYLIGHT part starts on a
// yearly rule, such as the last Sunday of March.
function vtimezoneResolver(component) {
    const parts = component.children.filter(c => c.type === 'STANDARD' || c.type === 'DAYLIGHT').map(c => ({
        start: parseFields(prop(c, 'DTSTART')?.value ?? ''),
        from: parseOffset(prop(c, 'TZOFFSETFROM')?.value),
        to: parseOffset(prop(c, 'TZOFFSETTO')?.value),
        rule: prop(c, 'RRULE') ? parseRule(prop(c, 'RRULE').value) : null,
    })).filter(p => p.start);
    if (parts.length === 0)
        return null;
    // Transitions in UTC for one year.
    const transitions = year => parts.map(p => {
        let {mo, d} = p.start;
        if (p.rule?.BYMONTH)
            mo = +p.rule.BYMONTH;
        const byday = p.rule?.BYDAY?.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
        if (byday)
            d = nthWeekday(year, mo, WEEKDAYS.indexOf(byday[2]), byday[1] ? +byday[1] : 1);
        if (!p.rule && year !== p.start.y)
            return null;
        const local = Date.UTC(year, mo - 1, d, p.start.h, p.start.mi, p.start.s);
        return {at: local - p.from, offset: p.to};
    }).filter(Boolean);
    return t => {
        const year = new Date(t).getUTCFullYear();
        let best = null;
        for (const y of [year - 1, year, year + 1]) {
            for (const tr of transitions(y)) {
                if (tr.at <= t && (!best || tr.at > best.at))
                    best = tr;
            }
        }
        return best ? best.offset : parts[0].to;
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
    };
}

// Start times, as local fields, of a repeating event, in order.
function* occurrences(start, rule, from) {
    const freq = rule.FREQ;
    const interval = Math.max(1, +rule.INTERVAL || 1);
    const f = start.fields;
    const startGuess = fieldsToUtcGuess(f);
    const byday = (rule.BYDAY ?? '').split(',').filter(Boolean).map(d => {
        const m = d.match(/^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/);
        return m ? {n: m[1] ? +m[1] : 0, day: WEEKDAYS.indexOf(m[2])} : null;
    }).filter(Boolean);
    const bymonthday = (rule.BYMONTHDAY ?? '').split(',').filter(Boolean).map(Number);
    const withDay = (y, mo, d) => fieldsFromUtcGuess(Date.UTC(y, mo - 1, d, f.h, f.mi, f.s), f.date);
    // Without COUNT, steps long before the window can be skipped. COUNT needs
    // every occurrence from the start counted.
    const unit = {DAILY: interval * DAY_MS, WEEKLY: interval * 7 * DAY_MS}[freq];
    let first = 0;
    if (!rule.COUNT && Number.isFinite(from)) {
        const fromDate = new Date(from);
        if (unit)
            first = Math.floor((from - startGuess) / unit) - 2;
        else if (freq === 'MONTHLY')
            first = Math.floor((fromDate.getUTCFullYear() * 12 + fromDate.getUTCMonth() - (f.y * 12 + f.mo - 1)) / interval) - 2;
        else if (freq === 'YEARLY')
            first = Math.floor((fromDate.getUTCFullYear() - f.y) / interval) - 2;
        first = Math.max(0, first);
    }
    if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) {
        // A rule this reader does not know, such as HOURLY: show the first one.
        yield f;
        return;
    }
    const limit = rule.COUNT ? MAX_COUNT_STEPS : MAX_STEPS;
    for (let step = first; step < first + limit; step++) {
        if (freq === 'DAILY') {
            yield fieldsFromUtcGuess(startGuess + step * interval * DAY_MS, f.date);
        } else if (freq === 'WEEKLY') {
            const weekday = new Date(startGuess).getUTCDay();
            const monday = startGuess - ((weekday + 6) % 7) * DAY_MS + step * interval * 7 * DAY_MS;
            const days = byday.length ? byday.map(b => b.day) : [weekday];
            for (const day of [...days].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7))) {
                const t = monday + ((day + 6) % 7) * DAY_MS;
                if (t >= startGuess)
                    yield fieldsFromUtcGuess(t, f.date);
            }
        } else if (freq === 'MONTHLY') {
            const total = (f.mo - 1) + step * interval;
            const y = f.y + Math.floor(total / 12);
            const mo = (total % 12) + 1;
            const lastDay = new Date(Date.UTC(y, mo, 0)).getUTCDate();
            let days = [];
            if (byday.length) {
                // A weekday with a number is one day of the month; without, every such weekday.
                for (const b of byday) {
                    if (b.n) {
                        days.push(nthWeekday(y, mo, b.day, b.n));
                        continue;
                    }
                    for (let d = 1; d <= lastDay; d++) {
                        if (new Date(Date.UTC(y, mo - 1, d)).getUTCDay() === b.day)
                            days.push(d);
                    }
                }
                days = [...new Set(days.filter(d => d >= 1 && d <= lastDay))].sort((a, b) => a - b);
                const positions = (rule.BYSETPOS ?? '').split(',').filter(Boolean).map(Number);
                if (positions.length)
                    days = positions.map(p => (p > 0 ? days[p - 1] : days[days.length + p])).filter(Boolean);
            } else if (bymonthday.length)
                days = bymonthday.map(d => (d < 0 ? lastDay + d + 1 : d));
            else
                days = [f.d];
            for (const d of days.filter(d => d >= 1 && d <= lastDay).sort((a, b) => a - b)) {
                const out = withDay(y, mo, d);
                if (fieldsToUtcGuess(out) >= startGuess)
                    yield out;
            }
        } else if (freq === 'YEARLY') {
            const y = f.y + step * interval;
            const mo = rule.BYMONTH ? +rule.BYMONTH : f.mo;
            const d = byday.length ? nthWeekday(y, mo, byday[0].day, byday[0].n || 1) : (bymonthday.length ? bymonthday[0] : f.d);
            // A day the month does not have, such as 29 February, skips that year.
            if (d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate())
                continue;
            const out = withDay(y, mo, d);
            if (fieldsToUtcGuess(out) >= startGuess)
                yield out;
        } else {
            return;
        }
    }
}

// Lists events that overlap [from, to), as {uid, title, start, end, allDay,
// location, description, url, cancelled} with times in milliseconds.
export function eventsBetween(text, from, to) {
    const root = parseComponents(String(text ?? ''));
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
        const end = startUtc + basics.duration;
        if (end > from && startUtc < to) {
            const {start: _s, duration: _d, ...rest} = basics;
            out.push({...rest, start: startUtc, end});
        }
    };
    for (const c of vevents) {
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
        for (const fields of occurrences(basics.start, rule, from)) {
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
