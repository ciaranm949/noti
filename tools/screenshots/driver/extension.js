// Development only: loaded into a throwaway headless GNOME Shell by
// tools/screenshots/run.sh. It reaches into the widget's internals to set up
// sample states, which is acceptable here because it never ships.
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Shell from 'gi://Shell';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';

const TARGET = 'ash-notify-widget@ash';
const OUT = GLib.getenv('ASH_SHOTS_DIR');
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
            ext._web = {teams: {open: true, count: 3}, outlook: {open: outlookOpen, count: outlookOpen ? 12 : 0}};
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
        const opened = ext._agentsOpen && ext._dropdown.visible && ext._dropdown.get_n_children() === 8;
        await click(ext._rows.agents.row);
        const closed = !ext._agentsOpen && !ext._dropdown.visible;
        report(`click test: ${opened && closed ? 'PASS' : 'FAIL'} (opened=${opened}, closed again=${closed})`);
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
            ext._agentsOpen = open;
            ext._refresh();
        };

        agents(false);
        await shot('widget-big');
        agents(true);
        await shot('widget-agents');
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

        // Show a connected Chrome extension and a pending update in the menu.
        ext._chromeVersion = ext._metadata['version-name'];
        ext._setUpdate('available', {latest: '9.9.9'});
        ext._indicator.menu.open(false);
        await shot('tray-menu', ext._indicator.menu.actor, 12);
        ext._indicator.menu.close(false);

        await this._reloadTest();
    }

    // Changes widget.js on disk, reloads the extension the way an update does,
    // and checks the new code is running without restarting the shell.
    async _reloadTest() {
        const before = Main.extensionManager.lookup(TARGET).stateObj.widgetPath;
        const file = Main.extensionManager.lookup(TARGET).dir.get_child('widget.js');
        const [, bytes] = file.load_contents(null);
        const text = `${new TextDecoder().decode(bytes)}\nglobalThis.ashNotifyReloadMarker = true;\n`;
        file.replace_contents(new TextEncoder().encode(text), null, false, Gio.FileCreateFlags.NONE, null);

        Main.extensionManager.reloadExtension(Main.extensionManager.lookup(TARGET));
        let loader = null;
        for (let i = 0; i < 40 && !loader?._impl?._actor; i++) {
            await sleep(100);
            loader = Main.extensionManager.lookup(TARGET)?.stateObj;
        }
        const widget = loader?._impl;
        const reloaded = loader?.widgetPath !== before && globalThis.ashNotifyReloadMarker === true;
        report(`reload test: ${reloaded && widget?._actor ? 'PASS' : 'FAIL'} (new module=${reloaded}, widget running=${Boolean(widget?._actor)})`);
    }
}
