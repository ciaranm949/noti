// Calendars kept in local .ics files and folders, next to links.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';

import {readIcsPath} from '../lib/icsfiles.js';
import {atMidday, dispose, makeModel, tmpDir} from './model-fakes.js';

function ics(title, start) {
    const stamp = d => new Date(d).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${title}@x`, `DTSTAMP:${stamp(Date.now())}`,
        `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + 1800000)}`, `SUMMARY:${title}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
}

const inMinutes = m => Date.now() + m * 60000;

test('a file reads as one calendar and a folder as each .ics file in it, and nothing else', async () => {
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'b.ics'), ics('B', inMinutes(10)));
    fs.writeFileSync(path.join(dir, 'a.ics'), ics('A', inMinutes(20)));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'not a calendar');
    fs.writeFileSync(path.join(dir, '.hidden.ics'), ics('H', inMinutes(5)));
    fs.mkdirSync(path.join(dir, 'sub.ics'));
    assert.equal((await readIcsPath(dir)).length, 2);
    assert.equal((await readIcsPath(path.join(dir, 'a.ics'))).length, 1);
    assert.equal((await readIcsPath(pathToFileURL(path.join(dir, 'a.ics')).href)).length, 1);
    await assert.rejects(() => readIcsPath(path.join(dir, 'gone.ics')), /not found/);
    await assert.rejects(() => readIcsPath('calendar.ics'), /not a file or folder/);
});

test('local calendars join the links in the Meetings row, are read again when the file changes, and a bad one does not stop the others', async t => {
    atMidday(t);
    const dir = tmpDir();
    const file = path.join(dir, 'work.ics');
    fs.writeFileSync(file, ics('Standup', inMinutes(10)));
    const ctx = makeModel({});
    const {model} = ctx;
    try {
        model.config.calendar = {outlook: false, ics: [file, path.join(dir, 'missing'), '/nowhere/at/all.ics']};
        await model.pollCalendars();
        assert.deepEqual(model.upcoming().map(m => m.title), ['Standup']);
        // The missing ones are reported, but the file still shows.
        assert.match(model.errors.calendar, /not found/);
        assert.equal(model.integrationStatus('calendar')[0], 'calendar failed');
        // The file is saved with a new meeting: the next local read sees it.
        fs.writeFileSync(file, ics('Standup', inMinutes(10)).replace('END:VCALENDAR', '') + ics('Review', inMinutes(30)).replace('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n', ''));
        await model.pollLocalCalendars();
        assert.deepEqual(model.upcoming().map(m => m.title), ['Standup', 'Review']);
        // Taking an entry out of the list drops its meetings.
        model.config.calendar = {outlook: false, ics: []};
        await model.pollCalendars();
        assert.deepEqual(model.upcoming(), []);
        assert.equal(model.errors.calendar, null);
        assert.equal(model.integrationStatus('calendar')[0], 'off');
    } finally {
        dispose(model);
    }
});

test('the status counts files and links, and local reads leave a failed link reported', async t => {
    atMidday(t);
    const dir = tmpDir();
    fs.writeFileSync(path.join(dir, 'a.ics'), ics('A', inMinutes(10)));
    const ctx = makeModel({});
    const {model} = ctx;
    try {
        model.config.calendar = {outlook: true, ics: ['https://127.0.0.1:1/never.ics', dir]};
        assert.equal(model.integrationStatus('calendar')[0], 'Outlook + 1 link + 1 file');
        await model.pollCalendars();
        assert.ok(model.errors.calendar, 'the link failed');
        assert.deepEqual(model.upcoming().map(m => m.title), ['A']);
        await model.pollLocalCalendars();
        assert.ok(model.errors.calendar, 'still reported after a local read');
    } finally {
        dispose(model);
    }
});
