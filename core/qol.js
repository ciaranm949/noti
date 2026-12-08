// Layouts, do not disturb, snooze, quiet hours, alert rules and row order.
// Pure functions, shared by the GNOME widget and the desktop app. Times are
// passed in, so they are easy to test.

export const LAYOUTS = {standard: 'Standard', compact: 'Compact', strip: 'Strip', tray: 'System tray'};
export const SNOOZES = {hour: 'For an hour', tomorrow: 'Until tomorrow'};
// What a row may alert about: everything new, only urgent things (a call, a
// blocked agent, a failed build, an overdue task), or nothing.
export const ALERT_RULES = {all: 'Everything new', urgent: 'Only urgent things', off: 'Nothing'};
export const EDGES = {left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom'};
export const DOCK_PLACEMENTS = {floating: 'Floating', top: 'Top edge', bottom: 'Bottom edge'};
const CORNER_LABELS = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];
export const PLACEMENT_CORNERS = [
    ...CORNER_LABELS.map((label, corner) => ({label, corner, placement: 'floating'})),
    ...CORNER_LABELS.map((label, corner) => ({label: `${label} (docked)`, corner, placement: corner < 2 ? 'top' : 'bottom'})),
];

export function placementCornerIndex(placement, corner) {
    if (placement === 'top' || placement === 'bottom')
        return 4 + corner % 2 + (placement === 'bottom' ? 2 : 0);
    return corner;
}

export function widgetDockEdge(layout, placement) {
    return layout !== 'tray' && layout !== 'docked' && (placement === 'top' || placement === 'bottom') ? placement : null;
}

export function dockPosition(edge, corner, {x, y, width, height}, size) {
    return [
        x + (corner % 2 ? Math.max(0, width - size.width) : 0),
        y + (edge === 'bottom' ? Math.max(0, height - size.height) : 0),
    ];
}

// The old Size setting became the layout.
export function layoutFromSize(size) {
    return size === 'small' ? 'compact' : 'standard';
}

// "HH:MM" as minutes after midnight, or null when it is not a time.
export function minutesOf(text) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(String(text ?? '').trim());
    if (!m || Number(m[1]) > 23 || Number(m[2]) > 59)
        return null;
    return Number(m[1]) * 60 + Number(m[2]);
}

// True when the time of day is within start to end. A window that ends
// before it starts runs overnight, such as 22:00 to 07:00. Equal times
// mean never.
export function inWindow(date, start, end) {
    const from = minutesOf(start);
    const to = minutesOf(end);
    if (from === null || to === null || from === to)
        return false;
    const now = date.getHours() * 60 + date.getMinutes();
    return from < to ? now >= from && now < to : now >= from || now < to;
}

// Do not disturb: switched on by hand, or inside its schedule, or while a
// focus session runs when that option is on. dnd = {on, schedule, from, to, followFocus}.
export function dndActive(dnd, date, focusing = false) {
    if (!dnd)
        return false;
    return Boolean(dnd.on) || (dnd.schedule === true && inWindow(date, dnd.from, dnd.to)) || (dnd.followFocus === true && focusing);
}

// Quiet hours silence sounds and notification pop ups but still show new
// things on the widget. quiet = {on, from, to}.
export function quietActive(quiet, date) {
    return Boolean(quiet?.on) && inWindow(date, quiet.from, quiet.to);
}

// When a snooze ends, as milliseconds.
export function snoozeEnd(kind, now) {
    if (kind === 'hour')
        return now + 3600 * 1000;
    const d = new Date(now);
    // Before 8 in the morning, tomorrow morning means this morning.
    if (d.getHours() >= 8)
        d.setDate(d.getDate() + 1);
    d.setHours(8, 0, 0, 0);
    return d.getTime();
}

export function isSnoozed(snoozed, key, now) {
    return (snoozed?.[key] ?? 0) > now;
}

// The snooze list without the ones that ended.
export function pruneSnoozed(snoozed, now) {
    return Object.fromEntries(Object.entries(snoozed ?? {}).filter(([, until]) => until > now));
}

// Whether a new thing in a row may alert. urgent says the new thing is
// urgent. A row's rule defaults to everything.
export function mayAlert(rules, key, urgent) {
    const rule = rules?.[key] ?? 'all';
    return rule === 'all' || (rule === 'urgent' && urgent === true);
}

// Rows in the saved order. Rows not in the order keep their usual place
// after the ones that are.
export function orderRows(keys, order) {
    const saved = (order ?? []).filter(k => keys.includes(k));
    return [...saved, ...keys.filter(k => !saved.includes(k))];
}

// Puts a row at the top of a saved order that does not have it yet, such as
// Weather for people who saved their order before it existed. An empty
// order already shows new rows in their usual places, so it stays empty.
export function putRowFirst(order, key) {
    const saved = order ?? [];
    return saved.length === 0 || saved.includes(key) ? saved : [key, ...saved];
}

// Moves a row one place up or down in the order. shown, if given, is the
// rows on screen (a search can hide some): the row then moves past the next
// one of those, so each press visibly moves it.
export function moveRow(keys, order, key, delta, shown = null) {
    const all = orderRows(keys, order);
    const visible = shown ? all.filter(k => k === key || shown.includes(k)) : all;
    const i = visible.indexOf(key);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= visible.length)
        return all;
    const past = visible[j];
    const rest = all.filter(k => k !== key);
    const at = rest.indexOf(past) + (delta > 0 ? 1 : 0);
    rest.splice(at, 0, key);
    return rest;
}

// Whether the widget shows: not while hidden or over a fullscreen video or
// game on its screen, but a ringing call shows it when set to.
export function widgetShown({hidden, fullscreen, ringing, showForCalls}) {
    return (!hidden && !fullscreen) || Boolean(ringing && showForCalls);
}

// The most urgent look among rows: 'ringing',
// 'urgent', 'active' or 'idle'.
export function mostUrgent(rows) {
    for (const kind of ['ringing', 'urgent', 'active']) {
        if (rows.some(r => r.kind === kind))
            return kind;
    }
    return 'idle';
}

// Rows with something waiting, for quick actions: biggest urgency first.
const KIND_RANK = {ringing: 0, urgent: 1, active: 2, running: 3};
export function waitingRows(rows) {
    return rows.filter(r => r.kind in KIND_RANK && !r.closed)
        .sort((a, b) => KIND_RANK[a.kind] - KIND_RANK[b.kind]);
}

// The daily summary text, from what happened today: {key: count}.
export function digestText(names, tally) {
    const parts = Object.entries(tally).filter(([, n]) => n > 0).map(([key, n]) => `${n} ${names[key] ?? key}`);
    return parts.length === 0 ? 'Nothing new today.' : `Today: ${parts.join(', ')}.`;
}

// True the first time this runs after the digest hour on a new day. last is
// the date string of the last digest.
export function digestDue(date, hour, last) {
    const day = `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
    return date.getHours() >= hour && last !== day ? day : null;
}

// The edge glow's colour name for a row kind, used by both widgets.
export const GLOW = {ringing: 'ok', urgent: 'urgent', active: 'accent'};

// Keyboard shortcuts: the widget's own actions, then one for every row that
// opens its list, as a click on the row does. Teams and Agents keep the
// names their shortcuts always had, so keys saved before still work.
export const SHORTCUT_ACTIONS = [
    ['toggle-hidden', 'Show or hide the widget'],
    ['toggle-ghost', 'Click through'],
    ['toggle-auto-hide', 'Auto hide'],
    ['toggle-dnd', 'Do not disturb'],
    ['quick', 'Quick list: what is waiting'],
    ['next-layout', 'Next layout'],
    ['toggle-color-icons', 'Colour icons'],
    ['open-settings', 'Open Settings'],
    ['clear-jobs', 'Clear finished jobs'],
];
const ROW_SHORTCUT_NAMES = {teams: 'toggle-teams', agents: 'toggle-agents'};

export function rowShortcutName(key) {
    return ROW_SHORTCUT_NAMES[key] ?? `row-${key}`;
}

// The row a shortcut opens, or null for one of the widget's actions.
export function shortcutRow(name) {
    const named = Object.keys(ROW_SHORTCUT_NAMES).find(key => ROW_SHORTCUT_NAMES[key] === name);
    if (named)
        return named;
    return typeof name === 'string' && name.startsWith('row-') ? name.slice(4) : null;
}

// The layout after this one, for the Next layout shortcut. It steps through
// the layouts on screen; from System tray it goes back to Standard.
export function nextLayout(layout) {
    const order = ['standard', 'compact', 'strip'];
    return order[(order.indexOf(layout) + 1) % order.length];
}

// values with accelerator given to name. Any other action that had the same
// keys loses them, so one key press does one thing. '' turns name off.
export function assignShortcut(values, name, accelerator) {
    const out = {};
    for (const [other, keys] of Object.entries(values))
        out[other] = accelerator && keys === accelerator ? '' : keys;
    out[name] = accelerator;
    return out;
}
