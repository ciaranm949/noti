// Query strings and Base64 without the web globals. GNOME Shell's
// JavaScript (gjs) has no URL, URLSearchParams or btoa, so code shared with
// the GNOME widget uses these instead.

// Builds a query string the way URLSearchParams does: name=value pairs
// joined with &, spaces as +.
export class QueryParams {
    constructor(values = {}) {
        this.pairs = Object.entries(values).map(([name, value]) => [name, String(value)]);
    }

    append(name, value) {
        this.pairs.push([name, String(value)]);
    }

    set(name, value) {
        this.pairs = this.pairs.filter(([n]) => n !== name);
        this.pairs.push([name, String(value)]);
    }

    toString() {
        // Form encoding escapes more than encodeURIComponent does.
        const encode = text => encodeURIComponent(text).replace(/[!'()~]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`).replace(/%20/g, '+');
        return this.pairs.map(([name, value]) => `${encode(name)}=${encode(value)}`).join('&');
    }
}

const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

// Text as UTF-8, in Base64.
export function base64Text(text) {
    const bytes = [...unescape(encodeURIComponent(text))].map(c => c.charCodeAt(0));
    let out = '';
    for (let i = 0; i < bytes.length; i += 3) {
        const [a, b, c] = [bytes[i], bytes[i + 1], bytes[i + 2]];
        const n = (a << 16) | ((b ?? 0) << 8) | (c ?? 0);
        out += BASE64[(n >> 18) & 63] + BASE64[(n >> 12) & 63];
        out += b === undefined ? '=' : BASE64[(n >> 6) & 63];
        out += c === undefined ? '=' : BASE64[n & 63];
    }
    return out;
}
