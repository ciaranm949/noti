// Records a shortcut from the next key press, in Electron's accelerator form.
const list = document.getElementById('list');
const hint = document.getElementById('hint');
const search = document.getElementById('search');
let recording = null;
let info = null;

function keyName(event) {
    const code = event.code;
    if (/^Key[A-Z]$/.test(code))
        return code.slice(3);
    if (/^Digit\d$/.test(code))
        return code.slice(5);
    if (/^F\d{1,2}$/.test(code))
        return code;
    const named = {
        Space: 'Space', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End',
        PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete', Minus: '-', Equal: '=', Comma: ',',
        Period: '.', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Backquote: '`',
    };
    return named[code] ?? null;
}

function label(accelerator) {
    if (!accelerator)
        return 'Off';
    if (!info.mac)
        return accelerator.replace(/Control/g, 'Ctrl');
    return accelerator.replace(/Command/g, '⌘').replace(/Control/g, '⌃').replace(/Alt/g, '⌥').replace(/Shift/g, '⇧').replace(/\+/g, '');
}

// The widget's own actions, then one per row; the search narrows both.
function draw() {
    const query = search.value.trim().toLowerCase();
    // A redraw keeps the list where it was scrolled to.
    const scrolled = list.scrollTop;
    list.replaceChildren();
    for (const [title, items] of info.groups) {
        const shown = items.filter(([, text]) => text.toLowerCase().includes(query));
        if (shown.length === 0)
            continue;
        const heading = document.createElement('h2');
        heading.textContent = title;
        list.append(heading);
        for (const [name, text] of shown)
            list.append(line(name, text));
    }
    list.scrollTop = scrolled;
    hint.textContent = recording ? 'Esc cancels, Backspace turns it off.' : 'Click a shortcut, then press the new keys. Keys already in use move to the new one.';
}

function line(name, text) {
    const row = document.createElement('div');
    row.className = 'line';
    const span = document.createElement('span');
    span.textContent = text;
    const button = document.createElement('button');
    button.textContent = recording === name ? 'Press keys…' : label(info.values[name]);
    button.className = recording === name ? 'action recording' : 'action';
    button.addEventListener('click', () => {
        recording = name;
        draw();
    });
    row.append(span, button);
    return row;
}

search.addEventListener('input', draw);

window.addEventListener('keydown', async event => {
    if (!recording) {
        if (event.target === search && event.key !== 'Escape')
            return;
        if (event.key === 'Escape')
            window.close();
        return;
    }
    event.preventDefault();
    const mods = [];
    if (event.ctrlKey)
        mods.push('Control');
    if (event.altKey)
        mods.push('Alt');
    if (event.shiftKey)
        mods.push('Shift');
    if (event.metaKey)
        mods.push(info.mac ? 'Command' : 'Super');
    let accelerator = null;
    if (event.key === 'Escape' && mods.length === 0) {
        recording = null;
        draw();
        return;
    }
    if (event.key === 'Backspace' && mods.length === 0) {
        accelerator = '';
    } else {
        const key = keyName(event);
        // A bare letter would take over typing, so most keys need a modifier.
        if (!key || (!/^F\d+$/.test(key) && !mods.some(m => m !== 'Shift')))
            return;
        accelerator = [...mods, key].join('+');
    }
    info.values = await window.noti.invoke('set-shortcut', {name: recording, accelerator});
    recording = null;
    draw();
});

window.noti.invoke('shortcuts').then(value => {
    info = value;
    applyColors(value.colors);
    draw();
});
