// noti --self-test=FOLDER: runs Noti against sample data in a throwaway data
// folder, checks its server, clicks and the desktop reader, saves
// screenshots and results.txt in FOLDER, and exits 1 if a check failed.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import {BrowserWindow, app, desktopCapturer, globalShortcut, screen, systemPreferences} from 'electron';
import WebSocket from 'ws';

import {setHooks} from '../cli.js';
import {CaretWatcher} from './caret.js';
import {SOURCES} from '../shared/core/common.js';
import {Settings} from './settings.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(condition, timeout) {
    const deadline = Date.now() + timeout;
    while (!condition() && Date.now() < deadline)
        await sleep(50);
    return condition();
}

// The same sample as the GNOME shell test, so screenshots match.
export function loadSample(model) {
    for (const name of ['pollGitHub', 'pollJenkins', 'pollTickTick', 'pollCalendars'])
        model[name] = () => {};
    const now = Date.now();
    const session = (app, id, title, status, seen = true) =>
        [`${app}|${id}`, {app, id, cwd: `/home/user/src/${title}`, title, status, seen, at: now}];
    model.hooks = {claude: true, codex: true};
    model.checkHooks = () => {};
    model.sessions = new Map([
        session('claude', 'a', 'api', 'blocked'),
        session('claude', 'b', 'web', 'working'),
        session('claude', 'c', 'docs', 'done', false),
        session('codex', 'd', 'infra', 'working'),
    ]);
    const job = (id, title, status, detail = '') => [id, {id, title, status, detail, url: '', expires: 0, seen: status === 'working', at: now}];
    model.jobs = new Map([job('nightly', 'Nightly build', 'working'), job('deploy', 'Deploy staging', 'failed', 'exit code 1')]);
    const pr = (number, title, repo, status, note) => ({id: `${number}`, title, repo, number, url: '', status, note});
    model.prs = {working: 1, attention: 2, items: [
        pr(412, 'Fix login redirect', 'acme/web', 'failed', 'failing'),
        pr(88, 'Add audit log', 'acme/api', 'waiting', 'review'),
        pr(415, 'Bump dependencies', 'acme/web', 'working', 'running'),
        pr(23, 'Dark mode', 'acme/app', 'done', 'approved'),
    ]};
    model.jenkins = {working: 1, attention: 1, items: [
        {id: 'j1', title: 'firmware-release', url: '', status: 'failed', note: 'failed'},
        {id: 'j2', title: 'nightly-tests', url: '', status: 'working', note: 'building'},
        {id: 'j3', title: 'docs-site', url: '', status: 'done', note: 'passing'},
    ]};
    model.tasks = {attention: 2, overdue: 1, items: [
        {id: 't1', title: 'Send invoice', url: '', status: 'failed', due: now - 86400000},
        {id: 't2', title: 'Review quote', url: '', status: 'waiting', due: now + 3600000},
    ]};
    // Meetings are listed for today only, so late in the day they have already started.
    const endOfDay = new Date(now);
    endOfDay.setHours(23, 59, 59, 0);
    const late = endOfDay.getTime() - now < 4 * 3600000;
    const meeting = (title, inMinutes, length, startedMinutesAgo) => ({
        title, start: now + (late ? -startedMinutesAgo : inMinutes) * 60000, end: now + ((late ? -startedMinutesAgo : inMinutes) + length) * 60000, allDay: false, cancelled: false,
        location: '', url: '', description: 'Join: https://teams.microsoft.com/l/meetup-join/sample',
    });
    model.icsEvents = new Map([['sample', [meeting('Design review', 12, 30, 10), meeting('Sprint planning', 180, 60, 5)]]]);
    model.herdr.missing = false;
    model.herdr.local = [
        {machine: null, pane: 'p1', status: 'blocked', completion: null, focused: false, workspace: 'noti'},
        {machine: null, pane: 'p2', status: 'working', completion: null, focused: false, workspace: 'website'},
    ];
    model.herdr.localLoaded = true;
    // The Agents row shows herdr's TUI in the sample.
    model.agents.active = 'herdr-tui';
    model.herdr.merge();
    model.desktop.supported = true;
    model.desktop.open = () => {};
    model.desktop.state = {
        teams: {running: true, count: 3, call: null},
        outlook: {running: true, count: 5, call: null},
        apps: [{id: 'chat', name: 'Chat', count: 3}, {id: 'mail', name: 'Mail', count: 1}],
    };
    model.refresh();
}

export async function selfTest(noti, dir) {
    fs.mkdirSync(dir, {recursive: true});
    const lines = [];
    let failed = 0;
    const report = (name, ok, detail = '') => {
        if (!ok)
            failed++;
        const line = `${name} test: ${ok ? 'PASS' : 'FAIL'}${detail ? ` (${detail})` : ''}`;
        lines.push(line);
        console.log(line);
    };
    // Each check gets 30 seconds, so one that hangs is reported and the rest still run.
    const attempt = async (name, fn) => {
        console.log(`${name}: starting`);
        let timer;
        try {
            await Promise.race([fn(), new Promise((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error('timed out after 30 s')), 30000);
            })]);
        } catch (e) {
            report(name, false, e.stack?.split('\n').slice(0, 3).join(' | ') ?? e.message);
        } finally {
            clearTimeout(timer);
        }
    };
    const {model, settings, win, port} = noti;
    // A real text cursor must not fade the widget during the other checks.
    settings.set('dodgeTyping', false);
    const base = `http://127.0.0.1:${port}`;
    const screenshots = process.env.NOTI_SELF_TEST_SCREENSHOTS !== '0';
    const capture = async (contents, name) => {
        if (!screenshots)
            return;
        let timer;
        try {
            console.log(`shot ${name}`);
            const image = await Promise.race([contents.capturePage(), new Promise((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error('capture timed out')), 2000);
            })]);
            fs.writeFileSync(path.join(dir, `${name}.png`), image.toPNG());
        } catch (e) {
            report(`shot ${name}`, false, e.message);
        } finally {
            clearTimeout(timer);
        }
    };
    const shot = async name => {
        if (screenshots) {
            await sleep(500);
            await capture(win.webContents, name);
        }
    };

    // This computer's own battery and disk must not change what the test sees.
    model.pollSystem = () => {};
    model.localData.system = null;
    loadSample(model);
    settings.set('hiddenRows', []);
    await sleep(800);
    noti.settingsAction = noti.settingsAction.bind(noti);

    await attempt('rows', async () => {
        const view = model.view();
        const keys = view.rows.map(r => r.key);
        const before = model.counts.claude;
        model.clickRow('claude');
        const done = model.listFor('claude')[0].items.find(i => i.status === 'done');
        model.view();
        model.clickItem(done.id);
        await sleep(100);
        model.refresh();
        const after = model.counts.claude;
        model.clickRow('claude');
        // This machine may show rows of its own, such as Reminders, so only the sample's rows are counted.
        const sample = ['teams', 'meeting', 'claude', 'codex', 'jobs', 'prs', 'jenkins', 'tasks'];
        const ok = sample.every(k => keys.includes(k)) && before === 2 && after === 1 && model.rows.meeting.name === 'Design review';
        report('rows', ok, `rows=${keys.join(' ')} claude ${before} -> ${after}`);
    });
    loadSample(model);
    await attempt('window', async () => {
        await waitFor(() => win.isVisible(), 10000);
        const bounds = win.getBounds();
        const area = screen.getPrimaryDisplay().workArea;
        const corner = bounds.x + bounds.width === area.x + area.width - 8 && bounds.y + bounds.height === area.y + area.height - 8;
        report('window', win.isVisible() && win.isAlwaysOnTop() && corner, `visible=${win.isVisible()} bounds=${JSON.stringify(bounds)} area=${JSON.stringify(area)}`);
    });
    await attempt('corner setting', async () => {
        // Regression: choosing a corner in Settings saved it but left the widget where it was.
        const area = screen.getPrimaryDisplay().workArea;
        noti.settings.set('corner', 0);
        const moved = await waitFor(() => win.getBounds().x === area.x + 8 && win.getBounds().y === area.y + 8, 3000);
        const atTopLeft = JSON.stringify(win.getBounds());
        noti.settings.set('corner', 3);
        const back = await waitFor(() => win.getBounds().x + win.getBounds().width === area.x + area.width - 8, 3000);
        report('corner setting', moved && back, `top left ${atTopLeft}, back=${back}`);
    });

    await attempt('row shortcut', async () => {
        // Any row can have a shortcut that opens its list, here GitHub.
        const saved = settings.get('shortcuts');
        settings.set('shortcuts', {...saved, 'row-prs': 'Control+Alt+U'});
        await sleep(200);
        const registered = globalShortcut.isRegistered('Control+Alt+U');
        noti.rowShortcutAction('row-prs')();
        await sleep(300);
        const opened = model.openList === 'prs';
        model.clickRow('prs');
        settings.set('shortcuts', saved);
        await sleep(200);
        const released = !globalShortcut.isRegistered('Control+Alt+U');
        report('row shortcut', registered && opened && released, `registered=${registered} opens GitHub=${opened} released=${released}`);
    });

    await attempt('jobs', async () => {
        // A terminal build shows, a dev server does not, and a double click
        // on the row clears the finished ones.
        const now = Math.floor(Date.now() / 1000);
        const saved = new Map(model.jobs);
        model.onJobs('POST', {id: 'shell-0-1', title: 'npm run build', status: 'done', source: 'shell', started: now - 30, notify: false});
        model.onJobs('POST', {id: 'shell-0-2', title: 'npm run dev', source: 'shell', started: now - 30, notify: false});
        const kept = model.jobs.has('shell-0-1') && !model.jobs.has('shell-0-2');
        model.clickRow('jobs');
        model.clickRow('jobs');
        const cleared = !model.jobs.has('shell-0-1');
        for (const [id, job] of saved)
            model.jobs.set(id, job);
        model.refresh();
        report('jobs', kept && cleared, `build kept, dev server left out=${kept} double click cleared=${cleared}`);
    });

    await attempt('build from another program', async () => {
        // A build another program starts, found in the real process list: a
        // short Node program, allowed by name, outside any terminal hook.
        const name = path.basename(process.execPath, '.exe').toLowerCase();
        const before = model.config.jobs;
        model.config.jobs = {...before, also: `${name} -e`, minSeconds: 3};
        // Started from a program that exits at once, so nothing above it is a
        // build: this run itself sits under npx or make.
        const starter = spawn(process.execPath, ['-e',
            "const c = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 14000)'], {detached: true, stdio: 'ignore', windowsHide: true}); console.log(c.pid); c.unref();"],
        {env: {...process.env, ELECTRON_RUN_AS_NODE: '1'}, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true});
        let printed = '';
        starter.stdout.on('data', chunk => (printed += chunk));
        await sleep(1500);
        const childPid = Number(printed.trim());
        let job = null;
        for (let i = 0; i < 20 && !job && childPid; i++) {
            await sleep(1500);
            await model.pollProcesses();
            job = [...model.jobs.values()].find(j => j.id.startsWith(`proc-${childPid}-`));
        }
        const shown = job?.status === 'working';
        try {
            process.kill(childPid);
        } catch (_e) {
            // Already gone.
        }
        let ended = false;
        for (let i = 0; i < 10 && !ended; i++) {
            await sleep(1000);
            await model.pollProcesses();
            ended = model.jobs.get(job?.id)?.status === 'done';
        }
        model.config.jobs = before;
        if (job)
            model.jobs.delete(job.id);
        model.refresh();
        report('build from another program', shown && ended, `found in the process list=${shown} ended=${ended}`);
    });

    await attempt('hide with auto hide', async () => {
        // Hide cannot be turned on while auto hide is, and turning auto hide on shows a hidden widget.
        settings.set('hidden', true);
        settings.set('autoHide', true);
        const shown = !settings.get('hidden');
        noti.toggle('hidden');
        const stays = !settings.get('hidden');
        settings.set('autoHide', false);
        noti.toggle('hidden');
        const hides = settings.get('hidden');
        settings.set('hidden', false);
        await waitFor(() => win.isVisible(), 3000);
        report('hide with auto hide', shown && stays && hides, `shown=${shown} stays=${stays} hides=${hides}`);
    });

    await attempt('fullscreen', async () => {
        // Regression: a fullscreen video played with the widget on top of it.
        // Another process's borderless, maximized window fills the screen.
        if (process.platform !== 'win32' || !noti.fullscreenCommand) {
            report('fullscreen', true, 'skipped: Windows only here');
            return;
        }
        const script = 'Add-Type -AssemblyName System.Windows.Forms; $f = New-Object Windows.Forms.Form; ' +
            "$f.FormBorderStyle = 'None'; $f.WindowState = 'Maximized'; $f.TopMost = $true; " +
            '$f.Add_Shown({ $f.Activate() }); [Windows.Forms.Application]::Run($f)';
        const form = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {stdio: 'ignore'});
        const hid = await waitFor(() => !win.isVisible(), 15000);
        form.kill();
        const back = await waitFor(() => win.isVisible(), 8000);
        report('fullscreen', hid && back, `hidden=${hid} back=${back}`);
    });

    await shot('widget-all');
    model.clickRow('prs');
    await shot('widget-prs');
    model.clickRow('prs');
    model.clickRow('agents');
    await shot('widget-agents');
    model.clickRow('agents');
    for (const layout of ['compact', 'strip', 'dot']) {
        settings.set('layout', layout);
        await shot(`widget-${layout}`);
    }
    settings.set('layout', 'standard');
    settings.set('theme', 'light');
    await shot('widget-light');
    settings.set('theme', 'dark');

    await attempt('ghost', async () => {
        settings.set('lockedBorderColor', '#ff00ff');
        settings.set('ghost', true);
        await sleep(300);
        const view = model.view();
        // Click through hides the widget under the pointer.
        const fades = view.border === '#ff00ff' && noti.hoverTimer !== null && noti.hoverTimer !== undefined;
        model.hover = true;
        const hides = model.view().hover === true;
        model.hover = false;
        await shot('widget-locked');
        settings.set('ghost', false);
        // Off, the widget stays solid under the pointer.
        model.hover = true;
        const solid = model.view().hover === false;
        model.hover = false;
        settings.set('lockedBorderColor', '');
        // Auto hide and click through exclude each other, whichever is turned on last.
        settings.set('autoHide', true);
        settings.set('ghost', true);
        const ghostWins = settings.get('ghost') && !settings.get('autoHide');
        settings.set('autoHide', true);
        const autoHideWins = settings.get('autoHide') && !settings.get('ghost');
        settings.set('autoHide', false);
        report('ghost', view.ghost && solid && fades && hides && ghostWins && autoHideWins,
            `fades=${fades} hides under the pointer=${hides} solid when off=${solid} border=${view.border} click through turns auto hide off=${ghostWins} auto hide turns click through off=${autoHideWins}`);
    });

    await attempt('looks', async () => {
        settings.set('opacity', 0.5);
        settings.set('borderColor', '#00ff00');
        const view = model.view();
        const ok = view.theme.bg === 'rgba(22, 22, 28, 0.5)' && view.border === '#00ff00';
        await shot('widget-looks');
        settings.set('opacity', null);
        settings.set('borderColor', '');
        report('looks', ok, `bg=${view.theme.bg} border=${view.border}`);
    });

    await attempt('hide empty', async () => {
        const saved = model.desktop.state;
        model.desktop.state = {...saved, outlook: {running: true, count: 0, call: null}};
        settings.set('hideEmpty', ['outlook', 'teams']);
        model.refresh();
        const hidden = !model.view().rows.some(r => r.key === 'outlook');
        const stays = model.view().rows.some(r => r.key === 'teams');
        settings.set('hideEmpty', []);
        model.desktop.state = saved;
        model.refresh();
        const back = model.view().rows.some(r => r.key === 'outlook');
        report('hide empty', hidden && stays && back, `empty row hidden=${hidden} row with a count stays=${stays} shows again=${back}`);
    });

    await attempt('list heading', async () => {
        model.clickRow('prs');
        const view = model.view();
        const ok = view.list.title === 'GitHub' && view.rows.find(r => r.key === 'prs').open && !view.rows.find(r => r.key === 'agents').open;
        model.clickRow('prs');
        report('list heading', ok, `title=${view.list.title}`);
    });

    await attempt('displays', async () => {
        const items = noti.displayItems();
        const area = noti.workArea();
        report('displays', items.length >= 2 && area.width > 0, `menu items=${items.length}`);
    });

    await attempt('settings', async () => {
        noti.saveConfig('github', {token: 'ghp_selftest', drafts: false, mine: 'not a boolean', unknown: 1});
        noti.saveConfig('jenkins', {url: 'https://jenkins.example.com', jobs: ['a', 'b/c']});
        const file = JSON.parse(fs.readFileSync(noti.configPath(), 'utf8'));
        const saved = file.github.token === 'ghp_selftest' && file.github.drafts === false && file.github.mine === undefined && !('unknown' in file.github);
        const mode = process.platform === 'win32' ? 0o600 : fs.statSync(noti.configPath()).mode & 0o777;
        const live = model.config.github.token === 'ghp_selftest' && model.config.jenkins.jobs.length === 2;
        for (const section of ['general', 'appearance', 'setup', 'integrations', 'rows', 'alerts', 'system', 'github', 'ticktick', 'agents']) {
            noti.openSettings(section);
            await sleep(900);
            if (section !== 'agents')
                await capture(noti.settingsWindow.webContents, `settings-${section}`);
        }
        const text = await noti.settingsWindow.webContents.executeJavaScript('document.getElementById("page").innerText');
        const drawn = /Agents|Connect/.test(text);
        noti.settingsWindow.close();
        report('settings', saved && mode === 0o600 && live && drawn, `saved=${saved} mode=${mode.toString(8)} live=${live} page drawn=${drawn}`);
    });

    // Settings, Agents, Your multiplexer: picking a program in the page makes it the only one
    // in use. The programs are stubs that count their starts and stops, so nothing real runs.
    await attempt('multiplexer choice', async () => {
        const agents = noti.agents;
        const programs = [model.herdr, ...agents.muxes];
        const counts = new Map(programs.map(p => [p, {started: 0, stopped: 0}]));
        for (const p of programs) {
            p.start = () => counts.get(p).started++;
            p.stop = () => counts.get(p).stopped++;
        }
        // Every program counts as installed, so "auto" has something to find.
        model.herdr.herdr = () => '/bin/fake';
        for (const mux of agents.muxes)
            mux.bin = () => '/bin/fake';
        const activeBefore = agents.active;
        const settingBefore = settings.get('multiplexer');
        settings.set('multiplexer', 'auto');
        agents.stop();
        agents.start();
        const started = () => programs.filter(p => counts.get(p).started > counts.get(p).stopped);
        const pick = async value => {
            await noti.settingsWindow.webContents.executeJavaScript(`(() => {
                const select = [...document.querySelectorAll('select')].find(s => [...s.options].some(o => o.value === 'auto'));
                select.value = ${JSON.stringify(value)};
                select.dispatchEvent(new Event('change'));
            })()`);
            await sleep(900);
            return noti.settingsWindow.webContents.executeJavaScript('document.getElementById("page").innerText');
        };
        let auto = false;
        let only = false;
        let shown = false;
        let cardStates = false;
        let off = false;
        try {
            auto = started().length === 1 && agents.active === agents.choice();
            // The settings window of the last check may still be closing.
            await sleep(500);
            noti.openSettings('agents');
            await sleep(900);
            const chosen = agents.muxes.find(m => m.spec.key === 'orca');
            const text = await pick('orca');
            only = settings.get('multiplexer') === 'orca' && agents.active === 'orca' && started().length === 1 && started()[0] === chosen;
            shown = text.includes('Your multiplexer') && text.includes('Orca');
            // The program starts answering later: the open page follows without being reopened.
            chosen.running = true;
            agents.update();
            await sleep(300);
            const later = await noti.settingsWindow.webContents.executeJavaScript('document.getElementById("page").innerText');
            shown = shown && later.includes('Orca is running');
            const cards = noti.integrationCards();
            cardStates = cards.filter(c => c.key === 'orca').every(c => c.text !== 'not used')
                && cards.filter(c => ['herdr-tui', 'herdr-core', 'cmux', 'agent-deck', 'rex'].includes(c.key)).every(c => c.text === 'not used');
            const none = await pick('none');
            off = settings.get('multiplexer') === 'none' && agents.active === null && started().length === 0 && !agents.available && none.includes('No multiplexer is used');
        } finally {
            noti.settingsWindow.close();
            // Back to how the sample was.
            agents.stop();
            for (const p of programs) {
                delete p.start;
                delete p.stop;
            }
            delete model.herdr.herdr;
            for (const mux of agents.muxes)
                delete mux.bin;
            settings.set('multiplexer', settingBefore);
            agents.active = activeBefore;
            agents.update();
        }
        report('multiplexer choice', auto && only && shown && cardStates && off, `auto=${auto} only orca=${only} page=${shown} cards=${cardStates} none=${off}`);
    });

    // The rows page: the arrows reorder, the page shows the new order at
    // once, and a search narrows the list with the arrows passing what it hides.
    // Out of the way of typing: a text cursor behind the widget fades it and
    // lets clicks through; moving the pointer brings it back until the next
    // key; a cursor elsewhere leaves it. A fake cursor stands in for the helper.
    await attempt('typing', async () => {
        if (!noti.settingsData().typingAvailable) {
            report('typing', true, 'no text cursor helper on this system, skipped');
            return;
        }
        const cursor = screen.getCursorScreenPoint;
        let pointer = {x: -10000, y: -10000};
        screen.getCursorScreenPoint = () => pointer;
        const fake = {caret: null, start() {}, stop() {}};
        noti.stopTypingWatch();
        noti.caretWatcher = fake;
        settings.set('dodgeTyping', false);
        settings.set('dodgeTyping', true);
        const opacity = () => win.webContents.executeJavaScript('getComputedStyle(document.getElementById("widget")).opacity');
        const b = win.getBounds();
        fake.caret = {x: b.x - 300, y: b.y + 20, width: 2, height: 16};
        await sleep(300);
        const away = !model.typing;
        fake.caret = {x: b.x + 30, y: b.y + 20, width: 2, height: 16};
        await sleep(500);
        const faded = model.typing && Number(await opacity()) < 0.1;
        pointer = {x: -9000, y: -10000};
        await sleep(400);
        const back = !model.typing && Number(await opacity()) > 0.9;
        fake.caret = {x: b.x + 38, y: b.y + 20, width: 2, height: 16};
        await sleep(300);
        const again = model.typing;
        settings.set('dodgeTyping', false);
        await sleep(200);
        const off = !model.typing && !noti.typingTimer;
        screen.getCursorScreenPoint = cursor;
        noti.caretWatcher = null;
        report('typing', away && faded && back && again && off, `away=${away} faded=${faded} pointer brings back=${back} next key=${again} off=${off}`);
    });

    // The real helper finds the text cursor in a text box: a window of
    // Noti's own with a focused text area, where text is then typed.
    await attempt('text cursor', async () => {
        const command = noti.caretCommand;
        if (!command || (process.platform === 'darwin' && !systemPreferences.isTrustedAccessibilityClient(false))) {
            report('text cursor', true, command ? 'no Accessibility permission here, skipped' : 'no text cursor helper on this system, skipped');
            return;
        }
        const box = new BrowserWindow({x: 200, y: 200, width: 640, height: 360, show: false, title: 'Noti text cursor test',
            webPreferences: {contextIsolation: true, sandbox: true}});
        await box.loadURL(`data:text/html,${encodeURIComponent('<body style="margin:0"><textarea id="t" style="position:absolute;left:40px;top:40px;width:540px;height:200px;font-size:20px">hello</textarea></body>')}`);
        box.show();
        app.focus({steal: true});
        box.focus();
        await box.webContents.executeJavaScript('(() => { const t = document.getElementById("t"); t.focus(); t.setSelectionRange(5, 5); })()');
        // The helper ignores Noti's own windows, and this text box is one,
        // so the test runs it as if Noti had no pid.
        const watcher = new CaretWatcher({file: command.file, args: command.args.map(a => a === String(process.pid) ? '0' : a)});
        watcher.start();
        const wait = async (test, ms) => {
            for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) {
                if (test())
                    return true;
            }
            return false;
        };
        const found = await wait(() => watcher.caret, 15000);
        const first = noti.caretInPoints(watcher.caret);
        const area = box.getContentBounds();
        const inside = Boolean(first) && first.x >= area.x && first.x <= area.x + area.width && first.y >= area.y && first.y <= area.y + area.height;
        await box.webContents.insertText(' world, typed');
        const moved = await wait(() => watcher.caret && noti.caretInPoints(watcher.caret).x > first.x + 20, 5000);
        const second = noti.caretInPoints(watcher.caret);
        watcher.stop();
        box.destroy();
        report('text cursor', found && inside && moved, `found=${found} at=${JSON.stringify(first)} window=${JSON.stringify(area)} moves when typing=${moved} to=${JSON.stringify(second)}`);
    });

    await attempt('rows page', async () => {
        await sleep(1000);
        settings.set('rowOrder', []);
        noti.openSettings('rows');
        await sleep(1200);
        const run = code => noti.settingsWindow.webContents.executeJavaScript(code);
        const names = () => run('[...document.querySelectorAll("#page tbody tr td:nth-child(2)")].map(td => td.textContent).join("|")');
        const first = (await names()).split('|');
        await run(`document.querySelector('button[data-move="${Object.keys(SOURCES)[1]}:-1"]').click()`);
        await sleep(300);
        const moved = (await names()).split('|');
        const saved = settings.get('rowOrder')[0] === Object.keys(SOURCES)[1];
        await run('(() => { const s = document.querySelector("input.search"); s.value = "o"; s.dispatchEvent(new Event("input")); })()');
        await sleep(200);
        const found = (await names()).split('|');
        // The second match moves above the first, past the rows the search hides.
        const second = found[1];
        await run('document.querySelectorAll("#page tbody button.move")[2].click()');
        await sleep(300);
        const after = (await names()).split('|');
        const disabled = await run('document.querySelector("#page tbody button.move").disabled');
        noti.settingsWindow.close();
        settings.set('rowOrder', []);
        const ok = moved[0] === first[1] && moved[1] === first[0] && saved && found.length < first.length && after[0] === second && disabled;
        report('rows page', ok, `first=${first.slice(0, 2)} moved=${moved.slice(0, 2)} saved=${saved} search=${found.length}/${first.length} after=${after.slice(0, 2)}`);
    });

    // The integrations page: cards in categories, a search that narrows them,
    // and a card that opens its page with a way back.
    await attempt('integrations', async () => {
        // The window the last check closed goes away a moment later.
        await sleep(1000);
        noti.openSettings('integrations');
        await sleep(1200);
        const page = noti.settingsWindow.webContents;
        const run = code => page.executeJavaScript(code);
        const count = () => run('document.querySelectorAll(".integration").length');
        const all = await count();
        const categories = await run('[...document.querySelectorAll("h2.category")].map(h => h.textContent).join("|")');
        const type = async text => {
            await run(`(() => { const s = document.querySelector("input.search"); s.value = ${JSON.stringify(text)}; s.dispatchEvent(new Event("input")); })()`);
            await sleep(200);
        };
        await type('slack');
        const slack = await run('[...document.querySelectorAll(".integration .title > span:first-child")].map(s => s.textContent).join(",")');
        await type('email');
        const email = await count();
        await type('nothing like this');
        const empty = await run('document.querySelector(".empty") !== null');
        await type('');
        await run('[...document.querySelectorAll(".chip")].find(c => c.textContent.startsWith("Developer tools")).click()');
        await sleep(200);
        const developer = await count();
        await capture(page, 'settings-integrations-developer');
        // Each chat app's card opens a page of its own, never a shared one.
        const chatPages = {};
        await run('[...document.querySelectorAll(".chip")].find(c => c.textContent.startsWith("All")).click()');
        await sleep(150);
        for (const name of ['Microsoft Teams', 'Outlook', 'Gmail', 'Slack', 'WhatsApp', 'Telegram', ...(process.platform === 'darwin' ? ['Messages', 'FaceTime'] : [])]) {
            await run('document.querySelector("button.back")?.click()');
            await sleep(150);
            await run(`[...document.querySelectorAll(".integration")].find(c => c.querySelector(".title > span").textContent === ${JSON.stringify(name)}).click()`);
            await sleep(250);
            chatPages[name] = await run('document.querySelector("h1").textContent');
            if (name === 'WhatsApp' || name === 'Messages')
                await capture(page, `settings-${name.toLowerCase()}`);
        }
        const ownPages = Object.entries(chatPages).every(([name, h1]) => name === h1);
        await run('document.querySelector("button.back")?.click()');
        await sleep(150);
        await run('[...document.querySelectorAll(".integration")].find(c => c.textContent.startsWith("Jenkins")).click()');
        await sleep(300);
        const opened = await run('document.querySelector("h1").textContent');
        await run('document.querySelector("button.back").click()');
        await sleep(300);
        const back = await run('document.querySelector("h1").textContent');
        noti.settingsWindow.close();
        const ok = all >= 25 && categories.startsWith('Chat and mail|Meetings|Developer tools') && slack === 'Slack' && email === 2 && empty &&
            developer === 7 && opened === 'Jenkins' && back === 'Integrations' && ownPages;
        report('integrations', ok, `cards=${all} categories=${categories} slack=${slack} email=${email} empty=${empty} developer=${developer} opened=${opened} back=${back} chat pages=${JSON.stringify(chatPages)}`);
    });

    // The welcome window, then the tour with its sample rows in place of
    // the real ones, which come back when it ends.
    await attempt('welcome', async () => {
        const realRows = model.view().rows.map(r => r.key).join(' ');
        try {
            await runWelcome(realRows);
        } finally {
            // The sample rows must not outlast this check.
            if (noti.welcomeWindow && !noti.welcomeWindow.isDestroyed())
                noti.welcomeWindow.close();
            model.setTour(false);
        }
    });
    async function runWelcome(realRows) {
        // Asking for the tour while the welcome window is open switches it to the tour.
        noti.openWelcome();
        const first = noti.welcomeWindow;
        noti.openWelcome('tour');
        // The new window's address is only set once its page starts loading.
        const switched = await waitFor(() => noti.welcomeWindow !== first && first.isDestroyed() && /start=tour/.test(noti.welcomeWindow.webContents.getURL()), 5000);
        noti.welcomeWindow.close();
        await sleep(300);
        noti.openWelcome();
        await sleep(1200);
        const welcome = noti.welcomeWindow.webContents;
        await capture(welcome, 'welcome-setup');
        const setupText = await welcome.executeJavaScript('document.body.innerText');
        await welcome.executeJavaScript('[...document.querySelectorAll("button")].find(b => b.textContent === "Take the tour").click()');
        await sleep(800);
        const tourRows = model.view().rows.map(r => r.key).join(' ');
        await shot('widget-tour');
        await capture(welcome, 'welcome-tour');
        // Step two ticks itself off once a row's list opens.
        await welcome.executeJavaScript('[...document.querySelectorAll("button")].find(b => b.textContent === "Next").click()');
        model.clickRow('teams');
        await sleep(1000);
        const list = model.listFor('teams')?.[0]?.items.map(i => i.text).join(',');
        const ticked = await welcome.executeJavaScript('document.querySelector(".try.done") !== null');
        await capture(welcome, 'welcome-try');
        model.clickRow('teams');
        noti.welcomeWindow.close();
        await sleep(500);
        const back = model.view().rows.map(r => r.key).join(' ');
        const ok = /Welcome to Noti/.test(setupText) && tourRows === 'teams meeting claude jobs prs' && list === 'Chat,Activity,Open Teams' &&
            ticked && back === realRows && !model.tour && switched;
        report('welcome', ok, `switched to tour=${switched} tour rows=${tourRows} list=${list} ticked=${ticked} restored=${back === realRows}`);
    }

    await attempt('services', async () => {
        // A local stand in for Sentry, and the Chrome extension reporting a Gmail tab.
        const stub = http.createServer((req, res) => {
            res.setHeader('Content-Type', 'application/json');
            res.end(JSON.stringify(req.headers.authorization === 'Bearer selftest'
                ? [{id: '1', title: 'Boom', level: 'error', count: '3', project: {slug: 'api'}, permalink: 'https://sentry.example/1'}]
                : []));
        });
        await new Promise(resolve => stub.listen(0, '127.0.0.1', resolve));
        try {
            noti.saveConfig('sentry', {token: 'selftest', organization: 'org', host: `http://127.0.0.1:${stub.address().port}`});
            const error = await model.test('sentry');
            model.onState({gmail: {open: true, count: 5}, slack: {open: false}, version: 'x'});
            model.refresh();
            const sentry = model.rows.sentry;
            const gmail = model.rows.gmail;
            const ok = error === null && sentry?.visible && sentry.count === 1 && model.listFor('sentry')[0].items[0].text === 'Boom' &&
                gmail?.visible && gmail.count === 5 && !model.rows.slack.visible;
            report('services', ok, `error=${error} sentry=${sentry?.count} gmail=${gmail?.count} slack visible=${model.rows.slack.visible}`);
        } finally {
            stub.close();
        }
    });

    await attempt('export import', async () => {
        const file = path.join(dir, 'export.json');
        noti.settings.set('theme', 'nord');
        noti.saveConfig('github', {token: 'ghp_selftest', drafts: false});
        await noti.exportSettings(file, 'selftest pass', false);
        const text = fs.readFileSync(file, 'latin1');
        noti.settings.set('theme', 'dark');
        noti.saveConfig('github', {token: 'ghp_other', drafts: true});
        const skipped = noti.applyImport(await noti.readExportFile(file, 'selftest pass'));
        const restored = noti.settings.get('theme') === 'nord' && model.config.github.drafts === false;
        const kept = model.config.github.token === 'ghp_other';
        // With credentials the token comes back too.
        noti.saveConfig('github', {token: 'ghp_selftest'});
        await noti.exportSettings(file, 'selftest pass', true);
        noti.saveConfig('github', {token: 'ghp_other'});
        noti.applyImport(await noti.readExportFile(file, 'selftest pass'));
        const withToken = model.config.github.token === 'ghp_selftest';
        let rejected = false;
        try {
            await noti.readExportFile(file, 'wrong password');
        } catch (e) {
            rejected = /Wrong password/.test(e.message);
        }
        fs.rmSync(file, {force: true});
        report('export import', !text.includes('ghp_selftest') && restored && kept && withToken && rejected && skipped === 0,
            `encrypted=${!text.includes('ghp_selftest')} restored=${restored} kept token=${kept} token with credentials=${withToken} rejects wrong password=${rejected} skipped=${skipped}`);
    });

    await attempt('endpoints', async () => {
        const post = (route, body, headers = {'X-Noti': '1'}) => fetch(`${base}${route}`, {
            method: 'POST', headers: {'Content-Type': 'application/json', ...headers}, body: JSON.stringify(body),
        });
        const noHeader = (await post('/jobs', {id: 'x', title: 'x'}, {})).status;
        const created = (await post('/jobs', {id: 'selftest', title: 'Self test', status: 'working'})).status;
        const listed = await (await fetch(`${base}/jobs`, {headers: {'X-Noti': '1'}})).json();
        const hook = (await post('/hook/claude', {hook_event_name: 'UserPromptSubmit', session_id: 'st', cwd: '/tmp/selftest'})).status;
        const unknown = (await post('/hook/nope', {})).status;
        // A page reaching Noti through a rebound DNS name sends that name as Host.
        const rebound = await new Promise(resolve => {
            const req = http.request({host: '127.0.0.1', port, path: '/jobs', method: 'GET', headers: {Host: `evil.example:${port}`, 'X-Noti': '1'}}, res => {
                res.resume();
                resolve(res.statusCode);
            });
            req.on('error', () => resolve(0));
            req.end();
        });
        const state = await (await post('/state', {teams: {open: true, count: 4, sections: [{name: 'Chat', count: 4}]}, outlook: {open: false}, version: 'x'})).json();
        await sleep(100);
        model.refresh();
        // The desktop app is open in the sample, so its count of 3 wins over Chrome's 4.
        const preferred = model.counts.teams === 3 && model.web.teams.count === 4;
        const ok = noHeader === 403 && created === 200 && listed.some(j => j.id === 'selftest') && hook === 204 && unknown === 404 && rebound === 403 &&
            model.sessions.has('claude|st') && state.version === app.getVersion() && preferred;
        report('endpoints', ok, `403=${noHeader} job=${created} listed=${listed.length} hook=${hook} unknown=${unknown} rebound=${rebound} teams=${model.counts.teams} web=${model.web.teams.count}`);
    });

    // A session open in a herdr pane shows once, in herdr's row.
    await attempt('herdr sessions', async () => {
        const herdrBefore = model.herdr.local;
        model.herdr.local = [...herdrBefore, {machine: null, pane: 'w9:p1', agent: 'claude', status: 'done', completion: null, focused: false, workspace: 'noti'}];
        const post = (id, headers) => fetch(`${base}/hook/claude`, {
            method: 'POST', headers: {'Content-Type': 'application/json', 'X-Noti': '1', ...headers},
            body: JSON.stringify({hook_event_name: 'Stop', session_id: id, cwd: '/tmp/selftest'}),
        });
        await post('in-herdr', {'X-Herdr-Pane': 'w9:p1', 'X-Herdr-Socket': model.herdr.socketPath()});
        await post('other-session', {'X-Herdr-Pane': 'w9:p1', 'X-Herdr-Socket': '/tmp/other-herdr.sock'});
        await post('plain', {'X-Herdr-Pane': '', 'X-Herdr-Socket': ''});
        const shown = model.summary('claude').sessions.map(sn => sn.id);
        const hidden = !shown.includes('in-herdr') && shown.includes('other-session') && shown.includes('plain');
        const seen = model.sessions.get('claude|in-herdr').seen === true;
        // Once the pane closes, the session is back in its own row, as seen.
        model.herdr.local = herdrBefore;
        const back = model.summary('claude').sessions.find(sn => sn.id === 'in-herdr')?.shown === 'idle';
        for (const id of ['in-herdr', 'other-session', 'plain'])
            model.sessions.delete(`claude|${id}`);
        report('herdr sessions', hidden && seen && back, `shown=${shown.join(',') || 'none'} hidden=${hidden} seen=${seen} back=${back}`);
    });

    // The same for a session in a herdr desktop, Orca, agent-deck, cmux or Rex terminal: the hook
    // posts the terminal header through the real server, the session leaves the Claude row, and the
    // matching agent is listed in the Agents row. Hiding the Agents row brings the session back.
    await attempt('terminal sessions', async () => {
        const agentsBefore = model.agents.agents;
        const missingBefore = model.herdr.missing;
        const hiddenBefore = model.settings.get('hiddenRows');
        const cases = [
            {header: 'X-Hc-Terminal', id: 't9', agent: {source: 'herdr-core', pane: 't9', agent: 'claude-code'}},
            {header: 'X-Orca-Terminal', id: 'term_orca1', agent: {source: 'orca', pane: 'term_orca1', handle: 'term_orca1', agent: 'claude'}},
            {header: 'X-Agentdeck-Instance', id: 'ad-1', agent: {source: 'agent-deck', pane: 'ad-1', agent: 'claude'}},
            {header: 'X-Cmux-Surface', id: 'surf-1', agent: {source: 'cmux', pane: 'sess-1', surface: 'surf-1', agent: 'claude'}},
            {header: 'X-Rex-Block', id: 'blk-1', agent: {source: 'rex', pane: 'blk-1', agent: 'claude'}},
        ];
        model.herdr.missing = false;
        model.agents.agents = cases.map(c => ({machine: null, status: 'done', completion: null, focused: false, workspace: 'noti', cwd: '/tmp/selftest', ...c.agent}));
        const results = [];
        for (const c of cases) {
            const sid = `term-${c.header}`;
            await fetch(`${base}/hook/claude`, {
                method: 'POST', headers: {'Content-Type': 'application/json', 'X-Noti': '1', [c.header]: c.id},
                body: JSON.stringify({hook_event_name: 'Stop', session_id: sid, cwd: '/tmp/selftest'}),
            });
            const left = !model.summary('claude').sessions.some(sn => sn.id === sid);
            const listed = model.agents.agents.some(a => a.source === c.agent.source);
            results.push(left && listed && model.sessions.get(`claude|${sid}`)?.seen === true);
        }
        const available = model.rowState('agents').available;
        // With the Agents row hidden, nothing shows the agents, so the sessions are back in their own row.
        model.settings.set('hiddenRows', [...hiddenBefore, 'agents']);
        const shownAgain = model.summary('claude').sessions.filter(sn => sn.id.startsWith('term-')).length === cases.length;
        model.settings.set('hiddenRows', hiddenBefore);
        model.agents.agents = agentsBefore;
        model.herdr.missing = missingBefore;
        for (const c of cases)
            model.sessions.delete(`claude|term-${c.header}`);
        report('terminal sessions', results.every(Boolean) && available && shownAgain, `left=${results.join(',')} agents row=${available} back when hidden=${shownAgain}`);
    });

    await attempt('socket', async () => {
        const open = origin => new Promise(resolve => {
            const ws = new WebSocket(`ws://127.0.0.1:${port}/events`, {origin});
            const messages = [];
            ws.on('message', data => messages.push(String(data)));
            ws.on('open', () => resolve({ws, messages, ok: true}));
            ws.on('error', () => resolve({ws, messages, ok: false}));
        });
        const page = await open('https://example.com');
        const extension = await open('chrome-extension://abcdefghijklmnopabcdefghijklmnop');
        await sleep(100);
        model.tellChrome({openTeams: 'Chat'});
        // Opening an app that only runs in Chrome focuses its tab, and opening
        // one that runs on the desktop does not touch Chrome.
        const saved = model.desktop.state;
        model.desktop.state = {...saved, teams: {running: false, count: 0, call: null}};
        model.openApp('teams');
        let opened = '';
        model.desktop.open = key => {
            opened = key;
        };
        model.desktop.state = saved;
        model.openApp('teams');
        await sleep(300);
        extension.ws.close();
        const got = extension.messages.some(m => JSON.parse(m).openTeams === 'Chat');
        const focused = extension.messages.some(m => JSON.parse(m).focusApp === 'teams');
        report('socket', !page.ok && extension.ok && got && focused && opened === 'teams',
            `page refused=${!page.ok} extension=${extension.ok} command=${got} focus tab=${focused} desktop app=${opened}`);
    });

    await attempt('call', async () => {
        settings.set('hidden', true);
        await sleep(200);
        const hiddenBefore = !win.isVisible();
        model.desktop.state = {...model.desktop.state, teams: {running: true, count: 3, call: {caller: 'Ann Smith'}}};
        model.refresh();
        await sleep(400);
        const shown = win.isVisible() && model.rows.teams.kind === 'ringing';
        await shot('widget-call');
        model.desktop.state = {...model.desktop.state, teams: {running: true, count: 3, call: null}};
        model.refresh();
        await sleep(400);
        const hiddenAfter = !win.isVisible();
        settings.set('hidden', false);
        report('call', hiddenBefore && shown && hiddenAfter, `hidden before=${hiddenBefore} shown=${shown} hidden after=${hiddenAfter}`);
    });

    // The System tray layout: hidden until the icon is clicked, then under
    // the icon; it opens by itself for a call, and the icon blinks for
    // something new.
    await attempt('tray layout', async () => {
        settings.set('layout', 'tray');
        await sleep(400);
        const hiddenBefore = !win.isVisible();
        noti.toggleTrayOpen();
        await sleep(600);
        const opened = win.isVisible() && model.view().layout === 'standard';
        const b = win.getBounds();
        const icon = noti.tray.getBounds();
        const underIcon = icon.width === 0 || Math.abs(b.x + b.width / 2 - (icon.x + icon.width / 2)) < b.width;
        await shot('widget-tray');
        noti.toggleTrayOpen();
        await sleep(300);
        const closed = !win.isVisible();
        // The quick list shortcut opens the panel, so its list is in view when it takes Return and Escape.
        noti.quickList();
        await sleep(600);
        const quickShown = win.isVisible() && model.trayOpen && model.openList === 'quick';
        noti.quickKeys(false);
        noti.toggleTrayOpen();
        await sleep(300);
        const quickClosed = !win.isVisible();
        model.desktop.state = {...model.desktop.state, teams: {running: true, count: 3, call: {caller: 'Ann Smith'}}};
        model.refresh();
        await sleep(600);
        const forCall = win.isVisible() && model.rows.teams.kind === 'ringing';
        await shot('widget-tray-call');
        model.desktop.state = {...model.desktop.state, teams: {running: true, count: 3, call: null}};
        model.refresh();
        await sleep(400);
        const afterCall = !win.isVisible();
        model.glow = Date.now();
        noti.flashTray();
        const blinking = Boolean(noti.trayFlashTimer);
        const menuOnRight = noti.tray && !noti.menuTemplate().find(i => i.label === 'Show widget')?.visible;
        settings.set('layout', 'standard');
        await sleep(400);
        const back = win.isVisible();
        const ok = hiddenBefore && opened && underIcon && closed && quickShown && quickClosed && forCall && afterCall && blinking && menuOnRight && back;
        report('tray layout', ok, `hidden=${hiddenBefore} opened=${opened} under icon=${underIcon} (${b.x},${b.y} icon ${icon.x},${icon.y}) closed=${closed} quick list=${quickShown}/${quickClosed} call=${forCall} after call=${afterCall} blinking=${blinking} menu=${menuOnRight} back=${back}`);
    });

    await attempt('hooks', async () => {
        const home = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-home-'));
        try {
            fs.mkdirSync(path.join(home, '.claude'));
            fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({model: 'opus', hooks: {Stop: [{hooks: [{type: 'command', command: 'echo mine'}]}]}}));
            fs.mkdirSync(path.join(home, '.codex'));
            setHooks('claude', true, {home});
            setHooks('codex', true, {home});
            const claude = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
            const toml = fs.readFileSync(path.join(home, '.codex', 'config.toml'), 'utf8');
            const connected = claude.hooks.Stop.length === 2 && claude.model === 'opus' && /hooks = true/.test(toml);
            setHooks('claude', false, {home});
            const after = JSON.parse(fs.readFileSync(path.join(home, '.claude', 'settings.json'), 'utf8'));
            const kept = after.hooks.Stop.length === 1 && after.hooks.Stop[0].hooks[0].command === 'echo mine';
            report('hooks', connected && kept, `connected=${connected} kept own hook=${kept} command=${claude.hooks.Stop[1].hooks[0].command}`);
        } finally {
            fs.rmSync(home, {recursive: true, force: true});
        }
    });

    // The noti command, run the way its launcher runs it.
    await attempt('cli', async () => {
        if (process.env.APPIMAGE)
            noti.writeCliLauncher();
        const script = noti.cliScript();
        const runCli = args => new Promise(resolve => {
            const child = spawn(process.execPath, [script, ...args], {env: {...process.env, ELECTRON_RUN_AS_NODE: '1', NOTI_PORT: String(port)}});
            let out = '';
            child.stdout.on('data', d => {
                out += d;
            });
            child.stderr.on('data', d => {
                out += d;
            });
            child.on('exit', code => resolve({code, out}));
        });
        const set = await runCli(['set', 'cli-job', '--title', 'From the CLI', '--status', 'done', '--quiet']);
        const list = await runCli(['list']);
        const bad = await runCli(['set', 'x', '--status', 'nope']);
        const ok = set.code === 0 && list.code === 0 && /cli-job/.test(list.out) && bad.code === 2;
        report('cli', ok, `set=${set.code} list=${list.code} listed=${/cli-job/.test(list.out)} bad status=${bad.code} ${set.out.trim()}`);
    });

    // Linux: the autostart entry and the noti command link, in a throwaway home.
    if (process.platform === 'linux') {
        await attempt('linux', async () => {
            const home = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-linux-'));
            const saved = {HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME};
            process.env.HOME = home;
            process.env.XDG_CONFIG_HOME = path.join(home, '.config');
            try {
                noti.setOpenAtLogin(true);
                const entry = path.join(home, '.config', 'autostart', 'noti.desktop');
                const on = fs.existsSync(entry) && /^Exec=".+"/m.test(fs.readFileSync(entry, 'utf8'));
                noti.setOpenAtLogin(false);
                const off = !fs.existsSync(entry);
                await noti.installCli();
                const linked = noti.cliInstalled();
                const launcher = fs.readFileSync(noti.cliLauncher(), 'utf8');
                // The launcher itself, which an AppImage runs through its own file.
                const viaLauncher = await new Promise(resolve => {
                    const child = spawn('/bin/sh', [noti.cliLauncher(), 'list'], {env: {...process.env, NOTI_PORT: String(port)}});
                    child.on('exit', code => resolve(code));
                });
                report('linux', on && off && linked && viaLauncher === 0, `autostart on=${on} off=${off} command linked=${linked} launcher exit=${viaLauncher} launcher=${launcher.split('\n')[1]}`);
            } finally {
                for (const [key, value] of Object.entries(saved)) {
                    if (value === undefined)
                        delete process.env[key];
                    else
                        process.env[key] = value;
                }
                fs.rmSync(home, {recursive: true, force: true});
            }
        });
    }

    await attempt('reader', async () => {
        const {desktopReader} = await import('./desktop/index.js');
        const reader = desktopReader();
        if (!reader.supported) {
            report('reader', true, 'no desktop reader on this system');
            return;
        }
        if (process.platform === 'win32') {
            // The copy of the notification database must not stay on disk.
            const copies = () => fs.readdirSync(os.tmpdir()).filter(n => n.startsWith('noti-') && fs.existsSync(path.join(os.tmpdir(), n, 'wpndatabase.db')));
            const before = copies();
            try {
                await reader.pollProcesses();
                const rows = reader.readDatabase();
                reader.poll();
                const left = copies().filter(n => !before.includes(n));
                const types = {};
                for (const row of rows)
                    types[row.type] = (types[row.type] ?? 0) + 1;
                const apps = [...new Set(rows.map(r => r.app))].slice(0, 8).join(', ');
                report('reader', !reader.error && left.length === 0, `rows=${JSON.stringify(types)} apps=${apps} left=${left.length} state=${JSON.stringify(reader.state)}`);
            } finally {
                reader.stop();
            }
        } else {
            await reader.poll();
            report('reader', true, `state=${JSON.stringify(reader.state)} error=${reader.error}`);
        }
    });

    await attempt('layouts', async () => {
        const seen = {};
        for (const layout of ['standard', 'compact', 'strip', 'dot']) {
            settings.set('layout', layout);
            seen[layout] = model.view().layout;
        }
        const dot = model.view();
        model.clickRow('dot');
        const open = model.view();
        model.clickRow('dot');
        // An opened dot closes once the pointer has been away a moment.
        // The widget moves away from the pointer first.
        const point = screen.getCursorScreenPoint();
        const area = screen.getDisplayNearestPoint(point).workArea;
        const before = noti.win.getBounds();
        noti.moveTo(point.x < area.x + area.width / 2 ? area.x + area.width - 300 : area.x + 20, point.y < area.y + area.height / 2 ? area.y + area.height - 300 : area.y + 20);
        model.clickRow('dot');
        const opened = model.expanded;
        await sleep(2500);
        const closed = !model.expanded;
        settings.set('layout', 'compact');
        const prs = model.prs;
        model.openList = 'prs';
        model.prs = prs ?? {items: [], login: 'me', working: 0, attention: 0};
        model.refresh();
        // The compact look is wide and goes back to its saved place as it
        // resizes, so the real pointer may be over it: report it far away.
        const cursor = screen.getCursorScreenPoint;
        screen.getCursorScreenPoint = () => ({x: -10000, y: -10000});
        await sleep(2500);
        screen.getCursorScreenPoint = cursor;
        const listClosed = model.openList === null;
        // Back where it was only now, as the pointer may be there.
        noti.moveTo(before.x, before.y);
        model.prs = prs;
        settings.set('layout', 'standard');
        const migratedDir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-mig-'));
        const migrated = new Settings(migratedDir);
        const ok = seen.dot === 'dot' && dot.dot.total > 0 && open.layout === 'standard' && open.expanded && migrated.get('layout') === 'standard' && opened && closed && listClosed;
        fs.rmSync(migratedDir, {recursive: true, force: true});
        report('layouts', ok, `layouts=${JSON.stringify(seen)} dot total=${dot.dot.total} kind=${dot.dot.kind} expands=${open.expanded} closes=${opened && closed} compact list closes=${listClosed}`);
    });

    await attempt('alerts', async () => {
        const bigger = key => {
            model.counts[key] = 0;
            model.prevCounts[key] = 0;
        };
        model.pulseArmed = true;
        // Do not disturb holds the flash back.
        settings.set('dnd', {...settings.get('dnd'), on: true});
        model.alerting = false;
        bigger('jobs');
        model.refresh();
        const heldBack = model.alerting === false;
        settings.set('dnd', {...settings.get('dnd'), on: false});
        // A row set to urgent only ignores ordinary news.
        settings.set('alertRules', {prs: 'off'});
        model.prevCounts.prs = 0;
        model.alerting = false;
        model.refresh();
        const ruled = model.alerting === false;
        settings.set('alertRules', {});
        // Snooze hides the row, and bringing it back shows it.
        model.snooze('prs', 'hour');
        model.refresh();
        const snoozed = !model.rows.prs.visible;
        model.unsnooze('prs');
        model.refresh();
        const back = model.rows.prs.visible;
        // Order.
        settings.set('rowOrder', ['jobs', 'claude']);
        model.refresh();
        const order = model.view().rows.map(r => r.key).slice(0, 2).join(',');
        settings.set('rowOrder', []);
        // Quick list.
        model.toggleQuick();
        const quick = model.view().list?.title;
        model.toggleQuick();
        report('alerts', heldBack && ruled && snoozed && back && order === 'jobs,claude' && Boolean(quick),
            `dnd held back=${heldBack} rule=${ruled} snooze=${snoozed}/${back} order=${order} quick=${quick}`);
    });

    // A long list of agents that need you scrolls inside the work area, so the last one can be reached.
    await attempt('long list', async () => {
        const before = {agents: model.agents.agents, missing: model.herdr.missing};
        model.herdr.missing = false;
        model.agents.agents = Array.from({length: 60}, (_, i) => ({
            machine: null, status: 'done', completion: null, focused: false, workspace: 'noti', cwd: `/tmp/selftest-${i}`,
            source: 'herdr-core', pane: `p${i}`, agent: 'claude-code',
        }));
        // The real groups come from herdr; these are shown as one group.
        model.agents.groups = () => [{source: 'herdr-tui', machine: null, online: true, title: 'This computer', agents: model.agents.agents}];
        model.refresh();
        model.openList = 'agents';
        model.emit('view');
        const area = screen.getPrimaryDisplay().workArea;
        const measure = `(() => { const d = document.querySelector('.dropdown'); return d ? {scroll: d.scrollHeight, shown: d.clientHeight} : null; })()`;
        const ready = await waitFor(() => win.getBounds().height > 100, 3000);
        await sleep(300);
        const sizes = await win.webContents.executeJavaScript(measure);
        const fits = win.getBounds().height <= area.height;
        const last = await win.webContents.executeJavaScript(`(() => {
            const d = document.querySelector('.dropdown'); d.scrollTop = d.scrollHeight;
            const item = [...d.querySelectorAll('.item')].pop(); const a = item.getBoundingClientRect(); const b = d.getBoundingClientRect();
            return a.bottom <= b.bottom + 1 && a.top >= b.top; })()`);
        const listed = model.view().list;
        model.openList = null;
        delete model.agents.groups;
        model.agents.agents = before.agents;
        model.herdr.missing = before.missing;
        model.refresh();
        report('long list', ready && Boolean(sizes) && sizes.scroll > sizes.shown && fits && last, `list=${listed?.title}/${listed?.groups.reduce((n, g) => n + g.items.length, 0)} scrolls=${sizes?.scroll}>${sizes?.shown} window ${win.getBounds().height} of ${area.height} last reachable=${last}`);
    });

    await attempt('autohide', async () => {
        if (process.platform === 'linux' && !process.env.NOTI_TEST_AUTOHIDE) {
            report('autohide', true, 'skipped on Linux, where window moves are not exact');
            return;
        }
        const area = screen.getPrimaryDisplay().workArea;
        // An open list must not keep the widget on screen.
        model.clickRow('claude');
        settings.set('autoHide', true);
        const away = await waitFor(() => noti.isAway() && Boolean(model.openList), 6000);
        const atAway = `bounds=${JSON.stringify(win.getBounds())} slide=${noti.slide} saved=${settings.get('x')},${settings.get('y')} corner=${settings.get('corner')}`;
        model.openList = null;
        const stripWidth = process.platform === 'win32' ? 32 : 4;
        const edge = await waitFor(() => {
            const {x, width} = win.getBounds();
            return x + width === area.x + area.width && width === stripWidth;
        }, 3000);
        model.glow = 0;
        noti.seenGlow = 0;
        model.pulse('prs');
        model.emit('view');
        const glow = await waitFor(() => noti.glowWin?.isVisible(), 3500);
        settings.set('autoHide', false);
        await sleep(600);
        const back = win.getBounds().x + win.getBounds().width <= area.x + area.width;
        report('autohide', away && edge && glow && back, `away=${away} edge=${edge} (at away ${atAway} area right=${area.x + area.width}) glow=${glow} back=${back}`);
    });

    await attempt('system', async () => {
        model.localData.system = {items: [{id: 'battery', title: 'Battery low', note: '12%', status: 'waiting', url: ''}], attention: 1, working: 0};
        model.refresh();
        const shown = Boolean(model.rows.system?.visible) && model.listFor('system')[0].items.length === 1;
        model.localData.system = null;
        model.refresh();
        report('system', shown && !model.rows.system.visible && model.config.system.batteryPercent === 20, `shown=${shown}`);
    });

    // A row with a list counts only what is new: opening the list takes the
    // count away but keeps the row and its items, and a new item counts.
    await attempt('seen', async () => {
        const pr = (id, status) => ({id, title: id, repo: 'a/b', number: 1, url: `https://github.com/a/b/pull/${id}`, status, note: status});
        const set = items => {
            model.prs = {items, login: 'me', working: 0, attention: items.filter(i => i.status === 'failed' || i.status === 'waiting').length};
            model.refresh();
        };
        set([pr('1', 'failed'), pr('2', 'done')]);
        const before = model.rows.prs?.count;
        model.openList = 'prs';
        model.refresh();
        model.openList = null;
        model.refresh();
        const after = model.rows.prs?.count;
        const kept = Boolean(model.rows.prs?.visible) && model.listFor('prs')[0].items.length === 2;
        set([pr('1', 'failed'), pr('2', 'done'), pr('3', 'waiting')]);
        const fresh = model.rows.prs?.count;
        set([pr('1', 'done'), pr('2', 'done')]);
        set([pr('1', 'failed'), pr('2', 'done')]);
        const again = model.rows.prs?.count;
        const saved = Array.isArray(model.readData('seen-items.json')?.prs);
        model.prs = null;
        model.seenItems = {};
        model.refresh();
        const ok = before === 1 && after === 0 && kept && fresh === 1 && again === 1 && saved;
        report('seen', ok, `before=${before} after=${after} kept=${kept} new=${fresh} failed again=${again} saved=${saved}`);
    });

    await attempt('mstodo', async () => {
        model.pollMsTodo = () => {};
        const before = model.integrationStatus('mstodo')[0];
        model.config.mstodo.clientId = 'x';
        const afterId = model.integrationStatus('mstodo')[0];
        model.localData.mstodo = {items: [{id: 't', title: 'Pay rent', list: 'Home', due: Date.now() - 1000, status: 'failed', url: 'https://to-do.live.com/tasks/'}], attention: 1, overdue: 1, working: 0};
        model.refresh();
        const shown = Boolean(model.rows.mstodo?.visible) && model.rows.mstodo.kind === 'urgent' && model.listFor('mstodo')[0].items[0].note === 'overdue';
        model.localData.mstodo = null;
        model.config.mstodo.clientId = '';
        model.refresh();
        report('mstodo', before === 'set up' && afterId === 'sign in' && shown && !model.rows.mstodo.visible, `status=${before}/${afterId} shown=${shown}`);
    });

    await attempt('setup', async () => {
        const items = noti.setupItems();
        // Other coding agents are listed only when installed here, so they are
        // left out of the comparison.
        const optional = ['chatgpt', 'gemini', 'copilot', 'cursor', 'opencode', 'grok'];
        const keys = items.map(i => i.key).filter(k => !optional.includes(k)).join(',');
        const data = noti.settingsData();
        const states = items.every(i => ['done', 'todo', 'unavailable'].includes(i.state));
        // Then a Mac's Accessibility step, or an AppImage's app menu entry.
        const extra = process.platform === 'darwin' ? ',accessibility' : (process.env.APPIMAGE ? ',menu' : '');
        // The Rows page offers only rows this system can read.
        const rowKeys = data.rows.map(r => r[0]);
        const rowsFit = (process.platform === 'darwin' || !rowKeys.some(k => ['imessage', 'facetime', 'reminders'].includes(k)))
            && (process.platform !== 'linux' || !rowKeys.includes('apps'));
        report('setup', keys === `claude,codex,shell,command,github,chrome,login${extra}` && states && data.setup.length === items.length && rowsFit, `items=${keys} rows=${rowKeys.length}`);
    });

    // Every page in Settings opens, draws a heading and no broken text, and
    // raises no error in the page.
    await attempt('settings pages', async () => {
        await sleep(600);
        noti.openSettings('appearance');
        await sleep(1000);
        const page = noti.settingsWindow.webContents;
        const errors = [];
        const onMessage = (_event, level, message) => {
            if (level >= 3)
                errors.push(message);
        };
        page.on('console-message', onMessage);
        const keys = await page.executeJavaScript('Object.keys(SECTIONS)');
        const bad = [];
        for (const key of keys) {
            try {
                const result = await page.executeJavaScript(`(() => {
                    show(${JSON.stringify(key)});
                    const text = document.getElementById("page").innerText;
                    const h1 = document.querySelector("#page h1")?.textContent ?? "";
                    return {h1, broken: /undefined|\\[object|NaN/.test(text), current};
                })()`);
                if (!result.h1 || result.broken || result.current !== key)
                    bad.push(`${key}${result.h1 ? '' : ' has no heading'}${result.broken ? ' shows broken text' : ''}`);
            } catch (e) {
                bad.push(`${key}: ${e.message}`);
            }
        }
        // The pages named in the spec of the sidebar are all there.
        const expected = ['appearance', 'setup', 'integrations', 'rows', 'alerts', 'system', 'agents', 'backup', 'github', 'ticktick', 'weather'];
        const missing = expected.filter(k => !keys.includes(k));
        page.off('console-message', onMessage);
        noti.settingsWindow.close();
        report('settings pages', bad.length === 0 && missing.length === 0 && errors.length === 0 && keys.length >= 20,
            `pages=${keys.length} bad=${bad.join('; ') || 'none'} missing=${missing.join(',') || 'none'} page errors=${errors.length}`);
    });

    // Settings, connecting and disconnecting Claude and Codex, in a throwaway home.
    await attempt('connect agents', async () => {
        const home = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-connect-'));
        const saved = {HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE};
        process.env.HOME = home;
        process.env.USERPROFILE = home;
        // The sample stubs checkHooks and the model keeps the home it started with.
        const realHome = model.host.home;
        model.host.home = home;
        delete model.checkHooks;
        model.hooks = {};
        try {
            fs.mkdirSync(path.join(home, '.claude'));
            fs.mkdirSync(path.join(home, '.codex'));
            const claudeFile = path.join(home, '.claude', 'settings.json');
            const codexFile = path.join(home, '.codex', 'config.toml');
            const on = () => (fs.existsSync(claudeFile) ? fs.readFileSync(claudeFile, 'utf8') : '');
            await noti.settingsAction('connect', 'claude');
            await noti.settingsAction('connect', 'codex');
            const connected = /\/hook\/claude/.test(on()) && fs.existsSync(codexFile) && fs.existsSync(path.join(home, '.codex', 'hooks.json'));
            const shown = Boolean(model.hooks.claude) && Boolean(model.hooks.codex);
            await noti.settingsAction('disconnect', 'claude');
            await noti.settingsAction('disconnect', 'codex');
            const gone = !/\/hook\/claude/.test(on()) && !(fs.existsSync(path.join(home, '.codex', 'hooks.json')) && /\/hook\/codex/.test(fs.readFileSync(path.join(home, '.codex', 'hooks.json'), 'utf8')));
            const off = !model.hooks.claude && !model.hooks.codex;
            // An unknown name changes nothing.
            const before = fs.readdirSync(home).join();
            await noti.settingsAction('connect', '../../etc');
            const same = fs.readdirSync(home).join() === before;
            report('connect agents', connected && shown && gone && off && same, `connected=${connected} shown=${shown} removed=${gone} shown off=${off} unknown ignored=${same}`);
        } finally {
            for (const [key, value] of Object.entries(saved)) {
                if (value === undefined)
                    delete process.env[key];
                else
                    process.env[key] = value;
            }
            fs.rmSync(home, {recursive: true, force: true});
            model.host.home = realHome;
            loadSample(model);
        }
    });

    // A hook arrives, the row counts it, a click shows it in the list, and
    // opening the session takes the count away. For Claude and Codex.
    await attempt('hook flow', async () => {
        const post = (app, event, id, headers = {}) => fetch(`${base}/hook/${app}`, {
            method: 'POST', headers: {'Content-Type': 'application/json', 'X-Noti': '1', ...headers},
            body: JSON.stringify({hook_event_name: event, session_id: id, cwd: '/tmp/selftest-flow'}),
        });
        const results = [];
        for (const app of ['claude', 'codex']) {
            const id = `flow-${app}`;
            const before = model.rows[app]?.count ?? 0;
            await post(app, 'UserPromptSubmit', id);
            await post(app, 'Stop', id);
            model.refresh();
            const counted = model.rows[app].count === before + 1 && model.sessions.get(`${app}|${id}`)?.seen === false;
            model.clickRow(app);
            model.view();
            const item = model.listFor(app).flatMap(g => g.items).find(i => model.sessions.get(`${app}|${id}`) && i.id.includes(id));
            const listed = Boolean(item) && model.openList === app;
            model.clickItem(item?.id);
            model.refresh();
            const seen = model.sessions.get(`${app}|${id}`)?.seen === true && model.rows[app].count === before;
            model.clickRow(app);
            model.openList = null;
            model.sessions.delete(`${app}|${id}`);
            model.refresh();
            results.push({app, counted, listed, seen});
        }
        report('hook flow', results.every(r => r.counted && r.listed && r.seen), results.map(r => `${r.app}: counted=${r.counted} listed=${r.listed} seen=${r.seen}`).join(' '));
    });

    // noti run reports a command as a job: working, then done or failed with its exit code.
    await attempt('cli run', async () => {
        const script = noti.cliScript();
        const runCli = args => new Promise(resolve => {
            const child = spawn(process.execPath, [script, ...args], {env: {...process.env, ELECTRON_RUN_AS_NODE: '1', NOTI_PORT: String(port)}});
            let out = '';
            child.stdout.on('data', d => {
                out += d;
            });
            child.stderr.on('data', d => {
                out += d;
            });
            child.on('exit', code => resolve({code, out}));
        });
        const job = async id => (await (await fetch(`${base}/jobs`, {headers: {'X-Noti': '1'}})).json()).find(j => j.id === id);
        const good = await runCli(['run', 'run-ok', '--title', 'Runs fine', '--', process.execPath, '-e', '0']);
        const okJob = await job('run-ok');
        const bad = await runCli(['run', 'run-bad', '--', process.execPath, '-e', 'process.exit(3)']);
        const badJob = await job('run-bad');
        const missing = await runCli(['run', 'run-missing', '--', '/no/such/program-noti']);
        const cleared = await runCli(['clear', 'run-ok']);
        const after = await job('run-ok');
        await runCli(['clear', 'run-bad']);
        await runCli(['clear', 'run-missing']);
        const ok = good.code === 0 && okJob?.status === 'done' && okJob.title === 'Runs fine' && bad.code === 3 && badJob?.status === 'failed' &&
            /3/.test(badJob.detail) && (process.platform === 'win32' ? missing.code !== 0 : missing.code === 127) && cleared.code === 0 && !after;
        report('cli run', ok, `ok=${good.code}/${okJob?.status} failing=${bad.code}/${badJob?.status} ${badJob?.detail} missing program=${missing.code} cleared=${!after}`);
    });

    // The tray menu's Do not disturb and Snooze, as a user clicks them.
    await attempt('snooze and dnd', async () => {
        const item = (template, label) => template.find(i => i.label === label);
        settings.set('dnd', {...settings.get('dnd'), on: false});
        settings.set('snoozed', {});
        model.refresh();
        const start = item(noti.menuTemplate(), 'Do not disturb')?.checked === false;
        item(noti.menuTemplate(), 'Do not disturb').click();
        const turnedOn = settings.get('dnd').on === true && model.dndNow() && item(noti.menuTemplate(), 'Do not disturb').checked === true;
        item(noti.menuTemplate(), 'Do not disturb').click();
        const turnedOff = settings.get('dnd').on === false && !model.dndNow();
        const prs = () => item(noti.menuTemplate(), 'Snooze a row')?.submenu.find(i => i.label === 'GitHub' || i.label.startsWith('GitHub'));
        const entry = prs();
        const offered = Boolean(entry?.submenu?.length);
        entry?.submenu[0].click();
        model.refresh();
        const hidden = !model.rows.prs.visible && /snoozed, bring back/.test(prs()?.label ?? '');
        prs().click();
        model.refresh();
        const back = model.rows.prs.visible && !/snoozed/.test(prs()?.label ?? '');
        report('snooze and dnd', start && turnedOn && turnedOff && offered && hidden && back,
            `starts off=${start} on=${turnedOn} off=${turnedOff} snooze offered=${offered} hides=${hidden} comes back=${back}`);
    });

    await attempt('tray', async () => {
        // The menu keeps to what is used often; integrations are in Settings.
        const template = noti.menuTemplate();
        const labels = template.filter(i => i.label && i.visible !== false).map(i => i.label);
        const essentials = ['Settings…', 'Show widget', 'Click through', 'Do not disturb', 'Snooze a row', 'Quit Noti'].every(l => labels.includes(l));
        const trimmed = !labels.some(l => /Integrations|Theme|Rows|Keyboard shortcuts|herdr|noti command/.test(l));
        report('tray', Boolean(noti.tray) && essentials && trimmed, `items=${labels.join(', ')}`);
    });

    // The whole screen, to see the widget in place. Linux asks the user first.
    await attempt('screen', async () => {
        if (process.platform === 'linux' || !screenshots) {
            report('screen', true, 'capture skipped');
            return;
        }
        const display = screen.getPrimaryDisplay();
        const sources = await desktopCapturer.getSources({types: ['screen'], thumbnailSize: display.size});
        if (sources[0])
            fs.writeFileSync(path.join(dir, 'screen.png'), sources[0].thumbnail.toPNG());
        report('screen', true, sources[0] ? 'saved' : 'no screen source');
    });

    // Quitting runs stop() and then closes the windows. No poll may touch the
    // widget afterwards: the error would block the quit, and with it updates.
    await attempt('quit', async () => {
        settings.set('autoHide', true);
        settings.set('ghost', true);
        noti.applyMode();
        const errors = [];
        // Kept until the self test exits, so a failing poll cannot hang it behind an error dialog.
        process.on('uncaughtException', e => errors.push(e.stack?.split('\n').slice(0, 3).join(' | ') ?? e.message));
        noti.stop();
        win.destroy();
        await sleep(500);
        report('quit', errors.length === 0, [...new Set(errors)].join('; '));
    });

    fs.writeFileSync(path.join(dir, 'results.txt'), `${lines.join('\n')}\n`);
    removeWhenGone(app.getPath('userData'));
    return failed;
}

// Removes the throwaway data folder. Windows keeps files open by this
// process locked, so there it is removed by a helper once Noti has exited.
function removeWhenGone(folder) {
    if (process.platform !== 'win32') {
        fs.rmSync(folder, {recursive: true, force: true});
        return;
    }
    const script = `$p = ${process.pid}; while (Get-Process -Id $p -ErrorAction SilentlyContinue) { Start-Sleep -Milliseconds 200 }; Start-Sleep 2; ` +
        `Remove-Item -LiteralPath '${folder.replace(/'/g, "''")}' -Recurse -Force -ErrorAction SilentlyContinue`;
    spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {detached: true, stdio: 'ignore', windowsHide: true}).unref();
}
