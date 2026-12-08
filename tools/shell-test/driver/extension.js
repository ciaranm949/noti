// Development only: loaded into a throwaway headless GNOME Shell by
// tools/shell-test/run.sh. It reaches into the widget's internals to set up
// sample states, which is acceptable here because it never ships.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const TARGET = 'noti@ciaranm949.github.io';
const OUT = GLib.getenv('NOTI_TEST_DIR');
const THEMES = [
    'dark', 'light', 'glass', 'midnight', 'nord', 'dracula', 'solarized-dark', 'solarized-light',
    'gruvbox-dark', 'gruvbox-light', 'catppuccin-mocha', 'catppuccin-latte', 'tokyo-night',
    'rose-pine', 'monokai', 'high-contrast',
];

const lines = [];
function report(line) {
    lines.push(line);
    GLib.file_set_contents(`${OUT}/report.txt`, `${lines.join('\n')}\n`);
}

function sleep(ms) {
    return new Promise(resolve => GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
        resolve();
        return GLib.SOURCE_REMOVE;
    }));
}

// Rows left out of most screenshots to keep them short; widget-all has every row.
const COMPACT_HIDDEN = ['jobs', 'jenkins', 'tasks', 'apps'];

export default class ShotsDriver extends Extension {
    enable() {
        this._run()
            .catch(e => report(`ERROR ${e}\n${e.stack}`))
            .finally(() => GLib.file_set_contents(`${OUT}/done`, ''));
    }

    disable() {}

    async _run() {
        await sleep(1500);
        Main.overview.hide();

        let ext = null;
        // "auto" picks the herdr desktop app, whose fake hc lists two agents.
        for (let i = 0; i < 80 && !(ext?._muxKey === 'herdr-core' && ext?._agents?.length === 2); i++) {
            ext = Main.extensionManager.lookup(TARGET)?.stateObj?._impl ?? null;
            await sleep(250);
        }
        report(`widget loaded: ${Boolean(ext)}, agents: ${ext?._agents?.length}`);
        if (!ext)
            return;

        const s = ext._settings;
        ext._pulseArmed = false;
        // This computer's own battery and disk must not change what the test sees.
        ext._pollSystem = () => {};
        ext._pollMedia = () => {};
        ext._pollMsTodo = () => {};
        ext._localData.system = null;
        s.set_string('theme', 'dark');
        s.set_string('layout', 'standard');
        s.set_boolean('ghost', false);
        s.set_strv('hidden-rows', []);
        s.set_int('x', 560);
        s.set_int('y', 160);
        const web = (outlookOpen = true) => {
            const sections = [{name: 'Activity', count: 1, dot: false}, {name: 'Chat', count: 2, dot: false}, {name: 'Calls', count: 0, dot: true}];
            ext._web = {
                teams: {open: true, count: 4, sections},
                outlook: {open: outlookOpen, count: outlookOpen ? 12 : 0, sections: []},
                gmail: {open: true, count: 7},
                slack: {open: true, count: 2},
                discord: {open: false, count: 0},
                whatsapp: {open: false, count: 0},
                telegram: {open: false, count: 0},
            };
            ext._webSeen = GLib.get_monotonic_time();
            ext._refresh();
        };
        web();
        this._sample(ext);
        // A new install opens the tour, which shows sample rows. Note that, then
        // close it so the tests that follow see the real rows; the welcome test
        // opens the tour again.
        this._firstRun = {opened: Boolean(ext._welcome), step: ext._welcomeStep, usedBefore: ext._usedBefore};
        ext._closeWelcome();
        s.set_strv('hidden-rows', COMPACT_HIDDEN);
        await sleep(600);
        report(`rows test: ${await this._rowsTest(ext)}`);
        report(`multiplexer test: ${await this._multiplexerTest(ext)}`);
        report(`update check test: ${await this._updateCheckTest(ext)}`);

        // Click the Agents row through the real input path.
        const seat = Clutter.get_default_backend().get_default_seat();
        const pointer = seat.create_virtual_device(Clutter.InputDeviceType.POINTER_DEVICE);
        const now = () => GLib.get_monotonic_time();
        const click = async actor => {
            const [x, y] = actor.get_transformed_position();
            const [w, h] = actor.get_transformed_size();
            pointer.notify_absolute_motion(now(), x + w / 2, y + h / 2);
            await sleep(150);
            pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.PRESSED);
            await sleep(80);
            pointer.notify_button(now(), Clutter.BUTTON_PRIMARY, Clutter.ButtonState.RELEASED);
            await sleep(400);
        };
        const shot = async (name, actor = ext._actor, pad = 20) => {
            await sleep(600);
            const [x, y] = actor.get_transformed_position();
            const [w, h] = actor.get_transformed_size();
            const file = Gio.File.new_for_path(`${OUT}/${name}.png`);
            const stream = file.replace(null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);
            const shooter = new Shell.Screenshot();
            await new Promise((resolve, reject) => {
                shooter.screenshot_area(Math.round(x - pad), Math.round(y - pad),
                    Math.round(w + 2 * pad), Math.round(h + 2 * pad), stream, (o, res) => {
                        try {
                            o.screenshot_area_finish(res);
                            resolve();
                        } catch (e) {
                            reject(e);
                        }
                    });
            });
            stream.close(null);
            report(`shot ${name}`);
        };
        report(`welcome test: ${await this._welcomeTest(ext, click, shot)}`);

        await click(ext._rows.agents.row);
        // The app's heading and the two agents of the one program in use,
        // the fake herdr desktop, without a group header.
        const opened = ext._openList === 'agents' && ext._dropdown.visible && ext._dropdown.get_n_children() === 3;
        await click(ext._rows.agents.row);
        const closed = !ext._openList && !ext._dropdown.visible;
        report(`click test: ${opened && closed ? 'PASS' : 'FAIL'} (opened=${opened}, closed again=${closed})`);

        // The Teams row lists its sections: a heading, a header, three with something new, then Open Teams.
        await click(ext._rows.teams.row);
        const teamsOpened = ext._openList === 'teams' && ext._dropdown.visible && ext._dropdown.get_n_children() === 6;
        const socketResult = await this._socketTest(ext, () => click(ext._dropdown.get_child_at_index(4)));
        await click(ext._rows.teams.row);
        const teamsClosed = !ext._openList && !ext._dropdown.visible;
        report(`teams test: ${teamsOpened && teamsClosed ? 'PASS' : 'FAIL'} (opened=${teamsOpened}, closed again=${teamsClosed})`);
        report(`media test: ${await this._mediaTest(ext, click)}`);
        report(`socket test: ${socketResult}`);
        report(`endpoints test: ${await this._endpointsTest(ext)}`);
        report(`terminal sessions test: ${await this._terminalSessionsTest(ext)}`);
        report(`shortcut test: ${await this._shortcutTest(ext, now)}`);
        pointer.notify_absolute_motion(now(), 40, 760);
        await sleep(300);

        const agents = open => {
            ext._openList = open ? 'agents' : null;
            ext._refresh();
        };

        report(`looks test: ${await this._looksTest(ext, web)}`);
        report(`qol test: ${await this._qolTest(ext)}`);
        report(`prefs test: ${await this._prefsTest(ext, shot, 'appearance')}`);
        report(`prefs integrations test: ${await this._prefsTest(ext, shot, 'integrations')}`);
        report(`prefs github test: ${await this._prefsTest(ext, shot, 'github')}`);
        report(`prefs alerts test: ${await this._prefsTest(ext, shot, 'alerts')}`);
        report(`prefs setup test: ${await this._prefsTest(ext, shot, 'setup')}`);
        report(`prefs whatsapp test: ${await this._prefsTest(ext, shot, 'whatsapp')}`);
        report(`prefs system test: ${await this._prefsTest(ext, shot, 'system')}`);
        report(`prefs rows test: ${await this._prefsTest(ext, shot, 'rows')}`);
        report(`row move test: ${await this._rowMoveTest(ext)}`);
        report(`prefs backup test: ${await this._prefsTest(ext, shot, 'backup')}`);

        agents(false);
        await shot('widget-standard');
        agents(true);
        await shot('widget-agents');
        ext._openList = 'teams';
        ext._refresh();
        await shot('widget-teams');
        for (const key of ['claude', 'prs', 'meeting']) {
            ext._openList = key;
            ext._refresh();
            await shot(`widget-${key}`);
        }
        s.set_strv('hidden-rows', []);
        ext._openList = null;
        ext._refresh();
        await shot('widget-all');
        s.set_strv('hidden-rows', COMPACT_HIDDEN);
        agents(false);
        web(false);
        await shot('widget-tab-closed');
        web(true);
        s.set_boolean('ghost', true);
        await shot('widget-click-through');
        s.set_boolean('ghost', false);
        s.set_string('layout', 'compact');
        await shot('widget-compact');
        agents(true);
        await shot('widget-compact-agents');
        agents(false);
        s.set_string('layout', 'strip');
        await shot('widget-strip');
        s.set_string('layout', 'standard');

        for (const theme of THEMES) {
            s.set_string('theme', theme);
            await shot(`theme-${theme}`);
        }
        s.set_string('theme', 'dark');

        // Incoming call, as the Chrome extension reports it.
        const ring = caller => {
            ext._web.teams.call = caller === null ? null : {caller};
            ext._webSeen = GLib.get_monotonic_time();
            ext._refresh();
        };
        const freezeRing = () => {
            ext._stopRinging();
            ext._ringPhase = true;
            ext._paint();
        };
        ring('Jordan Lee');
        freezeRing();
        await shot('widget-call');
        s.set_string('layout', 'compact');
        await sleep(100);
        freezeRing();
        await shot('widget-call-compact');
        s.set_string('layout', 'standard');
        ring(null);

        // A hidden widget appears for the call and hides again afterwards.
        s.set_boolean('hidden', true);
        await sleep(200);
        const hiddenBefore = !ext._actor.visible;
        ring('Jordan Lee');
        await sleep(200);
        const shownForCall = ext._actor.visible && ext._rows.teams.name.text === 'Jordan Lee';
        ring(null);
        await sleep(200);
        const hiddenAfter = !ext._actor.visible && ext._rows.teams.name.text === 'Teams';
        s.set_boolean('hidden', false);
        report(`call test: ${hiddenBefore && shownForCall && hiddenAfter ? 'PASS' : 'FAIL'} ` +
            `(hidden before=${hiddenBefore}, shown for call=${shownForCall}, hidden after=${hiddenAfter})`);
        await sleep(300);
        report(`chat test: ${await this._chatTest(ext)}`);
        report(`typing test: ${await this._typingTest(ext, pointer, now)}`);
        report(`typing app test: ${await this._typingAppTest(ext)}`);
        report(`cover test: ${await this._coverTest(ext)}`);

        // Show a pending update in the menu.
        ext._setUpdate('available', {latest: '9.9.9'});
        await shot('tray-icon', ext._indicator, 4);
        ext._indicator.menu.open(false);
        await shot('tray-menu', ext._indicator.menu.actor, 12);
        ext._shortcutMenu.setSubmenuShown(true);
        await shot('tray-shortcuts', ext._indicator.menu.actor, 12);
        ext._shortcutMenu.setSubmenuShown(false);
        // The menu keeps to what is used often; integrations are in Settings.
        const labels = ext._indicator.menu._getMenuItems().filter(i => i.visible && i.label).map(i => i.label.text);
        ext._indicator.menu.close(false);
        const essentials = ['Settings…', 'Layout', 'Show widget', 'Click through', 'Do not disturb', 'Snooze a row', 'Keyboard shortcuts']
            .every(l => labels.includes(l));
        const trimmed = !labels.some(l => /Integrations|Theme|Rows|herdr|Install Chrome/.test(l));
        report(`menu test: ${essentials && trimmed ? 'PASS' : 'FAIL'} (${labels.join(', ')})`);

        await this._seenTest(ext);
        await this._trayTest(ext, shot);

        await this._reloadTest();
    }

    async _mediaTest(ext, click) {
        const name = 'org.mpris.MediaPlayer2.NotiTest';
        const busName = Gio.bus_own_name_on_connection(Gio.DBus.session, name, Gio.BusNameOwnerFlags.NONE, null, null);
        const xml = `<node><interface name="org.mpris.MediaPlayer2.Player">
            <method name="PlayPause"/>
            <property name="Metadata" type="a{sv}" access="read"/>
            <property name="PlaybackStatus" type="s" access="read"/>
            <property name="Position" type="x" access="read"/>
            <property name="CanControl" type="b" access="read"/>
            <property name="CanPause" type="b" access="read"/>
        </interface></node>`;
        let presses = 0;
        const service = Gio.DBusExportedObject.wrapJSObject(xml, {
            PlayPause() { presses++; },
            Metadata: {'xesam:title': new GLib.Variant('s', 'Sample Track'), 'xesam:artist': new GLib.Variant('as', ['Sample Artist']),
                'mpris:length': new GLib.Variant('x', 60000000)},
            PlaybackStatus: 'Playing', Position: 10000000, CanControl: true, CanPause: true,
        });
        service.export(Gio.DBus.session, '/org/mpris/MediaPlayer2');
        try {
            await sleep(200);
            const readings = await ext._readMpris();
            const player = readings.find(reading => reading.id === name);
            if (!player)
                return `FAIL (readings=${JSON.stringify(readings)})`;
            ext._config.media.enabled = true;
            ext._nativeMedia = new Map([[name, {...player, sampledAt: Date.now(), activeAt: Date.now()}]]);
            ext._refresh();
            const row = ext._rows.media.row;
            // A newly visible row is picked only after Clutter allocates it.
            await sleep(250);
            const shown = row.visible;
            const bounds = [row.get_transformed_position(), row.get_transformed_size()];
            await click(row);
            const card = ext._dropdown.get_child_at_index(1);
            const controls = card?.get_child_at_index(3);
            const progress = card?.get_child_at_index(2);
            const initial = progress?.text;
            if (controls)
                await click(controls.get_child_at_index(1));
            await sleep(1500);
            const later = progress?.text;
            const ok = shown && ext._openList === 'media' && presses === 1 && initial && later !== initial &&
                player.title === 'Sample Track' && player.artist === 'Sample Artist';
            return `${ok ? 'PASS' : 'FAIL'} (row=${shown} bounds=${JSON.stringify(bounds)} open=${ext._openList} presses=${presses} time=${initial}/${later} player=${JSON.stringify(player)})`;
        } finally {
            ext._openList = null;
            ext._config.media.enabled = false;
            ext._nativeMedia.clear();
            ext._refresh();
            service.unexport();
            Gio.bus_unown_name(busName);
        }
    }

    // The System tray layout: hidden until the top bar icon is clicked,
    // then under it; a call opens it by itself.
    async _trayTest(ext, shot) {
        const s = ext._settings;
        s.set_string('layout', 'tray');
        await sleep(300);
        const hiddenBefore = !ext._actor.visible;
        ext._toggleTrayOpen();
        await sleep(400);
        const [x, y] = ext._actor.get_transformed_position();
        const [, iy] = ext._indicator.get_transformed_position();
        const opened = ext._actor.visible && ext._full.visible && y > iy && x >= 0;
        await shot('widget-tray', ext._actor, 4);
        ext._toggleTrayOpen();
        await sleep(300);
        const closed = !ext._actor.visible;
        ext._web.teams.call = {caller: 'Ann Smith'};
        ext._webSeen = GLib.get_monotonic_time();
        ext._refresh();
        await sleep(300);
        const ringing = Boolean(ext._ringing);
        const forCall = ringing && ext._actor.visible && ext._rows.teams.name.text === 'Ann Smith';
        ext._web.teams.call = null;
        ext._refresh();
        await sleep(300);
        const afterCall = !ext._actor.visible;
        s.set_string('layout', 'standard');
        await sleep(300);
        const back = ext._actor.visible;
        const ok = hiddenBefore && opened && closed && forCall && afterCall && back;
        report(`tray layout test: ${ok ? 'PASS' : 'FAIL'} (hidden=${hiddenBefore}, opened=${opened} at ${Math.round(x)},${Math.round(y)} below ${Math.round(iy)}, closed=${closed}, call seen=${ringing}, shown for call=${forCall}, after call=${afterCall}, back=${back})`);
    }

    // A row with a list counts only what is new: opening the list takes the
    // count away but keeps the row and its items, and a new item counts.
    async _seenTest(ext) {
        const pr = (id, status) => ({id, title: id, repo: 'a/b', number: 1, url: `https://github.com/a/b/pull/${id}`, status, note: status});
        const set = items => {
            ext._prs = {items, login: 'me', working: 0, attention: items.filter(i => i.status === 'failed' || i.status === 'waiting').length};
            ext._refresh();
        };
        set([pr('1', 'failed'), pr('2', 'done')]);
        const before = ext._counts.prs;
        ext._openList = 'prs';
        ext._refresh();
        await sleep(100);
        ext._openList = null;
        ext._refresh();
        const after = ext._counts.prs;
        const kept = ext._rows.prs.row.visible && ext._listFor('prs')[0].items.length === 2;
        set([pr('1', 'failed'), pr('2', 'done'), pr('3', 'waiting')]);
        const fresh = ext._counts.prs;
        // Passing and then failing again is new.
        set([pr('1', 'done'), pr('2', 'done')]);
        set([pr('1', 'failed'), pr('2', 'done')]);
        const again = ext._counts.prs;
        // The settings window asks the shell through a setting, which is cleared.
        ext._settings.set_string('shell-request', `nothing ${Date.now()}`);
        await sleep(100);
        const cleared = ext._settings.get_string('shell-request') === '';
        ext._prs = null;
        ext._seenItems = {};
        ext._refresh();
        // The System row forgets a problem that cleared, so one that comes back counts again.
        const battery = {attention: 1, working: 0, overdue: 1, items: [{id: 'battery', title: 'Battery low', note: '10%', status: 'failed'}]};
        ext._localData.system = battery;
        ext._refresh();
        const systemNew = ext._counts.system;
        ext._openList = 'system';
        ext._refresh();
        ext._openList = null;
        ext._refresh();
        const systemSeen = ext._counts.system;
        ext._localData.system = null;
        ext._refresh();
        ext._localData.system = battery;
        ext._refresh();
        const systemBack = ext._counts.system;
        ext._localData.system = null;
        ext._seenItems = {};
        ext._refresh();
        // Badge exclusions match names and ids whatever their case.
        const savedBadges = ext._badges;
        const savedIgnore = ext._config.appBadges.ignore;
        ext._badges = new Map([['noti-sample-chat.desktop', {count: 3, visible: true}], ['noti-sample-mail.desktop', {count: 1, visible: true}]]);
        ext._config.appBadges.ignore = ['NOTI-Sample-Chat'];
        const shownApps = ext._badgeApps().map(a => a.id);
        ext._config.appBadges.ignore = savedIgnore;
        ext._badges = savedBadges;
        const ignoredAlike = shownApps.length === 1 && shownApps[0] === 'noti-sample-mail.desktop';
        // The corner and a drag stay below the top bar, in the work area.
        const area = ext._area(ext._monitor());
        const keys = ['x', 'y', 'corner', 'margin'];
        const saved = keys.map(k => ext._settings.get_int(k));
        [-1, -1, 0, 0].forEach((v, i) => ext._settings.set_int(keys[i], v));
        const cornerY = ext._shownPosition()[1];
        saved.forEach((v, i) => ext._settings.set_int(keys[i], v));
        const dragged = ext._clamped(0, 0)[1];
        const belowBar = cornerY >= area.y && dragged >= area.y;
        const ok = before === 1 && after === 0 && kept && fresh === 1 && again === 1 && cleared &&
            systemNew === 1 && systemSeen === 0 && systemBack === 1 && ignoredAlike && belowBar;
        report(`seen test: ${ok ? 'PASS' : 'FAIL'} (before=${before}, after=${after}, kept=${kept}, new=${fresh}, failed again=${again}, request cleared=${cleared}, system ${systemNew}/${systemSeen}/${systemBack}, badge ignore=${ignoredAlike}, corner y=${cornerY} drag y=${dragged} work area y=${area.y})`);
    }

    // Only the chosen program is used. "auto" picks the fake herdr desktop (hc):
    // its agents show, and clicking one asks the fake herdr-app to show it and
    // marks it seen. herdr's TUI (the fake herdr) has agents too, but runs no
    // command until it is chosen. "none" empties the Agents row.
    // An update is installed only when the release's SHA256SUMS lists the
    // download with a matching checksum. Without the file it is refused.
    async _updateCheckTest(ext) {
        const folder = GLib.dir_make_tmp('noti-test-XXXXXX');
        const name = 'noti.shell-extension.zip';
        const zip = GLib.build_filenamev([folder, name]);
        GLib.file_set_contents(zip, 'zip');
        const digest = GLib.compute_checksum_for_string(GLib.ChecksumType.SHA256, 'zip', -1);
        let sums = '';
        const fetchAsset = ext._fetchAsset;
        ext._fetchAsset = (_release, asset, dir) => {
            const file = GLib.build_filenamev([dir, asset]);
            GLib.file_set_contents(file, sums);
            return Promise.resolve(file);
        };
        const outcome = async (assets, text) => {
            sums = text;
            try {
                await ext._verifyAsset({tag: 'v9.9.9', assets: assets.map(n => ({name: n}))}, name, zip, folder);
                return 'installed';
            } catch (e) {
                return /SHA256SUMS/.test(e.message) ? 'refused' : `error ${e.message}`;
            }
        };
        let results;
        try {
            results = {
                noSums: await outcome([name], ''),
                match: await outcome([name, 'SHA256SUMS'], `${digest}  ${name}\n`),
                mismatch: await outcome([name, 'SHA256SUMS'], `${'0'.repeat(64)}  ${name}\n`),
                unlisted: await outcome([name, 'SHA256SUMS'], `${digest}  other.zip\n`),
            };
        } finally {
            ext._fetchAsset = fetchAsset;
            GLib.unlink(zip);
            GLib.rmdir(folder);
        }
        const ok = results.noSums === 'refused' && results.match === 'installed' && results.mismatch === 'refused' && results.unlisted === 'refused';
        return `${ok ? 'PASS' : 'FAIL'} (${JSON.stringify(results)})`;
    }

    async _multiplexerTest(ext) {
        const mux = ext._muxes.find(m => m.spec.key === 'herdr-core');
        const waitFor = async done => {
            for (let i = 0; i < 40 && !done(); i++)
                await sleep(250);
        };
        const setting = ext._settings;
        await waitFor(() => mux.running && mux.agents.length === 2);
        const chosenAuto = ext._muxKey === 'herdr-core' && setting.get_string('multiplexer') === 'auto';
        const statuses = mux.agents.map(a => `${a.pane}=${a.status}`).join(',');
        const inRow = ext._agents.some(a => a.source === 'herdr-core');
        const onlyOne = ext._agents.every(a => a.source === 'herdr-core') && ext._localAgents.length === 0 && ext._remotes.size === 0;
        const group = (ext._listFor('agents') ?? []).find(g => g.items.some(i => i.text === 'App'));
        const item = group?.items.find(i => i.text === 'App');
        item?.action();
        await sleep(800);
        let log = '';
        try {
            log = new TextDecoder().decode(GLib.file_get_contents(GLib.build_filenamev([GLib.get_home_dir(), 'herdr-app.log']))[1]);
        } catch (_e) {
            // Not asked.
        }
        const focused = log.includes('do agent.focus --terminal t1');
        await ext._pollMux(mux);
        const seen = mux.agents.find(a => a.pane === 't1')?.status === 'idle';
        const watching = Boolean(mux.watcher);

        // Choosing herdr's TUI stops the desktop app and starts the TUI.
        setting.set_string('multiplexer', 'herdr-tui');
        await waitFor(() => ext._localAgents.length === 4 && ext._remotes.get('laptop')?.agents?.length === 2);
        const tui = ext._muxKey === 'herdr-tui' && ext._agents.length === 6 && ext._agents.every(a => a.source !== 'herdr-core') &&
            mux.agents.length === 0 && !mux.watcher;

        // None leaves the Agents row empty and every program stopped.
        setting.set_string('multiplexer', 'none');
        await sleep(500);
        const none = ext._muxKey === null && ext._agents.length === 0 && ext._localAgents.length === 0 && ext._remotes.size === 0 &&
            ext._muxes.every(m => m.agents.length === 0 && !m.running && !m.watcher) && ext._listFor('agents') === null &&
            ext._rowState('agents').available === false;

        // Back to auto: the desktop app again, as the later tests expect.
        setting.set_string('multiplexer', 'auto');
        await waitFor(() => mux.running && mux.agents.length === 2 && mux.watcher);
        const back = ext._muxKey === 'herdr-core' && mux.agents.length === 2 && ext._localAgents.length === 0;

        const ok = chosenAuto && statuses === 't1=done,t2=working' && inRow && onlyOne && Boolean(group) && focused && seen && watching && tui && none && back;
        return `${ok ? 'PASS' : 'FAIL'} (auto picks herdr desktop=${chosenAuto}, agents=${statuses || 'none'}, in row=${inRow}, only it=${onlyOne}, group=${Boolean(group)}, ` +
            `focused=${focused}, seen=${seen}, watching=${watching}, herdr TUI only=${tui}, none empties=${none}, auto again=${back})`;
    }

    // The welcome panel opens by itself on the first run. Its tour shows
    // sample rows, ticks a step off once the user does it, and puts the real
    // rows back when it ends.
    async _welcomeTest(ext, click, shot) {
        if (!this._firstRun.opened)
            return 'FAIL (no welcome panel on the first run)';
        if (this._firstRun.step !== 0)
            return `FAIL (the first run did not start the tour: step ${this._firstRun.step})`;
        if (this._firstRun.usedBefore)
            return 'FAIL (a clean home counted as used before)';
        ext._openWelcome('tour');
        for (let i = 0; i < 40 && !ext._welcome; i++)
            await sleep(250);
        if (!ext._welcome)
            return 'FAIL (the tour did not open)';
        const find = (actor, text) => {
            for (const child of actor.get_children()) {
                if ((child instanceof St.Button && child.label === text) || (child instanceof St.Label && child.text === text))
                    return child;
                const found = find(child, text);
                if (found)
                    return found;
            }
            return null;
        };
        const visibleRows = () => Object.keys(ext._state).filter(k => ext._state[k].visible).join(' ');
        await sleep(800);
        // Setup is offered, not done: Claude Code's settings stay untouched.
        const claudeSettings = GLib.build_filenamev([GLib.get_home_dir(), '.claude', 'settings.json']);
        if (GLib.file_test(claudeSettings, GLib.FileTest.EXISTS))
            return 'FAIL (the first run changed the Claude Code settings)';
        await sleep(300);
        const tourRows = visibleRows();
        await sleep(300);
        // The panel sits wholly on the screen, beside the widget rather than over it.
        const box = actor => {
            const [x, y] = actor.get_transformed_position();
            const [w, h] = actor.get_transformed_size();
            return {x: Math.round(x), y: Math.round(y), w: Math.round(w), h: Math.round(h)};
        };
        const panel = box(ext._welcome);
        const widget = box(ext._actor);
        const screen = global.stage;
        const onScreen = panel.x >= 0 && panel.y >= 0 && panel.x + panel.w <= screen.width && panel.y + panel.h <= screen.height;
        const apart = panel.x >= widget.x + widget.w || panel.x + panel.w <= widget.x;
        // Every line fits inside the panel, down to its buttons.
        const next = box(find(ext._welcome, 'Next'));
        const fits = next.y + next.h <= panel.y + panel.h;
        const [, preferred] = ext._welcome.get_preferred_height(panel.w);
        const placed = `panel ${panel.x},${panel.y} ${panel.w}x${panel.h} (preferred height ${Math.round(preferred)}), ` +
            `Next button bottom ${next.y + next.h}, widget ${widget.x},${widget.y} ${widget.w}x${widget.h}`;
        await shot('welcome-tour', ext._welcome, 4);
        await shot('widget-tour');
        await click(find(ext._welcome, 'Next'));
        await click(ext._rows.teams.row);
        await sleep(600);
        // The list's heading and three sample lines.
        const listed = ext._openList === 'teams' && ext._dropdown.get_n_children() === 4;
        const ticked = Boolean(find(ext._welcome, '✓ Done'));
        await shot('welcome-try', ext._welcome, 4);
        await click(ext._rows.teams.row);
        await click(find(ext._welcome, 'End tour'));
        await sleep(300);
        const back = visibleRows();
        const ok = tourRows === 'teams meeting claude jobs prs' && onScreen && apart && fits && listed && ticked && back !== tourRows && !ext._tour && !ext._welcome;
        return `${ok ? 'PASS' : 'FAIL'} (tour rows=${tourRows}, ${placed}, listed=${listed}, ticked=${ticked}, restored=${back !== tourRows})`;
    }

    // Layouts, do not disturb, snooze, alert rules, row order and the quick
    // list, checked on the running widget.
    async _qolTest(ext) {
        const s = ext._settings;
        s.set_strv('hidden-rows', []);
        s.set_strv('hide-empty-rows', []);
        await sleep(150);
        const layouts = {};
        for (const layout of ['standard', 'compact', 'strip']) {
            s.set_string('layout', layout);
            await sleep(120);
            layouts[layout] = [ext._full.visible, ext._mini.visible].join('');
        }
        const layoutsOk = layouts.standard === 'truefalse' && layouts.compact === 'falsetrue' && layouts.strip === 'falsetrue';
        // A saved Dot layout, which was removed, becomes Standard.
        s.set_string('layout', 'dot');
        ext._migrateLayout();
        const migrated = s.get_string('layout') === 'standard';
        s.set_string('layout', 'standard');
        await sleep(120);

        // Do not disturb holds back the alert, a rule of off does too.
        ext._alerting = false;
        s.set_boolean('dnd', true);
        ext._pulse('jobs', true);
        const held = ext._alerting === false;
        s.set_boolean('dnd', false);
        s.set_string('alert-rules', JSON.stringify({jobs: 'off'}));
        ext._pulse('jobs', true);
        const ruled = ext._alerting === false;
        s.set_string('alert-rules', JSON.stringify({jobs: 'urgent'}));
        ext._pulse('jobs', false);
        const urgentOnly = ext._alerting === false;
        ext._pulse('jobs', true);
        const urgentOk = ext._alerting === true;
        s.set_string('alert-rules', '{}');
        ext._alerting = false;

        // Snooze.
        ext._snooze('jobs', 'hour');
        await sleep(150);
        const snoozed = !ext._rows.jobs.row.visible;
        ext._unsnooze('jobs');
        await sleep(150);
        const back = ext._rows.jobs.row.visible;

        // Order.
        s.set_strv('row-order', ['jobs', 'claude']);
        await sleep(150);
        const kids = ext._full.get_children();
        const order = kids.indexOf(ext._rows.jobs.row) < kids.indexOf(ext._rows.claude.row) && kids.indexOf(ext._rows.claude.row) < kids.indexOf(ext._rows.teams.row);
        s.set_strv('row-order', []);

        // The System row shows when something needs a look, and not otherwise.
        ext._localData.system = {items: [{id: 'battery', title: 'Battery low', note: '12%', status: 'waiting', url: ''}], attention: 1, working: 0};
        ext._refresh();
        const systemShown = ext._rows.system.row.visible && ext._listFor('system')[0].items.length === 1;
        ext._localData.system = null;
        ext._refresh();
        const systemHidden = !ext._rows.system.row.visible;
        ext._localData.mstodo = {items: [{id: 't', title: 'Pay rent', list: 'Home', due: Date.now() - 1000, status: 'failed', url: 'https://to-do.live.com/tasks/'}], attention: 1, overdue: 1, working: 0};
        ext._refresh();
        const todoShown = ext._rows.mstodo.row.visible && ext._listFor('mstodo')[0].items[0].note === 'overdue';
        ext._localData.mstodo = null;
        ext._refresh();
        const systemOk = systemShown && systemHidden && todoShown && !ext._rows.mstodo.row.visible;
        // The row appearing is a new item, so it pulsed; start the auto hide check calm.
        ext._pulseArmed = false;
        await sleep(2000);

        // Quick list.
        ext._openList = 'quick';
        ext._refresh();
        const quick = ext._dropdown.visible && ext._listFor('quick')[0].items.length > 0;
        ext._openList = null;
        ext._refresh();

        // Auto hide slides away and back, and a new item glows at the edge.
        // An open list must not keep the widget on screen.
        ext._openList = 'claude';
        ext._refresh();
        s.set_boolean('auto-hide', true);
        await sleep(2600);
        const away = ext._isAway() && Boolean(ext._openList);
        ext._openList = null;
        const [x] = ext._actor.get_position();
        const monitor = ext._monitor();
        const [clipX, , clipWidth] = ext._actor.get_clip();
        const edge = clipWidth === 4 && x + clipX + clipWidth === monitor.x + monitor.width;
        const before = ext._glowCount ?? 0;
        ext._flashEdge(true);
        // With animations off, as in this headless shell, the glow runs and ends at once.
        const glow = (ext._glowCount ?? 0) === before + 1;
        const glowInfo = `ptr=${global.get_pointer()} pos=${ext._actor.get_transformed_position()} size=${ext._actor.get_transformed_size()} timer=${ext._autoTimer} goal=${ext._slideGoal} vis=${ext._actor.visible} open=${ext._openList} ring=${Boolean(ext._ringing)} alert=${ext._alerting} drag=${ext._dragging} count=${ext._glowCount} visible=${ext._glow?.visible} dnd=${ext._dndNow()} away=${ext._isAway()}`;
        s.set_boolean('auto-hide', false);
        await sleep(600);
        const [x2] = ext._actor.get_position();
        const returned = x2 + ext._actor.width <= monitor.x + monitor.width;
        const ok = layoutsOk && migrated && held && ruled && urgentOnly && urgentOk && snoozed && back && order && systemOk && quick && away && edge && glow && returned;
        return `${ok ? 'PASS' : 'FAIL'} (layouts=${JSON.stringify(layouts)} migrated=${migrated} dnd=${held} rule=${ruled}/${urgentOnly}/${urgentOk} snooze=${snoozed}/${back} order=${order} system=${systemOk} quick=${quick} away=${away} edge=${edge} glow=${glow} [${glowInfo}] returned=${returned})`;
    }

    // Appearance settings: a locked widget looks as usual, opacity and border
    // colours apply, rows hide when empty, a bad monitor falls back to the
    // primary one, and an open list is named and underlined.
    async _looksTest(ext, web) {
        const s = ext._settings;
        s.set_boolean('ghost', true);
        await sleep(300);
        const solid = ext._actor.opacity === 255;
        s.set_string('locked-border-color', '#ff00ff');
        await sleep(100);
        const border = ext._actor.style.includes('#ff00ff');
        // Click through always watches the pointer, to fade away under it.
        const fades = Boolean(ext._hoverTimer);
        s.set_boolean('ghost', false);
        // Auto hide and click through exclude each other, whichever is turned on last.
        s.set_boolean('auto-hide', true);
        s.set_boolean('ghost', true);
        const ghostWins = s.get_boolean('ghost') && !s.get_boolean('auto-hide');
        s.set_boolean('auto-hide', true);
        const autoHideWins = s.get_boolean('auto-hide') && !s.get_boolean('ghost');
        s.set_boolean('auto-hide', false);
        // A previewed theme is used while it is set, and the saved one comes back when it is cleared.
        s.set_string('theme-preview', 'light');
        const previewed = ext._themeId() === 'light';
        s.set_string('theme-preview', '');
        const unpreviewed = ext._themeId() === s.get_string('theme');
        s.set_string('locked-border-color', '');
        s.set_double('opacity', 0.5);
        await sleep(100);
        const translucent = ext._actor.style.includes('0.5)');
        s.set_double('opacity', -1);

        ext._web.outlook = {open: true, count: 0, sections: []};
        s.set_strv('hide-empty-rows', ['outlook']);
        ext._refresh();
        const hidden = !ext._rows.outlook.row.visible;
        s.set_strv('hide-empty-rows', []);
        web();
        const shown = ext._rows.outlook.row.visible;

        s.set_int('monitor', 7);
        await sleep(100);
        const [x, y] = ext._actor.get_position();
        const onScreen = x >= 0 && y >= 0;
        s.set_int('monitor', -1);

        ext._openList = 'prs';
        ext._refresh();
        const heading = ext._dropdown.get_child_at_index(0).text === 'GitHub';
        const underlined = ext._rows.prs.name.style.includes('underline');
        ext._openList = null;
        ext._refresh();
        const ok = ghostWins && autoHideWins && previewed && unpreviewed && solid && border && fades && translucent && hidden && shown && onScreen && heading && underlined;
        return `${ok ? 'PASS' : 'FAIL'} (click through turns auto hide off=${ghostWins}, auto hide turns click through off=${autoHideWins}, preview=${previewed}/${unpreviewed}, solid=${solid}, locked border=${border}, fades under the pointer=${fades}, opacity=${translucent}, hide empty=${hidden}/${shown}, bad monitor=${onScreen}, heading=${heading}, underline=${underlined})`;
    }

    // A WhatsApp Web call rings the WhatsApp row, with the caller's name, only
    // while WhatsApp is not hidden, and stops when the call goes.
    async _chatTest(ext) {
        const s = ext._settings;
        const hiddenBefore = s.get_strv('hidden-rows');
        const ring = caller => {
            ext._web.whatsapp = {open: true, count: 0, call: caller === null ? null : {caller}};
            ext._webSeen = GLib.get_monotonic_time();
            ext._refresh();
        };
        s.set_strv('hidden-rows', ['whatsapp']);
        ring('Sam Rivera');
        await sleep(200);
        const ignoredWhenHidden = !ext._ringing && !ext._rows.whatsapp.row.visible;
        s.set_strv('hidden-rows', []);
        ring('Sam Rivera');
        await sleep(200);
        const rings = ext._ringing?.key === 'whatsapp' && ext._rows.whatsapp.row.visible &&
            ext._rows.whatsapp.name.text === 'Sam Rivera' && ext._rows.whatsapp.count.text === 'CALL' &&
            ext._rows.teams.name.text === 'Teams';
        ring(null);
        await sleep(200);
        const stops = !ext._ringing && ext._rows.whatsapp.name.text === 'WhatsApp';
        ext._web.whatsapp = {open: false, count: 0, call: null};
        s.set_strv('hidden-rows', hiddenBefore);
        ext._stopRinging();
        ext._refresh();
        return `${ignoredWhenHidden && rings && stops ? 'PASS' : 'FAIL'} (ignored when hidden=${ignoredWhenHidden}, rings=${rings}, stops=${stops})`;
    }

    // The settings window opens as its own window.
    // Regression: moving a row in GNOME Settings scrolled the page back to the
    // top. Settings runs the check itself (see _checkRowMove in prefs.js).
    async _rowMoveTest(ext) {
        const dir = `${GLib.get_user_cache_dir()}/noti`;
        GLib.mkdir_with_parents(dir, 0o700);
        GLib.file_set_contents(`${dir}/prefs-page`, 'rows');
        GLib.file_set_contents(`${dir}/prefs-row-check`, '');
        Gio.Subprocess.new(['gnome-extensions', 'prefs', TARGET], Gio.SubprocessFlags.NONE);
        let result = null;
        for (let i = 0; i < 40 && result === null; i++) {
            await sleep(500);
            try {
                result = new TextDecoder().decode(GLib.file_get_contents(`${dir}/prefs-row-check-result`)[1]);
            } catch (_e) {
                // Not written yet.
            }
        }
        for (const actor of global.get_window_actors()) {
            if (actor.meta_window.get_title() === 'Noti')
                actor.meta_window.delete(global.get_current_time());
        }
        await sleep(1000);
        return result ?? 'FAIL (Settings wrote no result)';
    }

    async _prefsTest(ext, shot, page) {
        // The tray menu passes the page to open in a file.
        const file = `${GLib.get_user_cache_dir()}/noti/prefs-page`;
        GLib.mkdir_with_parents(GLib.path_get_dirname(file), 0o700);
        GLib.file_set_contents(file, page);
        Gio.Subprocess.new(['gnome-extensions', 'prefs', TARGET], Gio.SubprocessFlags.NONE);
        let win = null;
        for (let i = 0; i < 40 && !win; i++) {
            await sleep(500);
            win = global.get_window_actors().map(a => a.meta_window).find(w => /Extensions|noti/i.test(w.get_wm_class() ?? '') || w.get_title() === 'Noti') ?? null;
        }
        if (!win)
            return `FAIL (no window; windows: ${global.get_window_actors().map(a => `${a.meta_window.get_wm_class()}/${a.meta_window.get_title()}`).join(', ')})`;
        win.move_frame(true, 40, 40);
        await sleep(1500);
        const actor = win.get_compositor_private();
        // The widget would sit on top of the settings window in the picture.
        ext._actor.opacity = 0;
        await shot(`prefs-${page}`, actor, 0);
        ext._actor.opacity = 255;
        const title = win.get_title();
        win.delete(global.get_current_time());
        await sleep(1000);
        return `PASS (window "${title}")`;
    }

    // Sample data for every integration row. The pollers are stubbed so the
    // sample is not replaced while the test runs.
    _sample(ext) {
        for (const name of ['_pollGitHub', '_pollJenkins', '_pollTickTick', '_pollCalendars'])
            ext[name] = () => {};
        const now = Date.now();
        ext._endOfToday = () => now + 24 * 3600 * 1000;
        const session = (app, id, title, status, seen = true) =>
            [`${app}|${id}`, {app, id, cwd: `/home/user/src/${title}`, title, status, seen, at: now}];
        ext._hooks = {claude: true, codex: true};
        ext._sessions = new Map([
            session('claude', 'a', 'api', 'blocked'),
            session('claude', 'b', 'web', 'working'),
            session('claude', 'c', 'docs', 'done', false),
            session('codex', 'd', 'infra', 'working'),
        ]);
        const job = (id, title, status, detail = '') => [id, {id, title, status, detail, url: '', expires: 0, seen: status === 'working', at: now}];
        ext._jobs = new Map([job('nightly', 'Nightly build', 'working'), job('deploy', 'Deploy staging', 'failed', 'exit code 1')]);
        const pr = (number, title, repo, status, note) => ({id: `${number}`, title, repo, number, url: 'https://example.com', status, note});
        ext._prs = {working: 1, attention: 2, items: [
            pr(412, 'Fix login redirect', 'acme/web', 'failed', 'failing'),
            pr(88, 'Add audit log', 'acme/api', 'waiting', 'review'),
            pr(415, 'Bump dependencies', 'acme/web', 'working', 'running'),
            pr(23, 'Dark mode', 'acme/app', 'done', 'approved'),
        ]};
        ext._jenkins = {working: 1, attention: 1, items: [
            {id: 'j1', title: 'firmware-release', url: '', status: 'failed', note: 'failed'},
            {id: 'j2', title: 'nightly-tests', url: '', status: 'working', note: 'building'},
            {id: 'j3', title: 'docs-site', url: '', status: 'done', note: 'passing'},
        ]};
        ext._tasks = {attention: 2, overdue: 1, items: [
            {id: 't1', title: 'Send invoice', url: '', status: 'failed', due: now - 86400000},
            {id: 't2', title: 'Review quote', url: '', status: 'waiting', due: now + 3600000},
        ]};
        ext._badges = new Map([['noti-sample-chat.desktop', {count: 3, visible: true}], ['noti-sample-mail.desktop', {count: 1, visible: true}]]);
        // Meetings are listed for today only, so late in the day they have already started.
        const endOfDay = new Date(now);
        endOfDay.setHours(23, 59, 59, 0);
        const late = endOfDay.getTime() - now < 4 * 3600000;
        const meeting = (title, inMinutes, length, startedMinutesAgo) => ({
            title, start: now + (late ? -startedMinutesAgo : inMinutes) * 60000, end: now + ((late ? -startedMinutesAgo : inMinutes) + length) * 60000, allDay: false, cancelled: false,
            location: '', url: '', description: 'Join: https://teams.microsoft.com/l/meetup-join/sample',
        });
        ext._icsEvents = new Map([['sample', [meeting('Design review', 12, 30, 10), meeting('Sprint planning', 180, 60, 5)]]]);
        ext._providerData = {
            sentry: {attention: 2, working: 0, items: [
                {id: 's1', title: 'TypeError in checkout', note: '42× · web', status: 'failed', url: ''},
                {id: 's2', title: 'Slow query warning', note: '5× · api', status: 'waiting', url: ''},
            ]},
            gitlab: {attention: 1, working: 0, items: [{id: 'g1', title: 'api!14 Add retry', note: 'review requested', status: 'waiting', url: ''}]},
        };
        ext._refresh();
    }

    // Every row shows with the sample, and clicking a finished Claude
    // session in its list clears its done badge.
    async _rowsTest(ext) {
        ext._settings.set_strv('hidden-rows', []);
        await sleep(200);
        const shown = Object.keys(ext._rows).filter(key => ext._rows[key].row.visible);
        // Services nobody set up, and tabs that are closed, stay out of the way.
        const expected = ['teams', 'outlook', 'meeting', 'agents', 'claude', 'codex', 'jobs', 'prs', 'jenkins', 'tasks', 'apps',
            'gmail', 'slack', 'sentry', 'gitlab'];
        const all = shown.length === expected.length && expected.every(key => shown.includes(key));
        const before = ext._counts.claude;
        ext._openList = 'claude';
        ext._refresh();
        const done = ext._listFor('claude')[0].items.find(i => i.status === 'done');
        done.action();
        await sleep(200);
        const after = ext._counts.claude;
        const meetingName = ext._rows.meeting.name.text;
        ext._openList = null;
        ext._settings.set_strv('hidden-rows', COMPACT_HIDDEN);
        // Put the finished session back for the screenshots.
        this._sample(ext);
        await sleep(200);
        const ok = all && before === 2 && after === 1 && meetingName === 'Design review';
        return `${ok ? 'PASS' : 'FAIL'} (all rows shown=${all} [${shown.join(' ')}], claude count ${before} -> ${after}, meeting row=${meetingName})`;
    }

    // Presses the list shortcuts on a virtual keyboard, then records a new
    // Teams shortcut through the tray menu and checks it works.
    async _shortcutTest(ext, now) {
        const seat = Clutter.get_default_backend().get_default_seat();
        const keyboard = seat.create_virtual_device(Clutter.InputDeviceType.KEYBOARD_DEVICE);
        const press = async (mods, key) => {
            for (const m of mods)
                keyboard.notify_keyval(now(), m, Clutter.KeyState.PRESSED);
            keyboard.notify_keyval(now(), key, Clutter.KeyState.PRESSED);
            keyboard.notify_keyval(now(), key, Clutter.KeyState.RELEASED);
            for (const m of [...mods].reverse())
                keyboard.notify_keyval(now(), m, Clutter.KeyState.RELEASED);
            await sleep(400);
        };
        const superShift = [Clutter.KEY_Super_L, Clutter.KEY_Shift_L];
        await press(superShift, Clutter.KEY_t);
        const teamsOpened = ext._openList === 'teams';
        await press(superShift, Clutter.KEY_a);
        const agentsOpened = ext._openList === 'agents';
        await press(superShift, Clutter.KEY_a);
        const closed = ext._openList === null;

        ext._indicator.menu.open(false);
        await sleep(300);
        ext._recordShortcut('toggle-teams');
        await press([Clutter.KEY_Control_L, Clutter.KEY_Alt_L], Clutter.KEY_y);
        const recorded = ext._settings.get_strv('toggle-teams')[0];
        const label = ext._shortcutItems.find(i => i.name === 'toggle-teams').keysLabel.text;
        ext._indicator.menu.close(false);
        await sleep(300);
        await press([Clutter.KEY_Control_L, Clutter.KEY_Alt_L], Clutter.KEY_y);
        const newWorks = ext._openList === 'teams';
        ext._openList = null;
        ext._settings.reset('toggle-teams');
        ext._refresh();
        await sleep(200);

        // Any row can have a shortcut: one for GitHub, grabbed outside the
        // settings keys, opens its list. The same keys given to the quick
        // list move there, so one key does one thing.
        ext._indicator.menu.open(false);
        await sleep(300);
        ext._recordShortcut('row-prs');
        await press([Clutter.KEY_Control_L, Clutter.KEY_Alt_L], Clutter.KEY_u);
        ext._indicator.menu.close(false);
        await sleep(300);
        const rowRecorded = ext._moreShortcuts()['row-prs'];
        await press([Clutter.KEY_Control_L, Clutter.KEY_Alt_L], Clutter.KEY_u);
        const rowWorks = ext._openList === 'prs';
        ext._openList = null;
        ext._refresh();
        ext._setShortcut('quick', '<Control><Alt>u');
        const moved = ext._settings.get_strv('quick')[0] === '<Control><Alt>u' && !ext._moreShortcuts()['row-prs'];
        ext._settings.reset('quick');
        ext._settings.reset('more-shortcuts');
        await sleep(200);

        const ok = teamsOpened && agentsOpened && closed && recorded === '<Control><Alt>y' && label === 'Ctrl+Alt+Y' && newWorks &&
            rowRecorded === '<Control><Alt>u' && rowWorks && moved;
        return `${ok ? 'PASS' : 'FAIL'} (teams=${teamsOpened}, agents=${agentsOpened}, closed=${closed}, ` +
            `recorded=${recorded}, label=${label}, new shortcut works=${newWorks}, ` +
            `row shortcut=${rowRecorded}, it opens GitHub=${rowWorks}, keys moved to the quick list=${moved})`;
    }

    // Posts a Claude hook event and a job the way curl and the noti command
    // do, and checks a request without the X-Noti header is refused.
    async _endpointsTest(ext) {
        if (!ext._server)
            return 'SKIP (port in use, probably by the Noti on this desktop)';
        const post = (path, body, header = true, host = null) => new Promise(resolve => {
            const msg = Soup.Message.new('POST', `http://127.0.0.1:47821${path}`);
            if (header)
                msg.get_request_headers().append('X-Noti', '1');
            if (host)
                msg.get_request_headers().replace('Host', host);
            msg.set_request_body_from_bytes('application/json', new GLib.Bytes(new TextEncoder().encode(JSON.stringify(body))));
            new Soup.Session().send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (session, res) => {
                try {
                    session.send_and_read_finish(res);
                } catch (_e) {
                    // The status says enough.
                }
                resolve(msg.get_status());
            });
        });
        const hook = await post('/hook/claude', {hook_event_name: 'PermissionRequest', session_id: 'endpoint-test', cwd: '/tmp/probe'});
        const session = ext._sessions.get('claude|endpoint-test');
        const job = await post('/jobs', {id: 'endpoint-test', title: 'Probe', status: 'failed'});
        const saved = ext._jobs.get('endpoint-test');
        const bad = await post('/jobs', {id: 'has space'});
        const refused = await post('/jobs', {id: 'sneaky'}, false);
        // A page reaching Noti through a rebound DNS name sends that name as Host.
        const rebound = await post('/jobs', {id: 'rebound'}, true, 'evil.example:47821');
        // Only jobs you start on purpose are kept: the report an older terminal
        // hook sends is ignored, and a double click on the Jobs row clears the
        // finished ones.
        const started = Math.floor(Date.now() / 1000) - 30;
        await post('/jobs', {id: 'shell-9-1', title: 'cargo build', status: 'done', source: 'shell', started, notify: false});
        await post('/jobs', {id: 'run-9-1', title: 'cargo build', status: 'working', notify: false});
        await post('/jobs', {id: 'run-9-1', status: 'done', notify: false});
        const build = !ext._jobs.has('shell-9-1') && ext._jobs.get('run-9-1')?.status === 'done' && /took/.test(ext._jobs.get('run-9-1')?.detail ?? '');
        const list = ext._openList;
        ext._onRowClick('jobs');
        ext._onRowClick('jobs');
        const cleared = !ext._jobs.has('run-9-1') && !ext._jobs.has('endpoint-test') && ext._openList === list;
        // A calendar kept in a local file and in a folder, read through the
        // widget's own reader, joins the meetings; a missing one is reported.
        const calDir = GLib.dir_make_tmp('noti-cal-XXXXXX');
        const stamp = ms => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        const calendar = (title, ms) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', `UID:${title}@x`, `DTSTAMP:${stamp(Date.now())}`,
            `DTSTART:${stamp(ms)}`, `DTEND:${stamp(ms + 1800000)}`, `SUMMARY:${title}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
        GLib.file_set_contents(`${calDir}/one.ics`, calendar('File meeting', Date.now() + 600000));
        GLib.mkdir_with_parents(`${calDir}/folder`, 0o755);
        GLib.file_set_contents(`${calDir}/folder/two.ics`, calendar('Folder meeting', Date.now() + 1200000));
        GLib.file_set_contents(`${calDir}/folder/notes.txt`, 'not a calendar');
        const calendarBefore = ext._config.calendar;
        ext._config.calendar = {outlook: false, ics: [`${calDir}/one.ics`, `${calDir}/folder`, `${calDir}/missing.ics`]};
        // Read directly, so a poll already running cannot make this return early.
        let calendarError = '';
        try {
            await ext._readCalendars(true);
        } catch (e) {
            calendarError = String(e.message ?? e);
        }
        const titles = ext._upcoming().map(m => m.title);
        const localCalendars = titles.includes('File meeting') && titles.includes('Folder meeting') && /not found/.test(calendarError);
        ext._config.calendar = calendarBefore;
        ext._icsEvents = new Map();
        const ok = localCalendars && hook === 204 && session?.status === 'blocked' && job === 200 && saved?.status === 'failed' &&
            bad === 400 && refused === 403 && rebound === 403 && !ext._jobs.has('sneaky') && !ext._jobs.has('rebound') && build && cleared;
        ext._sessions.delete('claude|endpoint-test');
        ext._jobs.delete('endpoint-test');
        ext._refresh();
        return `${ok ? 'PASS' : 'FAIL'} (hook=${hook} ${session?.status}, job=${job} ${saved?.status}, bad id=${bad}, no header=${refused}, rebound host=${rebound}, ` +
            `old hook report ignored and noti run kept=${build}, double click cleared=${cleared}, local calendars=${localCalendars} [${titles.join('|')}; ${calendarError}])`;
    }

    // A Claude hook posted with the X-Hc-Terminal header of a terminal the fake
    // hc lists (t1, a claude-code agent) leaves the Claude row and counts as
    // seen, while the agent is listed in the Agents row. With the Agents row
    // hidden nothing shows the agent, so the session is back in its own row.
    async _terminalSessionsTest(ext) {
        if (!ext._server)
            return 'SKIP (port in use, probably by the Noti on this desktop)';
        const post = headers => new Promise(resolve => {
            const msg = Soup.Message.new('POST', 'http://127.0.0.1:47821/hook/claude');
            msg.get_request_headers().append('X-Noti', '1');
            for (const [name, value] of Object.entries(headers))
                msg.get_request_headers().append(name, value);
            msg.set_request_body_from_bytes('application/json', new GLib.Bytes(new TextEncoder().encode(
                JSON.stringify({hook_event_name: 'Stop', session_id: 'terminal-test', cwd: '/home/user/src/app'}))));
            new Soup.Session().send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (session, res) => {
                try {
                    session.send_and_read_finish(res);
                } catch (_e) {
                    // The status says enough.
                }
                resolve(msg.get_status());
            });
        });
        const inClaudeRow = () => ext._summary('claude').sessions.some(sn => sn.id === 'terminal-test');
        const status = await post({'X-Hc-Terminal': 't1'});
        const session = ext._sessions.get('claude|terminal-test');
        const listed = ext._agents.some(a => a.source === 'herdr-core' && a.pane === 't1');
        const left = !inClaudeRow();
        const seen = session?.seen === true && session?.pane === 'hc:t1';
        const hidden = ext._settings.get_strv('hidden-rows');
        ext._settings.set_strv('hidden-rows', [...hidden, 'agents']);
        const back = inClaudeRow();
        ext._settings.set_strv('hidden-rows', hidden);
        ext._sessions.delete('claude|terminal-test');
        ext._refresh();
        const ok = status === 204 && listed && left && seen && back;
        return `${ok ? 'PASS' : 'FAIL'} (hook=${status}, pane=${session?.pane}, agent listed=${listed}, left Claude row=${left}, seen=${seen}, back when Agents hidden=${back})`;
    }

    // Connects as a browser extension would and checks a click on a Teams
    // section arrives as a command, and that a web page origin is refused.
    async _socketTest(ext, clickSection) {
        if (!ext._server)
            return 'SKIP (port in use, probably by the Noti on this desktop)';
        const connect = origin => new Promise(resolve => {
            const msg = Soup.Message.new('GET', 'ws://127.0.0.1:47821/events');
            msg.get_request_headers().replace('Origin', origin);
            new Soup.Session().websocket_connect_async(msg, null, null, GLib.PRIORITY_DEFAULT, null, (session, res) => {
                try {
                    resolve(session.websocket_connect_finish(res));
                } catch (_e) {
                    resolve(null);
                }
            });
        });
        const page = await connect('https://example.com');
        await sleep(300);
        // The handshake itself must fail, not open and close afterwards.
        const refused = !page;
        const chrome = await connect('chrome-extension://abcdefghijklmnopabcdefghijklmnop');
        if (!chrome)
            return 'FAIL (Chrome extension could not connect)';
        chrome.close(Soup.WebsocketCloseCode.NORMAL, null);
        const socket = await connect('moz-extension://9cc05d4d-a772-4eab-808e-484cd9aff674');
        if (!socket)
            return 'FAIL (extension could not connect)';
        let received = null;
        socket.connect('message', (_c, _type, bytes) => {
            received = new TextDecoder().decode(bytes.get_data());
        });
        await sleep(200);
        await clickSection();
        for (let i = 0; i < 20 && !received; i++)
            await sleep(100);
        socket.close(Soup.WebsocketCloseCode.NORMAL, null);
        const ok = received === JSON.stringify({openTeams: 'Calls'});
        return `${ok && refused ? 'PASS' : 'FAIL'} (command=${received}, web page refused=${refused})`;
    }

    // Out of the way of typing, with a text cursor set by hand: it fades the
    // widget and lets clicks through; moving the pointer brings it back
    // until the cursor moves again; switching the setting off ends it.
    async _typingTest(ext, pointer, now) {
        const s = ext._settings;
        s.set_boolean('dodge-typing', true);
        pointer.notify_absolute_motion(now(), 40, 760);
        await sleep(300);
        const [x, y] = ext._actor.get_transformed_position();
        ext._caret = {x: x + 30, y: y + 20, width: 1, height: 16};
        await sleep(500);
        const faded = ext._typing === true && ext._actor.opacity < 30 && !ext._actor.reactive;
        pointer.notify_absolute_motion(now(), 120, 700);
        await sleep(400);
        const back = !ext._typing && ext._actor.opacity > 220 && ext._actor.reactive;
        ext._caret = {x: x + 38, y: y + 20, width: 1, height: 16};
        await sleep(300);
        const again = ext._typing === true;
        ext._caret = null;
        await sleep(800);
        const left = !ext._typing;
        s.set_boolean('dodge-typing', false);
        await sleep(200);
        const off = !ext._typing && !ext._typingTimer;
        s.set_boolean('dodge-typing', true);
        const ok = faded && back && again && left && off;
        return `${ok ? 'PASS' : 'FAIL'} (faded=${faded}, pointer brings back=${back}, next key=${again}, cursor gone=${left}, off=${off})`;
    }

    // A real app types into a text field: the widget hears the text cursor
    // move on the accessibility bus and knows where it is on screen.
    async _typingAppTest(ext) {
        const app = GLib.build_filenamev([GLib.getenv('NOTI_TEST_TOOLS') ?? '', 'typing-app.py']);
        const python = GLib.find_program_in_path('python3');
        if (!python || !GLib.file_test(app, GLib.FileTest.EXISTS))
            return 'SKIP (no python3 or test app)';
        let child = null;
        try {
            // With the shell's environment for apps, so it finds the display.
            const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
            launcher.set_environ(global.create_app_launch_context(0, -1).get_environment());
            child = launcher.spawnv([python, app]);
        } catch (e) {
            return `SKIP (${e.message})`;
        }
        let seen = null;
        let window = null;
        const xs = [];
        for (let i = 0; i < 100; i++) {
            await sleep(100);
            window = global.display.focus_window;
            if (ext._caret && window?.get_title() === 'Noti typing test') {
                seen = {...ext._caret};
                if (!xs.includes(seen.x))
                    xs.push(seen.x);
                if (xs.length >= 3)
                    break;
            }
        }
        const frame = window?.get_frame_rect();
        const inside = Boolean(seen && frame) && seen.x >= frame.x && seen.x <= frame.x + frame.width && seen.y >= frame.y && seen.y <= frame.y + frame.height;
        const moves = xs.length >= 3 && xs[xs.length - 1] > xs[0];
        child.force_exit();
        const ok = inside && moves;
        return `${ok ? 'PASS' : 'FAIL'} (cursor=${JSON.stringify(seen)}, window=${frame ? `${frame.x},${frame.y} ${frame.width}x${frame.height}` : 'none'}, moved through x=${xs.join(',')}, wayland=${window?.get_client_type() === 0})`;
    }

    // The widget hides while it sits above a window of an app in hide-above-apps,
    // shows again when the window is somewhere else, and when the list is empty.
    async _coverTest(ext) {
        const app = GLib.build_filenamev([GLib.getenv('NOTI_TEST_TOOLS') ?? '', 'typing-app.py']);
        const python = GLib.find_program_in_path('python3');
        if (!python || !GLib.file_test(app, GLib.FileTest.EXISTS))
            return 'SKIP (no python3 or test app)';
        let child = null;
        try {
            const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.NONE});
            launcher.set_environ(global.create_app_launch_context(0, -1).get_environment());
            child = launcher.spawnv([python, app]);
        } catch (e) {
            return `SKIP (${e.message})`;
        }
        const settings = ext._settings;
        try {
            let win = null;
            for (let i = 0; i < 100 && !win; i++) {
                await sleep(100);
                win = global.get_window_actors().map(a => a.meta_window).find(w => w.get_title() === 'Noti typing test') ?? null;
            }
            if (!win)
                return 'FAIL (the test window did not open)';
            if (!ext._actor.visible)
                return 'FAIL (the widget was not showing before the test)';
            const id = Shell.WindowTracker.get_default().get_window_app(win)?.get_id();
            if (!id)
                return 'FAIL (the test window has no app id)';
            const [wx, wy] = ext._actor.get_transformed_position();
            // Over the widget, but the app is not listed yet.
            win.move_frame(true, wx, wy);
            await sleep(300);
            const unlisted = ext._actor.visible;
            settings.set_strv('hide-above-apps', [id]);
            await sleep(400);
            const hidden = !ext._actor.visible;
            // Somewhere else on the screen, where it does not touch the widget.
            win.move_frame(true, 0, 0);
            await sleep(400);
            const shownAway = ext._actor.visible;
            win.move_frame(true, wx, wy);
            await sleep(400);
            const hiddenAgain = !ext._actor.visible;
            settings.set_strv('hide-above-apps', []);
            await sleep(400);
            const shownEmpty = ext._actor.visible;
            const ok = unlisted && hidden && shownAway && hiddenAgain && shownEmpty;
            return `${ok ? 'PASS' : 'FAIL'} (unlisted shows=${unlisted}, hides over=${hidden}, shows away=${shownAway}, hides again=${hiddenAgain}, shows with no list=${shownEmpty})`;
        } finally {
            settings.set_strv('hide-above-apps', []);
            child.force_exit();
            await sleep(300);
        }
    }

    // Changes widget.js on disk, reloads the extension the way an update does,
    // and checks the new code is running without restarting the shell.
    async _reloadTest() {
        const before = Main.extensionManager.lookup(TARGET).stateObj.widgetPath;
        const file = Main.extensionManager.lookup(TARGET).dir.get_child('widget.js');
        const [, bytes] = file.load_contents(null);
        const text = `${new TextDecoder().decode(bytes)}\nglobalThis.notiReloadMarker = true;\n`;
        file.replace_contents(new TextEncoder().encode(text), null, false, Gio.FileCreateFlags.NONE, null);

        Main.extensionManager.reloadExtension(Main.extensionManager.lookup(TARGET));
        let loader = null;
        for (let i = 0; i < 40 && !loader?._impl?._actor; i++) {
            await sleep(100);
            loader = Main.extensionManager.lookup(TARGET)?.stateObj;
        }
        const widget = loader?._impl;
        const reloaded = loader?.widgetPath !== before && globalThis.notiReloadMarker === true;
        report(`reload test: ${reloaded && widget?._actor ? 'PASS' : 'FAIL'} (new module=${reloaded}, widget running=${Boolean(widget?._actor)})`);
    }
}
