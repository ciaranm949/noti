// The settings window: looks, rows, and every integration with its setup
// guide. Credentials are typed here and saved by the app; nobody edits the
// settings file by hand.
let data = null;
let current = new URLSearchParams(location.search).get('section') || 'appearance';
// The integrations page's search and category, kept while moving between pages.
const browse = {query: '', category: 'all'};
// The rows page's search.
let rowsQuery = '';
const nav = document.getElementById('nav');
const page = document.getElementById('page');

const GITHUB_TOKEN_URL = 'https://github.com/settings/tokens/new?scopes=repo,read:user&description=Noti';

// Text with `code`, **bold** and [link](url) pieces, built without innerHTML.
function rich(text) {
    const fragment = document.createDocumentFragment();
    const pattern = /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\((https:[^)]+)\)/g;
    let last = 0;
    for (const match of text.matchAll(pattern)) {
        fragment.append(text.slice(last, match.index));
        if (match[1]) {
            const code = document.createElement('code');
            code.textContent = match[1];
            fragment.append(code);
        } else if (match[2]) {
            const strong = document.createElement('strong');
            strong.textContent = match[2];
            fragment.append(strong);
        } else {
            const link = document.createElement('a');
            link.href = '#';
            link.textContent = match[3];
            link.addEventListener('click', event => {
                event.preventDefault();
                act('open-url', match[4]);
            });
            fragment.append(link);
        }
        last = match.index + match[0].length;
    }
    fragment.append(text.slice(last));
    return fragment;
}

function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key === 'class')
            node.className = value;
        else if (key.startsWith('on'))
            node.addEventListener(key.slice(2), value);
        else if (key.includes('-') && value !== undefined && value !== null)
            node.setAttribute(key, value);
        else if (value !== undefined && value !== null)
            node[key] = value;
    }
    for (const child of children.flat())
        node.append(child instanceof Node ? child : document.createTextNode(String(child ?? '')));
    return node;
}

async function act(name, arg) {
    return window.noti.invoke('settings:action', {name, arg});
}

async function setSetting(key, value) {
    data = await window.noti.invoke('settings:set', {key, value});
    applyColors(data.colors);
}

async function setConfig(section, values) {
    data = await window.noti.invoke('config:set', {section, values});
    drawNav();
}

// Reads the state again a few times, for actions that finish later: a sign in
// in the browser, an app opening or a permission. The page is redrawn only if
// the user is still on it and something changed, so a message or a typed
// value is not wiped for nothing.
function refreshLater() {
    const start = current;
    for (const delay of [1000, 3000, 8000]) {
        setTimeout(async () => {
            const before = JSON.stringify(data);
            data = await window.noti.invoke('settings:get');
            drawNav();
            if (current === start && JSON.stringify(data) !== before)
                show(current);
        }, delay);
    }
}

// The reply of a Setup step is the new state, or {error, data} when it failed.
// Shows the error next to the button and returns whether the step worked.
function takeSetupReply(reply, result) {
    if (reply?.error) {
        data = reply.data;
        result.className = 'result bad';
        result.textContent = reply.error;
        return false;
    }
    data = reply;
    return true;
}

// What is left for the user to do after Noti removes its own files.
function removeAdvice() {
    if (data.platform === 'darwin')
        return 'Noti cannot delete itself, so afterwards move Noti from the Applications folder to the Bin.';
    if (data.platform === 'win32')
        return 'Noti cannot delete itself, so afterwards uninstall it from Settings > Apps.';
    return 'Noti cannot delete itself, so afterwards delete the AppImage, or run sudo apt remove noti if you installed the package.';
}

// The last card of the Setup page. The confirm step is in the page itself.
function removeCard() {
    const card = el('div', {class: 'card'});
    const result = el('span', {class: 'result'});
    const ask = () => {
        card.replaceChildren(field('Remove Noti from this computer…', 'Disconnects Claude Code and Codex, removes the terminal hook and the noti command, turns off start at login and deletes Noti\'s settings and data, then quits.',
            el('div', {class: 'row-actions', style: 'padding:0'},
                el('button', {class: 'action', textContent: 'Remove Noti from this computer…', onclick: sure}))));
    };
    const sure = () => {
        card.replaceChildren(field('Remove Noti and its data?', `This cannot be undone. ${removeAdvice()}`,
            el('div', {class: 'row-actions', style: 'padding:0'}, result,
                el('button', {class: 'action', textContent: 'Cancel', onclick: ask}),
                el('button', {class: 'action primary', textContent: 'Remove', onclick: async () => {
                    result.className = 'result';
                    result.textContent = 'Removing…';
                    const reply = await act('remove-all');
                    if (reply?.error) {
                        data = reply.data;
                        result.className = 'result bad';
                        result.textContent = reply.error;
                        return;
                    }
                    result.className = 'result ok';
                    result.textContent = `Removed. Noti is closing. ${removeAdvice()}`;
                }}))));
    };
    ask();
    return card;
}

function field(label, hint, control, stack = false) {
    return el('div', {class: `field${stack ? ' stack' : ''}`},
        el('div', {class: 'label'}, label, hint ? el('small', {}, rich(hint)) : null), control);
}

function toggle(checked, onChange) {
    const input = el('input', {type: 'checkbox', checked, onchange: () => onChange(input.checked)});
    return el('label', {class: 'switch'}, input, el('span'));
}

function select(options, value, onChange) {
    const node = el('select', {onchange: () => onChange(node.value)},
        options.map(([id, name]) => el('option', {value: id, textContent: name, selected: String(id) === String(value)})));
    return node;
}

// A grid of themes, each with its name and three swatches. Pointing at or
// focusing one previews it on the widget and on this window; leaving the grid
// puts the saved theme back, and a click keeps the theme.
function themePicker() {
    const grid = el('div', {class: 'themes'});
    const preview = id => act('preview-theme', id);
    for (const [id, name, bg, text, accent] of data.themes) {
        const swatch = color => el('span', {class: 'swatch', style: `background:${color}`});
        grid.append(el('button', {class: `theme${id === data.settings.theme ? ' current' : ''}`, type: 'button', title: name,
            onmouseenter: () => preview(id),
            onfocus: () => preview(id),
            onclick: async () => {
                await setSetting('theme', id);
                await preview(null);
                show(current);
            }}, el('span', {class: 'swatches'}, swatch(bg), swatch(text), swatch(accent)), el('span', {class: 'tname'}, name)));
    }
    grid.addEventListener('mouseleave', () => preview(null));
    grid.addEventListener('focusout', event => {
        if (!grid.contains(event.relatedTarget))
            preview(null);
    });
    return grid;
}

const settingToggle = (label, hint, key) => field(label, hint, toggle(data.settings[key], v => setSetting(key, v)));
const configToggle = (section, key, label, hint) =>
    field(label, hint, toggle(data.config[section][key], v => setConfig(section, {[key]: v})));

function configText(section, key, label, hint, {secret = false, placeholder = ''} = {}) {
    const input = el('input', {type: secret ? 'password' : 'text', value: data.config[section][key] ?? '', placeholder,
        autocomplete: 'off', spellcheck: false, onchange: () => setConfig(section, {[key]: input.value})});
    return field(label, hint, input);
}

function configList(section, key, label, hint, placeholder) {
    const area = el('textarea', {value: (data.config[section][key] ?? []).join('\n'), placeholder, spellcheck: false,
        onchange: () => setConfig(section, {[key]: area.value.split('\n').map(l => l.trim()).filter(Boolean)})});
    return field(label, hint, area, true);
}

// A colour that follows the theme until it is changed. Reset goes back.
function colorField(label, hint, key, fallback) {
    const value = data.settings[key];
    const input = el('input', {type: 'color', value: value || fallback, class: value ? '' : 'unset', title: value ? '' : 'Choose a colour to replace the theme\'s own', onchange: async () => {
        await setSetting(key, input.value);
        show(current);
    }});
    const note = value
        ? el('button', {class: 'action small', textContent: 'Reset', title: 'Go back to the theme\'s own', onclick: async () => {
            await setSetting(key, '');
            show(current);
        }})
        : el('span', {class: 'result dim'}, 'Theme\'s own');
    return field(label, hint, el('div', {class: 'row-actions', style: 'padding:0'}, note, input));
}

function guide(title, steps) {
    return el('div', {class: 'guide'}, el('h2', {}, title), el('ol', {}, steps.map(step => el('li', {}, rich(step)))));
}

function testButton(name, label = 'Test connection') {
    const result = el('span', {class: 'result'});
    const button = el('button', {class: 'action', textContent: label, onclick: async () => {
        result.className = 'result';
        result.textContent = 'Checking…';
        const reply = await act('test', name);
        data = reply.data;
        drawNav();
        result.className = `result ${reply.error ? 'bad' : 'ok'}`;
        result.textContent = reply.error ? reply.error : 'Connected';
    }});
    return el('div', {class: 'row-actions'}, button, result);
}

// Pills and sidebar tags start with a capital, whatever the status string says.
const capital = text => (text ? text[0].toUpperCase() + text.slice(1) : text);

// What a card's status pill says for each kind of status.
const KIND_LABELS = {todo: 'Set up', off: 'Off'};

// The same rule as searchMatches in core/catalog.js.
function matches(text, query) {
    return query.toLowerCase().split(/\s+/).filter(Boolean).every(word => text.includes(word));
}

// The contrast ratio of two [r, g, b] colours, as contrastRatio in core/themes.js.
function contrastOf(a, b) {
    const luminance = rgb => {
        const [r, g, b] = rgb.map(v => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const la = luminance(a);
    const lb = luminance(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// The brand colour for a card's glyph when Colour icons is on, or '' for
// the usual colours. A brand colour too close to the page's own colour,
// such as black on a dark page, is left out.
function brandTint(item) {
    if (!data.settings.colorIcons || !item.brand)
        return '';
    const parse = text => (text.match(/\d+(\.\d+)?/g) ?? []).slice(0, 3).map(Number);
    const brand = [1, 3, 5].map(i => parseInt(item.brand.slice(i, i + 2), 16));
    const back = parse(getComputedStyle(document.body).backgroundColor);
    return back.length === 3 && contrastOf(brand, back) >= 2.5 ? item.brand : '';
}

function integrationCard(item) {
    const glyph = el('span', {class: 'glyph'});
    glyph.style.setProperty('-webkit-mask-image', `url(../shared/icons/${item.icon}-symbolic.svg)`);
    const tint = brandTint(item);
    if (tint)
        glyph.style.background = tint;
    return el('button', {class: `integration ${item.kind}`, onclick: () => show(item.page)},
        el('span', {class: 'icon'}, glyph),
        el('span', {class: 'body'},
            el('span', {class: 'title'}, el('span', {}, item.name), el('span', {class: `pill ${item.kind}`}, capital(KIND_LABELS[item.kind] ?? item.text))),
            el('span', {class: 'about'}, item.about)));
}

// Every integration as a card, in categories, with a search and a row of
// category buttons. Typing redraws only the cards, so the search keeps focus.
function integrationsPage() {
    const results = el('div');
    const chips = el('div', {class: 'chips'});
    const connected = item => item.kind === 'on' || item.kind === 'problem';
    const draw = () => {
        const found = data.integrations.filter(item => matches(item.search, browse.query));
        const choices = [['all', 'All', found.length], ['connected', 'Connected', found.filter(connected).length],
            ...data.categories.map(c => [c.key, c.name, found.filter(i => i.category === c.key).length])];
        chips.replaceChildren(...choices.map(([key, name, n]) =>
            el('button', {class: `chip${browse.category === key ? ' current' : ''}`, onclick: () => {
                browse.category = key;
                draw();
            }}, name, el('span', {class: 'n'}, `${n}`))));
        const shown = found.filter(item => browse.category === 'all' || (browse.category === 'connected' ? connected(item) : item.category === browse.category));
        if (shown.length === 0) {
            results.replaceChildren(el('div', {class: 'empty'},
                el('p', {}, browse.query ? `Nothing matches "${browse.query}"${browse.category === 'all' ? '' : ' here'}.` : 'Nothing here yet.'),
                el('p', {class: 'dim'}, 'App badges shows the unread badge of any app on this computer, and the noti command reports any script or terminal command.'),
                el('div', {class: 'row-actions'},
                    el('button', {class: 'action', textContent: 'App badges', onclick: () => show('apps')}),
                    el('button', {class: 'action', textContent: 'Jobs', onclick: () => show('jobs')}))));
            return;
        }
        // Grouped by category, unless one category is chosen.
        const groups = browse.category === 'all' || browse.category === 'connected'
            ? data.categories.map(c => [c.name, shown.filter(i => i.category === c.key)]).filter(([, items]) => items.length > 0)
            : [[null, shown]];
        results.replaceChildren(...groups.flatMap(([title, items]) => [
            title ? el('h2', {class: 'category'}, title) : null,
            el('div', {class: 'cards'}, items.map(integrationCard)),
        ]).filter(Boolean));
    };
    const search = el('input', {type: 'search', class: 'search', value: browse.query, placeholder: 'Search, for example Slack, email or deploys',
        autocomplete: 'off', spellcheck: false, oninput: () => {
            browse.query = search.value;
            draw();
        }, onkeydown: event => {
            if (event.key === 'Escape' && search.value) {
                event.stopPropagation();
                search.value = '';
                browse.query = '';
                draw();
            }
        }});
    draw();
    setTimeout(() => search.focus(), 0);
    return [
        el('h1', {}, 'Integrations'),
        el('p', {class: 'lead'}, 'Connect what you use. Each one opens a page that shows how to set it up and whether it works.'),
        search, chips, results,
    ];
}

const SECTIONS = {
    integrations: {
        name: 'All integrations',
        status: () => {
            const on = data.integrations.filter(i => i.kind === 'on' || i.kind === 'problem').length;
            return [`${on} on`, on > 0];
        },
        build: integrationsPage,
    },
    appearance: {
        name: 'Appearance',
        build: () => [
            el('h1', {}, 'Appearance'),
            el('p', {class: 'lead'}, 'How the widget looks and where it sits.'),
            el('div', {class: 'card'},
                field('Theme', 'Point at a theme to preview it. Click to keep it.', themePicker(), true),
                settingToggle('Colour icons', 'Show each app in its own brand colour. Off keeps the icons in the theme\'s text colour.', 'colorIcons'),
                field('Layout', 'Standard lists every row. Compact is a row of icons. Strip is a slim bar of icons and counts. Dot is one circle in the colour of the most urgent thing, and a click opens the rows. Docked opens a full height, normal resizable window that can be snapped to the side of the display. System tray keeps Noti in the tray: its icon blinks when something new arrives, a click opens the rows under it, and a call opens them by itself.',
                    select(data.layouts, data.settings.layout, v => setSetting('layout', v))),
                field('Widget size', 'Scale the widget. 100% is the current size.',
                    (() => {
                        const value = Math.max(50, Math.min(200, Math.round(data.settings.size ?? 100)));
                        const shown = el('span', {class: 'result', style: 'min-width:60px;text-align:right'}, `${value}%`);
                        const range = el('input', {type: 'range', min: 50, max: 200, value, oninput: () => {
                            shown.textContent = `${range.value}%`;
                        }, onchange: async () => {
                            await setSetting('size', Number(range.value));
                            show(current);
                        }});
                        const reset = value === 100 ? null : el('button', {class: 'action small', textContent: 'Reset', title: 'Return to 100%', onclick: async () => {
                            await setSetting('size', 100);
                            show(current);
                        }});
                        return el('div', {class: 'row-actions', style: 'padding:0'}, shown, range, reset);
                    })()),
                field('Auto hide at the screen edge', 'The widget slides to the side of the screen and comes back when the pointer touches it. When something new arrives, that edge glows softly. Turns off click through.',
                    toggle(data.settings.autoHide, async v => {
                        await setSetting('autoHide', v);
                        show(current);
                    })),
                data.typingAvailable ? settingToggle('Out of the way of typing', 'The widget fades while the text cursor you are typing with is behind it, and comes back when the cursor moves on or you move the pointer. Clicks go to the app underneath while it is faded. It works in apps that say where their text cursor is; code editors such as VS Code only with their accessibility support on.', 'dodgeTyping') : null,
                field('Background opacity', 'How see through the widget is.',
                    (() => {
                        const value = data.settings.opacity;
                        const shown = el('span', {class: 'result dim', style: 'min-width:60px;text-align:right'}, value === null ? 'Theme\'s own' : `${Math.round(value * 100)}%`);
                        const range = el('input', {type: 'range', min: 20, max: 100, value: Math.round((value ?? 0.95) * 100), class: value === null ? 'unset' : '',
                            oninput: () => {
                                range.className = '';
                                shown.textContent = `${range.value}%`;
                            },
                            onchange: async () => {
                                await setSetting('opacity', Number(range.value) / 100);
                                show(current);
                            }});
                        const reset = value === null ? null : el('button', {class: 'action small', textContent: 'Reset', title: 'Go back to the theme\'s own', onclick: async () => {
                            await setSetting('opacity', null);
                            show(current);
                        }});
                        return el('div', {class: 'row-actions', style: 'padding:0'}, shown, range, reset);
                    })()),
                colorField('Border colour', 'The widget\'s outline.', 'borderColor', '#808080'),
                field('Click through', 'Clicks pass through the widget to what is under it, and it fades away while the pointer is over it. The border turns to the locked colour. Leave it with the keyboard shortcut or the tray menu. Turns off auto hide.',
                    toggle(data.settings.ghost, async v => {
                        await act('click-through', v);
                        data = await window.noti.invoke('settings:get');
                    })),
                colorField('Locked border colour', 'The outline while the widget is click through, so you can tell it is locked.', 'lockedBorderColor', '#5ac8fa'),
                settingToggle('Show for incoming calls', 'A hidden widget appears while a Teams call rings.', 'showForCalls')),
            el('div', {class: 'card'},
                field('Display', 'Which screen the widget is on. You can also drag it onto another screen.',
                    select([['', 'Main display'], ...data.displays.map(d => [d.id, d.label])], data.settings.display ?? '',
                        v => setSetting('display', v === '' ? null : Number(v)).then(() => setSetting('x', null)).then(() => setSetting('y', null)))),
                field('Corner', 'Where on that screen.',
                    select([[0, 'Top left'], [1, 'Top right'], [2, 'Bottom left'], [3, 'Bottom right']], data.settings.corner,
                        v => setSetting('corner', Number(v)).then(() => setSetting('x', null)).then(() => setSetting('y', null))))),
        ],
    },
    general: {
        name: 'General',
        build: () => [
            el('h1', {}, 'General'),
            el('p', {class: 'lead'}, 'When Noti starts, and the keys that work from any app.'),
            el('div', {class: 'card'},
                field('Start at login', null, toggle(data.openAtLogin, v => act('login', v).then(() => window.noti.invoke('settings:get').then(d => {
                    data = d;
                })))),
                field('Keyboard shortcuts', 'For the widget, such as Show or hide, Auto hide, Do not disturb and Next layout, and for opening any row\'s list, such as GitHub or Calendar.',
                    el('button', {class: 'action', textContent: 'Change…', onclick: () => act('shortcuts')}))),
        ],
    },
    rows: {
        name: 'Rows',
        build: () => {
            // Read at click time, so a second change starts from the first.
            const list = key => data.settings[key];
            const flip = (key, row, add) => setSetting(key, add ? [...list(key), row] : list(key).filter(k => k !== row));
            const rule = key => data.settings.alertRules[key] ?? 'all';
            const tbody = el('tbody', {});
            // Typing or moving a row redraws only the table, so the search keeps focus.
            const draw = () => {
                const shown = data.rows.filter(([, name]) => matches(name.toLowerCase(), rowsQuery));
                const keys = shown.map(([key]) => key);
                const move = async (key, delta) => {
                    const reply = await act('move-row', {key, delta, shown: keys});
                    if (!reply)
                        return;
                    data = reply;
                    draw();
                    // Keep the keyboard on the same arrow, so it can be pressed again.
                    // At the top or bottom that arrow is disabled and cannot take focus: use the other one.
                    const same = tbody.querySelector(`button[data-move="${key}:${delta}"]`);
                    (same && !same.disabled ? same : tbody.querySelector(`button[data-move="${key}:${-delta}"]`))?.focus();
                };
                const arrow = (key, delta, at) => el('button', {
                    class: 'move', textContent: delta < 0 ? '↑' : '↓', title: delta < 0 ? 'Move up' : 'Move down',
                    'aria-label': `Move ${data.rows.find(r => r[0] === key)[1]} ${delta < 0 ? 'up' : 'down'}`,
                    'data-move': `${key}:${delta}`, disabled: delta < 0 ? at === 0 : at === shown.length - 1,
                    onclick: () => move(key, delta),
                });
                tbody.replaceChildren(...shown.map(([key, name], at) => el('tr', {},
                    el('td', {class: 'move-cell'}, arrow(key, -1, at), arrow(key, 1, at)),
                    el('td', {}, name),
                    el('td', {class: 'check'}, toggle(!list('hiddenRows').includes(key), on => flip('hiddenRows', key, !on))),
                    el('td', {class: 'check'}, toggle(list('hideEmpty').includes(key), on => flip('hideEmpty', key, on))),
                    el('td', {}, select(data.alertRules, rule(key), v => setSetting('alertRules', {...data.settings.alertRules, [key]: v}))))));
                if (shown.length === 0)
                    tbody.append(el('tr', {}, el('td', {colSpan: 5, class: 'dim'}, 'No row matches.')));
            };
            const search = el('input', {type: 'search', class: 'search', value: rowsQuery, placeholder: 'Search rows, for example Teams or GitHub',
                'aria-label': 'Search rows', autocomplete: 'off', spellcheck: false,
                oninput: () => {
                    rowsQuery = search.value;
                    draw();
                },
                onkeydown: event => {
                    if (event.key === 'Escape' && search.value) {
                        event.stopPropagation();
                        search.value = rowsQuery = '';
                        draw();
                    }
                }});
            draw();
            return [
                el('h1', {}, 'Rows'),
                el('p', {class: 'lead'}, 'Use the arrows to reorder. Choose which rows can appear, which hide until they have something, and what each may alert you about. You can also snooze a row from the tray menu.'),
                search,
                el('div', {class: 'card'}, el('table', {},
                    el('thead', {}, el('tr', {}, el('th', {}, ''), el('th', {}, 'Row'), el('th', {class: 'check'}, 'Show'), el('th', {class: 'check'}, 'Hide when empty'), el('th', {}, 'Alerts'))),
                    tbody)),
            ];
        },
    },
    setup: {
        name: 'Setup',
        status: () => {
            const todo = data.setup.filter(i => i.state === 'todo').length;
            return [todo ? `${todo} to do` : 'all set', todo === 0];
        },
        build: () => {
            const refresh = async () => {
                // Some steps finish a moment later, such as a browser or a hook check.
                data = await window.noti.invoke('settings:get');
                // The user may have moved on while this waited.
                if (current === 'setup')
                    show('setup');
                else
                    drawNav();
            };
            // Steps that need a decision are left to their own button.
            const todo = data.setup.filter(i => i.state === 'todo' && !i.ask).length;
            const everything = el('span', {class: 'result'});
            const rows = data.setup.map(item => {
                let control;
                if (item.state === 'unavailable') {
                    control = el('span', {class: 'result'}, item.reason);
                } else if (item.state === 'done') {
                    const undo = ['claude', 'codex', 'gemini', 'copilot', 'cursor', 'opencode', 'grok', 'shell', 'menu'].includes(item.key);
                    const result = el('span', {class: 'result ok'}, 'Done');
                    control = el('div', {class: 'row-actions', style: 'padding:0'}, result,
                        undo ? el('button', {class: 'action', textContent: 'Undo', onclick: async () => {
                            if (takeSetupReply(await act('setup', {key: item.key, on: false}), result))
                                setTimeout(refresh, 600);
                        }}) : null);
                } else {
                    const result = el('span', {class: 'result'});
                    // Steps that open a window or ask the system for a permission end in an ellipsis.
                    const opens = ['chrome', 'accessibility', 'command'].includes(item.key);
                    control = el('div', {class: 'row-actions', style: 'padding:0'}, result,
                        el('button', {class: 'action primary', textContent: `${item.ask ? 'Allow' : 'Set up'}${opens ? '…' : ''}`, onclick: async () => {
                            if (takeSetupReply(await act('setup', {key: item.key, on: true}), result))
                                setTimeout(refresh, 600);
                        }}));
                }
                return field(item.name, item.hint, control);
            });
            return [
                el('h1', {}, 'Setup'),
                el('p', {class: 'lead'}, 'Noti sets itself up the first time it runs, wherever it needs no decision from you. Here is what is done, and what you can still do with one click.'),
                el('div', {class: 'card'}, field('Set everything up', todo > 0 ? `${todo} thing${todo === 1 ? '' : 's'} left that Noti can do.` : 'Nothing left to do.',
                    el('div', {class: 'row-actions', style: 'padding:0'}, everything,
                        el('button', {class: 'action primary', textContent: 'Set up everything', disabled: todo === 0, onclick: async () => {
                            if (takeSetupReply(await act('setup', {key: 'all'}), everything))
                                setTimeout(refresh, 800);
                        }})))),
                el('div', {class: 'card'}, ...rows),
                el('div', {class: 'card'}, field('The tour', 'A short walk through the widget, its lists, shortcuts and menu.',
                    el('button', {class: 'action', textContent: 'Take the tour', onclick: () => act('tour')}))),
                removeCard(),
            ];
        },
    },
    alerts: {
        name: 'Alerts',
        build: () => {
            const part = (key, patch) => setSetting(key, {...data.settings[key], ...patch});
            const time = (key, name, enabled) => el('input', {type: 'time', value: data.settings[key][name], disabled: !enabled, onchange: e => e.target.value && part(key, {[name]: e.target.value})});
            return [
                el('h1', {}, 'Alerts'),
                el('p', {class: 'lead'}, 'When Noti may flash, notify and make a sound. Rows still count while alerts are held back.'),
                el('div', {class: 'card'},
                    field('Do not disturb', 'No flashes, glow or notifications. Rows still update. Also in the tray menu, and as a keyboard shortcut (see Keyboard shortcuts on the General page).',
                        toggle(data.settings.dnd.on, v => part('dnd', {on: v}))),
                    field('Do not disturb on a schedule', 'For example during lunch or a focus block.', toggle(data.settings.dnd.schedule, v => part('dnd', {schedule: v}).then(() => show(current)))),
                    field('From', null, time('dnd', 'from', data.settings.dnd.schedule)),
                    field('Until', null, time('dnd', 'to', data.settings.dnd.schedule))),
                el('div', {class: 'card'},
                    field('Quiet hours', 'Notifications arrive silently, and the widget still shows new things. An end time before the start runs overnight.', toggle(data.settings.quiet.on, v => part('quiet', {on: v}).then(() => show(current)))),
                    field('From', null, time('quiet', 'from', data.settings.quiet.on)),
                    field('Until', null, time('quiet', 'to', data.settings.quiet.on))),
                el('div', {class: 'card'},
                    field('Daily summary', 'One notification a day with what came in.', toggle(data.settings.digest.on, v => part('digest', {on: v}))),
                    field('Hour', 'Sent once, after this hour.', select(Array.from({length: 24}, (_, h) => [h, `${String(h).padStart(2, '0')}:00`]), data.settings.digest.hour, v => part('digest', {hour: Number(v)})))),
                el('p', {class: 'lead'}, 'What each row may alert about is on the Rows page.'),
            ];
        },
    },
    media: {
        name: 'Media',
        status: () => [data.config.media.enabled ? 'On' : 'Off', data.config.media.enabled],
        build: () => [
            el('h1', {}, 'Media'),
            guide('How it works', [
                'Turn on **Show Media** and start a track. The row follows the player that is playing or was active most recently.',
                'Open the row for artwork, playback progress and controls when the player supplies them. The Rows page controls alerts when a new track starts.',
                'Linux reads MPRIS players. Windows reads system media sessions. On macOS, allow automation for Music or Spotify when asked.',
                'The Noti browser extension reads Media Session on YouTube, YouTube Music and Spotify Web. Click the extension icon to allow it on another site.',
            ]),
            el('div', {class: 'card'}, configToggle('media', 'enabled', 'Show Media', null)),
        ],
    },
    system: {
        // Read when drawn, because the platform is known only after the data arrives.
        get name() {
            return data.platform === 'darwin' ? 'System and Reminders' : 'System';
        },
        status: () => (data.platform === 'darwin' ? statusTag('reminders') : ['', false]),
        build: () => {
            const number = (section, key, label, hint, min, max) => field(label, hint, el('input', {type: 'number', min, max, value: data.config[section][key], style: 'width:70px',
                onchange: e => setConfig(section, {[key]: Math.min(max, Math.max(min, Number(e.target.value) || min))})}));
            return [
                el('h1', {}, SECTIONS.system.name),
                el('p', {class: 'lead'}, 'The System row appears only when something needs a look. Nothing to set up: it is on already.'),
                el('div', {class: 'card'},
                    configToggle('system', 'enabled', 'Show System', null),
                    configToggle('system', 'battery', 'Low battery', 'When the battery is low and not charging.'),
                    number('system', 'batteryPercent', 'Battery warning at', 'Percent left.', 5, 50),
                    configToggle('system', 'disk', 'Low disk space', 'When the disk holding your home folder is nearly full.'),
                    number('system', 'diskPercent', 'Disk warning at', 'Percent free.', 2, 50),
                    configToggle('system', 'vpn', 'VPN dropped', 'When a VPN that was connected disconnects. It fades after 15 minutes.')),
                data.platform === 'darwin' ? el('div', {class: 'card'},
                    configToggle('reminders', 'enabled', 'Apple Reminders', 'Reminders due today or overdue. macOS asks once to let Noti control Reminders; choose Allow.')) :
                    el('p', {class: 'lead'}, 'Apple Reminders is for Mac. On Windows and Linux use TickTick, Todoist or Asana.'),
            ];
        },
    },
    jobs: {
        name: 'Jobs',
        status: () => {
            const card = data.integrations.find(i => i.key === 'terminal');
            return card ? [card.text, card.kind === 'on'] : ['', false];
        },
        build: () => {
            const config = data.config.jobs;
            const number = (key, label, hint, min, max) => field(label, hint, el('input', {type: 'number', min, max, value: config[key], style: 'width:70px',
                onchange: e => setConfig('jobs', {[key]: Math.min(max, Math.max(min, Number(e.target.value) || min))})}));
            const cleared = el('span', {class: 'result'});
            return [
                el('h1', {}, 'Jobs'),
                el('p', {class: 'lead'}, 'Jobs are things you start on purpose, so only what you care about shows up. Noti never picks jobs by itself.'),
                guide('How it works', [
                    'Turn on the noti command in **Settings, Setup**, then open a new terminal.',
                    'Put `noti run --` in front of any command, for example `noti run -- npm run build`. It shows in the **Jobs** row while it runs.',
                    'When the command ends the job turns **done** or **failed**, says how long it took, and notifies you as set below. Noti exits with the command\'s own exit code, so scripts and `&&` still work.',
                    'From a script, report your own progress with `noti set deploy --status working`, then `--status done` or `--status failed`.',
                    'Click a finished job, double click the row, or use **Clear** below to remove them. Finished jobs also clear by themselves after the hours set below.',
                ]),
                el('div', {class: 'card'},
                    field('Notify when a job finishes', null, select([['all', 'Always'], ['failed', 'Only when it fails'], ['off', 'Never']], config.notify,
                        value => setConfig('jobs', {notify: value}))),
                    number('keepHours', 'Clear finished jobs after', 'Hours. Clicking a finished job clears it sooner.', 1, 720),
                    field('Clear finished jobs now', 'Or double click the Jobs row, or give it a shortcut on the General page.',
                        el('div', {class: 'row-actions', style: 'padding:0'}, cleared,
                            el('button', {class: 'action', textContent: 'Clear', onclick: async () => {
                                const n = await act('clear-jobs');
                                cleared.textContent = n ? `Cleared ${n}` : 'Nothing to clear';
                            }})))),
                el('h2', {}, 'Examples'),
                el('div', {class: 'card'},
                    field('Run a command', 'Tracked for as long as it runs, with how long it took.', el('code', {}, 'noti run -- npm run build')),
                    field('Name it', 'Give the job an ID and a title if you want a nicer name.', el('code', {}, 'noti run build --title "Release build" -- make')),
                    field('Report from a script', 'Any script can report its own progress.', el('code', {}, 'noti set deploy --status working'))),
                el('p', {class: 'lead'}, data.setup.find(i => i.key === 'command')?.state === 'done'
                    ? 'The noti command is ready in your terminals.'
                    : 'The noti command is not set up yet. Turn it on in Settings, Setup.'),
            ];
        },
    },
    weather: {
        name: 'Weather',
        status: () => statusTag('weather'),
        build: () => {
            const config = data.config.weather;
            const placeSet = Boolean(config.place) && typeof config.latitude === 'number' && typeof config.longitude === 'number';
            const matches = el('div', {class: 'card'});
            const searchResult = el('span', {class: 'result'});
            const input = el('input', {type: 'search', value: '', placeholder: 'A city, for example London', autocomplete: 'off', spellcheck: false});
            const choose = async match => {
                const label = [match.name, match.admin1, match.country].filter(Boolean).join(', ');
                await setConfig('weather', {place: label, latitude: match.latitude, longitude: match.longitude});
                show(current);
            };
            const search = async () => {
                searchResult.className = 'result';
                searchResult.textContent = 'Searching…';
                matches.replaceChildren();
                const reply = await act('weather-search', input.value);
                searchResult.textContent = reply?.error ?? (reply?.matches.length ? '' : 'No places found');
                searchResult.className = `result${reply?.error ? ' bad' : ''}`;
                matches.replaceChildren(...(reply?.matches ?? []).map(match =>
                    field([match.name, match.admin1, match.country].filter(Boolean).join(', '), `${match.latitude.toFixed(2)}, ${match.longitude.toFixed(2)}`,
                        el('button', {class: 'action', textContent: 'Choose', onclick: () => choose(match)}))));
                matches.hidden = !reply?.matches?.length;
            };
            input.addEventListener('keydown', event => {
                if (event.key === 'Enter')
                    search();
            });
            matches.hidden = true;
            const result = el('span', {class: 'result'});
            const test = el('div', {class: 'row-actions'},
                el('button', {class: 'action', textContent: 'Test', onclick: async () => {
                    result.className = 'result';
                    result.textContent = 'Checking…';
                    const reply = await act('weather-test');
                    data = reply.data;
                    drawNav();
                    result.className = `result ${reply.error || !reply.reading ? 'bad' : 'ok'}`;
                    result.textContent = reply.error ?? (reply.reading ? `${reply.reading.place}: ${reply.reading.text}. ${reply.reading.detail}` : 'Choose a place first');
                }}), result);
            const hidden = data.settings.hiddenRows.includes('weather');
            return [
                el('h1', {}, 'Weather'),
                el('p', {class: 'lead'}, 'The temperature and today\'s forecast where you choose, at the top of the widget. Move it on the Rows page. Beside it, a small detail such as the chance of rain, the high or the low changes every few seconds. Choose what it shows below.'),
                el('div', {class: 'card'},
                    field('Show Weather', null, toggle(!hidden, async on => {
                        const rows = data.settings.hiddenRows.filter(k => k !== 'weather');
                        await setSetting('hiddenRows', on ? rows : [...rows, 'weather']);
                        drawNav();
                    })),
                    field('Place', placeSet ? config.place : 'None chosen yet.', null),
                    field('Search for a place', 'Press Enter. Only the place you choose, as coordinates, is sent for the forecast, to Open-Meteo.',
                        el('div', {class: 'row-actions', style: 'padding:0'}, searchResult,
                            input, el('button', {class: 'action', textContent: 'Search', onclick: search}))),
                    field('Units', null, select([['celsius', 'Celsius'], ['fahrenheit', 'Fahrenheit']], config.units, v => setConfig('weather', {units: v}))),
                    test),
                matches,
                el('h2', {class: 'category'}, 'Row text'),
                el('div', {class: 'card'},
                    configToggle('weather', 'showTemp', 'Temperature', 'For example 12°.'),
                    configToggle('weather', 'showCondition', 'Condition', 'For example Partly cloudy.'),
                    configToggle('weather', 'showPlace', 'Place name', 'The city you chose.')),
                el('h2', {class: 'category'}, 'Rotating detail'),
                el('div', {class: 'card'},
                    configToggle('weather', 'detailRain', 'Chance of rain', 'Today\'s highest chance.'),
                    configToggle('weather', 'detailHigh', 'High', 'Today\'s highest temperature.'),
                    configToggle('weather', 'detailLow', 'Low', 'Today\'s lowest temperature.'),
                    configToggle('weather', 'detailFeels', 'Feels like', 'The temperature it feels like now.'),
                    configToggle('weather', 'detailWind', 'Wind', 'The wind speed now.'),
                    field('Change every', 'Choose Do not rotate to keep showing the first detail you turned on.',
                        select([['3', '3 seconds'], ['5', '5 seconds'], ['10', '10 seconds'], ['0', 'Do not rotate']], config.rotateSeconds,
                            v => setConfig('weather', {rotateSeconds: Number(v)})))),
            ];
        },
    },
    github: {
        name: 'GitHub',
        status: () => statusTag('github'),
        build: () => [
            el('h1', {}, 'GitHub'),
            el('p', {class: 'lead'}, 'Failing checks on your pull requests, and reviews asked of you.'),
            guide('Set up', [
                `[Create a token](${GITHUB_TOKEN_URL}) on GitHub. The page opens with the right access already ticked: \`repo\` and \`read:user\`.`,
                'Choose an expiry, click **Generate token** and copy it.',
                'Paste it below. It is saved on this computer only, and sent only to GitHub.',
            ]),
            el('div', {class: 'card'},
                configToggle('github', 'enabled', 'Show GitHub', null),
                configText('github', 'token', 'Access token', 'Starts with ghp_ or github_pat_.', {secret: true, placeholder: 'Paste your token'}),
                testButton('github')),
            el('div', {class: 'card'},
                configToggle('github', 'mine', 'My pull requests', 'Your open pull requests, with whether their checks pass.'),
                configToggle('github', 'actions', 'Failed Actions runs', 'Failed GitHub Actions runs from the repositories you pushed to lately, until a newer run passes.'),
                configToggle('github', 'drafts', 'Include drafts', 'Off shows only pull requests that are ready for review.'),
                configToggle('github', 'reviewRequests', 'Review requests', 'Open pull requests where someone asked you to review.')),
        ],
    },
    jenkins: {
        name: 'Jenkins',
        status: () => statusTag('jenkins'),
        build: () => [
            el('h1', {}, 'Jenkins'),
            el('p', {class: 'lead'}, 'Failed and running builds.'),
            guide('Set up', [
                'Enter your Jenkins address, for example `https://jenkins.example.com`.',
                'To see private jobs, open your Jenkins user page, then **Configure**, then **Add new Token**, and paste it below with your user name.',
                'Leave Jobs empty to show every job, or list the ones you want, one per line. Use `folder/job` for jobs inside folders.',
            ]),
            el('div', {class: 'card'},
                configText('jenkins', 'url', 'Jenkins address', null, {placeholder: 'https://jenkins.example.com'}),
                configText('jenkins', 'user', 'User name', 'Only needed for private jobs.'),
                configText('jenkins', 'token', 'API token', null, {secret: true}),
                configList('jenkins', 'jobs', 'Jobs', 'One per line. Empty shows all.', 'firmware-release\nteam/nightly-tests'),
                testButton('jenkins')),
        ],
    },
    calendar: {
        name: 'Calendar',
        status: () => statusTag('calendar'),
        build: () => [
            el('h1', {}, 'Calendar'),
            el('p', {class: 'lead'}, 'The Meetings row counts down to your next meeting and reminds you five minutes before.'),
            guide('Set up', [
                'Outlook on the web needs nothing more than the Chrome extension: it reads your calendar while an Outlook tab is open.',
                'For any other calendar, find its secret iCal link. In Google Calendar: Settings, your calendar, **Secret address in iCal format**. In Outlook: Calendar, Share, Publish, then copy the **ICS** link.',
                'Or use calendar files: **Add file** takes an exported `.ics` file, **Add folder** takes every `.ics` file in a folder, for example one a sync tool fills. Noti reads them again every minute, so a saved change shows quickly.',
                'Paste links below, one per line, or add files and folders.',
            ]),
            el('div', {class: 'card'},
                configToggle('calendar', 'outlook', 'Outlook on the web', 'Use the meetings the Chrome extension reads from Outlook.'),
                configList('calendar', 'ics', 'Calendar links, files and folders', 'Treat links like passwords: anyone with one can read your calendar. A path is read from this computer.', 'https://calendar.google.com/calendar/ical/.../basic.ics\n/Users/you/Calendars/work.ics'),
                field('Add from this computer', 'A file or a folder of .ics files. It is added to the list above.',
                    el('div', {class: 'row-actions', style: 'padding:0'},
                        ...['file', 'folder'].map(kind => el('button', {class: 'action', textContent: `Add ${kind}…`, onclick: async () => {
                            data = await act('add-calendar-source', kind);
                            show('calendar');
                        }})))),
                testButton('calendar', 'Check calendars')),
        ],
    },
    ticktick: {
        name: 'TickTick',
        status: () => statusTag('ticktick'),
        build: () => [
            el('h1', {}, 'TickTick'),
            el('p', {class: 'lead'}, 'Tasks due today, and overdue ones.'),
            guide('Set up', [
                '[Open the TickTick developer site](https://developer.ticktick.com/manage), sign in and click **New App**.',
                'Set its **OAuth redirect URL** to the address below, exactly, and save.',
                'Copy the app\'s client ID and client secret into the fields below.',
                'Click **Sign in to TickTick** and approve access in your browser. Noti only asks to read tasks.',
            ]),
            el('div', {class: 'card'},
                field('Redirect URL', 'Copy this into your TickTick app.', el('code', {textContent: data.redirect})),
                configText('ticktick', 'clientId', 'Client ID', null),
                configText('ticktick', 'clientSecret', 'Client secret', null, {secret: true}),
                field('Account', data.ticktickSignedIn ? 'Signed in.' : 'Not signed in.',
                    el('button', {class: 'action primary', textContent: data.ticktickSignedIn ? 'Sign in again…' : 'Sign in to TickTick…', onclick: async () => {
                        await act('ticktick-sign-in');
                        refreshLater();
                    }})),
                testButton('ticktick', 'Check tasks')),
        ],
    },
    mstodo: {
        name: 'Microsoft To Do',
        status: () => statusTag('mstodo'),
        build: () => {
            const result = el('div', {class: 'result', style: 'font-size:15px'});
            return [
                el('h1', {}, 'Microsoft To Do'),
                el('p', {class: 'lead'}, 'Tasks due today, and overdue ones, from a personal or work Microsoft account.'),
                guide('Set up once', [
                    '[Register an app](https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/CreateApplicationBlade/isMSAApp~/false). Name it Noti. For account types choose any organisational directory and personal Microsoft accounts. Leave the redirect address empty and click Register.',
                    'Open **Authentication**, scroll to **Advanced settings**, set **Allow public client flows** to Yes and save.',
                    'Open **API permissions**, click **Add a permission**, choose **Microsoft Graph**, **Delegated**, and tick **Tasks.Read**.',
                    'Copy the **Application (client) ID** from the Overview page into the field below, then click **Sign in**. Noti shows a short code, opens Microsoft\'s page and copies the code. Paste it there and approve.',
                ]),
                el('div', {class: 'card'},
                    configText('mstodo', 'clientId', 'Application (client) ID', 'Not a secret. A long id with dashes.'),
                    field('Account', data.mstodoSignedIn ? 'Signed in.' : 'Not signed in.',
                        el('button', {class: 'action primary', textContent: data.mstodoSignedIn ? 'Sign in again…' : 'Sign in…', onclick: async () => {
                            result.className = 'result';
                            result.textContent = 'Asking Microsoft…';
                            const reply = await act('mstodo-sign-in');
                            result.className = `result ${reply.error ? 'bad' : 'ok'}`;
                            result.textContent = reply.error ? reply.error : `Enter ${reply.userCode} on the Microsoft page that opened (the code is copied).`;
                            if (!reply.error)
                                refreshLater();
                        }})),
                    el('div', {class: 'row-actions'}, result),
                    testButton('mstodo', 'Check tasks')),
            ];
        },
    },
    backup: {
        name: 'Export and import',
        build: () => {
            const result = el('span', {class: 'result'});
            const say = (text, ok) => {
                result.className = `result ${ok ? 'ok' : 'bad'}`;
                result.textContent = text;
            };
            const password = el('input', {type: 'password', autocomplete: 'new-password'});
            const again = el('input', {type: 'password', autocomplete: 'new-password'});
            let credentials = false;
            const unlock = el('input', {type: 'password', autocomplete: 'off'});
            const preview = el('div', {class: 'card'});
            preview.hidden = true;
            const doExport = async () => {
                result.className = 'result';
                result.textContent = '';
                const reply = await act('export-settings', {password: password.value, again: again.value, credentials});
                if (reply.message)
                    say(reply.message, reply.ok);
            };
            const finish = async name => {
                const done = await act(name);
                if (done.data) {
                    data = done.data;
                    show('backup');
                    return;
                }
                preview.hidden = true;
                say(done.message, done.ok);
            };
            const doImport = async () => {
                result.className = 'result';
                result.textContent = '';
                preview.hidden = true;
                const reply = await act('import-settings', {password: unlock.value});
                if (!reply.preview) {
                    if (reply.message)
                        say(reply.message, false);
                    return;
                }
                preview.replaceChildren(
                    el('h2', {}, 'This file will restore'),
                    el('ul', {}, reply.preview.map(line => el('li', {}, line))),
                    el('div', {class: 'row-actions'},
                        el('button', {class: 'action primary', textContent: 'Restore', onclick: () => finish('import-apply')}),
                        el('button', {class: 'action', textContent: 'Cancel', onclick: () => finish('import-cancel')})));
                preview.hidden = false;
            };
            return [
                el('h1', {}, 'Export and import'),
                el('p', {class: 'lead'}, 'Move your setup to another computer, or keep a copy. The file holds how the widget looks and which integrations are set up. It is always encrypted with a password you choose.'),
                el('div', {class: 'guide'}, el('h2', {}, 'Passwords and tokens'), el('ol', {},
                    el('li', {}, 'With "Include passwords and tokens" off, the file has none, and an import keeps the ones this computer already has.'),
                    el('li', {}, 'Turn it on to also save every token, client secret, calendar link and saved sign in. Anyone with the file and its password can use them, so store it safely.'),
                    el('li', {}, 'Noti cannot recover a lost password. The same file imports on macOS, Windows and GNOME.'))),
                el('div', {class: 'card'},
                    field('Password', 'At least 8 characters.', password),
                    field('Type it again', '', again),
                    field('Include passwords and tokens', 'Off by default.', toggle(false, on => {
                        credentials = on;
                    })),
                    el('div', {class: 'row-actions'},
                        el('button', {class: 'action', textContent: 'Export…', onclick: doExport}))),
                el('div', {class: 'card'},
                    field('Password of the file', 'Leave empty for an older plain file.', unlock),
                    el('div', {class: 'row-actions'},
                        el('button', {class: 'action', textContent: 'Import…', onclick: doImport}))),
                preview,
                el('div', {class: 'row-actions'}, result),
            ];
        },
    },
    agents: {
        name: 'Agents',
        status: () => {
            const connected = Object.values(data.hooks).filter(h => h.connected).length;
            return [connected ? `${connected} connected` : '', connected > 0];
        },
        build: () => [
            el('h1', {}, 'Agents'),
            el('p', {class: 'lead'}, 'Whether your coding agents are working, waiting for you or done. Each agent gets its own row, with or without herdr.'),
            guide('Set up', [
                'Click **Connect** for the agent. Noti adds hooks to its settings, keeping a backup of the original and leaving your own hooks alone.',
                'Start a new session. Sessions already running are not reported.',
                'Codex asks you to approve the new hooks the first time it starts. Its hooks also report sessions of the ChatGPT app, which show in their own ChatGPT row.',
                'Disconnect removes only Noti\'s hooks. Tools without hooks, such as Aider and Amp, can report with `noti run NAME -- COMMAND`.',
            ]),
            el('div', {class: 'card'}, ...Object.entries(data.hooks).map(([key, info]) => {
                return field(info.name, !info.installed ? 'Not installed on this computer.' : (info.connected ? 'Connected.' : 'Not connected.'),
                    info.installed ? el('button', {class: `action${info.connected ? '' : ' primary'}`, textContent: info.connected ? 'Disconnect' : 'Connect',
                        onclick: async () => {
                            data = await act(info.connected ? 'disconnect' : 'connect', key);
                            setTimeout(async () => {
                                data = await window.noti.invoke('settings:get');
                                show(current);
                            }, 600);
                        }}) : el('span'));
            })),
            el('div', {class: 'card'}, field('Ollama', 'Shows the models Ollama has loaded, while it runs. Nothing to set up.', el('span'))),
            ...multiplexerSection(),
        ],
    },
    apps: {
        name: 'App badges',
        status: () => statusTag('apps'),
        build: () => [
            el('h1', {}, 'App badges'),
            el('p', {class: 'lead'}, `Unread badges other apps show on their ${{darwin: 'Dock', linux: 'launcher'}[data.platform] ?? 'taskbar'} icons, such as Signal or a mail app.`),
            el('div', {class: 'card'},
                configToggle('appBadges', 'enabled', 'Show the Apps row', null),
                configList('appBadges', 'ignore', 'Ignore these apps', 'One per line, by name.', 'Slack')),
        ],
    },
};

// Settings, Agents: the one multiplexer Noti takes agents from.
function multiplexerSection() {
    const mux = data.multiplexer;
    const options = [
        ['auto', `Detect automatically (${mux.detected ?? 'none found'})`],
        ['none', 'None'],
        ...mux.programs.map(p => [p.key, `${p.name}${p.installed ? '' : ' (not installed)'}`]),
    ];
    const active = mux.active;
    let status = 'No multiplexer is used. The Agents row stays hidden.';
    let about = null;
    if (active) {
        if (!active.installed) {
            status = `${active.name} is not installed.`;
            about = el('button', {class: 'action', textContent: 'About…', onclick: () => act('open-url', active.site)});
        } else if (active.running) {
            status = `${active.name} is running. Its agents show in the Agents row.${active.noFocus ? ' Clicking one cannot open it: the command that shows an agent is missing.' : ''}`;
        } else {
            status = `${active.name} is installed, not running.`;
        }
    }
    return [
        el('h2', {class: 'category'}, 'Your multiplexer'),
        el('p', {class: 'lead'}, 'The program you run your coding agents in, such as an agent desktop app or a terminal multiplexer. Noti shows its agents in the Agents row, and a session open in it shows there instead of in its own row.'),
        el('div', {class: 'card'},
            field('Program', status, select(options, mux.setting, async v => {
                await setSetting('multiplexer', v);
                show(current);
                // The program takes a moment to answer: the app sends its state
                // again when it does (the 'multiplexer' message below).
            })),
            about ? el('div', {class: 'row-actions'}, about) : null),
    ];
}

function statusTag(key) {
    const status = data.status[key];
    if (!status)
        return ['', false];
    return [status.text, /^(connected|on$|\d)/.test(status.text) || /pull requests|jobs|due|Outlook|links|with badges/.test(status.text)];
}

const GROUPS = [
    ['Widget', ['setup', 'general', 'appearance', 'rows', 'alerts', 'backup']],
    ['Integrations', ['integrations']],
];

// Integration pages, which open from the integrations page and lead back to it.
function integrationPages() {
    return new Set(data.integrations.map(i => i.page).filter(page => page !== 'setup'));
}

// The pages of integrations that are on or have a problem, for the sidebar.
function connectedPages() {
    const pages = [];
    for (const item of data.integrations) {
        if ((item.kind === 'on' || item.kind === 'problem') && item.page !== 'setup' && !pages.includes(item.page))
            pages.push(item.page);
    }
    return pages;
}

// Chat apps: where Noti can read each one. desktop lists the systems with
// a desktop app Noti reads; web is the address of its web app in Chrome.
const CHAT_APPS = {
    teams: {web: 'https://teams.microsoft.com', desktop: ['darwin', 'win32'], app: 'Teams', calls: true},
    outlook: {web: 'https://outlook.office.com/mail', desktop: ['darwin', 'win32'], app: 'Outlook'},
    gmail: {web: 'https://mail.google.com'},
    slack: {web: 'https://app.slack.com'},
    discord: {web: 'https://discord.com/app'},
    whatsapp: {web: 'https://web.whatsapp.com', desktop: ['darwin', 'win32'], app: 'WhatsApp', calls: true},
    telegram: {web: 'https://web.telegram.org'},
    imessage: {desktop: ['darwin'], app: 'Messages'},
    facetime: {desktop: ['darwin'], app: 'FaceTime', calls: true},
};

// One step of a checklist: done, or a button that does it.
function step(label, hint, done, button) {
    return field(label, hint, done ? el('span', {class: 'result ok'}, 'Done') : button);
}

function appStatusText(key, status, spec) {
    if (!status.on)
        return 'Off. Switch it on above.';
    if (status.ringing)
        return 'A call is ringing.';
    const unread = status.count > 0 ? `, ${status.count} new` : '';
    if (status.running && spec.desktop?.includes(data.platform))
        return `Reading the ${spec.app} app${unread}.`;
    if (status.tab)
        return `Reading the ${CATALOG_NAME(key)} tab in Chrome${unread}.`;
    if (key === 'facetime')
        return data.accessibility ? 'Ready. Missed calls and incoming calls show here.' : 'Waiting for Accessibility, below.';
    if (spec.desktop?.includes(data.platform))
        return `Waiting for the ${spec.app} app${spec.web ? ' or its tab in Chrome' : ''}.`;
    return status.chrome ? `Waiting for a ${CATALOG_NAME(key)} tab in Chrome.` : 'Waiting for Noti for Chrome, below.';
}

const CATALOG_NAME = key => data.integrations.find(i => i.key === key)?.name ?? key;

function addAppSections() {
    for (const [key, spec] of Object.entries(CHAT_APPS)) {
        const item = data.integrations.find(i => i.key === key);
        if (!item || !data.apps[key])
            continue;
        SECTIONS[key] = {
            name: item.name,
            status: () => {
                const card = data.integrations.find(i => i.key === key);
                return [card.kind === 'todo' ? 'Set up' : card.text, card.kind === 'on'];
            },
            build: () => {
                const status = data.apps[key];
                const desktop = spec.desktop?.includes(data.platform);
                const mac = data.platform === 'darwin';
                const onOff = async on => {
                    const hidden = data.settings.hiddenRows.filter(k => k !== key);
                    await setSetting('hiddenRows', on ? hidden : [...hidden, key]);
                    show(current);
                };
                const parts = [
                    el('h1', {}, item.name),
                    el('p', {class: 'lead'}, item.about),
                    el('div', {class: 'card'},
                        field(`Show ${item.name}`, spec.calls ? 'Its row, its unread count and its incoming calls.' : 'Its row and its unread count.',
                            toggle(status.on, onOff)),
                        field('Status', appStatusText(key, status, spec), null)),
                ];
                if (desktop) {
                    const steps = [];
                    if (mac) {
                        const result = el('span', {class: 'result'});
                        steps.push(step('Allow Accessibility', 'Noti reads Dock badges and call banners through it. macOS asks once.',
                            data.accessibility, el('div', {class: 'row-actions', style: 'padding:0'}, result,
                                el('button', {class: 'action primary', textContent: 'Allow…', onclick: async () => {
                                    if (takeSetupReply(await act('setup', {key: 'accessibility'}), result))
                                        refreshLater();
                                }}))));
                    }
                    if (key === 'facetime' || (key === 'whatsapp' && mac)) {
                        steps.push(field('Call banners', `Keep notifications for ${spec.app} on, as banners or alerts. Calls are read from them.`,
                            mac ? el('button', {class: 'action', textContent: 'Notification settings…', onclick: () => act('notification-settings')}) : null));
                    }
                    if (key === 'imessage') {
                        steps.push(field('Keep Messages in the Dock', 'Noti reads the unread badge on its Dock icon.', null));
                    }
                    if (key !== 'facetime') {
                        steps.push(step(`Open ${spec.app}`, status.installed || key === 'imessage' ? null : `${spec.app} does not look installed.`,
                            status.running, el('button', {class: 'action', textContent: `Open ${spec.app}`, onclick: async () => {
                                await act('open-app', key);
                                refreshLater();
                            }})));
                    }
                    if (!mac && key !== 'imessage')
                        steps.push(field('Notifications', `Keep notifications for ${spec.app} on in Windows settings: the badge${spec.calls ? ' and calls come' : ' comes'} from them.`, null));
                    parts.push(el('h2', {}, spec.web ? `With the ${spec.app} app` : 'Set up'), el('div', {class: 'card'}, ...steps));
                }
                if (spec.web) {
                    parts.push(el('h2', {}, desktop ? 'Or in Chrome' : 'Set up'), el('div', {class: 'card'},
                        step('Connect Noti for Chrome', 'Reads the tab, so you need no account or token. Opens it in the Chrome Web Store.', status.chrome,
                            el('button', {class: 'action primary', textContent: 'Set up…', onclick: async () => {
                                await act('chrome');
                                refreshLater();
                            }})),
                        step(`Open ${item.name} in Chrome`, desktop ? `Used when the ${spec.app} app is closed.` : null, status.tab,
                            el('button', {class: 'action', textContent: 'Open in Chrome', onclick: () => act('open-url', spec.web)}))));
                }
                return parts;
            },
        };
    }
}

// One page per token based service, built from its description in core/providers/.
function addProviderSections() {
    for (const p of data.providers) {
        SECTIONS[p.key] = {
            name: p.name,
            status: () => {
                const [text] = statusTag(p.key);
                return [text, /^\d/.test(text)];
            },
            build: () => [
                el('h1', {}, p.name),
                el('p', {class: 'lead'}, `Shows ${p.unit} that need you.`),
                guide('Set up', p.guide),
                el('div', {class: 'card'},
                    configToggle(p.key, 'enabled', `Show ${p.name}`, null),
                    ...p.fields.map(f => {
                        if (f.type === 'toggle')
                            return configToggle(p.key, f.key, f.label, f.hint);
                        if (f.type === 'lines')
                            return configList(p.key, f.key, f.label, f.hint, '');
                        return configText(p.key, f.key, f.label, f.hint, {secret: f.secret, placeholder: f.placeholder});
                    }),
                    testButton(p.key)),
            ],
        };
    }
}

function drawNav() {
    nav.replaceChildren();
    const connected = connectedPages();
    // An integration page that is not in the sidebar keeps All integrations lit.
    const lit = integrationPages().has(current) && !connected.includes(current) ? 'integrations' : current;
    const button = key => {
        const section = SECTIONS[key];
        let [text, ok] = section.status ? section.status() : ['', false];
        // A failing integration says so briefly; its page has the details.
        const problem = connected.includes(key) && data.integrations.some(i => i.page === key && i.kind === 'problem');
        if (problem)
            text = 'needs a look';
        return el('button', {class: key === lit ? 'current' : '', onclick: () => openPage(key)},
            el('span', {}, section.name), el('span', {class: `tag${problem ? ' bad' : (ok ? ' ok' : '')}`}, capital(text)));
    };
    for (const [title, keys] of GROUPS) {
        nav.append(el('h3', {}, title));
        for (const key of keys)
            nav.append(button(key));
    }
    if (connected.length > 0) {
        nav.append(el('h3', {}, 'Connected'));
        for (const key of connected)
            nav.append(button(key));
    }
}

// A page opened from the sidebar or by the app starts fresh: the integrations
// page forgets its search. Only the back button keeps it.
function openPage(key) {
    if (key === 'integrations') {
        browse.query = '';
        browse.category = 'all';
    }
    show(key);
}

function show(key) {
    // Drawing the same page again keeps its scroll place.
    const keep = key === current ? page.scrollTop : 0;
    current = SECTIONS[key] ? key : 'appearance';
    drawNav();
    const back = integrationPages().has(current)
        ? el('button', {class: 'back', textContent: '‹ All integrations', onclick: () => show('integrations')}) : null;
    page.replaceChildren(...[back, ...SECTIONS[current].build()].filter(Boolean));
    page.scrollTop = keep;
}

// The app sends the multiplexer's state again whenever the program in use
// starts, stops or lists its agents, so the status line never stays stale.
window.noti.on('multiplexer', value => {
    if (!data || JSON.stringify(data.multiplexer) === JSON.stringify(value))
        return;
    data.multiplexer = value;
    if (current === 'agents')
        show(current);
});

window.noti.on('section', key => {
    openPage(key);
});

// Escape on an integration page goes back to All integrations.
window.addEventListener('keydown', event => {
    if (event.key === 'Escape' && !event.defaultPrevented && data && integrationPages().has(current))
        show('integrations');
});

window.noti.invoke('settings:get').then(value => {
    data = value;
    applyColors(data.colors);
    addProviderSections();
    addAppSections();
    show(current);
});
