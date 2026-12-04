// Development only: loaded into a throwaway headless GNOME Shell by
// tools/shell-test/run.sh. It reaches into the widget's internals to set up
// sample states, which is acceptable here because it never ships.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';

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
        for (let i = 0; i < 80 && !(ext?._localAgents?.length && ext?._remotes?.get('laptop')?.agents?.length); i++) {
            ext = Main.extensionManager.lookup(TARGET)?.stateObj?._impl ?? null;
            await sleep(250);
        }
        report(`widget loaded: ${Boolean(ext)}, agents: ${ext?._agents?.length}`);
        if (!ext)
            return;

        const s = ext._settings;
        ext._pulseArmed = false;
        s.set_string('theme', 'dark');
        s.set_string('size', 'big');
        s.set_boolean('ghost', false);
        s.set_strv('hidden-rows', []);
        s.set_int('x', 560);
        s.set_int('y', 160);
        const web = (outlookOpen = true) => {
            const sections = [{name: 'Activity', count: 1, dot: false}, {name: 'Chat', count: 2, dot: false}, {name: 'Calls', count: 0, dot: true}];
            ext._web = {
                teams: {open: true, count: 4, sections},
                outlook: {open: outlookOpen, count: outlookOpen ? 12 : 0, sections: []},
            };
            ext._webSeen = GLib.get_monotonic_time();
            ext._refresh();
        };
        web();
        await sleep(600);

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
        await click(ext._rows.agents.row);
        // Two machine headers plus six agents.
        const opened = ext._openList === 'agents' && ext._dropdown.visible && ext._dropdown.get_n_children() === 8;
        await click(ext._rows.agents.row);
        const closed = !ext._openList && !ext._dropdown.visible;
        report(`click test: ${opened && closed ? 'PASS' : 'FAIL'} (opened=${opened}, closed again=${closed})`);

        // The Teams row lists its sections: a header, three with something new, then Open Teams.
        await click(ext._rows.teams.row);
        const teamsOpened = ext._openList === 'teams' && ext._dropdown.visible && ext._dropdown.get_n_children() === 5;
        const socketResult = await this._socketTest(ext, () => click(ext._dropdown.get_child_at_index(3)));
        await click(ext._rows.teams.row);
        const teamsClosed = !ext._openList && !ext._dropdown.visible;
        report(`teams test: ${teamsOpened && teamsClosed ? 'PASS' : 'FAIL'} (opened=${teamsOpened}, closed again=${teamsClosed})`);
        report(`socket test: ${socketResult}`);
        report(`shortcut test: ${await this._shortcutTest(ext, now)}`);
        pointer.notify_absolute_motion(now(), 40, 760);
        await sleep(300);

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
        const agents = open => {
            ext._openList = open ? 'agents' : null;
            ext._refresh();
        };

        agents(false);
        await shot('widget-big');
        agents(true);
        await shot('widget-agents');
        ext._openList = 'teams';
        ext._refresh();
        await shot('widget-teams');
        agents(false);
        web(false);
        await shot('widget-tab-closed');
        web(true);
        s.set_boolean('ghost', true);
        await shot('widget-click-through');
        s.set_boolean('ghost', false);
        s.set_string('size', 'small');
        await shot('widget-small');
        agents(true);
        await shot('widget-small-agents');
        agents(false);
        s.set_string('size', 'big');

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
        s.set_string('size', 'small');
        await sleep(100);
        freezeRing();
        await shot('widget-call-small');
        s.set_string('size', 'big');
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

        // Show a connected Chrome extension and a pending update in the menu.
        ext._chromeVersion = ext._metadata['version-name'];
        ext._chromePolicyOk = true;
        ext._setUpdate('available', {latest: '9.9.9'});
        await shot('tray-icon', ext._indicator, 4);
        ext._indicator.menu.open(false);
        await shot('tray-menu', ext._indicator.menu.actor, 12);
        ext._shortcutMenu.setSubmenuShown(true);
        await shot('tray-shortcuts', ext._indicator.menu.actor, 12);
        ext._shortcutMenu.setSubmenuShown(false);
        ext._indicator.menu.close(false);

        // The widget packs a signed copy of the Chrome extension at start.
        for (let i = 0; i < 50 && !/^[a-p]{32}$/.test(ext._chromeId ?? ''); i++)
            await sleep(100);
        report(`chrome pack test: ${/^[a-p]{32}$/.test(ext._chromeId ?? '') ? 'PASS' : 'FAIL'} (id=${ext._chromeId})`);

        await this._reloadTest();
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

        const ok = teamsOpened && agentsOpened && closed && recorded === '<Control><Alt>y' && label === 'Ctrl+Alt+Y' && newWorks;
        return `${ok ? 'PASS' : 'FAIL'} (teams=${teamsOpened}, agents=${agentsOpened}, closed=${closed}, ` +
            `recorded=${recorded}, label=${label}, new shortcut works=${newWorks})`;
    }

    // Connects as the Chrome extension would and checks a click on a Teams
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
        const refused = !page || page.get_state() !== Soup.WebsocketState.OPEN;
        const socket = await connect('chrome-extension://abcdefghijklmnopabcdefghijklmnop');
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
