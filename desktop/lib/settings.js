// The widget's own settings, such as theme and position, in settings.json
// in the app's data folder. Integration settings live in config.json.
import {EventEmitter} from 'node:events';
import fs from 'node:fs';
import path from 'node:path';

export const SHORTCUTS = [
    ['toggle-hidden', 'Show or hide widget'],
    ['toggle-ghost', 'Click through'],
    ['toggle-teams', 'Teams list'],
    ['toggle-agents', 'Herdr list'],
];

export const DEFAULT_SETTINGS = {
    ghost: false,
    hidden: false,
    showForCalls: true,
    corner: 3,
    margin: 8,
    x: -1,
    y: -1,
    size: 'big',
    theme: 'dark',
    hiddenRows: [],
    // Rows that disappear while they have nothing to show.
    hideEmpty: [],
    // The display the widget is on: its id, or null for the primary display.
    display: null,
    // Looks. null and '' mean the theme's own.
    opacity: null,
    borderColor: '',
    lockedBorderColor: '',
    // Click through mode fades the widget while the pointer is over it.
    fadeOnHover: false,
    browserExtSeen: false,
    notifiedVersion: '',
    shortcuts: {
        'toggle-hidden': 'Control+Alt+H',
        'toggle-ghost': 'Control+Alt+N',
        'toggle-teams': 'Control+Alt+T',
        'toggle-agents': 'Control+Alt+A',
    },
};

export class Settings extends EventEmitter {
    constructor(dir) {
        super();
        this.path = path.join(dir, 'settings.json');
        let saved = {};
        try {
            saved = JSON.parse(fs.readFileSync(this.path, 'utf8'));
        } catch (_e) {
            // First run, or a broken file: start from the defaults.
        }
        this.values = {...DEFAULT_SETTINGS, ...saved, shortcuts: {...DEFAULT_SETTINGS.shortcuts, ...saved.shortcuts}};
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
            fs.writeFileSync(this.path, JSON.stringify(this.values, null, 2));
        } catch (e) {
            console.error(`noti: cannot save settings: ${e.message}`);
        }
        this.emit('changed', key);
    }

    toggle(key) {
        this.set(key, !this.values[key]);
    }
}
