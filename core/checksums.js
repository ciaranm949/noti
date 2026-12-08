// Checks update downloads against a release's SHA256SUMS file, the plain
// "sha256sum" format: one line per file, "<64 hex digits>  <file name>". A
// "*" before the name marks binary mode. Pure functions, shared by the GNOME
// widget and the desktop app.

// Returns a Map of file name to lower case hex digest. Lines that are not in
// the format are skipped.
export function parseSums(text) {
    const sums = new Map();
    for (const line of String(text ?? '').split(/\r?\n/)) {
        const m = /^([0-9a-fA-F]{64}) [ *](.+)$/.exec(line);
        if (m)
            sums.set(m[2], m[1].toLowerCase());
    }
    return sums;
}

// Whether a release is known to have no SHA256SUMS: it lists its assets but
// not the file. A release read through the GitHub CLI lists none, and
// downloading the file then fails instead (see isMissingAsset).
export function lacksSums(release) {
    return release.assets.length > 0 && !release.assets.some(a => a.name === 'SHA256SUMS');
}

// Whether a failed download through the GitHub CLI means the release has no
// such file.
export function isMissingAsset(error) {
    return /no assets match|not found/i.test(error?.message ?? '');
}

// Why a download from a release without SHA256SUMS is not installed.
export function missingSumsMessage(name) {
    return `The release has no SHA256SUMS, so ${name} cannot be checked and was not installed`;
}

// Checks a download's SHA-256 hex digest against the release's SHA256SUMS
// text. Returns null when the file is listed with that digest, and otherwise
// the reason it is not installed.
export function sumsProblem(sumsText, name, digest) {
    const expected = parseSums(sumsText).get(name);
    if (!expected)
        return `SHA256SUMS does not list ${name}, so the download was not installed`;
    if (String(digest).toLowerCase() !== expected)
        return `The downloaded ${name} does not match the checksum in SHA256SUMS, so it was not installed`;
    return null;
}
