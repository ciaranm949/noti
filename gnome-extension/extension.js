// Stable loader. GNOME Shell imports this file once per login and caches it,
// so it stays small and rarely changes. The widget itself lives in widget.js
// and is imported from a copy named after its content hash: a new version
// gets a new module path, so turning the extension off and on again runs the
// new code without logging out.
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

function cacheDir() {
    return GLib.build_filenamev([GLib.get_user_cache_dir(), 'noti']);
}

// Copies widget.js into the cache under its hash and removes older copies.
function stageWidget(dir) {
    const [, bytes] = dir.get_child('widget.js').load_contents(null);
    const hash = GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, bytes).slice(0, 16);
    const name = `widget-${hash}.js`;
    const folder = cacheDir();
    GLib.mkdir_with_parents(folder, 0o700);
    const target = Gio.File.new_for_path(GLib.build_filenamev([folder, name]));
    if (!target.query_exists(null))
        target.replace_contents(bytes, null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, null);

    const children = Gio.File.new_for_path(folder).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
    for (let info; (info = children.next_file(null));) {
        const other = info.get_name();
        if (other !== name && other.startsWith('widget-'))
            children.get_child(info).delete(null);
    }
    return target.get_path();
}

// Records which GNOME Shell process runs this loader, so install.sh can tell
// whether turning the extension off and on will load an update.
function markRunning() {
    const marker = GLib.build_filenamev([cacheDir(), 'loader-pid']);
    GLib.mkdir_with_parents(cacheDir(), 0o700);
    GLib.file_set_contents(marker, `${new Gio.Credentials().get_unix_pid()}\n`);
}

export default class NotiLoader extends Extension {
    enable() {
        this._enabled = true;
        this._generation = (this._generation ?? 0) + 1;
        markRunning();
        this._load().catch(e => console.error(`noti: cannot load widget: ${e.message}\n${e.stack}`));
    }

    disable() {
        this._enabled = false;
        this._impl?.disable();
        this._impl = null;
    }

    async _load() {
        const generation = this._generation;
        const path = stageWidget(this.dir);
        const {default: Widget} = await import(GLib.filename_to_uri(path, null));
        // disable() may have run while the import was pending, and enable() may
        // have started another load since.
        if (!this._enabled || generation !== this._generation)
            return;
        this.widgetPath = path;
        const impl = new Widget(this);
        try {
            impl.enable();
        } catch (e) {
            // Take down what the widget built before it failed, so GNOME does
            // not keep a half-built widget that disable() cannot tear down.
            try {
                impl.disable();
            } catch (e2) {
                console.error(`noti: cannot tear down after a failed start: ${e2.message}`);
            }
            throw e;
        }
        this._impl = impl;
    }
}
