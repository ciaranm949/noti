// noti --capture=FOLDER: draws the images for the README, the web site and the
// Chrome Web Store, from sample data only. It never reads the screen: every
// image is a webContents.capturePage of one of Noti's own windows, which holds
// the sample rows below and nothing from this computer.
//
// FOLDER gets:
//   stills/NAME.png         one image per window or state
//   seq/NAME/0001.png ...   frame sequences, with seq/NAME/frames.json listing
//                           each frame's file and time in milliseconds
// scripts/media.py then puts the images on a backdrop and builds the GIFs
// (scripts/capture-media.sh runs both).
import fs from 'node:fs';
import path from 'node:path';

import {WEATHER_DEFAULTS} from '../shared/core/weather.js';
import {HOOK_APP_KEYS} from '../shared/core/hooks.js';
import {loadSample} from './selftest.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const FRAME_MS = 80;
const CALLER = 'Jordan Lee';

export async function capture(noti, dir) {
    const {model, settings, win} = noti;
    const stills = path.join(dir, 'stills');
    fs.mkdirSync(stills, {recursive: true});

    const save = async (contents, file) => {
        const image = await Promise.race([contents.capturePage(), sleep(8000).then(() => {
            throw new Error('capture timed out');
        })]);
        fs.writeFileSync(file, image.toPNG());
    };
    // A still: wait for the window to settle, then save it.
    const still = async (name, contents = win.webContents, wait = 600) => {
        await sleep(wait);
        await save(contents, path.join(stills, `${name}.png`));
        console.log(`still ${name}`);
    };
    // A sequence: while `script` runs, save a frame about every FRAME_MS.
    // The time of each frame is kept, so the GIF can play at the right speed
    // however long a capture took.
    const sequence = async (name, script, contents = win.webContents) => {
        const out = path.join(dir, 'seq', name);
        fs.rmSync(out, {recursive: true, force: true});
        fs.mkdirSync(out, {recursive: true});
        const frames = [];
        let running = true;
        const start = Date.now();
        const done = script().finally(() => {
            running = false;
        });
        while (running) {
            const began = Date.now();
            const file = `${String(frames.length + 1).padStart(4, '0')}.png`;
            const t = began - start;
            await save(contents, path.join(out, file));
            frames.push({file, t});
            await sleep(Math.max(0, FRAME_MS - (Date.now() - began)));
        }
        await done;
        fs.writeFileSync(path.join(out, 'frames.json'), JSON.stringify(frames));
        console.log(`sequence ${name}: ${frames.length} frames`);
    };

    // Sample data: the self test's rows, plus weather, ChatGPT and Gemini
    // sessions, and more agents.
    model.pollSystem = () => {};
    model.localData.system = null;
    model.pollWeather = () => {};
    model.pollReminders = () => {};
    loadSample(model);
    const now = Date.now();
    const session = (app, id, title, status, seen = true) =>
        [`${app}|${id}`, {app, id, cwd: `/home/user/src/${title}`, title, status, seen, at: now}];
    model.hooks = {...model.hooks, claude: true, codex: true, gemini: true};
    model.hookApps = {...model.hooks};
    // The Agents page of Settings shows every coding agent connected, as if each were installed.
    const connectAll = on => {
        model.hooks = Object.fromEntries(HOOK_APP_KEYS.map(app => [app, on || ['claude', 'codex', 'gemini'].includes(app)]));
        model.hookApps = {...model.hooks};
    };
    for (const [key, value] of [
        session('chatgpt', 'e', 'notes', 'working'),
        session('chatgpt', 'f', 'recipes', 'done', false),
        session('gemini', 'g', 'site', 'blocked'),
        session('gemini', 'h', 'scripts', 'working'),
    ])
        model.sessions.set(key, value);
    model.herdr.local = [
        {machine: null, pane: 'p1', agent: 'claude', status: 'blocked', completion: null, focused: false, workspace: 'noti'},
        {machine: null, pane: 'p2', agent: 'codex', status: 'working', completion: null, focused: false, workspace: 'website'},
        {machine: null, pane: 'p3', agent: 'gemini', status: 'done', completion: null, focused: false, workspace: 'scripts'},
    ];
    model.herdr.merge();
    // Weather for Dublin: 12 degrees, partly cloudy, 40% rain, high 15, low 8.
    noti.saveConfig('weather', {...WEATHER_DEFAULTS, place: 'Dublin', latitude: 53.35, longitude: -6.26, rotateSeconds: 3, showCondition: false, showPlace: true});
    noti.saveConfig('reminders', {enabled: false});
    model.weather = {temp: 12, code: 2, isDay: true, high: 15, low: 8, rain: 40, feels: 10, wind: 14, summary: 'Partly cloudy', icon: 'weather-cloudy'};
    const call = caller => {
        model.desktop.state = {...model.desktop.state, teams: {running: true, count: 3, call: caller ? {caller} : null}};
        model.refresh();
    };
    settings.set('dodgeTyping', false);
    settings.set('hiddenRows', []);
    settings.set('colorIcons', true);
    settings.set('theme', 'dark');
    settings.set('layout', 'standard');
    settings.set('hidden', false);
    model.refresh();
    await sleep(1000);

    // Widget stills.
    await still('widget-standard');
    settings.set('theme', 'light');
    await still('widget-light');
    settings.set('theme', 'dark');
    for (const layout of ['compact', 'strip', 'dot']) {
        settings.set('layout', layout);
        await still(`widget-${layout}`);
    }
    settings.set('layout', 'standard');
    call(CALLER);
    await still('widget-call', win.webContents, 900);
    call(null);
    for (const [name, row] of [['prs', 'prs'], ['claude', 'claude'], ['agents', 'agents'], ['meeting', 'meeting']]) {
        model.clickRow(row);
        await still(`widget-list-${name}`, win.webContents, 800);
        model.clickRow(row);
        await sleep(300);
    }
    // Click through: the border shows, and the widget fades under the pointer.
    settings.set('ghost', true);
    await still('widget-click-through');
    settings.set('ghost', false);

    // The System tray layout: the panel that opens under the tray icon.
    settings.set('layout', 'tray');
    await sleep(500);
    noti.toggleTrayOpen();
    await still('widget-tray', win.webContents, 800);
    noti.toggleTrayOpen();
    settings.set('layout', 'standard');
    await sleep(500);

    // The Chrome Web Store images: the rows the extension feeds, with web readings.
    model.onState({gmail: {open: true, count: 5}, slack: {open: true, count: 2}, discord: {open: true, count: 1}, version: 'x'});
    const storeRows = ['teams', 'outlook', 'gmail', 'slack', 'discord', 'meeting'];
    const everyRow = () => model.view().rows.map(r => r.key);
    settings.set('hiddenRows', everyRow().filter(key => !storeRows.includes(key)));
    await still('store-counts', win.webContents, 900);
    call(CALLER);
    await still('store-call', win.webContents, 900);
    call(null);
    for (const row of ['teams', 'meeting']) {
        model.clickRow(row);
        await still(`store-${row}`, win.webContents, 800);
        model.clickRow(row);
        await sleep(300);
    }
    settings.set('hiddenRows', []);
    model.onState({gmail: {open: false}, slack: {open: false}, discord: {open: false}, version: 'x'});
    model.refresh();

    // Settings pages and the welcome window.
    const page = async (section, name) => {
        noti.openSettings(section);
        await sleep(1500);
        await still(name, noti.settingsWindow.webContents, 300);
    };
    connectAll(true);
    await page('integrations', 'settings-integrations');
    await page('appearance', 'settings-appearance');
    await page('weather', 'settings-weather');
    await page('agents', 'settings-agents');
    await page('setup', 'settings-setup');
    await page('alerts', 'settings-alerts');
    await page('system', 'settings-system');
    noti.settingsWindow.close();
    connectAll(false);
    await sleep(800);
    noti.openWelcome();
    await sleep(1500);
    await still('welcome', noti.welcomeWindow.webContents, 300);
    noti.welcomeWindow.close();
    await sleep(500);

    // The GIFs use a shorter widget: hiding rows is an ordinary setting.
    const allRows = model.view().rows.map(r => r.key);
    const keep = ['weather', 'teams', 'outlook', 'meeting', 'claude', 'prs'];
    settings.set('hiddenRows', allRows.filter(key => !keep.includes(key)));
    await sleep(800);

    // (a) A call rings on the Teams row with its flash, then is answered.
    await sequence('call', async () => {
        await sleep(700);
        call(CALLER);
        await sleep(3600);
        call(null);
        await sleep(1000);
    });

    // (b) Click a row to open its list, then close it.
    await sequence('list', async () => {
        await sleep(700);
        model.clickRow('claude');
        await sleep(2400);
        model.clickRow('claude');
        await sleep(1000);
    });

    // (c) Pointing at themes in Settings recolours the widget.
    // The widget is captured, with the settings window open behind it.
    noti.openSettings('appearance');
    await sleep(1500);
    const themes = ['dark', 'nord', 'dracula', 'solarized-light', 'gruvbox-dark', 'catppuccin-mocha', 'light', 'tokyo-night', 'rose-pine', 'dark'];
    await sequence('themes', async () => {
        await sleep(500);
        for (const id of themes)
            await noti.settingsAction('preview-theme', id).then(() => sleep(550));
        await noti.settingsAction('preview-theme', null);
        await sleep(300);
    });
    noti.settingsWindow.close();
    await sleep(500);

    // (d) The weather row rotates through its details.
    await sequence('weather', async () => {
        await sleep(9000);
    });

    // (e) Click through: the widget fades while the pointer is over it.
    settings.set('ghost', true);
    await sleep(500);
    await sequence('click-through', async () => {
        await sleep(800);
        model.hover = true;
        model.changed();
        await sleep(2200);
        model.hover = false;
        model.changed();
        await sleep(1200);
    });
    settings.set('ghost', false);

    // (f) The website's main recording: things arrive one after another on
    // a shorter widget, then it goes through the other layouts.
    const heroRows = ['weather', 'teams', 'outlook', 'meeting', 'claude', 'codex', 'prs', 'tasks'];
    settings.set('hiddenRows', allRows.filter(key => !heroRows.includes(key)));
    const counts = (teams, outlook) => {
        model.desktop.state = {...model.desktop.state, teams: {running: true, count: teams, call: null}, outlook: {running: true, count: outlook, call: null}};
        model.refresh();
    };
    const status = (key, value) => {
        model.sessions.set(key, {...model.sessions.get(key), status: value, seen: false, at: Date.now()});
        model.refresh();
    };
    const pr412 = model.prs.items[0];
    const checks = value => {
        pr412.status = value;
        model.prs = {...model.prs, attention: value === 'failed' ? 2 : 1, working: value === 'failed' ? 1 : 2};
        model.refresh();
    };
    counts(0, 2);
    status('claude|a', 'working');
    status('codex|d', 'working');
    checks('working');
    await sleep(1200);
    await sequence('hero', async () => {
        await sleep(1200);
        counts(1, 2);
        await sleep(1300);
        counts(1, 3);
        await sleep(1300);
        status('claude|a', 'blocked');
        await sleep(1600);
        call(CALLER);
        await sleep(3000);
        counts(3, 3);
        await sleep(1300);
        status('codex|d', 'done');
        await sleep(1300);
        checks('failed');
        await sleep(1800);
        for (const layout of ['strip', 'compact', 'dot']) {
            settings.set('layout', layout);
            await sleep(2200);
        }
        settings.set('layout', 'standard');
        await sleep(1800);
    });
    settings.set('layout', 'standard');
    settings.set('hiddenRows', []);
    console.log(`capture finished: ${dir}`);
}
