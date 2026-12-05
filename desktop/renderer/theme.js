// Sets the window's colours from the theme. main.js sends them with the
// page's data, and again whenever the theme changes.
function applyColors(colors) {
    if (!colors)
        return;
    const root = document.documentElement;
    const names = {bg: 'bg', panel: 'panel', line: 'line', text: 'text', dim: 'dim', accent: 'accent', accentText: 'accent-text', ink: 'ink', ok: 'ok', bad: 'bad'};
    for (const [key, name] of Object.entries(names))
        root.style.setProperty(`--${name}`, colors[key]);
    root.style.colorScheme = colors.scheme;
}

window.noti.on('colors', applyColors);
