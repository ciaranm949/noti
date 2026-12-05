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

function render(view) {
    const t = view.theme;
    const layout = view.layout;
    widget.className = layout === 'standard' ? '' : layout;
    widget.style.backgroundColor = t.bg;
    widget.style.setProperty('--accent', t.accent);
    widget.style.borderColor = view.border;
    // In click through mode the widget fades away under the pointer, and
    // looks as usual elsewhere.
    widget.style.opacity = view.hover ? 0 : 1;
    widget.replaceChildren();

    if (layout === 'dot') {
        const dot = el('div', 'dot', {backgroundColor: view.dot.color, color: view.dot.text});
        dot.dataset.row = 'dot';
        dot.textContent = view.dot.total > 0 ? (view.dot.total > 99 ? '99+' : `${view.dot.total}`) : '';
        if (view.dnd)
            dot.classList.add('dnd');
        widget.append(dot);
    } else if (layout === 'compact' || layout === 'strip') {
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
        widget.append(mini);
    } else {
        const full = el('div', 'full');
        if (view.expanded) {
            const bar = el('div', 'collapse', {backgroundColor: t.faint});
            bar.dataset.row = 'dot';
            full.append(bar);
        }
        for (const row of view.rows) {
            const line = el('div', 'row');
            line.dataset.row = row.key;
            line.append(icon(row.icon, row.iconColor ?? row.look.icon));
            // The open list's row is underlined, so it is clear what the list belongs to.
            const name = el('span', 'name', {color: row.look.name, textDecoration: row.look.strike ? 'line-through' : (row.open ? 'underline' : ''),
                textDecorationColor: view.theme.accent, textUnderlineOffset: '3px'});
            name.textContent = row.name;
            line.append(name);
            if (row.running > 0)
                line.append(chip(view, row.running));
            if (row.count !== '')
                line.append(count(row));
            full.append(line);
        }
        widget.append(full);
    }

    if (view.list) {
        const list = el('div', 'dropdown');
        const head = el('div', 'heading', {color: t.accent, textDecorationColor: t.accent});
        head.textContent = view.list.title;
        list.append(head);
        for (const group of view.list.groups) {
            if (group.title) {
                const title = el('div', 'group', {color: t.faint});
                title.textContent = group.title;
                list.append(title);
            }
            for (const entry of group.items) {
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
    }

    const box = widget.getBoundingClientRect();
    // The body's pixel of padding on each side.
    window.noti.send('size', {width: Math.ceil(box.width) + 2, height: Math.ceil(box.height) + 2});
}

window.noti.on('view', render);

// A press may become a drag; the app decides, because it can follow the
// pointer outside this small window.
widget.addEventListener('mousedown', event => {
    if (event.button === 2) {
        window.noti.send('ghost');
        return;
    }
    if (event.button !== 0)
        return;
    const target = event.target.closest('[data-row], [data-item]');
    window.noti.send('press', {row: target?.dataset.row ?? null, item: target?.dataset.item ?? null});
});
window.addEventListener('mouseup', event => {
    if (event.button === 0)
        window.noti.send('release');
});
window.addEventListener('contextmenu', event => event.preventDefault());
window.noti.send('ready');
