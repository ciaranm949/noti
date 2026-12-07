// Reads calendars kept in local files: one .ics file, or every .ics file in
// a folder. The paths come from Settings, Calendar.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {ICS_MAX_BYTES, icsFilesIn, localIcsPath} from '../shared/core/icssources.js';

// The texts of the calendars an entry names, or throws when it cannot be read.
export async function readIcsPath(entry, home = os.homedir()) {
    const place = localIcsPath(entry, home);
    if (!place)
        throw new Error(`not a file or folder: ${entry}`);
    let stat;
    try {
        stat = await fs.promises.stat(place);
    } catch (e) {
        throw new Error(`cannot read ${place}: ${e.code === 'ENOENT' ? 'not found' : e.message}`);
    }
    const files = stat.isDirectory()
        ? icsFilesIn(await fs.promises.readdir(place)).map(name => path.join(place, name))
        : [place];
    const texts = [];
    for (const file of files) {
        const info = await fs.promises.stat(file);
        if (!info.isFile() || info.size > ICS_MAX_BYTES)
            continue;
        texts.push(await fs.promises.readFile(file, 'utf8'));
    }
    return texts;
}
