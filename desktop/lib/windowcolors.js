// The colours of the settings, welcome and shortcuts windows, taken from the
// theme chosen in Settings. The windows set them as CSS variables.
import {THEMES, contrastOn, parseHex} from '../shared/core/themes.js';

function luminance(hex) {
    const [r, g, b] = parseHex(hex).map(v => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a, b) {
    const [high, low] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (high + 0.05) / (low + 0.05);
}

// The colour `amount` (0 to 1) of the way from `from` to `to`, as #rrggbb.
function mix(from, to, amount) {
    const a = parseHex(from);
    const b = parseHex(to);
    const channel = i => Math.round(a[i] + (b[i] - a[i]) * amount).toString(16).padStart(2, '0');
    return `#${channel(0)}${channel(1)}${channel(2)}`;
}

// A colour used as text: the colour itself if it reads on the background,
// otherwise moved towards the text colour until it does.
function readable(color, bg, text) {
    for (let amount = 0; amount <= 1; amount += 0.1) {
        const candidate = mix(color, text, amount);
        if (contrast(candidate, bg) >= 4)
            return candidate;
    }
    return text;
}

// Secondary text: 62 percent of the text colour over the background, or
// stronger where a theme's own text is too soft for that to be readable.
function dimOn(bg, text) {
    let amount = 0.62;
    while (amount < 1 && contrast(mix(bg, text, amount), bg) < 3.5)
        amount += 0.05;
    return mix(bg, text, Math.min(amount, 1));
}

export function windowColors(themeId) {
    const t = THEMES[themeId] ?? THEMES.dark;
    // The solid background: the theme's alpha (glass is 0.55) does not apply.
    const bg = t.bg;
    return {
        scheme: luminance(bg) > 0.4 ? 'light' : 'dark',
        bg,
        panel: mix(bg, t.text, 0.05),
        line: mix(bg, t.text, 0.14),
        text: t.text,
        dim: dimOn(bg, t.text),
        // Controls, selection and headings take the theme's own colour.
        accent: t.ui,
        accentText: contrastOn(t.ui),
        // That colour where it is text on the background.
        ink: readable(t.ui, bg, t.text),
        ok: readable(t.ok, bg, t.text),
        bad: readable(t.urgent, bg, t.text),
    };
}
