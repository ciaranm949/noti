// Reads a SHA256SUMS file, the plain "sha256sum" format: one line per file,
// "<64 hex digits>  <file name>". A "*" before the name marks binary mode.
// Pure function, shared by the GNOME widget and the desktop app.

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
