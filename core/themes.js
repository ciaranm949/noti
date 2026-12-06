// Colour themes for the widget. Each theme gives a background, a text
// colour, three status colours (accent: worth a look, urgent, ok), the
// running colour (ghost) and ui: the colour of the theme's own controls,
// headings and selection. Every other colour is derived, and text on a
// coloured fill is picked for contrast.

export const THEMES = {
    'dark': {name: 'Dark', bg: '#16161c', alpha: 0.92, text: '#ffffff', accent: '#ff9f43', urgent: '#ff5d5d', ok: '#5ac88a', ghost: '#5ac8fa', ui: '#ffffff'},
    'light': {name: 'Light', bg: '#f6f6f8', alpha: 0.95, text: '#1c1c22', accent: '#e8710a', urgent: '#d92d2d', ok: '#1f9d55', ghost: '#0a84ff', ui: '#1c1c22'},
    'glass': {name: 'Glass', bg: '#101018', alpha: 0.55, text: '#ffffff', accent: '#ff9f43', urgent: '#ff5d5d', ok: '#5ac88a', ghost: '#5ac8fa', ui: '#ffffff'},
    'midnight': {name: 'Midnight', bg: '#0b1020', alpha: 0.94, text: '#dbe4ff', accent: '#6ea8ff', urgent: '#ff6b81', ok: '#4fd1a5', ghost: '#6ea8ff', ui: '#6ea8ff'},
    'nord': {name: 'Nord', bg: '#2e3440', alpha: 0.95, text: '#eceff4', accent: '#ebcb8b', urgent: '#bf616a', ok: '#a3be8c', ghost: '#88c0d0', ui: '#88c0d0'},
    'dracula': {name: 'Dracula', bg: '#282a36', alpha: 0.95, text: '#f8f8f2', accent: '#ffb86c', urgent: '#ff5555', ok: '#50fa7b', ghost: '#8be9fd', ui: '#bd93f9'},
    'solarized-dark': {name: 'Solarized Dark', bg: '#002b36', alpha: 0.95, text: '#93a1a1', accent: '#b58900', urgent: '#dc322f', ok: '#859900', ghost: '#268bd2', ui: '#268bd2'},
    'solarized-light': {name: 'Solarized Light', bg: '#fdf6e3', alpha: 0.96, text: '#586e75', accent: '#b58900', urgent: '#dc322f', ok: '#859900', ghost: '#268bd2', ui: '#268bd2'},
    'gruvbox-dark': {name: 'Gruvbox Dark', bg: '#282828', alpha: 0.95, text: '#ebdbb2', accent: '#fabd2f', urgent: '#fb4934', ok: '#b8bb26', ghost: '#83a598', ui: '#83a598'},
    'gruvbox-light': {name: 'Gruvbox Light', bg: '#fbf1c7', alpha: 0.96, text: '#3c3836', accent: '#d79921', urgent: '#cc241d', ok: '#98971a', ghost: '#458588', ui: '#076678'},
    'catppuccin-mocha': {name: 'Catppuccin Mocha', bg: '#1e1e2e', alpha: 0.95, text: '#cdd6f4', accent: '#fab387', urgent: '#f38ba8', ok: '#a6e3a1', ghost: '#89b4fa', ui: '#cba6f7'},
    'catppuccin-latte': {name: 'Catppuccin Latte', bg: '#eff1f5', alpha: 0.96, text: '#4c4f69', accent: '#fe640b', urgent: '#d20f39', ok: '#40a02b', ghost: '#1e66f5', ui: '#8839ef'},
    'tokyo-night': {name: 'Tokyo Night', bg: '#1a1b26', alpha: 0.95, text: '#c0caf5', accent: '#e0af68', urgent: '#f7768e', ok: '#9ece6a', ghost: '#7aa2f7', ui: '#7aa2f7'},
    'rose-pine': {name: 'Rosé Pine', bg: '#191724', alpha: 0.95, text: '#e0def4', accent: '#f6c177', urgent: '#eb6f92', ok: '#9ccfd8', ghost: '#c4a7e7', ui: '#c4a7e7'},
    'monokai': {name: 'Monokai', bg: '#272822', alpha: 0.95, text: '#f8f8f2', accent: '#e6db74', urgent: '#f92672', ok: '#a6e22e', ghost: '#66d9ef', ui: '#66d9ef'},
    'high-contrast': {name: 'High Contrast', bg: '#000000', alpha: 1, text: '#ffffff', accent: '#ffff00', urgent: '#ff3030', ok: '#00ff7f', ghost: '#00ffff', ui: '#ffff00'},
};

export function parseHex(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgba(hex, alpha) {
    const [r, g, b] = parseHex(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function luminanceOf(hex) {
    const [r, g, b] = parseHex(hex).map(v => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

// The contrast ratio between two #rrggbb colours, from 1 to 21.
export function contrastRatio(a, b) {
    const la = luminanceOf(a);
    const lb = luminanceOf(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Picks white or near black text, whichever has the higher contrast ratio.
export function contrastOn(hex) {
    const luminance = luminanceOf(hex);
    return 1.05 / (luminance + 0.05) > (luminance + 0.05) / 0.05 ? '#ffffff' : '#111111';
}

export const OPACITY_MIN = 0.2;

export function validHex(value) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value);
}

// look overrides the theme: opacity (the background's, 0.2 to 1, or null
// for the theme's own), border (a #rrggbb colour, or '' for the theme's) and
// lockedBorder (the border while the widget is click through, or '' for the
// theme's blue).
export function paletteFor(id, look = {}) {
    const t = THEMES[id] ?? THEMES.dark;
    const opacity = typeof look.opacity === 'number' && look.opacity >= OPACITY_MIN && look.opacity <= 1 ? look.opacity : t.alpha;
    return {
        bg: rgba(t.bg, opacity),
        bgHex: t.bg,
        border: validHex(look.border) ? look.border : rgba(t.text, 0.14),
        lockedBorder: validHex(look.lockedBorder) ? look.lockedBorder : t.ghost,
        text: t.text,
        dim: rgba(t.text, 0.62),
        faint: rgba(t.text, 0.34),
        accent: t.accent,
        accentText: contrastOn(t.accent),
        ui: t.ui,
        uiText: contrastOn(t.ui),
        urgent: t.urgent,
        urgentText: contrastOn(t.urgent),
        ok: t.ok,
        ghost: t.ghost,
        ghostText: contrastOn(t.ghost),
        okText: contrastOn(t.ok),
    };
}
