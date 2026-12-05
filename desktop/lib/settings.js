// The widget's own settings, such as theme and position, in settings.json
// in the app's data folder. Integration settings live in config.json.
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

import {layoutFromSize} from '../shared/core/qol.js';

export const SHORTCUTS = [
    ['toggle-hidden', 'Show or hide widget'],
    ['toggle-ghost', 'Click through'],
    ['toggle-teams', 'Teams list'],
    ['toggle-agents', 'Herdr list'],
    ['quick', 'Quick list: what is waiting'],
    ['toggle-dnd', 'Do not disturb'],
];

export const DEFAULT_SETTINGS = {
    ghost: false,
    hidden: false,
    showForCalls: true,
    corner: 3,
    margin: 8,
    x: -1,
    y: -1,
    layout: 'standard',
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
    digest: {on: false, hour: 17, last: ''},
    theme: 'dark',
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
    // Click through mode fades the widget while the pointer is over it.
    fadeOnHover: true,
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
    },
};

export class Settings extends EventEmitter {
    constructor(dir) {
        super();
        this.path = path.join(dir, 'settings.json');
        let saved = {};
        try {
            saved = JSON.parse(fs.readFileSync(this.path, 'utf8'));
            if (saved === null || typeof saved !== 'object' || Array.isArray(saved))
                saved = {};
        } catch (_e) {
            // First run, or a broken file: start from the defaults.
        }
        // The old Size setting became the layout.
        if (saved.layout === undefined && saved.size !== undefined)
            saved.layout = layoutFromSize(saved.size);
        delete saved.size;
        // Fading under the pointer in click through mode became the default
        // in 0.5.15; earlier versions saved it off for everyone.
        if (!saved.fadeOnHoverDefault) {
            saved.fadeOnHover = true;
            saved.fadeOnHoverDefault = true;
        }
        this.values = {
            ...DEFAULT_SETTINGS, ...saved, shortcuts: {...DEFAULT_SETTINGS.shortcuts, ...saved.shortcuts},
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
