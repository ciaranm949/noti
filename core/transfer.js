// Export and import of Noti's settings, so a setup can move to another
// computer or be restored. The file holds how the widget looks and which
// integrations are set up, but never credentials: tokens, client secrets and
// calendar links stay on the computer they were typed on, and an import
// keeps whatever this computer already has.

import {DEFAULT_CONFIG} from './common.js';
import {ALERT_RULES, LAYOUTS, layoutFromSize, minutesOf} from './qol.js';
import {OPACITY_MIN, THEMES, validHex} from './themes.js';

export const BUNDLE_KIND = 'noti-settings';
export const BUNDLE_VERSION = 1;

// Setting names are the desktop app's. The GNOME widget maps them to its own.
const SETTINGS = {
    theme: v => typeof v === 'string' && Object.hasOwn(THEMES, v),
    layout: v => typeof v === 'string' && Object.hasOwn(LAYOUTS, v),
    dnd: v => typeof v?.on === 'boolean' && typeof v.schedule === 'boolean' && minutesOf(v.from) !== null && minutesOf(v.to) !== null,
    quiet: v => typeof v?.on === 'boolean' && minutesOf(v.from) !== null && minutesOf(v.to) !== null,
    alertRules: v => v !== null && typeof v === 'object' && Object.values(v).every(r => typeof r === 'string' && Object.hasOwn(ALERT_RULES, r)),
    rowOrder: v => Array.isArray(v) && v.every(s => typeof s === 'string'),
    autoHide: v => typeof v === 'boolean',
    digest: v => typeof v?.on === 'boolean' && Number.isInteger(v.hour) && v.hour >= 0 && v.hour <= 23,
    showForCalls: v => typeof v === 'boolean',
    corner: v => Number.isInteger(v) && v >= 0 && v <= 3,
    margin: v => Number.isInteger(v) && v >= 0 && v <= 200,
    hiddenRows: v => Array.isArray(v) && v.every(s => typeof s === 'string'),
    hideEmpty: v => Array.isArray(v) && v.every(s => typeof s === 'string'),
    opacity: v => v === null || (typeof v === 'number' && v >= OPACITY_MIN && v <= 1),
    borderColor: v => v === '' || validHex(v),
    lockedBorderColor: v => v === '' || validHex(v),
    colorIcons: v => typeof v === 'boolean',
};
export const SETTING_NAMES = Object.keys(SETTINGS);

// Keys in the integration settings that hold credentials.
const SECRET = new Set(['token', 'clientSecret', 'ics']);
// Where credentials get sent. An import must not change these, or saved
// credentials would go to whatever address the file names.
const ENDPOINT = new Set(['url', 'host', 'site']);

// The file contents for these settings and integration settings.
export function makeBundle(settings, config, version) {
    const out = {};
    for (const name of SETTING_NAMES) {
        if (name in settings && SETTINGS[name](settings[name]))
            out[name] = settings[name];
    }
    const sections = {};
    for (const [section, defaults] of Object.entries(DEFAULT_CONFIG)) {
        if (typeof defaults !== 'object' || defaults === null || Array.isArray(defaults))
            continue;
        const values = {};
        for (const key of Object.keys(defaults)) {
            if (!SECRET.has(key) && config?.[section] && key in config[section])
                values[key] = config[section][key];
        }
        sections[section] = values;
    }
    return {kind: BUNDLE_KIND, version: BUNDLE_VERSION, app: version, settings: out, config: sections};
}

// Checks an exported file and returns only what is safe to apply:
// {settings, config, skipped}. Anything unknown, mistyped or secret is
// dropped and counted. Throws when the text is not a Noti export.
export function readBundle(text) {
    let data;
    try {
        data = JSON.parse(text);
    } catch (_e) {
        throw new Error('That file is not a Noti settings export.');
    }
    if (data?.kind !== BUNDLE_KIND || typeof data.settings !== 'object' || typeof data.config !== 'object')
        throw new Error('That file is not a Noti settings export.');
    if (!Number.isInteger(data.version) || data.version > BUNDLE_VERSION)
        throw new Error('That export was made by a newer Noti. Update Noti first.');
    let skipped = 0;
    const settings = {};
    // Files from before layouts have a size.
    if (data.settings && data.settings.layout === undefined && ['big', 'small'].includes(data.settings.size)) {
        data.settings.layout = layoutFromSize(data.settings.size);
        delete data.settings.size;
    }
    for (const [name, value] of Object.entries(data.settings ?? {})) {
        // Older exports have the fade setting, which click through now includes.
        if (name === 'fadeOnHover')
            continue;
        if (SETTINGS[name]?.(value))
            settings[name] = value;
        else
            skipped++;
    }
    const config = {};
    for (const [section, values] of Object.entries(data.config ?? {})) {
        const defaults = DEFAULT_CONFIG[section];
        if (typeof defaults !== 'object' || defaults === null || Array.isArray(defaults) || typeof values !== 'object' || values === null) {
            skipped++;
            continue;
        }
        config[section] = {};
        for (const [key, value] of Object.entries(values)) {
            const want = defaults[key];
            // A default of null stands for a number that is not set yet, such as Weather's coordinates.
            const same = Array.isArray(want) ? Array.isArray(value) && value.every(v => typeof v === 'string') : (typeof value === typeof want || (want === null && Number.isFinite(value)));
            if (ENDPOINT.has(key))
                continue;
            if (key in defaults && !SECRET.has(key) && same)
                config[section][key] = value;
            else
                skipped++;
        }
    }
    return {settings, config, skipped};
}
