// Rows with a list badge only what is new. An item that needs you (failed
// or waiting) counts until its row's list has been open while it showed;
// it stays in the list after that, without a badge. A change of status
// makes it new again, so a pull request that fails after passing counts
// once more. Teams, Outlook, the agent rows and Jobs keep their own rules.

import {PROVIDERS} from './providers.js';

const LIST_ROWS = new Set(['prs', 'jenkins', 'tasks', 'mstodo', 'reminders', 'system']);

export function countsNew(key) {
    return LIST_ROWS.has(key) || Boolean(PROVIDERS[key]);
}

export function needsYou(item) {
    return item?.status === 'failed' || item?.status === 'waiting';
}

// What is remembered of a seen item: which one, and how it stood.
export function itemMark(item) {
    return `${item.id}|${item.status}`;
}

// A row's summary with attention and overdue counting only new items.
export function newOnly(summary, seen = []) {
    if (!summary || !Array.isArray(summary.items))
        return summary;
    const marks = new Set(seen);
    const fresh = summary.items.filter(i => needsYou(i) && !marks.has(itemMark(i)));
    return {...summary, attention: fresh.length, overdue: fresh.filter(i => i.status === 'failed').length};
}

// The marks to keep for a row: those of items still showing as they were
// seen, plus every item that needs you if the row's list is open now.
// Dropping the rest means an item that goes away and comes back is new.
export function seenMarks(seen = [], items = [], open = false) {
    const current = items.filter(needsYou).map(itemMark);
    const kept = seen.filter(mark => current.includes(mark));
    if (open) {
        for (const mark of current) {
            if (!kept.includes(mark))
                kept.push(mark);
        }
    }
    return kept;
}
