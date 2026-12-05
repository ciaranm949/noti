// Finds a Codex session's rollout file and reads its session_meta line, so
// the ChatGPT desktop app's sessions can be told from the Codex CLI's. See
// parseSessionMeta in core/sessions.js.
import fs from 'node:fs';
import path from 'node:path';

import {parseSessionMeta} from '../shared/core/sessions.js';

// The first line of a rollout file holds Codex's long instructions; a line
// longer than this is read as far as it goes.
const MAX_FIRST_LINE = 256 * 1024;
const SEARCH_DAYS = 7;

function firstLine(file) {
    const fd = fs.openSync(file, 'r');
    try {
        const chunks = [];
        let size = 0;
        const buffer = Buffer.alloc(16 * 1024);
        while (size < MAX_FIRST_LINE) {
            const n = fs.readSync(fd, buffer, 0, buffer.length, size);
            if (n === 0)
                break;
            chunks.push(Buffer.from(buffer.subarray(0, n)));
            size += n;
            if (buffer.subarray(0, n).includes(10))
                break;
        }
        return Buffer.concat(chunks).toString('utf8');
    } finally {
        fs.closeSync(fd);
    }
}

function pad(n) {
    return String(n).padStart(2, '0');
}

// The rollout file for a session id in the last days, or null. Codex files
// them under sessions/YYYY/MM/DD in local time.
export function findRollout(codexDir, id, now = Date.now()) {
    if (!/^[\w-]{8,100}$/.test(id))
        return null;
    for (let back = 0; back < SEARCH_DAYS; back++) {
        const day = new Date(now - back * 86400000);
        const dir = path.join(codexDir, 'sessions', String(day.getFullYear()), pad(day.getMonth() + 1), pad(day.getDate()));
        try {
            const name = fs.readdirSync(dir).find(f => f.startsWith('rollout-') && f.endsWith(`-${id}.jsonl`));
            if (name)
                return path.join(dir, name);
        } catch (_e) {
            // No sessions that day.
        }
    }
    return null;
}

// The session_meta of the session a Codex hook reports, or null when its
// file cannot be found or read yet. The payload's transcript_path is used
// when it names a rollout file inside the Codex folder; otherwise the file
// is searched for by session id.
export function readCodexMeta(payload, home, now = Date.now()) {
    const codexDir = path.join(home, '.codex');
    let file = null;
    const given = payload?.transcript_path;
    if (typeof given === 'string' && given) {
        const resolved = path.resolve(given);
        if (resolved.startsWith(`${codexDir}${path.sep}`) && /^rollout-.+\.jsonl$/.test(path.basename(resolved)))
            file = resolved;
    }
    file ??= findRollout(codexDir, String(payload?.session_id ?? payload?.sessionId ?? ''), now);
    if (!file)
        return null;
    try {
        return parseSessionMeta(firstLine(file));
    } catch (_e) {
        return null;
    }
}
