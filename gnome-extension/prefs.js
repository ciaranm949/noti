// Noti's settings window: looks, rows and every integration with its setup
// guide. Credentials are typed here and saved to the settings file, so nobody
// edits that file by hand. Runs in its own process, started by the tray menu
// or by gnome-extensions prefs.
import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';
import Soup from 'gi://Soup?version=3.0';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

// Logic shared with the widget, inlined by the build (scripts/inline-core.py).
// @include core/multiplexers.js
// @include core/github.js
// @include core/query.js
// @include core/providers/gitlab.js
// @include core/providers/sentry.js
// @include core/providers/linear.js
// @include core/providers/jira.js
// @include core/providers/todoist.js
// @include core/providers/asana.js
// @include core/providers/pagerduty.js
// @include core/providers/vercel.js
// @include core/providers/netlify.js
// @include core/providers/notion.js
// @include core/providers.js
// @include core/webapps.js
// @include core/themes.js
// @include core/brands.js
// @include core/qol.js
// @include core/localrows.js
// @include core/mstodo.js
// @include core/weather.js
// @include core/jobs.js
// @include core/common.js
// @include core/transfer.js
// @include core/catalog.js

const TOKEN_URL = GITHUB_TOKEN_URL;
const WEB_PORT_PREFS = 47821;
const PAGE_FILE = () => GLib.build_filenamev([GLib.get_user_cache_dir(), 'noti', 'prefs-page']);
const ROW_CHECK_FILE = () => GLib.build_filenamev([GLib.get_user_cache_dir(), 'noti', 'prefs-row-check']);
const CONFIG_FILE = () => GLib.build_filenamev([GLib.get_user_config_dir(), 'noti', 'config.json']);
const OWN_SHORTCUT_KEYS = ['toggle-hidden', 'toggle-ghost', 'toggle-teams', 'toggle-agents', 'quick', 'toggle-dnd', 'toggle-auto-hide'];
const CORNERS = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];

function readConfigStrict() {
    if (!GLib.file_test(CONFIG_FILE(), GLib.FileTest.EXISTS))
        return {};
    // A file that cannot be read throws, so saving never replaces it with one section.
    const value = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(CONFIG_FILE())[1]));
    if (value === null || typeof value !== 'object' || Array.isArray(value))
        throw new Error('config.json is not an object');
    return value;
}

// For showing settings: an unreadable file looks empty.
// The coding agents Noti connects to, by the name of their row. The ChatGPT
// app reports through Codex's hooks, so it has no hooks of its own.
const AGENT_NAMES = {
    claude: 'Claude Code', codex: 'Codex', chatgpt: 'ChatGPT app', gemini: 'Gemini CLI', grok: 'Grok', cursor: 'Cursor', copilot: 'Copilot CLI',
    opencode: 'opencode',
};

// The herdr installer puts it in ~/.local/bin, which PATH may lack.
function herdrInstalled() {
    const local = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'herdr']);
    return GLib.file_test(local, GLib.FileTest.IS_EXECUTABLE) || Boolean(GLib.find_program_in_path('herdr'));
}

function readConfig() {
    try {
        return readConfigStrict();
    } catch (_e) {
        return {};
    }
}

// Saves values into one section, keeping every other section as it is. It
// refuses to save over a file it cannot read, which would lose the rest.
function saveConfig(section, values) {
    const raw = readConfigStrict();
    raw[section] = {...(raw[section] ?? {}), ...values};
    GLib.mkdir_with_parents(GLib.path_get_dirname(CONFIG_FILE()), 0o700);
    GLib.file_set_contents(CONFIG_FILE(), `${JSON.stringify(raw, null, 2)}\n`);
    GLib.chmod(CONFIG_FILE(), 0o600);
}

// Saved sign ins live in Noti's data folder, as the widget writes them.
function savedSignIn(name) {
    try {
        const [, bytes] = GLib.file_get_contents(GLib.build_filenamev([GLib.get_user_data_dir(), 'noti', name]));
        return JSON.parse(new TextDecoder().decode(bytes));
    } catch (_e) {
        return null;
    }
}

function saveSignIn(name, value) {
    const path = GLib.build_filenamev([GLib.get_user_data_dir(), 'noti', name]);
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
    GLib.file_set_contents(path, JSON.stringify(value));
    GLib.chmod(path, 0o600);
}

// Encrypts or decrypts export bytes with the openssl command, which writes the
// format the desktop app uses. The password reaches it in the environment of
// the new process only, never on the command line.
function opensslExport(decrypt, password, input) {
    const launcher = new Gio.SubprocessLauncher({flags: Gio.SubprocessFlags.STDIN_PIPE | Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE});
    launcher.setenv(EXPORT_PASSWORD_VAR, password, true);
    let proc;
    try {
        proc = launcher.spawnv(['openssl', 'enc', decrypt ? '-d' : '-e', ...EXPORT_OPENSSL_ARGS]);
    } catch (_e) {
        throw new Error('Export and import need the openssl command, which is not installed. Install the openssl package and try again.');
    }
    const [, out, err] = proc.communicate(new GLib.Bytes(input), null);
    if (proc.get_successful())
        return out.get_data();
    if (/unknown option|invalid command|unrecognized/i.test(new TextDecoder().decode(err?.get_data() ?? new Uint8Array())))
        throw new Error('The openssl on this computer is too old. Export and import need OpenSSL 1.1.1 or newer.');
    throw new Error(decrypt ? WRONG_PASSWORD : 'openssl could not encrypt the file.');
}

function hexOf(rgba) {
    const part = v => Math.round(v * 255).toString(16).padStart(2, '0');
    return `#${part(rgba.red)}${part(rgba.green)}${part(rgba.blue)}`;
}

function rgbaOf(hex) {
    const color = new Gtk.ColorDialogButton().get_rgba();
    color.parse(validHex(hex) ? hex : '#808080');
    return color;
}

// Runs fn shortly after the last call, so typing saves once.
function debounced(fn) {
    let id = 0;
    return (...args) => {
        if (id)
            GLib.source_remove(id);
        id = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            id = 0;
            fn(...args);
            return GLib.SOURCE_REMOVE;
        });
    };
}

export default class NotiPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._settings = this.getSettings();
        this._window = window;
        this._config = mergeConfig(readConfig());
        window.set_default_size(760, 700);
        // No preview is left on the widget when this window closes.
        this._settings.set_string('theme-preview', '');
        window.connect('close-request', () => {
            this._settings.set_string('theme-preview', '');
            return false;
        });
        window.set_search_enabled(true);

        // Each integration's page opens on top of the Integrations page.
        this._subpages = {
            system: this._subpage(this._systemPage()),
            media: this._subpage(this._mediaPage()),
            jobs: this._subpage(this._jobsPage()),
            weather: this._subpage(this._weatherPage()),
            github: this._subpage(this._githubPage()),
            jenkins: this._subpage(this._jenkinsPage()),
            calendar: this._subpage(this._calendarPage()),
            ticktick: this._subpage(this._ticktickPage()),
            mstodo: this._subpage(this._mstodoPage()),
            apps: this._subpage(this._appsPage()),
        };
        for (const item of catalogFor('gnome').filter(i => i.category === 'chat' && i.page === i.key && i.key !== 'apps'))
            this._subpages[item.page] = this._subpage(this._chatPage(item));
        for (const provider of PROVIDER_LIST)
            this._subpages[provider.key] = this._subpage(this._providerPage(provider));
        const pages = {
            setup: this._setupPage(),
            general: this._generalPage(),
            appearance: this._appearancePage(),
            rows: this._rowsPage(),
            alerts: this._alertsPage(),
            // The same order as the Noti app's settings: the widget pages, then integrations.
            backup: this._backupPage(),
            integrations: this._integrationsPage(),
        };
        for (const page of Object.values(pages))
            window.add(page);

        // The tray menu passes the page to open in a file.
        try {
            let name = new TextDecoder().decode(GLib.file_get_contents(PAGE_FILE())[1]).trim();
            // The shared Chrome page became one page per chat app.
            if (name === 'chrome')
                name = 'teams';
            GLib.unlink(PAGE_FILE());
            if (this._subpages[name]) {
                window.set_visible_page_name('integrations');
                window.push_subpage(this._subpages[name]);
            } else {
                window.set_visible_page_name(pages[name] ? name : 'appearance');
            }
        } catch (_e) {
            // Opened without a page: the first one shows.
        }
        // The GNOME shell test asks for a check of moving a row this way.
        if (GLib.file_test(ROW_CHECK_FILE(), GLib.FileTest.EXISTS)) {
            GLib.unlink(ROW_CHECK_FILE());
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
                this._checkRowMove();
                return GLib.SOURCE_REMOVE;
            });
        }
    }

    // Scrolls the Rows page down, moves a row there and writes whether the
    // page stayed where it was, then puts the order back.
    _checkRowMove() {
        const write = text => GLib.file_set_contents(`${ROW_CHECK_FILE()}-result`, text);
        const keys = this._shownRows();
        const row = this._rowWidgets?.get(keys[Math.floor(keys.length / 2)]);
        const scroller = row?.down.get_ancestor(Gtk.ScrolledWindow.$gtype);
        if (!scroller) {
            write('FAIL (no Rows page)');
            return;
        }
        const saved = this._settings.get_strv('row-order');
        const adjustment = scroller.get_vadjustment();
        const key = keys[Math.floor(keys.length / 2)];
        // A real click gives the arrow the focus first, which scrolls it into view.
        row.down.grab_focus();
        GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
            const before = adjustment.get_value();
            row.down.emit('clicked');
            GLib.timeout_add(GLib.PRIORITY_DEFAULT, 500, () => {
                const after = adjustment.get_value();
                const moved = this._shownRows().indexOf(key) === keys.indexOf(key) + 1;
                const focused = row.down.is_focus();
                this._settings.set_strv('row-order', saved);
                this._placeRows();
                write(`${before > 0 && Math.abs(after - before) < 1 && moved && focused ? 'PASS' : 'FAIL'} (scrolled ${Math.round(before)} -> ${Math.round(after)}, moved=${moved}, focus kept=${focused})`);
                return GLib.SOURCE_REMOVE;
            });
            return GLib.SOURCE_REMOVE;
        });
    }

    // Building blocks

    _page(name, title, icon) {
        return new Adw.PreferencesPage({name, title, icon_name: icon});
    }

    // A row with a button that asks the shell to do something this window
    // cannot, such as a sign in that waits for the browser to answer.
    _shellButton(group, title, subtitle, label, request) {
        const row = new Adw.ActionRow({title, subtitle});
        const button = new Gtk.Button({label, valign: Gtk.Align.CENTER});
        button.connect('clicked', () => this._settings.set_string('shell-request', `${request} ${Date.now()}`));
        row.add_suffix(button);
        group.add(row);
        return row;
    }

    // A page that opens on top of another, with a back button.
    _subpage(page) {
        const view = new Adw.ToolbarView({content: page});
        view.add_top_bar(new Adw.HeaderBar());
        return new Adw.NavigationPage({title: page.get_title(), tag: page.get_name(), child: view});
    }

    // Every integration, in categories, with a search. Each row opens the
    // integration's page, or the Setup page for hooks and the terminal.
    _integrationsPage() {
        const page = this._page('integrations', 'Integrations', 'application-x-addon-symbolic');
        const search = new Gtk.SearchEntry({placeholder_text: 'Search, for example Slack, email or deploys', hexpand: true});
        const top = new Adw.PreferencesGroup({description: 'Connect what you use. Each one opens a page with a short guide and a Test button.'});
        top.add(search);
        page.add(top);
        let status = {};
        try {
            status = JSON.parse(this._cli('setup', 'status') ?? '{}');
        } catch (_e) {
            status = {};
        }
        const rows = [];
        const groups = [];
        for (const category of CATEGORIES) {
            const group = new Adw.PreferencesGroup({title: category.name});
            for (const item of catalogFor('gnome').filter(i => i.category === category.key)) {
                const row = new Adw.ActionRow({title: item.name, subtitle: item.about, activatable: true});
                // The icons folder of the extension, found the way widget.js finds it.
                const iconsDir = this.dir ? this.dir.get_child('icons') : Gio.File.new_for_path(GLib.build_filenamev([this.path, 'icons']));
                const file = iconsDir.get_child(`${iconFor(item.key, item.icon)}-symbolic.svg`);
                row.add_prefix(new Gtk.Image({gicon: new Gio.FileIcon({file}), pixel_size: 20}));
                const on = this._integrationOn(item.key, status);
                if (on)
                    row.add_suffix(new Gtk.Label({label: on, css_classes: ['success', 'caption'], valign: Gtk.Align.CENTER}));
                row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
                // Agents are set up on the Setup page here; the desktop app
                // has a page of their own.
                const target = item.page === 'agents' ? 'setup' : item.page;
                row.connect('activated', () => {
                    if (this._subpages[target])
                        this._window.push_subpage(this._subpages[target]);
                    else
                        this._window.set_visible_page_name(target);
                });
                group.add(row);
                rows.push({row, group, text: searchText(item)});
            }
            groups.push(group);
            page.add(group);
        }
        const empty = new Adw.PreferencesGroup({visible: false});
        empty.add(new Adw.ActionRow({title: 'Nothing matches', subtitle: 'App badges shows the unread badge of any app, and the noti command reports any script or terminal command.'}));
        page.add(empty);
        search.connect('search-changed', () => {
            const query = search.get_text();
            for (const {row, text} of rows)
                row.set_visible(searchMatches(text, query));
            for (const group of groups)
                group.set_visible(rows.some(r => r.group === group && r.row.get_visible()));
            empty.set_visible(!groups.some(g => g.get_visible()));
        });
        this._integrationSearch = search;
        return page;
    }

    // Whether a multiplexer's program is on this computer.
    _muxInstalled(key) {
        if (key === 'herdr-tui')
            return herdrInstalled();
        const mux = MULTIPLEXERS.find(m => m.key === key && m.bins.linux);
        return Boolean(mux) && mux.bins.linux.some(name => GLib.file_test(GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', name]), GLib.FileTest.IS_EXECUTABLE) || GLib.find_program_in_path(name));
    }

    // The programs that run on this computer, in the order Noti picks one.
    _muxChoices() {
        return MULTIPLEXER_CHOICES.filter(key => key === 'herdr-tui' || MULTIPLEXERS.some(m => m.key === key && m.bins.linux));
    }

    // The saved choice as it applies here: a program this system does not
    // offer, for example cmux from a macOS backup, means "auto". It is saved
    // as "auto", so choosing Detect automatically is then a change like any other.
    _muxSetting() {
        const saved = this._settings.get_string('multiplexer');
        const setting = effectiveMultiplexerSetting(saved, this._muxChoices());
        if (setting !== saved)
            this._settings.set_string('multiplexer', setting);
        return setting;
    }

    // The multiplexer in use, as the widget picks it, or null.
    _chosenMux() {
        const installed = Object.fromEntries(MULTIPLEXER_CHOICES.map(key => [key, this._muxInstalled(key)]));
        const key = chosenMultiplexer(this._muxSetting(), installed);
        return this._muxChoices().includes(key) ? key : null;
    }

    _muxName(key) {
        return key === 'herdr-tui' ? 'herdr TUI' : (MULTIPLEXERS.find(m => m.key === key)?.name ?? key);
    }

    // A short word for an integration that is set up, or an empty string.
    // The widget knows more, such as whether a token works; this is what
    // the settings file and the setup status say.
    _integrationOn(key, status) {
        const config = this._config;
        // The ChatGPT app reports through Codex's hooks.
        if (key in AGENT_NAMES)
            return status[key === 'chatgpt' ? 'codex' : key]?.connected ? 'Connected' : '';
        if (key === 'terminal')
            return '';
        // Noti uses one multiplexer: the chosen one shows its state, the others are not used.
        if (MULTIPLEXER_CHOICES.includes(key)) {
            if (key !== this._chosenMux())
                return 'Not used';
            return this._muxInstalled(key) ? 'Installed' : '';
        }
        if (key === 'github')
            return config.github.token && config.github.enabled !== false ? 'On' : '';
        if (key === 'jenkins')
            return config.jenkins.url ? 'On' : '';
        if (key === 'calendar')
            return (config.calendar.ics ?? []).length > 0 ? 'On' : '';
        if (key === 'ticktick' || key === 'mstodo')
            return config[key].clientId ? 'On' : '';
        if (key === 'weather')
            return weatherPlaceSet(config.weather) && !this._settings.get_strv('hidden-rows').includes('weather') ? 'On' : '';
        if (key === 'media')
            return config.media.enabled ? 'On' : '';
        if (key === 'system')
            return config.system.enabled !== false ? 'On' : '';
        if (key === 'apps')
            return config.appBadges.enabled !== false ? 'On' : '';
        if (PROVIDERS[key])
            return config[key].enabled !== false && providerConfigured(PROVIDERS[key], config[key]) ? 'On' : '';
        return '';
    }

    // Numbered setup steps. Step text may use Pango markup, including links.
    _guide(page, title, steps) {
        const group = new Adw.PreferencesGroup({title});
        steps.forEach((step, i) => {
            const row = new Adw.ActionRow({title: step, title_lines: 0, selectable: false});
            row.add_prefix(new Gtk.Label({label: `${i + 1}`, css_classes: ['dim-label', 'heading'], width_chars: 2}));
            group.add(row);
        });
        page.add(group);
    }

    _switch(group, title, subtitle, get, set) {
        const row = new Adw.SwitchRow({title, subtitle: subtitle ?? ''});
        row.set_active(get());
        row.connect('notify::active', () => set(row.get_active()));
        group.add(row);
        return row;
    }

    _setting(group, title, subtitle, key) {
        return this._switch(group, title, subtitle, () => this._settings.get_boolean(key), v => this._settings.set_boolean(key, v));
    }

    _configSwitch(group, section, key, title, subtitle) {
        return this._switch(group, title, subtitle, () => this._config[section][key] !== false,
            v => saveConfig(section, {[key]: v}));
    }

    _combo(group, title, subtitle, labels, selected, onSelect) {
        const row = new Adw.ComboRow({title, subtitle: subtitle ?? '', model: Gtk.StringList.new(labels)});
        row.set_selected(selected);
        row.connect('notify::selected', () => onSelect(row.get_selected()));
        group.add(row);
        return row;
    }

    _entry(group, section, key, title, {secret = false} = {}) {
        const row = secret ? new Adw.PasswordEntryRow({title}) : new Adw.EntryRow({title});
        row.set_text(this._config[section][key] ?? '');
        const save = debounced(() => saveConfig(section, {[key]: row.get_text().trim()}));
        row.connect('changed', save);
        group.add(row);
        return row;
    }

    // One value per line.
    _lines(page, section, key, title, description) {
        const group = new Adw.PreferencesGroup({title, description});
        const view = new Gtk.TextView({monospace: true, top_margin: 8, bottom_margin: 8, left_margin: 10, right_margin: 10, wrap_mode: Gtk.WrapMode.NONE});
        view.get_buffer().set_text((this._config[section][key] ?? []).join('\n'), -1);
        const save = debounced(() => {
            const buffer = view.get_buffer();
            const text = buffer.get_text(buffer.get_start_iter(), buffer.get_end_iter(), false);
            saveConfig(section, {[key]: text.split('\n').map(l => l.trim()).filter(Boolean)});
        });
        view.get_buffer().connect('changed', save);
        const scroll = new Gtk.ScrolledWindow({min_content_height: 90, child: view, css_classes: ['card']});
        group.add(scroll);
        page.add(group);
        return view;
    }

    // A colour that can also be "the theme's own".
    // A colour that follows the theme until it is changed. Reset goes back.
    _colour(group, title, subtitle, key, fallback) {
        const row = new Adw.ActionRow({title, subtitle});
        const current = this._settings.get_string(key);
        const button = new Gtk.ColorDialogButton({dialog: new Gtk.ColorDialog({with_alpha: false}), valign: Gtk.Align.CENTER});
        button.set_rgba(rgbaOf(current || fallback));
        const note = new Gtk.Label({label: 'Theme\'s own', css_classes: ['dim-label'], visible: !current});
        const reset = new Gtk.Button({label: 'Reset', valign: Gtk.Align.CENTER, css_classes: ['flat'], visible: Boolean(current),
            tooltip_text: 'Go back to the theme\'s own'});
        let loading = true;
        button.connect('notify::rgba', () => {
            if (loading)
                return;
            this._settings.set_string(key, hexOf(button.get_rgba()));
            note.set_visible(false);
            reset.set_visible(true);
        });
        reset.connect('clicked', () => {
            this._settings.set_string(key, '');
            note.set_visible(true);
            reset.set_visible(false);
            loading = true;
            button.set_rgba(rgbaOf(fallback));
            loading = false;
        });
        loading = false;
        row.add_suffix(note);
        row.add_suffix(reset);
        row.add_suffix(button);
        group.add(row);
    }

    // A grid of themes with swatches. Pointing at or focusing one previews it
    // on the widget through the theme-preview key; leaving it, clicking it or
    // closing this window clears the preview.
    _themeGroup() {
        const group = new Adw.PreferencesGroup({title: 'Theme', description: 'Point at a theme to preview it. Click to keep it.'});
        const flow = new Gtk.FlowBox({selection_mode: Gtk.SelectionMode.NONE, homogeneous: true, min_children_per_line: 2,
            max_children_per_line: 4, column_spacing: 8, row_spacing: 8});
        const preview = id => this._settings.set_string('theme-preview', id);
        const saved = this._settings.get_string('theme');
        let first = null;
        for (const [id, theme] of Object.entries(THEMES)) {
            const button = new Gtk.ToggleButton({tooltip_text: theme.name});
            if (first)
                button.set_group(first);
            else
                first = button;
            button.set_active(id === saved);
            const content = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL, spacing: 6, margin_top: 4, margin_bottom: 4});
            const swatches = new Gtk.Box({orientation: Gtk.Orientation.HORIZONTAL, spacing: 4, halign: Gtk.Align.CENTER});
            for (const hex of [theme.bg, theme.text, theme.accent]) {
                const color = new Gdk.RGBA();
                color.parse(hex);
                const dot = new Gtk.DrawingArea({content_width: 18, content_height: 18});
                dot.set_draw_func((_area, cr, w, h) => {
                    cr.setSourceRGBA(color.red, color.green, color.blue, 1);
                    cr.arc(w / 2, h / 2, Math.min(w, h) / 2 - 1, 0, 2 * Math.PI);
                    cr.fill();
                });
                swatches.append(dot);
            }
            content.append(swatches);
            content.append(new Gtk.Label({label: theme.name, ellipsize: 3}));
            button.set_child(content);
            button.connect('clicked', () => {
                this._settings.set_string('theme', id);
                preview('');
            });
            const motion = new Gtk.EventControllerMotion();
            motion.connect('enter', () => preview(id));
            motion.connect('leave', () => preview(''));
            button.add_controller(motion);
            const focus = new Gtk.EventControllerFocus();
            focus.connect('enter', () => preview(id));
            focus.connect('leave', () => preview(''));
            button.add_controller(focus);
            flow.append(button);
        }
        group.add(flow);
        return group;
    }

    // Pages

    _appearancePage() {
        const page = this._page('appearance', 'Appearance', 'applications-graphics-symbolic');
        const look = new Adw.PreferencesGroup({title: 'Look'});
        this._setting(look, 'Colour icons', 'Show each app in its own brand colour. Off keeps the icons in the theme\'s text colour.', 'color-icons');
        const layoutIds = Object.keys(LAYOUTS);
        this._combo(look, 'Layout', 'Standard lists every row. Compact is a row of icons. Strip is a slim bar of icons and counts. System tray keeps Noti in the top bar: its icon blinks when something new arrives, a click opens the rows under it, and a call opens them by itself.',
            layoutIds.map(id => LAYOUTS[id]), Math.max(0, layoutIds.indexOf(this._settings.get_string('layout'))),
            i => this._settings.set_string('layout', layoutIds[i]));
        this._setting(look, 'Out of the way of typing', 'The widget fades while the text cursor you are typing with is behind it, and comes back when the cursor moves on or you move the pointer. Clicks go to the app underneath while it is faded. Works with apps that report their text cursor, as GTK and Qt apps do; Chrome and apps built on Electron report it only with accessibility on.', 'dodge-typing');
        const autoHideRow = this._setting(look, 'Auto hide at the screen edge', 'The widget slides to the side of the screen and comes back when the pointer touches it. When something new arrives, that edge glows softly. Turns off click through.', 'auto-hide');

        const opacity = new Adw.ActionRow({title: 'Background opacity', subtitle: 'How see through the widget is.'});
        const current = this._settings.get_double('opacity');
        const scale = new Gtk.Scale({orientation: Gtk.Orientation.HORIZONTAL, adjustment: new Gtk.Adjustment({lower: 20, upper: 100, step_increment: 1, value: current >= 0 ? current * 100 : 95}),
            draw_value: true, digits: 0, width_request: 180, valign: Gtk.Align.CENTER});
        const note = new Gtk.Label({label: 'Theme\'s own', css_classes: ['dim-label'], visible: current < 0});
        const reset = new Gtk.Button({label: 'Reset', valign: Gtk.Align.CENTER, css_classes: ['flat'], visible: current >= 0,
            tooltip_text: 'Go back to the theme\'s own'});
        let loading = false;
        scale.connect('value-changed', () => {
            if (loading)
                return;
            this._settings.set_double('opacity', scale.get_value() / 100);
            note.set_visible(false);
            reset.set_visible(true);
        });
        reset.connect('clicked', () => {
            this._settings.set_double('opacity', -1);
            note.set_visible(true);
            reset.set_visible(false);
            loading = true;
            scale.set_value(95);
            loading = false;
        });
        opacity.add_suffix(note);
        opacity.add_suffix(reset);
        opacity.add_suffix(scale);
        look.add(opacity);

        this._colour(look, 'Border colour', 'The widget\'s outline.', 'border-color', '#808080');
        const ghostRow = this._setting(look, 'Click through', 'Clicks pass through the widget to what is under it, and it fades away while the pointer is over it. The border turns to the locked colour. Leave it with the keyboard shortcut or the tray menu. Turns off auto hide.', 'ghost');
        // The two switches exclude each other, also when the shell or a shortcut changes one.
        this._settings.connect('changed::auto-hide', () => autoHideRow.set_active(this._settings.get_boolean('auto-hide')));
        this._settings.connect('changed::ghost', () => ghostRow.set_active(this._settings.get_boolean('ghost')));
        this._colour(look, 'Locked border colour', 'The outline while the widget is click through, so you can tell it is locked.', 'locked-border-color', '#5ac8fa');
        this._setting(look, 'Show for incoming calls', 'A hidden widget appears while a Teams call rings.', 'show-for-calls');
        page.add(this._themeGroup());
        page.add(look);

        const position = new Adw.PreferencesGroup({title: 'Position', description: 'You can also drag the widget onto another screen.'});
        const monitors = this._monitorLabels();
        const chosen = this._settings.get_int('monitor');
        this._combo(position, 'Display', 'Which screen the widget is on.', ['Main display', ...monitors], chosen >= 0 && chosen < monitors.length ? chosen + 1 : 0, i => {
            this._settings.set_int('x', -1);
            this._settings.set_int('y', -1);
            this._settings.set_int('monitor', i - 1);
        });
        this._combo(position, 'Corner', 'Where on that screen.', CORNERS, this._settings.get_int('corner'), i => {
            this._settings.set_int('x', -1);
            this._settings.set_int('y', -1);
            this._settings.set_int('corner', i);
        });
        page.add(position);
        page.add(this._hideAboveGroup());
        return page;
    }

    // The apps the widget hides above: it steps aside while it sits on top of
    // a window of one of them. This is only in the GNOME extension, because
    // only the shell can see other apps' windows.
    _hideAboveGroup() {
        const group = new Adw.PreferencesGroup({
            title: 'Hide above apps',
            description: 'The widget hides while it sits on top of a window of one of these apps, and comes back when it does not. A ringing call still shows it.',
        });
        const add = new Adw.ActionRow({title: 'Add an app…', activatable: true});
        add.add_prefix(new Gtk.Image({icon_name: 'list-add-symbolic'}));
        add.connect('activated', () => this._pickApp(id => {
            const ids = this._settings.get_strv('hide-above-apps');
            if (!ids.includes(id))
                this._settings.set_strv('hide-above-apps', [...ids, id]);
        }));
        group.add(add);
        const rows = [];
        const fill = () => {
            for (const row of rows.splice(0))
                group.remove(row);
            for (const id of this._settings.get_strv('hide-above-apps')) {
                const info = Gio.DesktopAppInfo.new(id);
                const row = new Adw.ActionRow({title: GLib.markup_escape_text(info?.get_display_name() ?? id, -1)});
                if (info?.get_icon())
                    row.add_prefix(new Gtk.Image({gicon: info.get_icon(), pixel_size: 32}));
                const remove = new Gtk.Button({icon_name: 'user-trash-symbolic', valign: Gtk.Align.CENTER, css_classes: ['flat'], tooltip_text: 'Remove'});
                remove.connect('clicked', () => this._settings.set_strv('hide-above-apps', this._settings.get_strv('hide-above-apps').filter(other => other !== id)));
                row.add_suffix(remove);
                group.add(row);
                rows.push(row);
            }
        };
        this._settings.connect('changed::hide-above-apps', fill);
        fill();
        return group;
    }

    // A window with every installed app and a search, calling onPick with the
    // desktop file ID of the one chosen.
    _pickApp(onPick) {
        const dialog = new Adw.Window({title: 'Choose an app', modal: true, transient_for: this._window, default_width: 380, default_height: 520});
        const view = new Adw.ToolbarView();
        view.add_top_bar(new Adw.HeaderBar());
        const search = new Gtk.SearchEntry({placeholder_text: 'Search apps', margin_top: 8, margin_bottom: 8, margin_start: 12, margin_end: 12});
        const list = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list'], margin_start: 12, margin_end: 12, margin_bottom: 12});
        const entries = Gio.AppInfo.get_all()
            .filter(app => app.should_show() && app.get_id())
            .sort((a, b) => a.get_display_name().localeCompare(b.get_display_name()))
            .map(app => {
                const row = new Adw.ActionRow({title: GLib.markup_escape_text(app.get_display_name(), -1), activatable: true});
                if (app.get_icon())
                    row.add_prefix(new Gtk.Image({gicon: app.get_icon(), pixel_size: 32}));
                row.connect('activated', () => {
                    onPick(app.get_id());
                    dialog.close();
                });
                list.append(row);
                return [row, app.get_display_name().toLowerCase()];
            });
        search.connect('search-changed', () => {
            const query = search.get_text().toLowerCase();
            for (const [row, name] of entries)
                row.set_visible(name.includes(query));
        });
        const scroller = new Gtk.ScrolledWindow({child: list, vexpand: true, hscrollbar_policy: Gtk.PolicyType.NEVER});
        const box = new Gtk.Box({orientation: Gtk.Orientation.VERTICAL});
        box.append(search);
        box.append(scroller);
        view.set_content(box);
        dialog.set_content(view);
        dialog.present();
    }

    // One label per monitor GTK knows about, in its order.
    _monitorLabels() {
        const model = Gdk.Display.get_default()?.get_monitors();
        const labels = [];
        for (let i = 0; model && i < model.get_n_items(); i++) {
            const {width, height} = model.get_item(i).get_geometry();
            labels.push(`Display ${i + 1} (${width}×${height})`);
        }
        return labels;
    }

    // The keys of a shortcut as an accelerator, or ''. Seven shortcuts have a
    // settings key of their own; the rest are in more-shortcuts, as in widget.js.
    _shortcutKeys(name) {
        if (OWN_SHORTCUT_KEYS.includes(name))
            return this._settings.get_strv(name)[0] ?? '';
        return this._settings.get_value('more-shortcuts').deep_unpack()[name] ?? '';
    }

    // Gives a shortcut its keys ('' turns it off). Another shortcut with the
    // same keys loses them, so one key press does one thing.
    _setShortcut(name, accelerator) {
        const all = this._settings.get_value('more-shortcuts').deep_unpack();
        for (const own of OWN_SHORTCUT_KEYS)
            all[own] = this._shortcutKeys(own);
        const next = assignShortcut(all, name, accelerator);
        const more = {};
        for (const [other, keys] of Object.entries(next)) {
            if (OWN_SHORTCUT_KEYS.includes(other)) {
                if (keys !== this._shortcutKeys(other))
                    this._settings.set_strv(other, keys ? [keys] : []);
            } else if (keys) {
                more[other] = keys;
            }
        }
        this._settings.set_value('more-shortcuts', new GLib.Variant('a{ss}', more));
    }

    _generalPage() {
        const page = this._page('general', 'General', 'input-keyboard-symbolic');
        const note = new Adw.PreferencesGroup({description: 'The keys that work from any app. Click a shortcut, then press the new keys. Esc cancels and Backspace turns it off. Keys already in use move to the new one.'});
        page.add(note);
        const buttons = new Map();
        let recording = null;
        const show = () => {
            for (const [name, button] of buttons) {
                if (recording === name) {
                    button.set_label('Press keys…');
                    continue;
                }
                const [ok, key, mods] = Gtk.accelerator_parse(this._shortcutKeys(name));
                button.set_label(ok && key !== 0 ? Gtk.accelerator_get_label(key, mods) : 'Off');
            }
        };
        const group = (title, items) => {
            const g = new Adw.PreferencesGroup({title});
            for (const [name, label] of items) {
                const row = new Adw.ActionRow({title: label});
                const button = new Gtk.Button({valign: Gtk.Align.CENTER, css_classes: ['flat']});
                button.connect('clicked', () => {
                    recording = recording === name ? null : name;
                    show();
                });
                buttons.set(name, button);
                row.add_suffix(button);
                row.set_activatable_widget(button);
                g.add(row);
            }
            page.add(g);
        };
        group('The widget', SHORTCUT_ACTIONS);
        group('Open a row\'s list', orderRows(Object.keys(SOURCES), this._settings.get_strv('row-order'))
            .filter(key => rowAvailable(key, 'gnome'))
            .map(key => [rowShortcutName(key), SOURCES[key].name]));
        show();

        const keys = new Gtk.EventControllerKey({propagation_phase: Gtk.PropagationPhase.CAPTURE});
        keys.connect('key-pressed', (_c, keyval, _code, state) => {
            if (!recording)
                return false;
            const name = recording;
            const modifierOnly = /^(Shift|Control|Alt|Super|Meta|Hyper|ISO_Level|Caps_Lock|Num_Lock)/.test(Gdk.keyval_name(keyval) ?? '');
            if (modifierOnly)
                return true;
            if (keyval === Gdk.KEY_Escape) {
                recording = null;
            } else if (keyval === Gdk.KEY_BackSpace) {
                recording = null;
                this._setShortcut(name, '');
            } else {
                const mods = state & Gtk.accelerator_get_default_mod_mask();
                // A bare letter would stop that key working everywhere.
                if (mods === 0 && !/^F\d+$/.test(Gdk.keyval_name(keyval) ?? ''))
                    return true;
                recording = null;
                this._setShortcut(name, Gtk.accelerator_name(Gdk.keyval_to_lower(keyval), mods));
            }
            show();
            return true;
        });
        this._window.add_controller(keys);
        // Another shortcut can lose its keys, and the shell can change them too.
        this._settings.connect('changed', () => show());
        return page;
    }

    _rowsPage() {
        const page = this._page('rows', 'Rows', 'view-list-symbolic');
        this._rowsPageWidget = page;
        this._rowsQuery = '';
        const search = new Gtk.SearchEntry({placeholder_text: 'Search rows, for example Teams or GitHub', hexpand: true});
        const top = new Adw.PreferencesGroup({description: 'Use the arrows to reorder. Choose which rows can appear, which hide until they have something, and what each may alert you about. You can also snooze a row from the tray menu.'});
        top.add(search);
        page.add(top);
        search.connect('search-changed', () => {
            this._rowsQuery = search.get_text().trim().toLowerCase();
            this._fillRows();
        });
        this._fillRows();
        return page;
    }

    // The rows that match the search, in the saved order. Mac only rows,
    // such as Messages and FaceTime, are left out.
    _shownRows() {
        const query = this._rowsQuery ?? '';
        return orderRows(Object.keys(SOURCES), this._settings.get_strv('row-order'))
            .filter(key => rowAvailable(key, 'gnome') && searchMatches(SOURCES[key].name.toLowerCase(), query));
    }

    // Built again when the search changes. A move only puts the same rows in
    // their new order (see _placeRows), so the page keeps its place.
    _fillRows() {
        const page = this._rowsPageWidget;
        if (this._rowsGroup)
            page.remove(this._rowsGroup);
        const group = new Adw.PreferencesGroup({title: 'Rows'});
        // A plain list, so a move can put one row at a given place.
        this._rowsList = new Gtk.ListBox({selection_mode: Gtk.SelectionMode.NONE, css_classes: ['boxed-list']});
        group.add(this._rowsList);
        this._rowsGroup = group;
        this._rowWidgets = new Map();
        const order = this._shownRows();
        if (order.length === 0) {
            group.set_description('No row matches.');
            this._rowsList.set_visible(false);
        }
        const rules = Object.keys(ALERT_RULES);
        for (const key of order) {
            const source = SOURCES[key];
            const expander = new Adw.ExpanderRow({title: source.name});
            const arrows = {};
            for (const [icon, delta] of [['go-up-symbolic', -1], ['go-down-symbolic', 1]]) {
                const button = new Gtk.Button({icon_name: icon, valign: Gtk.Align.CENTER, css_classes: ['flat'],
                    tooltip_text: delta < 0 ? 'Move up' : 'Move down'});
                button.connect('clicked', () => this._moveRow(key, delta, button));
                expander.add_suffix(button);
                arrows[delta < 0 ? 'up' : 'down'] = button;
            }
            const show = new Adw.SwitchRow({title: 'Show this row'});
            show.set_active(!this._settings.get_strv('hidden-rows').includes(key));
            show.connect('notify::active', () => this._toggleIn('hidden-rows', key, !show.get_active()));
            const empty = new Adw.SwitchRow({title: 'Hide when empty', subtitle: 'No count and nothing running.'});
            empty.set_active(this._settings.get_strv('hide-empty-rows').includes(key));
            empty.connect('notify::active', () => this._toggleIn('hide-empty-rows', key, empty.get_active()));
            const current = this._readJson('alert-rules')[key] ?? 'all';
            const alerts = new Adw.ComboRow({title: 'Alerts', subtitle: 'What may flash, glow or notify.', model: Gtk.StringList.new(rules.map(r => ALERT_RULES[r]))});
            alerts.set_selected(Math.max(0, rules.indexOf(current)));
            alerts.connect('notify::selected', () => this._settings.set_string('alert-rules',
                JSON.stringify({...this._readJson('alert-rules'), [key]: rules[alerts.get_selected()]})));
            expander.add_row(show);
            expander.add_row(empty);
            expander.add_row(alerts);
            this._rowWidgets.set(key, {expander, ...arrows});
            this._rowsList.append(expander);
        }
        this._setArrows();
        page.add(group);
    }

    // Which arrows work: not up on the first row or down on the last.
    _setArrows() {
        const order = this._shownRows();
        order.forEach((key, i) => {
            const row = this._rowWidgets.get(key);
            row.up.set_sensitive(i > 0);
            row.down.set_sensitive(i < order.length - 1);
        });
    }

    // Puts every row back in the saved order, as after the shell test's check.
    _placeRows() {
        for (const {expander} of this._rowWidgets.values())
            this._rowsList.remove(expander);
        for (const key of this._shownRows())
            this._rowsList.append(this._rowWidgets.get(key).expander);
        this._setArrows();
    }

    // Regression: each move rebuilt the page, and the clicked arrow lost the
    // focus, so the page scrolled back to the top. Now only the neighbour
    // moves, to the other side of the row: the clicked row never leaves the
    // list, so it keeps the focus and the page keeps its place.
    _moveRow(key, delta, button) {
        const before = this._shownRows();
        const at = before.indexOf(key);
        const neighbour = this._rowWidgets.get(before[at + delta])?.expander;
        if (!neighbour)
            return;
        this._settings.set_strv('row-order', moveRow(Object.keys(SOURCES), this._settings.get_strv('row-order'), key, delta, before));
        this._rowsList.remove(neighbour);
        this._rowsList.insert(neighbour, at);
        this._setArrows();
        // At the top or bottom the arrow turns off, so the other one takes the focus.
        if (!button.get_sensitive())
            this._rowWidgets.get(key)[delta < 0 ? 'down' : 'up'].grab_focus();
    }

    _readJson(key) {
        try {
            return JSON.parse(this._settings.get_string(key)) ?? {};
        } catch (_e) {
            return {};
        }
    }

    // Runs the noti command and returns its output, or null when it fails.
    _cli(...args) {
        try {
            const proc = Gio.Subprocess.new(['python3', GLib.build_filenamev([this.path, 'noti-cli.py']), ...args],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
            const [, out] = proc.communicate_utf8(null, null);
            return proc.get_exit_status() === 0 ? out : null;
        } catch (_e) {
            return null;
        }
    }

    _setupPage() {
        const page = this._page('setup', 'Setup', 'emblem-ok-symbolic');
        this._setupPageWidget = page;
        this._fillSetup();
        return page;
    }

    // Built again after each step, so the buttons show what is now true.
    _fillSetup() {
        const page = this._setupPageWidget;
        for (const group of this._setupGroups ?? [])
            page.remove(group);
        let status = {};
        try {
            status = JSON.parse(this._cli('setup', 'status') ?? '{}');
        } catch (_e) {
            status = {};
        }
        const hasToken = Boolean(this._config?.github?.token) || Boolean(mergeConfig(readConfig()).github.token);
        // Agents other than Claude Code and Codex are listed only when they are installed.
        const others = Object.entries(AGENT_NAMES).filter(([key]) => key !== 'claude' && key !== 'codex' && key !== 'chatgpt' && status[key]?.installed)
            .map(([key, name]) => [key, name, 'Sessions report to Noti, so you see which need you.', status[key], `${name} is not installed.`]);
        const items = [
            ['claude', 'Claude Code', 'Sessions report to Noti, so you see which need you.', status.claude, 'Claude Code is not installed.'],
            ['codex', 'Codex', 'Sessions report to Noti, also those of the ChatGPT app. Codex asks you to approve the hook once.', status.codex, 'Codex is not installed.'],
            ...others,
            ['github', 'GitHub sign in', 'Uses the sign in of the GitHub CLI, so you do not make a token.',
                hasToken ? {installed: true, connected: true} : (status.gh?.available ? {installed: true, connected: false} : null),
                'Install the GitHub CLI and run gh auth login, or add a token on the GitHub page.'],
        ];
        const todo = items.filter(([, , , info]) => info?.installed && !info.connected).length;
        const head = new Adw.PreferencesGroup({
            title: 'Setup',
            description: 'Noti changes another app\'s settings only when you choose it here. Here is what is done, and what you can still do with one click.',
        });
        const all = new Adw.ActionRow({title: 'Set up everything', subtitle: todo > 0 ? `${todo} thing${todo === 1 ? '' : 's'} left that Noti can do.` : 'Nothing left to do.'});
        const allButton = new Gtk.Button({label: 'Set up everything', valign: Gtk.Align.CENTER, css_classes: ['suggested-action'], sensitive: todo > 0});
        allButton.connect('clicked', () => {
            this._cli('setup', 'run');
            this._config = mergeConfig(readConfig());
            this._fillSetup();
        });
        all.add_suffix(allButton);
        head.add(all);
        const group = new Adw.PreferencesGroup();
        for (const [key, title, subtitle, info, reason] of items) {
            const row = new Adw.ActionRow({title, subtitle: info ? subtitle : reason});
            if (info) {
                const undoable = key !== 'github';
                const button = new Gtk.Button({
                    label: info.connected ? 'Undo' : 'Set up', valign: Gtk.Align.CENTER,
                    css_classes: info.connected ? [] : ['suggested-action'], visible: !info.connected || undoable,
                });
                if (info.connected)
                    row.add_prefix(new Gtk.Image({icon_name: 'emblem-ok-symbolic', css_classes: ['success']}));
                button.connect('clicked', () => {
                    const on = !info.connected;
                    if (key in AGENT_NAMES)
                        this._cli(on ? 'connect' : 'disconnect', key);
                    else
                        this._cli('setup', 'github');
                    this._config = mergeConfig(readConfig());
                    this._fillSetup();
                });
                row.add_suffix(button);
            }
            group.add(row);
        }
        this._setupGroups = [head, group, this._multiplexerGroup()];
        page.add(head);
        page.add(group);
        page.add(this._setupGroups[2]);
    }

    // The one program Noti takes agents from.
    _multiplexerGroup() {
        const group = new Adw.PreferencesGroup({
            title: 'Your multiplexer',
            description: 'The program you run your coding agents in, such as an agent desktop app or a terminal multiplexer. Noti shows its agents in the Agents row, and a session open in it shows there instead of in its own row.',
        });
        const choices = this._muxChoices();
        const detected = this._muxSetting() === 'auto' ? this._chosenMux() : null;
        const keys = ['auto', 'none', ...choices];
        const labels = [`Detect automatically (${detected ? this._muxName(detected) : 'none found'})`, 'None',
            ...choices.map(key => `${this._muxName(key)}${this._muxInstalled(key) ? '' : ' (not installed)'}`)];
        // One line about the program in use, changed in place when the choice changes.
        const status = new Adw.ActionRow({title: 'In use'});
        const about = new Gtk.LinkButton({label: 'About…', valign: Gtk.Align.CENTER});
        const install = new Gtk.Button({label: 'Install…', valign: Gtk.Align.CENTER});
        install.connect('clicked', () => this._settings.set_string('shell-request', `herdr ${Date.now()}`));
        status.add_suffix(about);
        status.add_suffix(install);
        const showStatus = () => {
            const chosen = this._chosenMux();
            const installed = chosen !== null && this._muxInstalled(chosen);
            status.set_subtitle(chosen === null ? 'No multiplexer. The Agents row is off.' : `${this._muxName(chosen)}: ${installed ? 'installed' : 'not installed'}.`);
            about.set_uri(MULTIPLEXERS.find(m => m.key === chosen)?.site ?? 'https://herdr.dev');
            about.set_visible(chosen !== null && !installed);
            install.set_visible(chosen === 'herdr-tui' && !installed);
        };
        this._combo(group, 'Multiplexer', null, labels, Math.max(0, keys.indexOf(this._muxSetting())), i => {
            this._settings.set_string('multiplexer', keys[i]);
            showStatus();
        });
        group.add(status);
        showStatus();
        return group;
    }

    _alertsPage() {
        const page = this._page('alerts', 'Alerts', 'preferences-system-notifications-symbolic');
        const time = (group, title, key) => {
            const row = new Adw.EntryRow({title: `${title} (HH:MM)`});
            row.set_text(this._settings.get_string(key));
            const save = debounced(() => {
                const text = row.get_text().trim();
                if (minutesOf(text) !== null)
                    this._settings.set_string(key, text);
            });
            row.connect('changed', save);
            group.add(row);
        };
        const dnd = new Adw.PreferencesGroup({title: 'Do not disturb', description: 'No flashes, glow or notifications. Rows still update. Also in the tray menu, and Super+Shift+D.'});
        this._setting(dnd, 'Do not disturb', null, 'dnd');
        this._setting(dnd, 'On a schedule', 'For example during lunch or a focus block.', 'dnd-schedule');
        time(dnd, 'From', 'dnd-from');
        time(dnd, 'Until', 'dnd-to');
        page.add(dnd);
        const quiet = new Adw.PreferencesGroup({title: 'Quiet hours', description: 'GNOME cannot silence one notification, so they are held back, and the widget still shows new things. An end time before the start runs overnight.'});
        this._setting(quiet, 'Quiet hours', null, 'quiet-hours');
        time(quiet, 'From', 'quiet-from');
        time(quiet, 'Until', 'quiet-to');
        page.add(quiet);
        const digest = new Adw.PreferencesGroup({title: 'Daily summary', description: 'One notification a day with what came in. What each row may alert about is on the Rows page.'});
        this._setting(digest, 'Daily summary', null, 'digest');
        const hours = Array.from({length: 24}, (_, h) => `${String(h).padStart(2, '0')}:00`);
        this._combo(digest, 'Send after', null, hours, this._settings.get_int('digest-hour'), i => this._settings.set_int('digest-hour', i));
        page.add(digest);
        return page;
    }

    // Adds or removes a row key in a list setting.
    _toggleIn(setting, key, present) {
        const list = new Set(this._settings.get_strv(setting));
        if (present)
            list.add(key);
        else
            list.delete(key);
        this._settings.set_strv(setting, [...list]);
    }

    // One page per chat app: a switch for its row, and how it is read.
    _chatPage(item) {
        const page = this._page(item.page, item.name, 'mail-unread-symbolic');
        const about = new Adw.PreferencesGroup({description: item.about});
        const show = new Adw.SwitchRow({title: `Show ${item.name}`, subtitle: 'Its row and its unread count.'});
        show.set_active(!this._settings.get_strv('hidden-rows').includes(item.key));
        show.connect('notify::active', () => this._toggleIn('hidden-rows', item.key, !show.get_active()));
        about.add(show);
        page.add(about);
        const teamsOrOutlook = item.key === 'teams' || item.key === 'outlook';
        const group = new Adw.PreferencesGroup({
            title: 'Set up',
            description: teamsOrOutlook ? 'GNOME reads the Teams and Outlook web apps through Noti for Chrome.' : 'GNOME reads the web app through Noti for Chrome.',
        });
        this._shellButton(group, 'Noti for Chrome', 'Opens the Chrome Web Store, where Chrome adds it and keeps it up to date.', 'Open the Web Store…', 'chrome');
        const uri = SOURCES[item.key]?.uri ?? WEB_APPS[item.key]?.uri;
        if (uri) {
            const row = new Adw.ActionRow({title: `Open ${item.name} in Chrome`, subtitle: 'Its row fills in once the tab is open.'});
            const button = new Gtk.Button({label: 'Open', valign: Gtk.Align.CENTER});
            button.connect('clicked', () => Gio.AppInfo.launch_default_for_uri(uri, null));
            row.add_suffix(button);
            group.add(row);
        }
        page.add(group);
        return page;
    }

    _mediaPage() {
        const page = this._page('media', 'Media', 'audio-x-generic-symbolic');
        const group = new Adw.PreferencesGroup();
        this._configSwitch(group, 'media', 'enabled', 'Show Media', null);
        page.add(group);
        return page;
    }

    _systemPage() {
        const page = this._page('system', 'System', 'computer-symbolic');
        const group = new Adw.PreferencesGroup({
            title: 'System',
            description: 'The System row appears only when something needs a look. Nothing to set up: it is on already.',
        });
        this._configSwitch(group, 'system', 'enabled', 'Show System', null);
        this._configSwitch(group, 'system', 'battery', 'Low battery', 'When the battery is low and not charging.');
        this._spin(group, 'system', 'batteryPercent', 'Battery warning at', 'Percent left.', 5, 50);
        this._configSwitch(group, 'system', 'disk', 'Low disk space', 'When the disk holding your home folder is nearly full.');
        this._spin(group, 'system', 'diskPercent', 'Disk warning at', 'Percent free.', 2, 50);
        this._configSwitch(group, 'system', 'vpn', 'VPN dropped', 'When a VPN that was connected disconnects. It fades after 15 minutes.');
        page.add(group);
        return page;
    }

    // The Jobs page: notifications and clearing, and how to start a job.
    _jobsPage() {
        const page = this._page('jobs', 'Jobs', 'system-run-symbolic');
        this._guide(page, 'How it works', [
            'Jobs are things you start on purpose; Noti never picks them itself. Turn on the noti command in <b>Setup</b>, then open a new terminal.',
            'Put <tt>noti run --</tt> in front of any command, for example <tt>noti run -- npm run build</tt>. It shows in the <b>Jobs</b> row while it runs.',
            'When the command ends the job turns <b>done</b> or <b>failed</b>, says how long it took, and notifies you as set below. Noti exits with the command\'s own exit code, so scripts and <tt>&amp;&amp;</tt> still work.',
            'From a script, report your own progress with <tt>noti set deploy --status working</tt>, then <tt>--status done</tt> or <tt>--status failed</tt>.',
            'Click a finished job, double click the row, or use <b>Clear</b> below to remove them. Finished jobs also clear by themselves after the hours set below.',
        ]);
        const finish = new Adw.PreferencesGroup({title: 'When a job finishes'});
        const notify = ['all', 'failed', 'off'];
        this._combo(finish, 'Notify', null, ['Always', 'Only when it fails', 'Never'], Math.max(0, notify.indexOf(this._config.jobs.notify)),
            i => saveConfig('jobs', {notify: notify[i]}));
        this._spin(finish, 'jobs', 'keepHours', 'Clear finished jobs after', 'Hours. Clicking a finished job clears it sooner.', 1, 720);
        const clear = new Adw.ActionRow({title: 'Clear finished jobs now', subtitle: 'Or double click the Jobs row, or give it a shortcut in the tray menu.'});
        const clearButton = new Gtk.Button({label: 'Clear', valign: Gtk.Align.CENTER});
        clearButton.connect('clicked', () => this._cli('clear', '--finished'));
        clear.add_suffix(clearButton);
        finish.add(clear);
        page.add(finish);
        return page;
    }

    // The Weather page: search for a place, choose it, pick the units and test.
    // Only the words typed, then the chosen place's coordinates, are sent, to Open-Meteo.
    _weatherPage() {
        const page = this._page('weather', 'Weather', 'weather-clear-symbolic');
        const config = this._config.weather;
        const about = new Adw.PreferencesGroup({
            description: 'The temperature and today\'s forecast where you choose, at the top of the widget. Move it on the Rows page. Beside it, a small detail such as the chance of rain, the high or the low changes every few seconds. Choose what it shows below.',
        });
        const show = new Adw.SwitchRow({title: 'Show Weather', subtitle: 'Its row, once a place is chosen.'});
        show.set_active(!this._settings.get_strv('hidden-rows').includes('weather'));
        show.connect('notify::active', () => this._toggleIn('hidden-rows', 'weather', !show.get_active()));
        about.add(show);
        const place = new Adw.ActionRow({title: 'Place', subtitle: weatherPlaceSet(config) ? config.place : 'None chosen yet.'});
        about.add(place);
        this._combo(about, 'Units', null, ['Celsius', 'Fahrenheit'], config.units === 'fahrenheit' ? 1 : 0,
            i => saveConfig('weather', {units: i === 1 ? 'fahrenheit' : 'celsius'}));
        page.add(about);

        const text = new Adw.PreferencesGroup({title: 'Row text'});
        this._configSwitch(text, 'weather', 'showTemp', 'Temperature', 'For example 12°.');
        this._configSwitch(text, 'weather', 'showCondition', 'Condition', 'For example Partly cloudy.');
        this._configSwitch(text, 'weather', 'showPlace', 'Place name', 'The city you chose.');
        page.add(text);

        const rotating = new Adw.PreferencesGroup({title: 'Rotating detail'});
        this._configSwitch(rotating, 'weather', 'detailRain', 'Chance of rain', 'Today\'s highest chance.');
        this._configSwitch(rotating, 'weather', 'detailHigh', 'High', 'Today\'s highest temperature.');
        this._configSwitch(rotating, 'weather', 'detailLow', 'Low', 'Today\'s lowest temperature.');
        this._configSwitch(rotating, 'weather', 'detailFeels', 'Feels like', 'The temperature it feels like now.');
        this._configSwitch(rotating, 'weather', 'detailWind', 'Wind', 'The wind speed now.');
        this._combo(rotating, 'Change every', 'Choose Do not rotate to keep showing the first detail you turned on.',
            ['3 seconds', '5 seconds', '10 seconds', 'Do not rotate'], Math.max(0, WEATHER_ROTATE_CHOICES.indexOf(config.rotateSeconds)),
            i => saveConfig('weather', {rotateSeconds: WEATHER_ROTATE_CHOICES[i]}));
        page.add(rotating);

        const find = new Adw.PreferencesGroup({title: 'Search for a place', description: 'Press Enter. Only the place you choose, as coordinates, is sent for the forecast.'});
        const entry = new Adw.EntryRow({title: 'A city, for example London'});
        find.add(entry);
        page.add(find);
        const matches = new Adw.PreferencesGroup({title: 'Matches', visible: false});
        page.add(matches);
        let shown = [];
        const showMatches = list => {
            for (const row of shown)
                matches.remove(row);
            shown = list.map(match => {
                const row = new Adw.ActionRow({title: placeLabel(match), subtitle: `${match.latitude.toFixed(2)}, ${match.longitude.toFixed(2)}`, activatable: true});
                row.add_suffix(new Gtk.Image({icon_name: 'go-next-symbolic'}));
                row.connect('activated', () => {
                    saveConfig('weather', {place: placeLabel(match), latitude: match.latitude, longitude: match.longitude});
                    this._config = mergeConfig(readConfig());
                    place.set_subtitle(placeLabel(match));
                    matches.set_visible(false);
                });
                matches.add(row);
                return row;
            });
            matches.set_visible(list.length > 0);
        };
        entry.connect('entry-activated', () => {
            const text = entry.get_text().trim();
            if (text.length < 2)
                return;
            matches.set_title('Searching…');
            this._weatherGet(geocodeUrl(text), (error, json) => {
                matches.set_title(error ? `Could not search: ${error}` : (parseGeocode(json).length ? 'Matches' : 'No places found'));
                showMatches(error ? [] : parseGeocode(json));
                matches.set_visible(true);
            });
        });

        const check = new Adw.PreferencesGroup();
        const test = new Adw.ActionRow({title: 'Test', subtitle: 'Shows the current reading for the chosen place.'});
        const button = new Gtk.Button({label: 'Test', valign: Gtk.Align.CENTER});
        button.connect('clicked', () => {
            const saved = mergeConfig(readConfig()).weather;
            const url = weatherUrl(saved);
            if (!url) {
                test.set_subtitle('Choose a place first.');
                return;
            }
            test.set_subtitle('Checking…');
            this._weatherGet(url, (error, json) => {
                const weather = error ? null : parseWeather(json);
                test.set_subtitle(weather ? `${saved.place}: ${weatherText(weather, saved)}. ${weatherDetail(weather)}` : `Could not read the forecast${error ? `: ${error}` : ''}.`);
            });
        });
        test.add_suffix(button);
        check.add(test);
        page.add(check);
        return page;
    }

    // Fetches one Open-Meteo address, then calls done(error, json).
    _weatherGet(url, done) {
        const session = new Soup.Session({timeout: 15});
        const msg = Soup.Message.new('GET', url);
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (_s, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                if (msg.get_status() !== 200) {
                    done(`Open-Meteo answered ${msg.get_status()}`, null);
                    return;
                }
                done(null, JSON.parse(new TextDecoder().decode(bytes.get_data())));
            } catch (e) {
                done(e.message, null);
            }
        });
    }

    _spin(group, section, key, title, subtitle, min, max) {
        const row = new Adw.SpinRow({
            title, subtitle, adjustment: new Gtk.Adjustment({lower: min, upper: max, step_increment: 1, value: this._config[section][key]}),
        });
        row.connect('notify::value', debounced(() => saveConfig(section, {[key]: Math.round(row.get_value())})));
        group.add(row);
    }

    _githubPage() {
        const page = this._page('github', 'GitHub', 'software-update-available-symbolic');
        this._guide(page, 'Set up', [
            `<a href="${GLib.markup_escape_text(TOKEN_URL, -1)}">Create a token</a> on GitHub. The page opens with the right access ticked: <tt>repo</tt> and <tt>read:user</tt>.`,
            'Choose an expiry, click <b>Generate token</b> and copy it.',
            'Paste it below. It is saved on this computer only, and sent only to GitHub.',
        ]);
        const account = new Adw.PreferencesGroup({title: 'Account'});
        this._configSwitch(account, 'github', 'enabled', 'Show GitHub', null);
        this._entry(account, 'github', 'token', 'Access token', {secret: true});
        const test = new Adw.ActionRow({title: 'Test connection', subtitle: 'Checks the saved token with GitHub.'});
        const button = new Gtk.Button({label: 'Test', valign: Gtk.Align.CENTER});
        button.connect('clicked', () => this._testGitHub(test));
        test.add_suffix(button);
        account.add(test);
        page.add(account);

        const show = new Adw.PreferencesGroup({title: 'What to show'});
        const defaults = GITHUB_DEFAULTS;
        const option = (key, title, subtitle) => this._switch(show, title, subtitle, () => (this._config.github[key] ?? defaults[key]) !== false,
            v => saveConfig('github', {[key]: v}));
        option('mine', 'My pull requests', 'Your open pull requests, with whether their checks pass.');
        option('actions', 'Failed Actions runs', 'Failed GitHub Actions runs from the repositories you pushed to lately, until a newer run passes.');
        option('drafts', 'Include drafts', 'Off shows only pull requests that are ready for review.');
        option('reviewRequests', 'Review requests', 'Open pull requests where someone asked you to review.');
        page.add(show);
        return page;
    }

    _testGitHub(row) {
        const token = readConfig().github?.token;
        if (!token) {
            row.set_subtitle('Paste a token first.');
            return;
        }
        row.set_subtitle('Checking…');
        const session = new Soup.Session({timeout: 15});
        const msg = Soup.Message.new('POST', `${GITHUB_API}/graphql`);
        msg.get_request_headers().append('Authorization', `Bearer ${token}`);
        msg.get_request_headers().append('User-Agent', 'Noti');
        msg.set_request_body_from_bytes('application/json', new GLib.Bytes(new TextEncoder().encode(JSON.stringify({query: 'query { viewer { login } }'}))));
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (_s, result) => {
            try {
                const bytes = session.send_and_read_finish(result);
                if (msg.get_status() === 401) {
                    row.set_subtitle('GitHub rejected the token.');
                    return;
                }
                const login = JSON.parse(new TextDecoder().decode(bytes.get_data())).data?.viewer?.login;
                row.set_subtitle(login ? `Connected as ${login}.` : 'GitHub did not recognise the token.');
            } catch (e) {
                row.set_subtitle(`Could not connect: ${e.message}`);
            }
        });
    }

    // Looks as the export file names them, read from and written to GSettings.
    _readLooks() {
        const s = this._settings;
        const opacity = s.get_double('opacity');
        return {
            theme: s.get_string('theme'), layout: s.get_string('layout'), showForCalls: s.get_boolean('show-for-calls'),
            corner: s.get_int('corner'), margin: s.get_int('margin'), hiddenRows: s.get_strv('hidden-rows'),
            hideEmpty: s.get_strv('hide-empty-rows'), opacity: opacity >= 0 ? opacity : null,
            borderColor: s.get_string('border-color'), lockedBorderColor: s.get_string('locked-border-color'),
            autoHide: s.get_boolean('auto-hide'), dodgeTyping: s.get_boolean('dodge-typing'), colorIcons: s.get_boolean('color-icons'),
            dnd: {on: s.get_boolean('dnd'), schedule: s.get_boolean('dnd-schedule'), from: s.get_string('dnd-from'), to: s.get_string('dnd-to')},
            quiet: {on: s.get_boolean('quiet-hours'), from: s.get_string('quiet-from'), to: s.get_string('quiet-to')},
            alertRules: this._readJson('alert-rules'), rowOrder: s.get_strv('row-order'), multiplexer: s.get_string('multiplexer'),
            digest: {on: s.get_boolean('digest'), hour: s.get_int('digest-hour'), last: s.get_string('digest-last')},
        };
    }

    _writeLooks(values) {
        const s = this._settings;
        const keys = {
            theme: 'theme', layout: 'layout', autoHide: 'auto-hide', showForCalls: 'show-for-calls', corner: 'corner', margin: 'margin',
            hiddenRows: 'hidden-rows', hideEmpty: 'hide-empty-rows', opacity: 'opacity', borderColor: 'border-color',
            lockedBorderColor: 'locked-border-color', colorIcons: 'color-icons', dodgeTyping: 'dodge-typing', multiplexer: 'multiplexer',
        };
        for (const [name, value] of Object.entries(values)) {
            if (name === 'dnd') {
                s.set_boolean('dnd', value.on);
                s.set_boolean('dnd-schedule', value.schedule);
                s.set_string('dnd-from', value.from);
                s.set_string('dnd-to', value.to);
                continue;
            }
            if (name === 'quiet') {
                s.set_boolean('quiet-hours', value.on);
                s.set_string('quiet-from', value.from);
                s.set_string('quiet-to', value.to);
                continue;
            }
            if (name === 'digest') {
                s.set_boolean('digest', value.on);
                s.set_int('digest-hour', value.hour);
                continue;
            }
            if (name === 'alertRules') {
                s.set_string('alert-rules', JSON.stringify(value));
                continue;
            }
            if (name === 'rowOrder') {
                s.set_strv('row-order', value);
                continue;
            }
            const key = keys[name];
            // A setting this computer has no key for is left out.
            if (!key)
                continue;
            // A restored corner replaces a spot the widget was dragged to, as choosing a corner does.
            if (name === 'corner') {
                s.set_int('x', -1);
                s.set_int('y', -1);
            }
            if (Array.isArray(value))
                s.set_strv(key, value);
            else if (name === 'opacity')
                s.set_double(key, value === null ? -1 : value);
            else if (typeof value === 'boolean')
                s.set_boolean(key, value);
            else if (typeof value === 'number')
                s.set_int(key, value);
            else
                s.set_string(key, value);
        }
    }

    _backupPage() {
        const page = this._page('backup', 'Export and import', 'document-save-symbolic');
        this._guide(page, 'Passwords and tokens', [
            'With Include passwords and tokens off, the file has none, and an import keeps the ones this computer already has.',
            'Turn it on to also save every token, client secret, calendar link and saved sign in. Anyone with the file and its password can use them, so store it safely.',
            'The file is always encrypted with the password you choose. Noti cannot recover a lost password. The same file imports on macOS, Windows and GNOME. This page needs the openssl command.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'Export', description: 'How the widget looks and which integrations are set up, in an encrypted file.'});
        const password = new Adw.PasswordEntryRow({title: 'Password (at least 8 characters)'});
        const again = new Adw.PasswordEntryRow({title: 'Type the password again'});
        const credentials = new Adw.SwitchRow({title: 'Include passwords and tokens', subtitle: 'Off by default.'});
        const exportRow = new Adw.ActionRow({title: 'Export…', subtitle: 'Save the encrypted file.', activatable: true});
        exportRow.connect('activated', () => this._exportSettings(exportRow, password.get_text(), again.get_text(), credentials.get_active()));
        for (const row of [password, again, credentials, exportRow])
            group.add(row);
        page.add(group);
        const importGroup = new Adw.PreferencesGroup({title: 'Import', description: 'Older plain files import without a password.'});
        const unlock = new Adw.PasswordEntryRow({title: 'Password of the file'});
        const importRow = new Adw.ActionRow({title: 'Import…', subtitle: 'Choose a file to restore from.', activatable: true});
        importRow.connect('activated', () => this._importSettings(importRow, unlock.get_text()));
        importGroup.add(unlock);
        importGroup.add(importRow);
        page.add(importGroup);
        this._restoreGroup = new Adw.PreferencesGroup({title: 'This file will restore', visible: false});
        this._restoreRow = new Adw.ActionRow({title: 'Restore', activatable: true});
        const cancelRow = new Adw.ActionRow({title: 'Cancel', activatable: true});
        this._restoreRow.connect('activated', () => this._applyImport(importRow));
        cancelRow.connect('activated', () => {
            this._pendingImport = null;
            this._restoreGroup.set_visible(false);
        });
        this._restoreGroup.add(this._restoreRow);
        this._restoreGroup.add(cancelRow);
        page.add(this._restoreGroup);
        return page;
    }

    _exportSettings(row, password, again, withCredentials) {
        const problem = passwordProblem(password, again);
        if (problem) {
            row.set_subtitle(problem);
            return;
        }
        const dialog = new Gtk.FileDialog({title: 'Export Noti settings', initial_name: `noti-settings.${EXPORT_EXTENSION}`});
        dialog.save(this._window, null, (_d, result) => {
            try {
                const file = dialog.save_finish(result);
                const files = withCredentials ? Object.fromEntries(CREDENTIAL_FILE_NAMES.map(name => [name, savedSignIn(name)])) : null;
                const bundle = makeBundle(this._readLooks(), mergeConfig(readConfig()), this.metadata?.['version-name'] ?? '', files);
                const bytes = opensslExport(false, password, new TextEncoder().encode(`${JSON.stringify(bundle)}\n`));
                file.replace_contents(bytes, null, false, Gio.FileCreateFlags.NONE, null);
                if (file.get_path())
                    GLib.chmod(file.get_path(), 0o600);
                row.set_subtitle(`Exported to an encrypted file${withCredentials ? ', with passwords and tokens' : ''}. Keep the password: it cannot be recovered.`);
            } catch (e) {
                if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    row.set_subtitle(`Could not export: ${e.message}`);
            }
        });
    }

    // Reads and decrypts the chosen file, then shows what it holds. Nothing
    // changes until Restore.
    _importSettings(row, password) {
        this._pendingImport = null;
        this._restoreGroup.set_visible(false);
        const dialog = new Gtk.FileDialog({title: 'Import Noti settings'});
        dialog.open(this._window, null, (_d, result) => {
            try {
                const file = dialog.open_finish(result);
                const bytes = file.load_contents(null)[1];
                if (isEncryptedExport(bytes)) {
                    if (!password)
                        throw new Error('Type the password for this file first.');
                    this._pendingImport = readExport(new TextDecoder().decode(opensslExport(true, password, bytes)));
                } else {
                    this._pendingImport = readBundle(new TextDecoder().decode(bytes));
                }
                this._restoreGroup.set_description(GLib.markup_escape_text(describeImport(this._pendingImport).join('\n'), -1));
                this._restoreGroup.set_visible(true);
                row.set_subtitle('Choose a file to restore from.');
            } catch (e) {
                if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    row.set_subtitle(e.message);
            }
        });
    }

    _applyImport(row) {
        const pending = this._pendingImport;
        this._pendingImport = null;
        this._restoreGroup.set_visible(false);
        if (!pending)
            return;
        try {
            this._writeLooks(pending.settings);
            for (const [section, values] of Object.entries(pending.config))
                saveConfig(section, values);
            for (const [name, value] of Object.entries(pending.files))
                saveSignIn(name, value);
            row.set_subtitle(`Imported${pending.skipped ? `, ${pending.skipped} unknown or invalid values skipped` : ''}.${pending.hasCredentials ? '' : ' Your passwords and tokens are unchanged.'} Close and reopen this window to see them.`);
        } catch (e) {
            row.set_subtitle(`Could not import: ${e.message}`);
        }
    }

    // Pango markup for a guide step written with `code` and [links](https://...).
    _markup(text) {
        return GLib.markup_escape_text(text, -1)
            .replace(/`([^`]+)`/g, '<tt>$1</tt>')
            .replace(/\[([^\]]+)\]\((https:[^)]+)\)/g, '<a href="$2">$1</a>');
    }

    // A page for a token based service, built from core/providers/.
    _providerPage(provider) {
        const key = provider.key;
        const page = this._page(key, provider.name, 'network-server-symbolic');
        this._guide(page, 'Set up', provider.guide.map(step => this._markup(step)));
        const account = new Adw.PreferencesGroup({title: 'Account'});
        this._configSwitch(account, key, 'enabled', `Show ${provider.name}`, null);
        const options = new Adw.PreferencesGroup({title: 'What to show'});
        const lines = [];
        for (const field of provider.fields) {
            if (field.type === 'toggle')
                this._configSwitch(options, key, field.key, field.label, field.hint);
            else if (field.type === 'lines')
                lines.push(field);
            else
                this._entry(account, key, field.key, field.label, {secret: field.secret});
        }
        const test = new Adw.ActionRow({title: 'Test connection', subtitle: `Checks the saved settings with ${provider.name}.`});
        const button = new Gtk.Button({label: 'Test', valign: Gtk.Align.CENTER});
        button.connect('clicked', () => this._testProvider(provider, test));
        test.add_suffix(button);
        account.add(test);
        page.add(account);
        for (const field of lines)
            this._lines(page, key, field.key, field.label, field.hint ?? '');
        if (options.get_first_child() && provider.fields.some(f => f.type === 'toggle'))
            page.add(options);
        return page;
    }

    _testProvider(provider, row) {
        const config = mergeConfig(readConfig())[provider.key];
        let request = null;
        try {
            request = providerConfigured(provider, config) ? provider.requests(config)[0] : null;
        } catch (e) {
            // Settings that cannot work, such as a site address without https://.
            row.set_subtitle(e.message);
            return;
        }
        if (!request) {
            row.set_subtitle('Fill in the required fields first.');
            return;
        }
        row.set_subtitle('Checking…');
        const session = new Soup.Session({timeout: 15});
        const msg = Soup.Message.new(request.method ?? 'GET', request.url);
        for (const [name, value] of Object.entries({'User-Agent': 'Noti', ...(request.headers ?? {})}))
            msg.get_request_headers().append(name, value);
        if (request.body)
            msg.set_request_body_from_bytes('application/json', new GLib.Bytes(new TextEncoder().encode(request.body)));
        session.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, null, (_s, result) => {
            try {
                session.send_and_read_finish(result);
                const status = msg.get_status();
                row.set_subtitle(status >= 200 && status < 300 ? 'Connected.' : providerError(provider, new Error(`answered ${status}`)));
            } catch (e) {
                row.set_subtitle(`Could not connect: ${e.message}`);
            }
        });
    }

    _jenkinsPage() {
        const page = this._page('jenkins', 'Jenkins', 'applications-engineering-symbolic');
        this._guide(page, 'Set up', [
            'Enter your Jenkins address, for example <tt>https://jenkins.example.com</tt>.',
            'To see private jobs, open your Jenkins user page, then <b>Configure</b>, then <b>Add new Token</b>, and paste it below with your user name.',
            'Leave Jobs empty to show every job, or list the ones you want, one per line. Use <tt>folder/job</tt> for jobs inside folders.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'Server'});
        this._entry(group, 'jenkins', 'url', 'Jenkins address');
        this._entry(group, 'jenkins', 'user', 'User name');
        this._entry(group, 'jenkins', 'token', 'API token', {secret: true});
        page.add(group);
        this._lines(page, 'jenkins', 'jobs', 'Jobs', 'One per line. Empty shows all.');
        return page;
    }

    _calendarPage() {
        const page = this._page('calendar', 'Calendar', 'x-office-calendar-symbolic');
        this._guide(page, 'Set up', [
            'Outlook on the web needs nothing more than the Chrome extension: it reads your calendar while an Outlook tab is open.',
            'For any other calendar, find its secret iCal link. In Google Calendar: Settings, your calendar, <b>Secret address in iCal format</b>. In Outlook: Calendar, Share, Publish, then copy the <b>ICS</b> link.',
            'Or use calendar files: <b>Add file</b> takes an exported .ics file, <b>Add folder</b> takes every .ics file in a folder, for example one a sync tool fills. Noti reads them again every minute, so a saved change shows quickly.',
            'Paste links below, one per line, or add files and folders.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'Sources'});
        this._configSwitch(group, 'calendar', 'outlook', 'Outlook on the web', 'Use the meetings the Chrome extension reads from Outlook.');
        page.add(group);
        const view = this._lines(page, 'calendar', 'ics', 'Calendar links, files and folders', 'Treat links like passwords: anyone with one can read your calendar. A path is read from this computer.');
        const add = new Adw.PreferencesGroup({title: 'Add from this computer'});
        const row = new Adw.ActionRow({title: 'A calendar file, or a folder of them', subtitle: 'It is added to the list above.'});
        for (const [label, folder] of [['Add file…', false], ['Add folder…', true]]) {
            const button = new Gtk.Button({label, valign: Gtk.Align.CENTER});
            button.connect('clicked', () => {
                const dialog = new Gtk.FileDialog({title: folder ? 'Choose a folder of calendar files' : 'Choose a calendar file'});
                const done = (_d, result) => {
                    try {
                        const path = (folder ? dialog.select_folder_finish(result) : dialog.open_finish(result)).get_path();
                        const buffer = view.get_buffer();
                        const text = buffer.get_text(buffer.get_start_iter(), buffer.get_end_iter(), false).trim();
                        if (path && !text.split('\n').map(l => l.trim()).includes(path))
                            buffer.set_text(text ? `${text}\n${path}` : path, -1);
                    } catch (e) {
                        if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                            console.error(`noti: ${e.message}`);
                    }
                };
                if (folder)
                    dialog.select_folder(this._window, null, done);
                else
                    dialog.open(this._window, null, done);
            });
            row.add_suffix(button);
        }
        add.add(row);
        page.add(add);
        return page;
    }

    _mstodoPage() {
        const page = this._page('mstodo', 'Microsoft To Do', 'checkbox-checked-symbolic');
        this._guide(page, 'Set up once', [
            `<a href="${MSTODO_REGISTER_URL}">Register an app</a> and name it Noti. For account types choose any organisational directory and personal Microsoft accounts. Leave the redirect address empty and click <b>Register</b>.`,
            'Open <b>Authentication</b>, scroll to <b>Advanced settings</b>, set <b>Allow public client flows</b> to Yes and save.',
            'Open <b>API permissions</b>, click <b>Add a permission</b>, choose <b>Microsoft Graph</b>, <b>Delegated</b>, and tick <b>Tasks.Read</b>.',
            'Copy the <b>Application (client) ID</b> from the Overview page into the field below, then click <b>Sign in</b>. Noti shows a short code, opens Microsoft\'s page and copies the code. Paste it there and approve.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'App'});
        this._entry(group, 'mstodo', 'clientId', 'Application (client) ID');
        this._shellButton(group, 'Microsoft account', 'Opens Microsoft\'s page in your browser.', 'Sign in', 'mstodo');
        page.add(group);
        return page;
    }

    _ticktickPage() {
        const page = this._page('ticktick', 'TickTick', 'emblem-ok-symbolic');
        this._guide(page, 'Set up', [
            '<a href="https://developer.ticktick.com/manage">Open the TickTick developer site</a>, sign in and click <b>New App</b>.',
            `Set its <b>OAuth redirect URL</b> to <tt>http://127.0.0.1:${WEB_PORT_PREFS}/ticktick/callback</tt>, exactly, and save.`,
            'Copy the app\'s client ID and client secret into the fields below.',
            'Click <b>Sign in</b> and approve access in your browser. Noti only asks to read tasks.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'App'});
        this._entry(group, 'ticktick', 'clientId', 'Client ID');
        this._entry(group, 'ticktick', 'clientSecret', 'Client secret', {secret: true});
        this._shellButton(group, 'TickTick account', 'Opens TickTick in your browser.', 'Sign in', 'ticktick');
        page.add(group);
        return page;
    }

    _appsPage() {
        const page = this._page('apps', 'App badges', 'preferences-system-notifications-symbolic');
        const group = new Adw.PreferencesGroup({title: 'Apps', description: 'Unread badges other apps show on their dock icons, such as Slack or Signal.'});
        this._configSwitch(group, 'appBadges', 'enabled', 'Show the Apps row', null);
        page.add(group);
        this._lines(page, 'appBadges', 'ignore', 'Ignore these apps', 'One per line, by desktop file name, such as slack.desktop.');
        return page;
    }
}
