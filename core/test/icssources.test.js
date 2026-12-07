import assert from 'node:assert/strict';
import test from 'node:test';
import {ICS_MAX_FILES, icsFilesIn, isIcsFileName, isIcsLink, localIcsPath} from '../icssources.js';

test('links are told from local places', () => {
    assert.equal(isIcsLink('https://x.example/a.ics'), true);
    assert.equal(isIcsLink(' webcal://x.example/a.ics '), true);
    assert.equal(isIcsLink('/home/me/a.ics'), false);
    assert.equal(localIcsPath('https://x.example/a.ics'), null);
});

test('local entries name a path on every system', () => {
    assert.equal(localIcsPath('/home/me/cal.ics'), '/home/me/cal.ics');
    assert.equal(localIcsPath('  /home/me/Calendars  '), '/home/me/Calendars');
    assert.equal(localIcsPath('~/Calendars', '/home/me'), '/home/me/Calendars');
    assert.equal(localIcsPath('~', '/home/me/'), '/home/me');
    assert.equal(localIcsPath('~/x', ''), null);
    assert.equal(localIcsPath('C:\\Users\\me\\cal.ics'), 'C:\\Users\\me\\cal.ics');
    assert.equal(localIcsPath('\\\\server\\share\\cal.ics'), '\\\\server\\share\\cal.ics');
    assert.equal(localIcsPath('file:///home/me/My%20Cal.ics'), '/home/me/My Cal.ics');
    assert.equal(localIcsPath('file:///C:/Users/me/cal.ics'), 'C:/Users/me/cal.ics');
    assert.equal(localIcsPath('file://server/share/cal.ics'), '//server/share/cal.ics');
});

test('things that are not places are ignored', () => {
    for (const bad of ['', '   ', 'calendar.ics', 'ftp://x/a.ics', null, undefined, 3, {}])
        assert.equal(localIcsPath(bad, '/home/me'), null, String(bad));
});

test('a folder reads its .ics files only, in name order, and not too many', () => {
    assert.equal(isIcsFileName('Work.ICS'), true);
    assert.equal(isIcsFileName('.hidden.ics'), false);
    assert.equal(isIcsFileName('notes.txt'), false);
    assert.deepEqual(icsFilesIn(['b.ics', 'a.ics', 'x.txt', '.c.ics', 'B2.ics']), ['a.ics', 'b.ics', 'B2.ics']);
    const many = Array.from({length: ICS_MAX_FILES + 20}, (_, i) => `c${String(i).padStart(3, '0')}.ics`);
    assert.equal(icsFilesIn(many).length, ICS_MAX_FILES);
});
