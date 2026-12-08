// The tour after the first run. While it runs, the widget shows sample rows,
// so it has something to explain before anything is connected.

// Row states, as the rows' own code makes them.
export const TOUR_ROWS = {
    teams: {available: true, count: 3, kind: 'urgent'},
    meeting: {available: true, count: 0, name: 'Design review', badge: '12 min', kind: 'active'},
    claude: {available: true, count: 1, kind: 'urgent', running: 1},
    jobs: {available: true, count: 0, kind: 'running', running: 1},
    prs: {available: true, count: 2, kind: 'active'},
};

// Lists for the sample rows: [text, note, status].
export const TOUR_LISTS = {
    teams: [['Chat', '2 new', 'blocked'], ['Activity', '1 mention', 'blocked'], ['Open Teams', '', 'idle']],
    meeting: [['Design review', 'in 12 min', 'blocked'], ['Sprint planning', '15:00', 'idle']],
    claude: [['website', 'waiting', 'blocked'], ['api', 'running', 'working']],
    jobs: [['npm run build', 'running', 'working']],
    prs: [['Fix the login redirect', 'review requested', 'blocked'], ['Add dark mode', 'checks failed', 'failed']],
};

// Each step: a title and text, and what the user can try. legend shows the
// theme's colours with what each means. try names the
// change that marks it done: list (a row's list opened), moved (the widget
// moved), hidden (hidden and shown again), ghost (click through on and off)
// or quick (the quick list opened). {name} is a shortcut, {tray} the menu.
export const TOUR_STEPS = [
    {
        title: 'This is your widget',
        text: 'Each row is something that can need you. These are sample rows; your own appear as you connect things. The colours of a row say how much it needs you:',
        legend: true,
    },
    {
        title: 'Open a row',
        text: 'Click the Teams row to see what is waiting. Clicking a line opens it, and clicking the row again closes the list.',
        try: 'list',
    },
    {
        title: 'Put it where you like',
        text: 'Drag the widget anywhere. Let go near a corner and it snaps into place.',
        try: 'moved',
    },
    {
        title: 'Hide it and bring it back',
        text: 'Press {toggle-hidden} to hide the widget, then press it again to bring it back.',
        try: 'hidden',
    },
    {
        title: 'Click through',
        text: 'Press {toggle-ghost} and clicks go through the widget to the window below, so it never gets in the way. The widget fades away while the pointer is over it, and the border changes colour while it is locked. Press it again to use the widget.',
        try: 'ghost',
    },
    {
        title: 'Everything waiting, in one list',
        text: 'Press {quick} for one list of everything that needs you, from every row.',
        try: 'quick',
    },
    {
        title: 'Out of the way at the screen edge',
        text: 'With auto hide on, the widget slides into the screen edge and comes back when the pointer touches it. The edge glows when something new arrives.',
        action: 'auto-hide',
    },
    {
        title: 'The menu',
        text: 'Click {tray} for what you change often: do not disturb, snooze and updates, and, unless you use the System tray layout, show or hide the widget and click through. Everything else, from themes to integrations, is in Settings, at the top of that menu.',
    },
    {
        title: 'Add the browser extension',
        text: 'To show unread counts, calls and meetings from Teams, Outlook, Gmail, Slack, Discord, WhatsApp and Telegram in the browser, Noti needs its browser extension. It comes from the Chrome Web Store and keeps itself up to date. You can skip this and add it later in Settings, under Integrations.',
        action: 'browser',
    },
    {
        title: 'You are set',
        text: 'Connect more in Settings, under Integrations: search for what you use. Each one opens a page that shows how to set it up and whether it works. You can take this tour again {again}.',
        action: 'settings',
    },
];

// Where the menu is on each system. The GNOME extension passes gnome.
export function trayName(platform) {
    if (platform === 'gnome')
        return 'Noti\'s icon in the top bar';
    if (platform === 'darwin')
        return 'Noti\'s icon in the menu bar, at the top right of the screen';
    if (platform === 'win32')
        return 'Noti\'s icon in the notification area at the right of the taskbar (under the ^ arrow if you cannot see it)';
    return 'Noti\'s tray icon';
}

// Accelerators as each system writes them: ⌃⌥H on a Mac, Ctrl+Alt+H elsewhere.
export function shortcutLabel(accelerator, platform) {
    if (!accelerator)
        return 'its shortcut (none is set)';
    // CommandOrControl and CmdOrCtrl come first, so the shorter names inside them stay whole.
    const mac = platform === 'darwin';
    const main = accelerator.replace(/CommandOrControl|CmdOrCtrl/g, mac ? '⌘' : 'Ctrl');
    if (!mac)
        return main.replace(/Control/g, 'Ctrl');
    return main.replace(/Command/g, '⌘').replace(/Control/g, '⌃').replace(/Alt/g, '⌥').replace(/Shift/g, '⇧').replace(/\+/g, '');
}

// Where the tour can be taken again: Settings on the desktop app, and the
// top bar menu on GNOME, whose settings window cannot start it.
function againPlace(platform) {
    return platform === 'gnome' ? 'from the menu in the top bar' : 'from Settings, Setup';
}

// A step's text with its shortcuts and menu filled in.
export function stepText(step, shortcuts, platform) {
    return step.text
        .replace(/\{tray\}/g, trayName(platform))
        .replace(/\{again\}/g, againPlace(platform))
        .replace(/\{([a-z-]+)\}/g, (_m, name) => shortcutLabel(shortcuts[name], platform));
}

// Whether the user did what a step asks, from the widget's state when the
// step began and now: {openList, corner, x, y, hidden, ghost}. seen holds
// whether hidden and ghost were on at any point since.
export function tourTried(kind, start, now, seen) {
    if (kind === 'list')
        return Boolean(now.openList) && now.openList !== 'quick';
    if (kind === 'quick')
        return now.openList === 'quick';
    if (kind === 'moved')
        return now.corner !== start.corner || now.x !== start.x || now.y !== start.y;
    // Turned on, then off again.
    if (kind === 'hidden' || kind === 'ghost')
        return Boolean(seen[kind]) && !now[kind];
    return false;
}
