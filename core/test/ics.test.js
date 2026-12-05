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
    assert.deepEqual(monthday.map(e => localDate(e.start)), ['2027-01-05', '2028-01-05']);
});

test('monthly weekdays without a number expand, and BYSETPOS picks one', () => {
    const last = eventsBetween(feed('DTSTART;VALUE=DATE:20261201', 'RRULE:FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-1;COUNT=2'), day('2026-11-01'), day('2027-03-01'));
    assert.deepEqual(last.map(e => localDate(e.start)), ['2026-12-31', '2027-01-29']);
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
