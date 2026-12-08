import {MEDIA_COMMANDS, mediaPosition, mediaTime} from '../shared/core/media.js';

// Draws the view the app sends, and reports presses and the widget's size.
const widget = document.getElementById('widget');
const seenPulses = {};

function el(tag, className, style) {
    const node = document.createElement(tag);
    if (className)
        node.className = className;
    if (style)
        Object.assign(node.style, style);
    return node;
}

function icon(name, color, size = 16) {
    const node = el('span', `icon${size === 16 ? '' : ` s${size}`}`, {color});
    node.style.setProperty('--icon', `url("../shared/icons/${name}-symbolic.svg")`);
    return node;
}

function chip(view, running) {
    const box = el('span', 'chip', {backgroundColor: view.theme.ghost});
    box.append(icon('status-working', view.theme.ghostText, 10));
    const label = el('span', '', {color: view.theme.ghostText});
    label.textContent = `${running}`;
    box.append(label);
    return box;
}

function count(row) {
    const node = el('span', 'count', {color: row.look.badgeText, backgroundColor: row.look.badge});
    node.textContent = row.count;
    if (row.pulse && seenPulses[row.key] !== row.pulse) {
        seenPulses[row.key] = row.pulse;
        node.classList.add('pulse');
    }
    return node;
}

// A small detail where a count would be, such as Weather's chance of rain: a
// mini icon and a few characters, in the row's text colour. Rows with more
// than one detail change it on a timer that only touches these nodes.
const detailBoxes = [];
let detailTimer = 0;

// Which detail shows now, the same way for every part of the widget: the
// clock decides, so a full redraw does not restart the rotation.
function detailIndex(count, seconds) {
    if (count <= 1 || seconds <= 0)
        return 0;
    return Math.floor(Date.now() / (seconds * 1000)) % count;
}

function detailContent(box) {
    const entry = box.details[box.index];
    box.node.replaceChildren();
    const picture = icon(entry.icon, box.color, 12);
    const text = el('span', 'detail-text');
    text.textContent = entry.text;
    box.node.append(picture, text);
}

function detail(row) {
    const node = el('span', 'detail', {color: row.look.name});
    const box = {node, details: row.details, rotate: row.rotate, color: row.look.name, index: detailIndex(row.details.length, row.rotate)};
    detailContent(box);
    if (row.details.length > 1 && row.rotate > 0)
        detailBoxes.push(box);
    return node;
}

// Waits for the next change of detail, then fades each rotating one to its new detail.
function scheduleDetails() {
    if (detailBoxes.length === 0)
        return;
    const wait = Math.min(...detailBoxes.map(box => box.rotate * 1000 - (Date.now() % (box.rotate * 1000))));
    detailTimer = setTimeout(() => {
        for (const box of detailBoxes) {
            const next = detailIndex(box.details.length, box.rotate);
            if (next === box.index)
                continue;
            box.index = next;
            box.node.style.opacity = 0;
            setTimeout(() => {
                detailContent(box);
                box.node.style.opacity = 1;
            }, 150);
        }
        scheduleDetails();
    }, wait + 20);
}

// The largest window the app makes, as in main.js.
const MAX_WINDOW = 1200;

let mediaTimer;

function mediaCard(entry, theme) {
    const player = entry.media;
    const card = el('div', 'media-card', {color: theme.text});
    const track = el('div', 'media-track');
    const art = entry.image ? el('img', 'media-art') : icon('media', theme.dim, 44);
    if (entry.image) {
        art.alt = '';
        art.src = entry.image;
    }
    const names = el('div', 'media-names');
    const title = el('div', 'media-title');
    title.textContent = entry.text;
    const artist = el('div', 'media-artist', {color: theme.dim});
    artist.textContent = player.artist;
    names.append(title, artist);
    track.append(art, names);

    const progress = el('progress', 'media-progress', {accentColor: theme.ui});
    progress.setAttribute('aria-label', 'Playback progress');
    const time = el('div', 'media-time', {color: theme.dim});
    const tick = () => {
        const position = mediaPosition(player);
        progress.max = player.duration || 1;
        progress.value = player.duration ? position ?? 0 : 0;
        time.textContent = `${mediaTime(position)} / ${mediaTime(player.duration)}`;
    };
    tick();
    if (player.playing)
        mediaTimer = setInterval(tick, 1000);

    const controls = el('div', 'media-controls');
    const symbols = {Previous: '⏮', PlayPause: player.playing ? '⏸' : '▶', Next: '⏭'};
    for (const [command, label] of Object.entries(MEDIA_COMMANDS)) {
        const button = el('button', 'media-button', {color: theme.text});
        button.type = 'button';
        button.dataset.item = `${entry.id}:${command}`;
        button.textContent = symbols[command];
        button.title = command === 'PlayPause' ? (player.playing ? 'Pause' : 'Play') : label;
        button.setAttribute('aria-label', button.title);
        button.disabled = !player.commands.includes(command);
        // Mouse presses use the widget's normal press/release pair.
        button.addEventListener('click', event => {
            if (event.detail === 0) {
                window.noti.send('press', {item: button.dataset.item});
                window.noti.send('release');
            }
        });
        controls.append(button);
    }
    card.append(track, progress, time, controls);
    return card;
}

function render(view) {
    clearInterval(mediaTimer);
    // The rotation stops here and starts again only for rows that are drawn with details.
    clearTimeout(detailTimer);
    detailBoxes.length = 0;
    // The Docked layout is a normal window; keep its content at native scale.
    const scale = view.layout === 'docked' ? 1 : Math.max(0.5, Math.min(2, (view.size ?? 100) / 100));
    document.body.style.zoom = String(scale);
    const t = view.theme;
    const layout = view.layout;
    widget.className = layout === 'standard' ? '' : layout;
    widget.classList.toggle('edge-dock', Boolean(view.edge));
    widget.classList.toggle('edge-bottom', view.edge === 'bottom');
    widget.classList.toggle('edge-right', Boolean(view.edgeRight));
    widget.style.backgroundColor = t.bg;
    widget.style.setProperty('--ui', t.ui);
    widget.style.borderColor = view.border;
    // In click through mode the widget fades away under the pointer, and
    // looks as usual elsewhere.
    widget.style.opacity = view.hover ? 0 : 1;
    // A scrolled list stays where it was when the view updates.
    const scrolled = widget.querySelector('.dropdown')?.scrollTop ?? 0;
    widget.replaceChildren();

    if (layout === 'compact' || layout === 'strip') {
        const mini = el('div', 'mini');
        for (const row of view.rows) {
            const item = el('div', 'mini-item');
            item.dataset.row = row.key;
            item.append(icon(row.icon, row.iconColor ?? row.look.icon));
            if (row.open)
                item.classList.add('open');
            if (row.running > 0)
                item.append(chip(view, row.running));
            if (layout === 'strip') {
                if (row.miniCount) {
                    const n = el('span', 'strip-count', {color: row.look.badge === 'transparent' ? row.look.badgeText : row.look.badge});
                    n.textContent = row.count;
                    item.append(n);
                }
            } else if (row.miniCount) {
                item.append(count(row));
            }
            // A row with text for small layouts, such as Weather's temperature.
            if (row.label) {
                const text = el('span', 'strip-count', {color: row.look.name});
                text.textContent = row.label;
                item.append(text);
            }
            mini.append(item);
        }
        if (view.edge) {
            const toggle = el('button', 'edge-toggle');
            toggle.type = 'button';
            toggle.setAttribute('aria-expanded', String(Boolean(view.edgeExpanded)));
            toggle.setAttribute('aria-label', view.edgeExpanded ? 'Collapse Noti' : 'Expand Noti');
            toggle.textContent = (view.edge === 'top') !== Boolean(view.edgeExpanded) ? '⌄' : '⌃';
            toggle.addEventListener('mousedown', event => event.stopPropagation());
            toggle.addEventListener('click', () => window.noti.send('toggle-edge-panel'));
            mini.append(toggle);
        }
        widget.append(mini);
    }
    if ((layout !== 'compact' && layout !== 'strip') || view.edgeExpanded) {
        const full = el('div', 'full');
        for (const row of view.rows) {
            const line = el('div', 'row');
            line.dataset.row = row.key;
            line.append(icon(row.icon, row.iconColor ?? row.look.icon));
            // The open list's row is underlined, so it is clear what the list belongs to.
            const name = el('span', 'name', {color: row.look.name, textDecoration: row.look.strike ? 'line-through' : (row.open ? 'underline' : ''),
                textDecorationColor: view.theme.ui, textUnderlineOffset: '3px'});
            name.textContent = row.name;
            line.append(name);
            if (row.running > 0)
                line.append(chip(view, row.running));
            if (row.count !== '')
                line.append(count(row));
            else if (row.details.length > 0)
                line.append(detail(row));
            full.append(line);
        }
        widget.append(full);
    }

    if (view.list) {
        const list = el('div', 'dropdown');
        const head = el('div', 'heading', {color: t.ui, textDecorationColor: t.ui});
        head.textContent = view.list.title;
        list.append(head);
        for (const group of view.list.groups) {
            if (group.title) {
                const title = el('div', 'group', {color: t.faint});
                title.textContent = group.title;
                list.append(title);
            }
            for (const entry of group.items) {
                if (entry.media) {
                    list.append(mediaCard(entry, t));
                    continue;
                }
                const item = el('div', 'item');
                item.dataset.item = entry.id;
                if (entry.image) {
                    const image = el('img', 'icon s12');
                    image.src = entry.image;
                    item.append(image);
                } else {
                    item.append(icon(entry.icon, entry.color, 12));
                }
                const title = el('span', 'title', {color: t.text});
                title.textContent = entry.text;
                const note = el('span', 'note', {color: entry.color});
                note.textContent = entry.note;
                item.append(title, note);
                list.append(item);
            }
        }
        if (view.list.more > 0) {
            const more = el('div', 'group', {color: t.faint});
            more.textContent = `and ${view.list.more} more`;
            list.append(more);
        }
        widget.append(list);
        // A long list scrolls inside the work area, so the last entry can be reached.
        const room = Math.min(window.screen.availHeight, MAX_WINDOW) - 24;
        const rest = widget.getBoundingClientRect().height - list.getBoundingClientRect().height;
        list.style.maxHeight = `${Math.max(60 / scale, Math.floor((room - rest) / scale))}px`;
        list.scrollTop = scrolled;
    }

    const box = widget.getBoundingClientRect();
    // The body's pixel of padding on each side.
    window.noti.send('size', {width: Math.ceil(box.width) + 2, height: Math.ceil(box.height) + 2});
    scheduleDetails();
}

window.noti.on('view', render);

// A press may become a drag; the app decides, because it can follow the
// pointer outside this small window.
widget.addEventListener('mousedown', event => {
    if (event.button !== 0)
        return;
    const target = event.target.closest('[data-row], [data-item]');
    window.noti.send('press', {row: target?.dataset.row ?? null, item: target?.dataset.item ?? null});
});
window.addEventListener('mouseup', event => {
    if (event.button === 0)
        window.noti.send('release');
});
window.addEventListener('contextmenu', event => {
    event.preventDefault();
    window.noti.send('widget-menu');
});
window.noti.send('ready');
