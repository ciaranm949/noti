// The places a calendar can come from: a link (https, or webcal), or a local
// .ics file or a folder of them. Reading them is left to each platform; this
// only tells which kind an entry is and where a local one lives.

export const ICS_MAX_FILES = 50;
export const ICS_MAX_BYTES = 5 * 1024 * 1024;

export function isIcsLink(entry) {
    return typeof entry === 'string' && /^(https?|webcal):\/\//i.test(entry.trim());
}

// The folder or file a local entry names, or null when it is not one.
// Accepts file:// links, ~/…, absolute paths and Windows drive or network paths.
export function localIcsPath(entry, home = '') {
    if (typeof entry !== 'string')
        return null;
    const text = entry.trim();
    if (!text || isIcsLink(text))
        return null;
    if (/^file:\/\//i.test(text)) {
        // file:///C:/x becomes C:/x; a host is a network share.
        const match = /^file:\/\/([^/]*)(\/.*)?$/i.exec(text);
        let path;
        try {
            path = decodeURIComponent(match[2] ?? '/');
        } catch {
            return null;
        }
        const host = match[1];
        if (host && host.toLowerCase() !== 'localhost')
            return `//${host}${path}`;
        return /^\/[A-Za-z]:/.test(path) ? path.slice(1) : path;
    }
    if (text === '~' || /^~[\\/]/.test(text))
        return home ? `${home.replace(/[\\/]$/, '')}${text.slice(1)}` : null;
    if (text.startsWith('/') || /^[A-Za-z]:[\\/]/.test(text) || text.startsWith('\\\\'))
        return text;
    return null;
}

// Whether a file name in a folder is a calendar to read.
export function isIcsFileName(name) {
    return /\.ics$/i.test(name) && !name.startsWith('.');
}

// The entry's file names in a folder, the ones to read: ICS only, in name
// order, and not more than ICS_MAX_FILES.
export function icsFilesIn(names) {
    return names.filter(isIcsFileName).sort((a, b) => a.localeCompare(b)).slice(0, ICS_MAX_FILES);
}
