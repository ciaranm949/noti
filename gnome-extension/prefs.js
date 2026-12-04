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
// @include core/github.js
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
// @include core/common.js
// @include core/transfer.js

const TOKEN_URL = GITHUB_TOKEN_URL;
const WEB_PORT_PREFS = 47821;
const PAGE_FILE = () => GLib.build_filenamev([GLib.get_user_cache_dir(), 'noti', 'prefs-page']);
const CONFIG_FILE = () => GLib.build_filenamev([GLib.get_user_config_dir(), 'noti', 'config.json']);
const CORNERS = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];

function readConfig() {
    try {
        return JSON.parse(new TextDecoder().decode(GLib.file_get_contents(CONFIG_FILE())[1]));
    } catch (_e) {
        return {};
    }
}

// Saves values into one section, keeping every other section as it is.
function saveConfig(section, values) {
    const raw = readConfig();
    raw[section] = {...(raw[section] ?? {}), ...values};
    GLib.mkdir_with_parents(GLib.path_get_dirname(CONFIG_FILE()), 0o700);
    GLib.file_set_contents(CONFIG_FILE(), `${JSON.stringify(raw, null, 2)}\n`);
    GLib.chmod(CONFIG_FILE(), 0o600);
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
        window.set_search_enabled(true);

        const pages = {
            appearance: this._appearancePage(),
            rows: this._rowsPage(),
            chrome: this._chromePage(),
            github: this._githubPage(),
            jenkins: this._jenkinsPage(),
            calendar: this._calendarPage(),
            ticktick: this._ticktickPage(),
            apps: this._appsPage(),
            backup: this._backupPage(),
        };
        for (const provider of PROVIDER_LIST)
            pages[provider.key] = this._providerPage(provider);
        for (const page of Object.values(pages))
            window.add(page);

        // The tray menu passes the page to open in a file.
        try {
            const name = new TextDecoder().decode(GLib.file_get_contents(PAGE_FILE())[1]).trim();
            GLib.unlink(PAGE_FILE());
            window.set_visible_page_name(pages[name] ? name : (name === 'integrations' ? 'github' : 'appearance'));
        } catch (_e) {
            // Opened without a page: the first one shows.
        }
    }

    // Building blocks

    _page(name, title, icon) {
        return new Adw.PreferencesPage({name, title, icon_name: icon});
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
    }

    // A colour that can also be "the theme's own".
    _colour(group, title, subtitle, key, fallback) {
        const row = new Adw.ActionRow({title, subtitle});
        const current = this._settings.get_string(key);
        const button = new Gtk.ColorDialogButton({dialog: new Gtk.ColorDialog({with_alpha: false}), valign: Gtk.Align.CENTER,
            sensitive: Boolean(current)});
        button.set_rgba(rgbaOf(current || fallback));
        button.connect('notify::rgba', () => this._settings.set_string(key, hexOf(button.get_rgba())));
        const useTheme = new Gtk.Switch({active: !current, valign: Gtk.Align.CENTER, tooltip_text: 'Use the theme\'s own'});
        useTheme.connect('notify::active', () => {
            button.set_sensitive(!useTheme.get_active());
            this._settings.set_string(key, useTheme.get_active() ? '' : hexOf(button.get_rgba()));
        });
        row.add_suffix(new Gtk.Label({label: 'Theme\'s own', css_classes: ['dim-label']}));
        row.add_suffix(useTheme);
        row.add_suffix(button);
        group.add(row);
    }

    // Pages

    _appearancePage() {
        const page = this._page('appearance', 'Appearance', 'applications-graphics-symbolic');
        const look = new Adw.PreferencesGroup({title: 'Look'});
        const themeIds = Object.keys(THEMES);
        this._combo(look, 'Theme', null, themeIds.map(id => THEMES[id].name), Math.max(0, themeIds.indexOf(this._settings.get_string('theme'))),
            i => this._settings.set_string('theme', themeIds[i]));
        this._combo(look, 'Size', null, ['Big', 'Small'], this._settings.get_string('size') === 'small' ? 1 : 0,
            i => this._settings.set_string('size', i === 1 ? 'small' : 'big'));

        const opacity = new Adw.ActionRow({title: 'Background opacity', subtitle: 'How see through the widget is.'});
        const current = this._settings.get_double('opacity');
        const scale = new Gtk.Scale({orientation: Gtk.Orientation.HORIZONTAL, adjustment: new Gtk.Adjustment({lower: 20, upper: 100, step_increment: 1, value: current >= 0 ? current * 100 : 95}),
            draw_value: true, digits: 0, width_request: 180, valign: Gtk.Align.CENTER, sensitive: current >= 0});
        scale.connect('value-changed', () => this._settings.set_double('opacity', scale.get_value() / 100));
        const useTheme = new Gtk.Switch({active: current < 0, valign: Gtk.Align.CENTER});
        useTheme.connect('notify::active', () => {
            scale.set_sensitive(!useTheme.get_active());
            this._settings.set_double('opacity', useTheme.get_active() ? -1 : scale.get_value() / 100);
        });
        opacity.add_suffix(new Gtk.Label({label: 'Theme\'s own', css_classes: ['dim-label']}));
        opacity.add_suffix(useTheme);
        opacity.add_suffix(scale);
        look.add(opacity);

        this._colour(look, 'Border colour', 'The widget\'s outline.', 'border-color', '#808080');
        this._colour(look, 'Locked border colour', 'The outline while the widget is click through, so you can tell it is locked.', 'locked-border-color', '#5ac8fa');
        this._setting(look, 'Fade while the pointer is over it', 'In click through mode, fade the widget out under the pointer. Off keeps it solid, with only the border showing it is locked.', 'fade-on-hover');
        this._setting(look, 'Show for incoming calls', 'A hidden widget appears while a Teams call rings.', 'show-for-calls');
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
        return page;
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

    _rowsPage() {
        const page = this._page('rows', 'Rows', 'view-list-symbolic');
        const group = new Adw.PreferencesGroup({title: 'Rows', description: 'Choose which rows can appear. A row with nothing to show can also hide until it does.'});
        for (const [key, source] of Object.entries(SOURCES)) {
            const expander = new Adw.ExpanderRow({title: source.name});
            const show = new Adw.SwitchRow({title: 'Show this row'});
            show.set_active(!this._settings.get_strv('hidden-rows').includes(key));
            show.connect('notify::active', () => this._toggleIn('hidden-rows', key, !show.get_active()));
            const empty = new Adw.SwitchRow({title: 'Hide when empty', subtitle: 'No count and nothing running.'});
            empty.set_active(this._settings.get_strv('hide-empty-rows').includes(key));
            empty.connect('notify::active', () => this._toggleIn('hide-empty-rows', key, empty.get_active()));
            expander.add_row(show);
            expander.add_row(empty);
            group.add(expander);
        }
        page.add(group);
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

    _chromePage() {
        const page = this._page('chrome', 'Teams and Outlook', 'mail-unread-symbolic');
        this._guide(page, 'Chrome', [
            'Choose <b>Install Chrome extension…</b> in the Noti tray menu and enter your password once. Chrome adds Noti for Chrome within a minute.',
            'Open Teams or Outlook in Chrome. The tray menu then says the extension is connected.',
            'The extension also sends your Outlook calendar, for the Meetings row.',
        ]);
        return page;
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
            theme: s.get_string('theme'), size: s.get_string('size'), showForCalls: s.get_boolean('show-for-calls'),
            corner: s.get_int('corner'), margin: s.get_int('margin'), hiddenRows: s.get_strv('hidden-rows'),
            hideEmpty: s.get_strv('hide-empty-rows'), opacity: opacity >= 0 ? opacity : null,
            borderColor: s.get_string('border-color'), lockedBorderColor: s.get_string('locked-border-color'),
            fadeOnHover: s.get_boolean('fade-on-hover'),
        };
    }

    _writeLooks(values) {
        const s = this._settings;
        const keys = {
            theme: 'theme', size: 'size', showForCalls: 'show-for-calls', corner: 'corner', margin: 'margin',
            hiddenRows: 'hidden-rows', hideEmpty: 'hide-empty-rows', opacity: 'opacity', borderColor: 'border-color',
            lockedBorderColor: 'locked-border-color', fadeOnHover: 'fade-on-hover',
        };
        for (const [name, value] of Object.entries(values)) {
            const key = keys[name];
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
        this._guide(page, 'Credentials stay put', [
            'Tokens, client secrets and calendar links are never exported.',
            'Importing keeps the credentials this computer already has. Enter them again on a new computer.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'Settings file', description: 'How the widget looks and which integrations are set up.'});
        const exportRow = new Adw.ActionRow({title: 'Export…', subtitle: 'Save your settings to a file.', activatable: true});
        const importRow = new Adw.ActionRow({title: 'Import…', subtitle: 'Load settings from a file.', activatable: true});
        exportRow.connect('activated', () => this._exportSettings(exportRow));
        importRow.connect('activated', () => this._importSettings(importRow));
        group.add(exportRow);
        group.add(importRow);
        page.add(group);
        return page;
    }

    _exportSettings(row) {
        const dialog = new Gtk.FileDialog({title: 'Export Noti settings', initial_name: 'noti-settings.json'});
        dialog.save(this._window, null, (_d, result) => {
            try {
                const file = dialog.save_finish(result);
                const bundle = makeBundle(this._readLooks(), mergeConfig(readConfig()), this.metadata?.['version-name'] ?? '');
                file.replace_contents(new TextEncoder().encode(`${JSON.stringify(bundle, null, 2)}\n`), null, false, Gio.FileCreateFlags.NONE, null);
                row.set_subtitle('Exported. Credentials are not included.');
            } catch (e) {
                if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    row.set_subtitle(`Could not export: ${e.message}`);
            }
        });
    }

    _importSettings(row) {
        const dialog = new Gtk.FileDialog({title: 'Import Noti settings'});
        dialog.open(this._window, null, (_d, result) => {
            try {
                const file = dialog.open_finish(result);
                const text = new TextDecoder().decode(file.load_contents(null)[1]);
                const {settings, config, skipped} = readBundle(text);
                this._writeLooks(settings);
                for (const [section, values] of Object.entries(config))
                    saveConfig(section, values);
                row.set_subtitle(`Imported${skipped ? `, ${skipped} unknown or invalid values skipped` : ''}. Close and reopen this window to see them.`);
            } catch (e) {
                if (!e.matches?.(Gtk.DialogError, Gtk.DialogError.DISMISSED))
                    row.set_subtitle(e.message);
            }
        });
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
        const request = providerConfigured(provider, config) ? provider.requests(config)[0] : null;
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
            'Paste the links below, one per line.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'Sources'});
        this._configSwitch(group, 'calendar', 'outlook', 'Outlook on the web', 'Use the meetings the Chrome extension reads from Outlook.');
        page.add(group);
        this._lines(page, 'calendar', 'ics', 'Calendar links', 'Treat these like passwords: anyone with a link can read your calendar.');
        return page;
    }

    _ticktickPage() {
        const page = this._page('ticktick', 'TickTick', 'emblem-ok-symbolic');
        this._guide(page, 'Set up', [
            '<a href="https://developer.ticktick.com/manage">Open the TickTick developer site</a>, sign in and click <b>New App</b>.',
            `Set its <b>OAuth redirect URL</b> to <tt>http://127.0.0.1:${WEB_PORT_PREFS}/ticktick/callback</tt>, exactly, and save.`,
            'Copy the app\'s client ID and client secret into the fields below.',
            'Choose <b>Integrations</b>, then <b>TickTick</b> in the Noti tray menu and approve access in your browser. Noti only asks to read tasks.',
        ]);
        const group = new Adw.PreferencesGroup({title: 'App'});
        this._entry(group, 'ticktick', 'clientId', 'Client ID');
        this._entry(group, 'ticktick', 'clientSecret', 'Client secret', {secret: true});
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
