// The window after the first run: what Noti set up, what is left for the
// user, then a short tour of the widget with sample rows. It can be skipped,
// and taken again from the menu.
let data = null;
let step = new URLSearchParams(location.search).get('start') === 'tour' ? 0 : -1;
let watch = null;
const page = document.getElementById('page');
const footer = document.getElementById('footer');

function el(tag, props = {}, ...children) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key === 'class')
            node.className = value;
        else if (key.startsWith('on'))
            node.addEventListener(key.slice(2), value);
        else if (value !== undefined && value !== null)
            node[key] = value;
    }
    for (const child of children.flat())
        node.append(child instanceof Node ? child : document.createTextNode(String(child ?? '')));
    return node;
}

function act(name, arg) {
    return window.noti.invoke('welcome:action', {name, arg});
}

function button(text, onclick, primary = false) {
    return el('button', {class: `action${primary ? ' primary' : ''}`, textContent: text, onclick});
}

// What Noti did, and what is left that needs a click or a decision.
function setupSections() {
    const done = data.setup.filter(i => i.state === 'done');
    const todo = data.setup.filter(i => i.state === 'todo');
    const undoable = ['claude', 'codex', 'gemini', 'copilot', 'cursor', 'opencode', 'grok', 'shell', 'menu'];
    const rows = todo.map(item => {
        const result = el('span', {class: 'result'});
        const control = el('div', {class: 'row-actions', style: 'padding:0'}, result,
            button(`${item.ask ? 'Allow' : 'Set up'}${['chrome', 'firefox', 'accessibility', 'command'].includes(item.key) ? '…' : ''}`, async event => {
                event.target.disabled = true;
                const reply = await act('setup', {key: item.key, on: true});
                if (reply.error) {
                    result.className = 'result bad';
                    result.textContent = reply.error;
                    event.target.disabled = false;
                    return;
                }
                data = reply.data;
                // Some steps finish a moment later, such as a permission.
                setTimeout(async () => {
                    data = await window.noti.invoke('welcome:get');
                    draw();
                }, 1500);
                draw();
            }, true));
        return el('div', {class: 'field'}, el('div', {class: 'label'}, item.name, el('small', {}, item.hint)), control);
    });
    return [
        ...(done.length > 0 ? [
            el('h2', {}, 'Noti set itself up'),
            el('ul', {class: 'done-list'}, done.map(item => el('li', {}, el('span', {}, item.name),
                undoable.includes(item.key) ? el('button', {class: 'action small', textContent: 'Undo', onclick: async () => {
                    data = (await act('setup', {key: item.key, on: false})).data;
                    draw();
                }}) : null))),
        ] : []),
        el('h2', {}, todo.length > 0 ? 'A few things need you' : 'Nothing else needs you'),
        todo.length > 0 ? el('div', {class: 'card'}, ...rows) : el('p', {class: 'dim'}, 'Connect services such as Jira, Linear or your calendar any time in Settings.'),
    ];
}

function drawSetup() {
    page.replaceChildren(
        el('h1', {}, 'Welcome to Noti'),
        el('p', {class: 'lead'}, 'A small widget that shows what needs you, from your apps, agents, builds and tasks.'),
        ...setupSections(),
    );
    footer.replaceChildren(
        el('button', {class: 'action', textContent: 'Skip the tour', onclick: () => finish()}),
        el('span', {class: 'spacer'}),
        button('Take the tour', () => go(0), true),
    );
}

// The change a step asks the user to try, compared with how things were
// when the step began.
function tried(kind, start, now, seen) {
    if (kind === 'list')
        return Boolean(now.openList) && now.openList !== 'quick';
    if (kind === 'quick')
        return now.openList === 'quick';
    if (kind === 'moved')
        return now.corner !== start.corner || now.x !== start.x || now.y !== start.y;
    // Turned on, then off again.
    if (kind === 'hidden' || kind === 'ghost')
        return seen[kind] && !now[kind];
    return false;
}

function drawStep() {
    const s = data.steps[step];
    const last = step === data.steps.length - 1;
    const parts = [
        el('div', {class: 'step-count'}, `Step ${step + 1} of ${data.steps.length}`),
        el('h1', {}, s.title),
        el('p', {class: 'step-text'}, s.text),
    ];
    if (s.legend) {
        const swatch = color => {
            const span = el('span', {class: 'swatch'});
            span.style.background = color;
            return span;
        };
        parts.push(el('ul', {class: 'legend'},
            el('li', {}, swatch(data.palette.urgent), 'Needs you now'),
            el('li', {}, swatch(data.palette.accent), 'Worth a look'),
            el('li', {}, swatch(data.palette.ghost), 'Running'),
            el('li', {}, swatch(data.palette.dim), 'Quiet')));
    }
    const next = button(last ? 'Finish' : 'Next', () => (last ? finish() : go(step + 1)), !s.try);
    if (s.try) {
        const box = el('div', {class: 'try'}, 'Try it now. This step ticks itself off when you do.');
        parts.push(box);
        clearInterval(watch);
        let start = null;
        const seen = {};
        watch = setInterval(async () => {
            const now = await window.noti.invoke('welcome:state');
            start ??= now;
            seen.hidden ||= now.hidden;
            seen.ghost ||= now.ghost;
            if (tried(s.try, start, now, seen)) {
                clearInterval(watch);
                box.className = 'try done';
                box.textContent = '✓ Done';
                next.className = 'action primary';
            }
        }, 400);
    }
    if (s.action === 'auto-hide') {
        const toggle = button(data.autoHide ? 'Auto hide is on' : 'Turn on auto hide', async () => {
            data.autoHide = await act('auto-hide', !data.autoHide);
            toggle.textContent = data.autoHide ? 'Auto hide is on' : 'Turn on auto hide';
        });
        parts.push(el('div', {class: 'row-actions'}, toggle));
    }
    if (s.action === 'browser') {
        const result = el('span', {class: 'result'});
        parts.push(el('div', {class: 'row-actions'}, result, button('Add Noti for Chrome…', async event => {
            event.target.disabled = true;
            const reply = await act('setup', {key: 'chrome', on: true});
            result.className = reply.error ? 'result bad' : 'result';
            result.textContent = reply.error ?? 'Opened the Chrome Web Store. Choose Add to Chrome there.';
            event.target.disabled = false;
        }, true)));
    }
    if (s.action === 'settings')
        parts.push(el('div', {class: 'row-actions'}, button('Open Settings…', () => act('settings'))));
    // The tour ends with what Noti set up and what is left.
    if (last)
        parts.push(...setupSections());
    page.replaceChildren(...parts);
    // replaceChildren would write a missing button as the text null.
    footer.replaceChildren(...[
        el('div', {class: 'dots'}, data.steps.map((_s, i) => el('span', {class: i === step ? 'on' : ''}))),
        el('span', {class: 'spacer'}),
        last ? null : el('button', {class: 'action', textContent: 'End tour', onclick: () => finish()}),
        step > 0 ? button('Back', () => go(step - 1)) : null,
        next,
    ].filter(Boolean));
}

function draw() {
    if (step < 0)
        drawSetup();
    else
        drawStep();
}

async function go(to) {
    clearInterval(watch);
    // The widget shows sample rows while the tour runs.
    if (step < 0 && to >= 0)
        await act('tour', true);
    step = to;
    draw();
}

async function finish() {
    clearInterval(watch);
    await act('close');
}

// Escape skips the setup page or ends the tour.
window.addEventListener('keydown', event => {
    if (event.key === 'Escape')
        finish();
});

window.noti.invoke('welcome:get').then(async value => {
    data = value;
    applyColors(value.colors);
    if (step >= 0)
        await act('tour', true);
    draw();
});
