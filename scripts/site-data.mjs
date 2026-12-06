// Writes the parts of the website that come from the app, so the site shows
// what the app has:
//   site/themes.js     every theme's colours, as the app's windows use them
//   site/icons/        the icons the page draws, from gnome-extension/icons
//   site/index.html    the integration cards, between the integrations markers
// With --check it changes nothing and exits 1 when any of them is out of date.
//
// Usage: node scripts/site-data.mjs [--check]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {BRANDS} from '../core/brands.js';
import {CATALOG, CATEGORIES} from '../core/catalog.js';
import {THEMES, contrastOn, parseHex, rgba} from '../core/themes.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const site = path.join(root, 'site');
const check = process.argv.includes('--check');
const stale = [];

function write(file, text) {
    const old = fs.existsSync(file) ? fs.readFileSync(file) : null;
    const now = Buffer.from(text);
    if (old && old.equals(now))
        return;
    stale.push(path.relative(root, file));
    if (!check) {
        fs.mkdirSync(path.dirname(file), {recursive: true});
        fs.writeFileSync(file, now);
    }
}

// Colours: the same mixing as desktop/lib/windowcolors.js, plus the widget's.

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

function mix(from, to, amount) {
    const a = parseHex(from);
    const b = parseHex(to);
    const channel = i => Math.round(a[i] + (b[i] - a[i]) * amount).toString(16).padStart(2, '0');
    return `#${channel(0)}${channel(1)}${channel(2)}`;
}

function readable(color, bg, text) {
    for (let amount = 0; amount <= 1; amount += 0.1) {
        const candidate = mix(color, text, amount);
        if (contrast(candidate, bg) >= 4)
            return candidate;
    }
    return text;
}

function dimOn(bg, text) {
    let amount = 0.62;
    while (amount < 1 && contrast(mix(bg, text, amount), bg) < 3.5)
        amount += 0.05;
    return mix(bg, text, Math.min(amount, 1));
}

function colours(t) {
    const bg = t.bg;
    return {
        name: t.name,
        scheme: luminance(bg) > 0.4 ? 'light' : 'dark',
        bg,
        panel: mix(bg, t.text, 0.05),
        raised: mix(bg, t.text, 0.09),
        line: mix(bg, t.text, 0.14),
        text: t.text,
        dim: dimOn(bg, t.text),
        accent: t.accent,
        accentText: contrastOn(t.accent),
        ink: readable(t.accent, bg, t.text),
        ok: readable(t.ok, bg, t.text),
        bad: readable(t.urgent, bg, t.text),
        // The widget itself, as core/themes.js paletteFor draws it.
        widget: rgba(t.bg, t.alpha),
        widgetBorder: rgba(t.text, 0.14),
        urgent: t.urgent,
        urgentText: contrastOn(t.urgent),
        okFill: t.ok,
        okText: contrastOn(t.ok),
        ghost: t.ghost,
        ghostText: contrastOn(t.ghost),
        // The theme's own colour, for the widget's open list heading.
        ui: t.ui,
        swatches: [t.bg, t.text, t.accent, t.urgent, t.ok],
    };
}

// The CSS variables of site/style.css, by palette key.
const VARS = {bg: 'bg', panel: 'panel', raised: 'raised', line: 'line', text: 'text', dim: 'dim', accent: 'accent',
    accentText: 'accent-text', ink: 'ink', ok: 'ok', bad: 'bad', widget: 'widget', widgetBorder: 'widget-border',
    urgent: 'urgent', urgentText: 'urgent-text', okFill: 'ok-fill', okText: 'ok-text', ghost: 'ghost', ghostText: 'ghost-text', ui: 'ui'};
const themes = Object.fromEntries(Object.entries(THEMES).map(([id, t]) => [id, colours(t)]));
write(path.join(site, 'themes.js'),
    '// Written by scripts/site-data.mjs from core/themes.js. Do not edit.\n' +
    `window.NOTI_THEMES = ${JSON.stringify(themes, null, 1)};\n` +
    `// Sets the page's colours to a theme. Run in the head, so a saved theme shows from the start.
window.notiApplyTheme = function (id) {
  var t = window.NOTI_THEMES[id], d = document.documentElement;
  if (!t) return false;
  var vars = ${JSON.stringify(VARS)};
  for (var k in vars) d.style.setProperty('--' + vars[k], t[k]);
  d.style.colorScheme = t.scheme;
  d.setAttribute('data-theme', id);
  return true;
};
window.NOTI_VARS = ${JSON.stringify(VARS)};
try { var saved = localStorage.getItem('noti-theme'); if (saved) window.notiApplyTheme(saved); } catch (e) { /* no storage */ }
`);

// Icons: every one the catalogue and the brands use, and the widget's own.

const WIDGET_ICONS = ['weather-cloudy', 'weather-high', 'call', 'status-working', 'status-done', 'status-blocked',
    'status-failed', 'status-idle', 'noti', 'meeting'];
const icons = new Set(WIDGET_ICONS);
for (const item of CATALOG)
    icons.add(BRANDS[item.key]?.icon ?? item.icon);
for (const brand of Object.values(BRANDS))
    icons.add(brand.icon);
for (const name of [...icons].sort()) {
    const from = path.join(root, 'gnome-extension', 'icons', `${name}-symbolic.svg`);
    write(path.join(site, 'icons', `${name}.svg`), fs.readFileSync(from, 'utf8'));
}

// Integration cards, as the Integrations page in Settings shows them.

const PLATFORM_NAMES = {darwin: 'macOS', win32: 'Windows', linux: 'Linux', gnome: 'GNOME'};
const escape = text => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function card(item) {
    const icon = BRANDS[item.key]?.icon ?? item.icon;
    const only = item.platforms ? `<span class="pill">${item.platforms.map(p => PLATFORM_NAMES[p]).join(', ')}</span>` : '';
    const words = `${item.name} ${item.words ?? ''}`.toLowerCase();
    return `      <li class="integration" data-category="${item.category}" data-words="${escape(words)}">` +
        `<span class="tile"><span class="glyph" style="--icon:url(icons/${icon}.svg)"></span></span>` +
        `<span class="body"><span class="title"><span>${escape(item.name)}</span>${only}</span>` +
        `<span class="about">${escape(item.about)}</span></span></li>`;
}

const groups = CATEGORIES.map(category => {
    const items = CATALOG.filter(item => item.category === category.key);
    return `    <section class="group" data-category="${category.key}" aria-labelledby="cat-${category.key}">\n` +
        `      <h3 class="category" id="cat-${category.key}">${escape(category.name)} <span class="n">${items.length}</span></h3>\n` +
        `      <ul class="cards">\n${items.map(card).join('\n')}\n      </ul>\n    </section>`;
});
const chips = ['    <button type="button" class="chip current" data-filter="all" aria-pressed="true">All <span class="n">' +
    `${CATALOG.length}</span></button>`]
    .concat(CATEGORIES.map(category => `    <button type="button" class="chip" data-filter="${category.key}" aria-pressed="false">` +
        `${escape(category.name)} <span class="n">${CATALOG.filter(item => item.category === category.key).length}</span></button>`));

function replaceBetween(text, name, inner) {
    const start = `<!-- ${name}:start -->`;
    const end = `<!-- ${name}:end -->`;
    const from = text.indexOf(start);
    const to = text.indexOf(end);
    if (from < 0 || to < from)
        throw new Error(`site/index.html has no ${start} ... ${end}`);
    return `${text.slice(0, from + start.length)}\n${inner}\n${text.slice(to)}`;
}

const page = path.join(site, 'index.html');
let html = fs.readFileSync(page, 'utf8');
html = replaceBetween(html, 'chips', chips.join('\n'));
html = replaceBetween(html, 'integrations', groups.join('\n'));
html = html.replace(/<span data-integrations>\d+<\/span>/g, `<span data-integrations>${CATALOG.length}</span>`);
html = html.replace(/<span data-themes>\d+<\/span>/g, `<span data-themes>${Object.keys(THEMES).length}</span>`);
write(page, html);

if (check && stale.length > 0) {
    console.error(`The site is out of date. Run node scripts/site-data.mjs. Stale: ${stale.join(', ')}`);
    process.exit(1);
}
if (!check)
    console.log(stale.length > 0 ? `Updated ${stale.join(', ')}` : 'The site is up to date.');
