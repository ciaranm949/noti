import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {test} from 'node:test';

import {eventsBetween} from '../ics.js';
import {joinLink, meetingWhen, upcomingMeetings} from '../meetings.js';

const OUTLOOK = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:GMT Standard Time
BEGIN:STANDARD
DTSTART:16010101T020000
TZOFFSETFROM:+0100
TZOFFSETTO:+0000
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=10
END:STANDARD
BEGIN:DAYLIGHT
DTSTART:16010101T010000
TZOFFSETFROM:+0000
TZOFFSETTO:+0100
RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=-1SU;BYMONTH=3
END:DAYLIGHT
END:VTIMEZONE
BEGIN:VEVENT
UID:standup
SUMMARY:Standup
DTSTART;TZID=GMT Standard Time:20260105T093000
DTEND;TZID=GMT Standard Time:20260105T094500
RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR
EXDATE;TZID=GMT Standard Time:20261203T093000
LOCATION:Microsoft Teams Meeting
DESCRIPTION:Join: https://teams.microsoft.com/l/meetup-join/19%3ameeting_abc%40thread.v2/0?context=x
END:VEVENT
BEGIN:VEVENT
UID:standup
RECURRENCE-ID;TZID=GMT Standard Time:20261204T093000
SUMMARY:Standup (moved)
DTSTART;TZID=GMT Standard Time:20261204T110000
DTEND;TZID=GMT Standard Time:20261204T111500
END:VEVENT
BEGIN:VEVENT
UID:summer
SUMMARY:Summer check
DTSTART;TZID=GMT Standard Time:20260701T140000
DTEND;TZID=GMT Standard Time:20260701T143000
END:VEVENT
BEGIN:VEVENT
UID:monthly
SUMMARY:Review
DTSTART:20260109T150000Z
DURATION:PT1H
RRULE:FREQ=MONTHLY;BYDAY=2FR;COUNT=24
END:VEVENT
BEGIN:VEVENT
UID:gone
SUMMARY:Canceled: Old sync
DTSTART:20261204T160000Z
DTEND:20261204T163000Z
END:VEVENT
BEGIN:VEVENT
UID:allday
SUMMARY:Holiday
DTSTART;VALUE=DATE:20261204
DTEND;VALUE=DATE:20261205
END:VEVENT
END:VCALENDAR`;

const iso = t => new Date(t).toISOString();

test('weekly meetings repeat, skip excluded days and use moved instances', () => {
    const events = eventsBetween(OUTLOOK, Date.parse('2026-12-02T00:00:00Z'), Date.parse('2026-12-05T00:00:00Z'));
    const standups = events.filter(e => e.uid === 'standup').map(e => [e.title, iso(e.start), iso(e.end)]);
    assert.deepEqual(standups, [
        ['Standup', '2026-12-02T09:30:00.000Z', '2026-12-02T09:45:00.000Z'],
        ['Standup (moved)', '2026-12-04T11:00:00.000Z', '2026-12-04T11:15:00.000Z'],
    ]);
});

test('summer times use the daylight offset from the VTIMEZONE', () => {
    const events = eventsBetween(OUTLOOK, Date.parse('2026-07-01T00:00:00Z'), Date.parse('2026-07-02T00:00:00Z'));
    const summer = events.find(e => e.uid === 'summer');
    assert.equal(iso(summer.start), '2026-07-01T13:00:00.000Z');
    const standup = events.find(e => e.uid === 'standup');
    assert.equal(iso(standup.start), '2026-07-01T08:30:00.000Z');
});

test('monthly by weekday, durations, cancelled and all day events', () => {
    const events = eventsBetween(OUTLOOK, Date.parse('2026-12-01T00:00:00Z'), Date.parse('2026-12-31T00:00:00Z'));
    const review = events.find(e => e.uid === 'monthly');
    assert.equal(iso(review.start), '2026-12-11T15:00:00.000Z');
    assert.equal(review.end - review.start, 3600000);
    assert.ok(events.find(e => e.uid === 'gone').cancelled);
    assert.ok(events.find(e => e.uid === 'allday').allDay);
});

test('IANA zone names work without a VTIMEZONE', () => {
    const text = `BEGIN:VCALENDAR
BEGIN:VEVENT
UID:x
SUMMARY:NY call
DTSTART;TZID=America/New_York:20260715T100000
DTEND;TZID=America/New_York:20260715T110000
END:VEVENT
END:VCALENDAR`;
    const [e] = eventsBetween(text, Date.parse('2026-07-15T00:00:00Z'), Date.parse('2026-07-16T00:00:00Z'));
    assert.equal(iso(e.start), '2026-07-15T14:00:00.000Z');
});

test('upcoming meetings, join links and the badge', () => {
    const now = Date.parse('2026-12-02T09:20:00Z');
    const events = eventsBetween(OUTLOOK, now - 86400000, now + 86400000);
    const list = upcomingMeetings(events, now, Date.parse('2026-12-03T00:00:00Z'));
    assert.equal(list.length, 1);
    assert.equal(list[0].title, 'Standup');
    assert.match(list[0].join, /^https:\/\/teams\.microsoft\.com\/l\/meetup-join\//);
    assert.equal(meetingWhen(list[0], now, () => 'x'), '10m');
    assert.equal(meetingWhen(list[0], now + 15 * 60000, () => 'x'), 'now');
    assert.equal(meetingWhen(list[0], now - 3600000, () => '09:30'), '09:30');
    assert.equal(joinLink({location: 'https://meet.google.com/abc-defg-hij.'}), 'https://meet.google.com/abc-defg-hij');
});

const feed = (...lines) => ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:t', 'SUMMARY:T', ...lines, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const day = text => new Date(text).getTime();

test('long recurring events are included when they start before the window', () => {
    const text = feed('DTSTART:20260101T090000Z', 'DURATION:P7D', 'RRULE:FREQ=DAILY');
    const events = eventsBetween(text, day('2026-12-10'), day('2026-12-11'));
    assert.equal(events.length, 8);
    assert.equal(iso(events[0].start), '2026-12-03T09:00:00.000Z');
});

test('instant events on the lower boundary appear and duplicate meetings retain their join link', () => {
    const now = day('2026-12-10T09:00:00Z');
    const until = day('2026-12-11');
    const text = feed('DTSTART:20261210T090000Z');
    const [event] = eventsBetween(text, now, until);
    assert.equal(event.start, now);
    assert.equal(event.end, now);
    assert.deepEqual(eventsBetween(text, now + 1, until), []);
    const joinUrl = 'https://meet.google.com/abc-defg-hij';
    const meetings = upcomingMeetings([event, {...event, joinUrl}], now, until);
    assert.equal(meetings.length, 1);
    assert.equal(meetings[0].join, joinUrl);
});
// Local calendar date of a start time, for all day events, which start at local midnight.
const localDate = t => `${new Date(t).getFullYear()}-${String(new Date(t).getMonth() + 1).padStart(2, '0')}-${String(new Date(t).getDate()).padStart(2, '0')}`;

test('repeating events starting in UTC stay at the same UTC time', () => {
    const events = eventsBetween(feed('DTSTART:20261201T090000Z', 'DTEND:20261201T093000Z', 'RRULE:FREQ=DAILY;COUNT=3'), day('2026-11-30'), day('2026-12-10'));
    assert.deepEqual(events.map(e => new Date(e.start).toISOString()), ['2026-12-01T09:00:00.000Z', '2026-12-02T09:00:00.000Z', '2026-12-03T09:00:00.000Z']);
});

test('old repeating events still appear, and unknown frequencies show once', () => {
    const old = eventsBetween(feed('DTSTART:20100104T090000Z', 'DTEND:20100104T093000Z', 'RRULE:FREQ=DAILY'), day('2026-12-05'), day('2026-12-06'));
    assert.equal(old.length, 1);
    const hourly = eventsBetween(feed('DTSTART:20261201T090000Z', 'DTEND:20261201T093000Z', 'RRULE:FREQ=HOURLY;COUNT=5'), day('2026-12-01'), day('2026-12-02'));
    assert.equal(hourly.length, 1);
});

test('yearly rules skip days a month lacks and respect BYMONTHDAY', () => {
    const leap = eventsBetween(feed('DTSTART;VALUE=DATE:20240229', 'RRULE:FREQ=YEARLY;COUNT=3'), day('2024-01-01'), day('2040-01-01'));
    assert.deepEqual(leap.map(e => new Date(e.start).getFullYear()), [2024, 2028, 2032]);
    const monthday = eventsBetween(feed('DTSTART;VALUE=DATE:20261215', 'RRULE:FREQ=YEARLY;BYMONTH=1;BYMONTHDAY=5;COUNT=2'), day('2026-01-01'), day('2030-01-01'));
    // DTSTART is the first of COUNT even where the rule would not pick it.
    assert.deepEqual(monthday.map(e => localDate(e.start)), ['2026-12-15', '2027-01-05']);
});

test('monthly weekdays without a number expand, and BYSETPOS picks one', () => {
    const last = eventsBetween(feed('DTSTART;VALUE=DATE:20261231', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=3'), day('2026-11-01'), day('2027-04-01'));
    assert.deepEqual(last.map(e => localDate(e.start)), ['2026-12-31', '2027-01-29', '2027-02-26']);
});

test('join links need a real zoom or webex domain', async () => {
    const {joinLink} = await import('../meetings.js');
    assert.equal(joinLink({description: 'https://evilzoom.us/j/1'}), '');
    assert.match(joinLink({description: 'https://us02web.zoom.us/j/123'}), /zoom\.us/);
});

test('repeating all day events use local midnight, so EXDATE, UNTIL and moved days match west of UTC', () => {
    const script = `
        import {eventsBetween} from ${JSON.stringify(new URL('../ics.js', import.meta.url).href)};
        const lines = [
            'BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:A', 'DTSTART;VALUE=DATE:20261201', 'DTEND;VALUE=DATE:20261202',
            'RRULE:FREQ=DAILY;UNTIL=20261205', 'EXDATE;VALUE=DATE:20261203', 'END:VEVENT',
            'BEGIN:VEVENT', 'UID:a', 'SUMMARY:Moved', 'RECURRENCE-ID;VALUE=DATE:20261204', 'DTSTART;VALUE=DATE:20261204', 'DTEND;VALUE=DATE:20261205', 'END:VEVENT',
            'END:VCALENDAR'];
        const events = eventsBetween(lines.join('\\r\\n'), new Date(2026, 10, 25).getTime(), new Date(2026, 11, 20).getTime());
        console.log(events.map(e => e.title + '@' + new Date(e.start).getDate() + '@' + new Date(e.start).getHours()).join(','));`;
    for (const zone of ['America/Los_Angeles', 'Pacific/Auckland', 'UTC']) {
        const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {env: {...process.env, TZ: zone}}).toString().trim();
        assert.equal(out, 'A@1@0,A@2@0,Moved@4@0,A@5@0', zone);
    }
});

// A feed with one VTIMEZONE and one event at a local time in it.
const zoned = (zone, parts, local) => ['BEGIN:VCALENDAR', 'BEGIN:VTIMEZONE', `TZID:${zone}`, ...parts,
    'END:VTIMEZONE', 'BEGIN:VEVENT', 'UID:z', 'SUMMARY:Z', `DTSTART;TZID=${zone}:${local}`, 'DURATION:PT1H',
    'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
const zonePart = (type, start, from, to, rule) => [`BEGIN:${type}`, `DTSTART:${start}`, `TZOFFSETFROM:${from}`,
    `TZOFFSETTO:${to}`, ...(rule ? [`RRULE:${rule}`] : []), `END:${type}`];
const startIn = (text, local) => {
    const t = Date.UTC(+local.slice(0, 4), +local.slice(4, 6) - 1, +local.slice(6, 8));
    return iso(eventsBetween(text, t - 86400000, t + 2 * 86400000)[0].start);
};

// America/New_York as Thunderbird and Apple Calendar write it: the rules
// before 2007 end with an UNTIL, and the current ones start in 2007.
const NEW_YORK = [
    ...zonePart('DAYLIGHT', '19870405T020000', '-0500', '-0400', 'FREQ=YEARLY;BYMONTH=4;BYDAY=1SU;UNTIL=20060402T070000Z'),
    ...zonePart('STANDARD', '19671029T020000', '-0400', '-0500', 'FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU;UNTIL=20061029T060000Z'),
    ...zonePart('DAYLIGHT', '20070311T020000', '-0500', '-0400', 'FREQ=YEARLY;BYMONTH=3;BYDAY=2SU'),
    ...zonePart('STANDARD', '20071104T020000', '-0400', '-0500', 'FREQ=YEARLY;BYMONTH=11;BYDAY=1SU'),
];

test('VTIMEZONE rules that ended with UNTIL no longer apply', () => {
    const at = local => startIn(zoned('America/New_York', NEW_YORK, local), local);
    // The old rule would end daylight saving on 25 Oct 2026; the current one ends it on 1 Nov.
    assert.equal(at('20261030T100000'), '2026-10-30T14:00:00.000Z');
    assert.equal(at('20261102T100000'), '2026-11-02T15:00:00.000Z');
    assert.equal(at('20260305T100000'), '2026-03-05T15:00:00.000Z');
    assert.equal(at('20260310T100000'), '2026-03-10T14:00:00.000Z');
    assert.equal(at('20260715T100000'), '2026-07-15T14:00:00.000Z');
    // Before 2007 the old rules still apply.
    assert.equal(at('20051101T100000'), '2005-11-01T15:00:00.000Z');
    assert.equal(at('20050320T100000'), '2005-03-20T15:00:00.000Z');
    assert.equal(at('20050410T100000'), '2005-04-10T14:00:00.000Z');
});

test('VTIMEZONE parts start at their DTSTART year, so zones that dropped daylight saving stay on standard time', () => {
    const retired = [
        ...zonePart('DAYLIGHT', '19960407T020000', '-0600', '-0500', 'FREQ=YEARLY;BYMONTH=4;BYDAY=1SU;UNTIL=20220403T080000Z'),
        ...zonePart('STANDARD', '19961027T020000', '-0500', '-0600', 'FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU;UNTIL=20221030T070000Z'),
    ];
    // Written with only the retired rules, and with a last standard part too.
    for (const parts of [retired, [...retired, ...zonePart('STANDARD', '20221030T020000', '-0500', '-0600')]]) {
        const at = local => startIn(zoned('America/Mexico_City', parts, local), local);
        assert.equal(at('20260701T100000'), '2026-07-01T16:00:00.000Z');
        assert.equal(at('20261201T100000'), '2026-12-01T16:00:00.000Z');
        assert.equal(at('20210701T100000'), '2021-07-01T15:00:00.000Z');
        assert.equal(at('20211201T100000'), '2021-12-01T16:00:00.000Z');
    }
    // A zone whose daylight saving starts only in 2030 has none before then.
    const later = [
        ...zonePart('STANDARD', '19700101T000000', '+0100', '+0100'),
        ...zonePart('DAYLIGHT', '20300331T020000', '+0100', '+0200', 'FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU'),
        ...zonePart('STANDARD', '20301027T030000', '+0200', '+0100', 'FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU'),
    ];
    const at = local => startIn(zoned('Test/Later', later, local), local);
    assert.equal(at('20260701T100000'), '2026-07-01T09:00:00.000Z');
    assert.equal(at('20310701T100000'), '2031-07-01T08:00:00.000Z');
});

// Start dates of a rule, from Monday 7 Dec 2026 at 09:00 UTC unless given.
const starts = (rule, until = '2029-01-01', dtstart = '20261207T090000Z') =>
    eventsBetween(feed(`DTSTART:${dtstart}`, 'DURATION:PT30M', `RRULE:${rule}`), day('2026-12-01'), day(until))
        .map(e => iso(e.start).slice(0, 10));

test('BYDAY and BYMONTHDAY limit a daily rule', () => {
    assert.deepEqual(starts('FREQ=DAILY;BYDAY=MO,TU,WE,TH,FR', '2026-12-19'),
        ['2026-12-07', '2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18']);
    assert.deepEqual(starts('FREQ=DAILY;BYMONTHDAY=1,-1', '2027-03-01'), ['2026-12-07', '2026-12-31', '2027-01-01', '2027-01-31', '2027-02-01', '2027-02-28']);
});

test('BYMONTH limits monthly, yearly and weekly rules, and takes a list', () => {
    assert.deepEqual(starts('FREQ=MONTHLY;BYMONTH=6'), ['2026-12-07', '2027-06-07', '2028-06-07']);
    assert.deepEqual(starts('FREQ=YEARLY;BYMONTH=1,7'), ['2026-12-07', '2027-01-07', '2027-07-07', '2028-01-07', '2028-07-07']);
    assert.deepEqual(starts('FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU'), ['2026-12-07', '2027-03-28', '2028-03-26']);
    assert.deepEqual(starts('FREQ=MONTHLY;BYMONTH=2,8;BYDAY=1MO'), ['2026-12-07', '2027-02-01', '2027-08-02', '2028-02-07', '2028-08-07']);
    assert.deepEqual(starts('FREQ=WEEKLY;BYMONTH=1;BYDAY=MO', '2027-02-01'), ['2026-12-07', '2027-01-04', '2027-01-11', '2027-01-18', '2027-01-25']);
});

test('WKST sets where the weeks of an every other week rule start', () => {
    // From Sunday 6 Dec 2026. With weeks from Sunday, 6 and 7 Dec share a week.
    assert.deepEqual(starts('FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO;WKST=SU', '2026-12-31', '20261206T090000Z'),
        ['2026-12-06', '2026-12-07', '2026-12-20', '2026-12-21']);
    // With weeks from Monday, the default, they do not.
    assert.deepEqual(starts('FREQ=WEEKLY;INTERVAL=2;BYDAY=SU,MO', '2026-12-31', '20261206T090000Z'),
        ['2026-12-06', '2026-12-14', '2026-12-20', '2026-12-28']);
});

test('COUNT counts DTSTART even when the rule would not pick it', () => {
    assert.deepEqual(starts('FREQ=WEEKLY;BYDAY=TU;COUNT=3'), ['2026-12-07', '2026-12-08', '2026-12-15']);
    assert.deepEqual(starts('FREQ=WEEKLY;BYDAY=MO;COUNT=3'), ['2026-12-07', '2026-12-14', '2026-12-21']);
    // An excluded DTSTART still counts.
    const excluded = eventsBetween(feed('DTSTART:20261207T090000Z', 'RRULE:FREQ=DAILY;COUNT=3', 'EXDATE:20261207T090000Z'), day('2026-12-01'), day('2027-01-01'));
    assert.deepEqual(excluded.map(e => iso(e.start).slice(0, 10)), ['2026-12-08', '2026-12-09']);
});

test('repeating all day events end at local midnight in weeks where the clocks change', () => {
    const script = `
        import {eventsBetween} from ${JSON.stringify(new URL('../ics.js', import.meta.url).href)};
        const lines = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:a', 'SUMMARY:A', 'DTSTART;VALUE=DATE:20260227',
            'DTEND;VALUE=DATE:20260302', 'RRULE:FREQ=WEEKLY;COUNT=3', 'END:VEVENT',
            'BEGIN:VEVENT', 'UID:b', 'SUMMARY:B', 'DTSTART;VALUE=DATE:20261009', 'DURATION:P3D', 'RRULE:FREQ=WEEKLY;COUNT=3', 'END:VEVENT',
            'END:VCALENDAR'];
        const at = t => (new Date(t).getMonth() + 1) + '/' + new Date(t).getDate() + '@' + new Date(t).getHours();
        const events = eventsBetween(lines.join('\\r\\n'), new Date(2026, 0, 1).getTime(), new Date(2026, 11, 1).getTime());
        console.log(events.map(e => at(e.start) + '-' + at(e.end)).join(','));`;
    // New York changes its clocks on 8 Mar and 1 Nov, London on 29 Mar and 25 Oct.
    for (const zone of ['America/New_York', 'Europe/London', 'UTC']) {
        const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {env: {...process.env, TZ: zone}}).toString().trim();
        assert.equal(out, '2/27@0-3/2@0,3/6@0-3/9@0,3/13@0-3/16@0,10/9@0-10/12@0,10/16@0-10/19@0,10/23@0-10/26@0', zone);
    }
});

test('large feeds are capped', () => {
    assert.throws(() => eventsBetween('x'.repeat(10e6 + 1), 0, 1), /larger than/);
    const single = i => ['BEGIN:VEVENT', `UID:s${i}`, 'SUMMARY:S', 'DTSTART:20261207T090000Z', 'DURATION:PT1H', 'END:VEVENT'];
    const many = ['BEGIN:VCALENDAR', ...Array.from({length: 2500}, (_v, i) => single(i)).flat(), 'END:VCALENDAR'].join('\r\n');
    assert.equal(eventsBetween(many, day('2026-12-07'), day('2026-12-08')).length, 2000);
    // Each of these steps through most of a year before the window, and the
    // steps of every event together run out before the last of them.
    const daily = i => ['BEGIN:VEVENT', `UID:d${i}`, 'SUMMARY:D', 'DTSTART:20260101T090000Z', 'DURATION:PT1H', 'RRULE:FREQ=DAILY;COUNT=100000', 'END:VEVENT'];
    const repeating = ['BEGIN:VCALENDAR', ...Array.from({length: 1000}, (_v, i) => daily(i)).flat(), 'END:VCALENDAR'].join('\r\n');
    const found = eventsBetween(repeating, day('2026-12-07'), day('2026-12-08')).length;
    assert.ok(found > 100 && found < 1000, String(found));
});
