// Export and import of Noti's settings, so a setup can move to another
// computer or be restored. An export is always an encrypted file (see
// EXPORT_OPENSSL_ARGS). It holds how the widget looks and which integrations
// are set up, and, only when the user asks, every credential: tokens, client
// secrets, calendar links and saved sign ins. Without credentials an import
// keeps whatever this computer already has. Older plain JSON exports
// (version 1, never with credentials) still import.

import {DEFAULT_CONFIG} from './common.js';
import {MULTIPLEXER_CHOICES} from './multiplexers.js';
import {ALERT_RULES, DOCK_PLACEMENTS, LAYOUTS, layoutFromSize, minutesOf} from './qol.js';
import {OPACITY_MIN, THEMES, validHex} from './themes.js';

export const BUNDLE_KIND = 'noti-settings'; // version 1, plain JSON
export const BUNDLE_FORMAT = 'noti-export'; // version 2, encrypted
export const BUNDLE_VERSION = 2;
export const EXPORT_EXTENSION = 'notibackup';
export const WRONG_PASSWORD = 'Wrong password or not a Noti export.';
export const MIN_PASSWORD = 8;

// The file is what `openssl enc` writes with these options: "Salted__", an
// 8 byte salt, then AES-256-CBC of the JSON. The key and IV are the 48 bytes
// PBKDF2-HMAC-SHA256 gives for the password and salt. The password goes in
// the environment variable named here, never on a command line.
export const EXPORT_ITERATIONS = 600000;
export const EXPORT_PASSWORD_VAR = 'NOTI_EXPORT_PASSWORD';
export const EXPORT_OPENSSL_ARGS = ['-aes-256-cbc', '-pbkdf2', '-iter', String(EXPORT_ITERATIONS), '-md', 'sha256', '-salt', '-pass', `env:${EXPORT_PASSWORD_VAR}`];
const SALTED = [0x53, 0x61, 0x6c, 0x74, 0x65, 0x64, 0x5f, 0x5f]; // "Salted__"

// True when the bytes start like an `openssl enc -salt` file.
export function isEncryptedExport(bytes) {
    return bytes.length >= 16 && SALTED.every((b, i) => bytes[i] === b);
}

// Splits an encrypted export into {salt, data}.
export function splitSalted(bytes) {
    if (!isEncryptedExport(bytes))
        throw new Error(WRONG_PASSWORD);
    return {salt: bytes.slice(8, 16), data: bytes.slice(16)};
}

export function joinSalted(salt, data) {
    const out = new Uint8Array(16 + data.length);
    out.set(SALTED, 0);
    out.set(salt, 8);
    out.set(data, 16);
    return out;
}

// What a password has to be to export with.
export function passwordProblem(password, again) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD)
        return `Use a password of at least ${MIN_PASSWORD} characters.`;
    if (password !== again)
        return 'The two passwords are not the same.';
    return '';
}

// Setting names are the desktop app's. The GNOME widget maps them to its own.
const SETTINGS = {
    theme: v => typeof v === 'string' && Object.hasOwn(THEMES, v),
    layout: v => typeof v === 'string' && Object.hasOwn(LAYOUTS, v),
    placement: v => typeof v === 'string' && Object.hasOwn(DOCK_PLACEMENTS, v),
    positionLocked: v => typeof v === 'boolean',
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
    multiplexer: v => v === 'auto' || v === 'none' || MULTIPLEXER_CHOICES.includes(v),
};
export const SETTING_NAMES = Object.keys(SETTINGS);

// Keys in the integration settings that hold credentials.
const SECRET = new Set(['token', 'clientSecret', 'ics']);
export const isCredentialKey = key => SECRET.has(key);
// Files next to the settings that hold saved sign ins, with a check for
// each. Both platforms keep them in Noti's data folder under these names.
const isText = v => typeof v === 'string' && v !== '';
const CREDENTIAL_FILES = {
    'mstodo.json': v => isText(v?.refresh_token) && (v.access_token === undefined || typeof v.access_token === 'string') && (v.expires === undefined || Number.isFinite(v.expires)),
    'ticktick.json': v => isText(v?.access_token) && (v.saved === undefined || Number.isFinite(v.saved)),
};
export const CREDENTIAL_FILE_NAMES = Object.keys(CREDENTIAL_FILES);
// Where credentials get sent. An import must not change these, or saved
// credentials would go to whatever address the file names.
const ENDPOINT = new Set(['url', 'host', 'site']);

const plainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);
const sameType = (want, value) => Array.isArray(want) ? Array.isArray(value) && value.every(v => typeof v === 'string') : (typeof value === typeof want || (want === null && Number.isFinite(value)));
const isSecretValue = v => Array.isArray(v) ? v.length > 0 && v.every(x => typeof x === 'string') : isText(v);

// The file contents for these settings and integration settings. Pass
// `files` ({name: parsed JSON or null} for CREDENTIAL_FILE_NAMES) to include
// every credential too; leave it out for an export without them.
export function makeBundle(settings, config, version, files = null) {
    const out = {};
    for (const name of SETTING_NAMES) {
        if (name in settings && SETTINGS[name](settings[name]))
            out[name] = settings[name];
    }
    const sections = {};
    const secrets = {};
    for (const [section, defaults] of Object.entries(DEFAULT_CONFIG)) {
        if (!plainObject(defaults))
            continue;
        const values = {};
        const secret = {};
        for (const key of Object.keys(defaults)) {
            if (!config?.[section] || !(key in config[section]))
                continue;
            if (!SECRET.has(key))
                values[key] = config[section][key];
            else if (isSecretValue(config[section][key]) && sameType(defaults[key], config[section][key]))
                secret[key] = config[section][key];
        }
        sections[section] = values;
        if (Object.keys(secret).length > 0)
            secrets[section] = secret;
    }
    const bundle = {format: BUNDLE_FORMAT, version: BUNDLE_VERSION, app: version, settings: out, config: sections};
    if (files) {
        const saved = {};
        for (const name of CREDENTIAL_FILE_NAMES) {
            if (CREDENTIAL_FILES[name](files[name]))
                saved[name] = files[name];
        }
        bundle.credentials = {config: secrets, files: saved};
    }
    return bundle;
}

// Checks decrypted text and returns the same as readBundle, but any text that
// is not a Noti export (what a wrong password gives) says so in one way.
export function readExport(text) {
    let data;
    try {
        data = JSON.parse(text);
    } catch (_e) {
        throw new Error(WRONG_PASSWORD);
    }
    if (data?.format !== BUNDLE_FORMAT)
        throw new Error(WRONG_PASSWORD);
    return readBundle(text);
}

// The settings an import writes, given what this computer has now. The daily
// summary keeps its own last-sent day, so a restore cannot resend or skip one,
// and a restored corner clears a dragged position, as choosing a corner does.
export function restoredSettings(settings, current = {}) {
    const out = {...settings};
    if (out.digest)
        out.digest = {...current.digest, on: out.digest.on, hour: out.digest.hour};
    if ('corner' in out) {
        out.x = null;
        out.y = null;
    }
    return out;
}

// Checks an exported file's text (version 2, or a plain version 1 file) and
// returns only what is safe to apply: {settings, config, files, skipped,
// hasCredentials}. Anything unknown or mistyped is dropped and counted. Saved
// credentials come back inside config and files, only when the file has them.
// Throws when the text is not a Noti export.
export function readBundle(text) {
    const notExport = 'That file is not a Noti export.';
    let data;
    try {
        data = JSON.parse(text);
    } catch (_e) {
        throw new Error(notExport);
    }
    const old = data?.kind === BUNDLE_KIND;
    if (!old && data?.format !== BUNDLE_FORMAT)
        throw new Error(notExport);
    if (!plainObject(data.settings) || !plainObject(data.config))
        throw new Error(notExport);
    if (!Number.isInteger(data.version) || data.version > (old ? 1 : BUNDLE_VERSION))
        throw new Error('That export was made by a newer Noti. Update Noti first.');
    let skipped = 0;
    const settings = {};
    // Files from before layouts have a size.
    if (data.settings.layout === undefined && ['big', 'small'].includes(data.settings.size)) {
        data.settings.layout = layoutFromSize(data.settings.size);
        delete data.settings.size;
    }
    // The Dot layout was removed; files that chose it get Standard.
    if (data.settings.layout === 'dot')
        data.settings.layout = 'standard';
    for (const [name, value] of Object.entries(data.settings)) {
        // These settings from older exports no longer need to be restored.
        if (name === 'fadeOnHover' || name === 'dodgeTyping')
            continue;
        if (Object.hasOwn(SETTINGS, name) && SETTINGS[name](value))
            settings[name] = value;
        else
            skipped++;
    }
    const config = {};
    for (const [section, values] of Object.entries(data.config)) {
        const defaults = DEFAULT_CONFIG[section];
        if (!plainObject(defaults) || !plainObject(values)) {
            skipped++;
            continue;
        }
        config[section] = {};
        for (const [key, value] of Object.entries(values)) {
            if (ENDPOINT.has(key))
                continue;
            if (key in defaults && !SECRET.has(key) && sameType(defaults[key], value))
                config[section][key] = value;
            else
                skipped++;
        }
    }
    const files = {};
    let hasCredentials = false;
    const credentials = old ? null : data.credentials;
    if (plainObject(credentials)) {
        hasCredentials = true;
        for (const [section, values] of Object.entries(plainObject(credentials.config) ? credentials.config : {})) {
            const defaults = DEFAULT_CONFIG[section];
            if (!plainObject(defaults) || !plainObject(values)) {
                skipped++;
                continue;
            }
            for (const [key, value] of Object.entries(values)) {
                if (SECRET.has(key) && key in defaults && isSecretValue(value) && sameType(defaults[key], value))
                    (config[section] ??= {})[key] = value;
                else
                    skipped++;
            }
        }
        for (const [name, value] of Object.entries(plainObject(credentials.files) ? credentials.files : {})) {
            if (Object.hasOwn(CREDENTIAL_FILES, name) && CREDENTIAL_FILES[name](value))
                files[name] = value;
            else
                skipped++;
        }
    }
    return {settings, config, files, skipped, hasCredentials};
}

// Lines telling the user what an import will restore.
export function describeImport({settings, config, files, hasCredentials}) {
    const sections = Object.entries(config).filter(([section, values]) => Object.entries(values).some(([key, value]) => JSON.stringify(value) !== JSON.stringify(DEFAULT_CONFIG[section][key]))).length;
    const count = Object.keys(settings).length;
    const lines = [`${count} ${count === 1 ? 'setting' : 'settings'} for how the widget looks and behaves`, `${sections} ${sections === 1 ? 'integration' : 'integrations'} with changed settings`];
    if (!hasCredentials) {
        lines.push('No passwords or tokens: yours on this computer stay as they are');
        return lines;
    }
    const secrets = Object.entries(config).reduce((n, [, values]) => n + Object.keys(values).filter(k => SECRET.has(k)).length, 0);
    const signIns = Object.keys(files).length;
    lines.push(`Passwords and tokens: ${secrets} saved in settings and ${signIns} saved sign ins, which replace the ones on this computer`);
    return lines;
}
