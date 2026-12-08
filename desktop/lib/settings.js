// The widget's own settings, such as theme and position, in settings.json
// in the app's data folder. Integration settings live in config.json.
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import {SHORTCUT_ACTIONS, layoutFromSize, putRowFirst} from '../shared/core/qol.js';

// The widget's own shortcuts; main.js adds one for every row.
export const SHORTCUTS = SHORTCUT_ACTIONS;

export const DEFAULT_SETTINGS = {
    ghost: false,
    hidden: false,
    showForCalls: true,
    corner: 3,
    margin: 8,
    // Where the widget was dropped, or null for its corner. Negative values
    // are real: a display can sit left of or above the main one.
    x: null,
    y: null,
    layout: 'standard',
    // Scale for the floating widget. 100% preserves its original dimensions.
    size: 100,
    // Do not disturb: on by hand or by schedule. Quiet hours keep the widget
    // updating but silence notifications.
    dnd: {on: false, schedule: false, from: '12:00', to: '13:00'},
    quiet: {on: false, from: '18:00', to: '08:00'},
    // Row key to the time a snooze ends. Row key to all, urgent or off.
    snoozed: {},
    alertRules: {},
    rowOrder: [],
    // Slide to the screen edge until the pointer touches it.
    autoHide: false,
    // Fade while the text cursor you are typing with is behind the widget.
    dodgeTyping: false,
    digest: {on: false, hour: 17, last: ''},
    theme: 'dark',
    // The one program Noti takes agents from: "auto", "none" or a key from
    // MULTIPLEXER_CHOICES in core/multiplexers.js.
    multiplexer: 'auto',
    // Tint each app's icon in its brand colour. Off keeps the theme's colours.
    colorIcons: false,
    // WhatsApp is off until switched on in its settings page.
    hiddenRows: ['whatsapp'],
    // Rows that disappear while they have nothing to show.
    hideEmpty: [],
    // The display the widget is on: its id, or null for the primary display.
    display: null,
    // Looks. null and '' mean the theme's own.
    opacity: null,
    borderColor: '',
    lockedBorderColor: '',
    // The version that did the one time automatic setup.
    autoSetup: '',
    browserExtSeen: false,
    notifiedVersion: '',
    shortcuts: {
        'toggle-hidden': 'Control+Alt+H',
        'toggle-ghost': 'Control+Alt+N',
        'toggle-teams': 'Control+Alt+T',
        'toggle-agents': 'Control+Alt+A',
        quick: 'Control+Alt+Q',
        'toggle-dnd': 'Control+Alt+D',
        'toggle-auto-hide': 'Control+Alt+S',
        'next-layout': 'Control+Alt+L',
    },
};

export class Settings extends EventEmitter {
    constructor(dir) {
        super();
        this.path = path.join(dir, 'settings.json');
        let saved = {};
        // True on the very first start, when there is no settings file yet. An update has one.
        this.isNew = !fs.existsSync(this.path);
        try {
            saved = JSON.parse(fs.readFileSync(this.path, 'utf8'));
            if (saved === null || typeof saved !== 'object' || Array.isArray(saved))
                throw new Error('not a settings object');
        } catch (e) {
            saved = {};
            // First run starts from the defaults. A broken file is kept as
            // settings.json.bad, so the next save does not overwrite it.
            if (e.code !== 'ENOENT') {
                console.error(`noti: settings.json cannot be read (${e.message}); kept as settings.json.bad, using defaults`);
                try {
                    fs.renameSync(this.path, `${this.path}.bad`);
                } catch (renameError) {
                    console.error(`noti: cannot keep the broken settings file: ${renameError.message}`);
                }
            }
        }
        // The old text Size setting became the layout. Numeric size values
        // belong to the current percentage setting and must be preserved.
        if (typeof saved.size === 'string') {
            if (saved.layout === undefined)
                saved.layout = layoutFromSize(saved.size);
            delete saved.size;
        } else if (saved.size !== undefined && typeof saved.size !== 'number') {
            delete saved.size;
        }
        // The Dot layout was removed; it becomes Standard.
        if (saved.layout === 'dot')
            saved.layout = 'standard';
        // Fading under the pointer is part of click through now.
        delete saved.fadeOnHover;
        delete saved.fadeOnHoverDefault;
        // A saved row order from before Weather existed gets it at the top.
        if (Array.isArray(saved.rowOrder))
            saved.rowOrder = putRowFirst(saved.rowOrder, 'weather');
        // Older versions saved -1 and -1 for "in its corner".
        if ((saved.x === -1 && saved.y === -1) || !Number.isFinite(saved.x) || !Number.isFinite(saved.y))
            saved.x = saved.y = null;
        // A copy of the defaults, so changing a list or object in place never
        // changes the defaults other instances start from.
        this.values = {
            ...structuredClone(DEFAULT_SETTINGS), ...saved, shortcuts: {...DEFAULT_SETTINGS.shortcuts, ...saved.shortcuts},
            dnd: {...DEFAULT_SETTINGS.dnd, ...saved.dnd}, quiet: {...DEFAULT_SETTINGS.quiet, ...saved.quiet},
            digest: {...DEFAULT_SETTINGS.digest, ...saved.digest},
        };
    }

    get(key) {
        return this.values[key];
    }

    set(key, value) {
        if (JSON.stringify(this.values[key]) === JSON.stringify(value))
            return;
        this.values[key] = value;
        try {
            fs.mkdirSync(path.dirname(this.path), {recursive: true});
            // A temporary file then rename, so a crash never leaves half a file.
            fs.writeFileSync(`${this.path}.tmp`, JSON.stringify(this.values, null, 2));
            fs.renameSync(`${this.path}.tmp`, this.path);
        } catch (e) {
            console.error(`noti: cannot save settings: ${e.message}`);
        }
        this.emit('changed', key);
    }

    toggle(key) {
        this.set(key, !this.values[key]);
    }
}
