import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

// Updates are event driven. This slow poll only recovers from missed events.
const SAFETY_POLL_SECONDS = 30;
const EVENT_DEBOUNCE_MS = 100;
const HERDR_RETRY_SECONDS = 10;
const HERDR_EVENTS = [
    'pane.created', 'pane.closed', 'pane.exited', 'pane.agent_detected', 'pane.updated',
    'pane.focused', 'tab.focused', 'workspace.focused', 'workspace.closed',
    'workspace.created', 'workspace.renamed', 'workspace.updated',
];
// Keyboard shortcuts: [settings key, label in the tray menu].
const SHORTCUTS = [
    ['toggle-hidden', 'Show or hide widget'],
    ['toggle-ghost', 'Click through'],
    ['toggle-teams', 'Teams list'],
    ['toggle-agents', 'Agent list'],
];
const MODIFIER_NAMES = [
    [Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK, 'Super', 'Super'],
    [Clutter.ModifierType.CONTROL_MASK, 'Control', 'Ctrl'],
    [Clutter.ModifierType.MOD1_MASK, 'Alt', 'Alt'],
    [Clutter.ModifierType.SHIFT_MASK, 'Shift', 'Shift'],
];
const HOVER_POLL_MS = 80;
const GHOST_OPACITY = 190;
const DRAG_THRESHOLD = 6;
const SNAP_DISTANCE = 70;
const WEB_PORT = 47821;
const WEB_STALE_SECONDS = 75;
const ARM_PULSE_SECONDS = 8;
const MAX_AGENTS_SHOWN = 12;
// herdr only pushes events for this computer, so saved remote machines are polled.
const REMOTE_POLL_SECONDS = 10;
const REMOTE_TIMEOUT_SECONDS = 8;
const STATUS_ORDER = {blocked: 0, done: 1, working: 2, idle: 3, unknown: 4};
const STATUS_WORDS = {blocked: 'waiting', done: 'done', working: 'running', idle: 'idle', unknown: 'unknown'};
// Each theme gives a background, a text colour and three accents. Every other
// colour is derived, and text drawn on an accent is picked for contrast.
const THEMES = {
    'dark': {name: 'Dark', bg: '#16161c', alpha: 0.92, text: '#ffffff', accent: '#ff9f43', urgent: '#ff5d5d', ok: '#5ac88a', ghost: '#5ac8fa'},
    'light': {name: 'Light', bg: '#f6f6f8', alpha: 0.95, text: '#1c1c22', accent: '#e8710a', urgent: '#d92d2d', ok: '#1f9d55', ghost: '#0a84ff'},
    'glass': {name: 'Glass', bg: '#101018', alpha: 0.55, text: '#ffffff', accent: '#ff9f43', urgent: '#ff5d5d', ok: '#5ac88a', ghost: '#5ac8fa'},
    'midnight': {name: 'Midnight', bg: '#0b1020', alpha: 0.94, text: '#dbe4ff', accent: '#6ea8ff', urgent: '#ff6b81', ok: '#4fd1a5', ghost: '#6ea8ff'},
    'nord': {name: 'Nord', bg: '#2e3440', alpha: 0.95, text: '#eceff4', accent: '#ebcb8b', urgent: '#bf616a', ok: '#a3be8c', ghost: '#88c0d0'},
    'dracula': {name: 'Dracula', bg: '#282a36', alpha: 0.95, text: '#f8f8f2', accent: '#ffb86c', urgent: '#ff5555', ok: '#50fa7b', ghost: '#8be9fd'},
    'solarized-dark': {name: 'Solarized Dark', bg: '#002b36', alpha: 0.95, text: '#93a1a1', accent: '#b58900', urgent: '#dc322f', ok: '#859900', ghost: '#268bd2'},
    'solarized-light': {name: 'Solarized Light', bg: '#fdf6e3', alpha: 0.96, text: '#586e75', accent: '#b58900', urgent: '#dc322f', ok: '#859900', ghost: '#268bd2'},
    'gruvbox-dark': {name: 'Gruvbox Dark', bg: '#282828', alpha: 0.95, text: '#ebdbb2', accent: '#fabd2f', urgent: '#fb4934', ok: '#b8bb26', ghost: '#83a598'},
    'gruvbox-light': {name: 'Gruvbox Light', bg: '#fbf1c7', alpha: 0.96, text: '#3c3836', accent: '#d79921', urgent: '#cc241d', ok: '#98971a', ghost: '#458588'},
    'catppuccin-mocha': {name: 'Catppuccin Mocha', bg: '#1e1e2e', alpha: 0.95, text: '#cdd6f4', accent: '#fab387', urgent: '#f38ba8', ok: '#a6e3a1', ghost: '#89b4fa'},
    'catppuccin-latte': {name: 'Catppuccin Latte', bg: '#eff1f5', alpha: 0.96, text: '#4c4f69', accent: '#fe640b', urgent: '#d20f39', ok: '#40a02b', ghost: '#1e66f5'},
    'tokyo-night': {name: 'Tokyo Night', bg: '#1a1b26', alpha: 0.95, text: '#c0caf5', accent: '#e0af68', urgent: '#f7768e', ok: '#9ece6a', ghost: '#7aa2f7'},
    'rose-pine': {name: 'Rosé Pine', bg: '#191724', alpha: 0.95, text: '#e0def4', accent: '#f6c177', urgent: '#eb6f92', ok: '#9ccfd8', ghost: '#c4a7e7'},
    'monokai': {name: 'Monokai', bg: '#272822', alpha: 0.95, text: '#f8f8f2', accent: '#e6db74', urgent: '#f92672', ok: '#a6e22e', ghost: '#66d9ef'},
    'high-contrast': {name: 'High Contrast', bg: '#000000', alpha: 1, text: '#ffffff', accent: '#ffff00', urgent: '#ff3030', ok: '#00ff7f', ghost: '#00ffff'},
};
const SIZES = {big: 'Big', small: 'Small'};

function parseHex(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgba(hex, alpha) {
    const [r, g, b] = parseHex(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// Picks white or near black text, whichever has the higher contrast ratio.
function contrastOn(hex) {
    const [r, g, b] = parseHex(hex).map(v => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    return 1.05 / (luminance + 0.05) > (luminance + 0.05) / 0.05 ? '#ffffff' : '#111111';
}

function paletteFor(id) {
    const t = THEMES[id] ?? THEMES.dark;
    return {
        bg: rgba(t.bg, t.alpha),
        border: rgba(t.text, 0.14),
        text: t.text,
        dim: rgba(t.text, 0.62),
        faint: rgba(t.text, 0.34),
        accent: t.accent,
        accentText: contrastOn(t.accent),
        urgent: t.urgent,
        urgentText: contrastOn(t.urgent),
        ok: t.ok,
        ghost: t.ghost,
        ghostText: contrastOn(t.ghost),
        okText: contrastOn(t.ok),
    };
}

const UPDATE_CHECK_SECONDS = 6 * 3600;
// Desktop notifications for Teams calls, used when the Chrome extension is
// not connected. A notification that is never dismissed stops ringing here.
const CALL_TEXT = /\b(incoming (video |audio )?call|is calling|calling you|call from)\b/i;
const NOTIFIED_CALL_SECONDS = 60;
const RING_PULSE_MS = 650;
const CALL_QUIET_SECONDS = 5;

// True when version a is newer than b, comparing dotted numbers.
function newerThan(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
        if ((pa[i] || 0) !== (pb[i] || 0))
            return (pa[i] || 0) > (pb[i] || 0);
    }
    return false;
}

const CORNER_NAMES = ['Top left', 'Top right', 'Bottom left', 'Bottom right'];

// Teams and Outlook counts come from the Chrome extension in chrome-extension/.
// Without it, window titles and desktop notifications are used as a fallback.
const SOURCES = {
    teams: {name: 'Teams', icon: 'teams', uri: 'https://teams.microsoft.com', match: /teams/i},
    outlook: {name: 'Outlook', icon: 'outlook', uri: 'https://outlook.office.com/mail', match: /outlook/i},
    agents: {name: 'Agents', icon: 'agents', uri: null, match: null},
};
const WEB_KEYS = ['teams', 'outlook'];

// Runs a command and returns its output. With a timeout, the process is
// killed if it runs longer, for example an SSH call to a machine that is off.
async function run(argv, cancellable, timeoutSeconds = 0) {
    const proc = Gio.Subprocess.new(
        argv, Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
    let timer = 0;
    if (timeoutSeconds > 0) {
        timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSeconds, () => {
            timer = 0;
            proc.force_exit();
            return GLib.SOURCE_REMOVE;
        });
    }
    try {
        const [stdout] = await proc.communicate_utf8_async(null, cancellable);
        if (!proc.get_successful()) {
            const how = proc.get_if_exited() ? `exited with ${proc.get_exit_status()}` : 'was stopped';
            throw new Error(`${argv[0]} ${how}`);
        }
        return stdout ?? '';
    } finally {
        if (timer)
            GLib.source_remove(timer);
    }
}

// Turns herdr agent and workspace lists into the widget's agent records.
// machine is null for this computer, or a saved herdr machine label.
function parseAgents(agentOut, workspaceOut, machine) {
    const labels = new Map();
    try {
        for (const w of JSON.parse(workspaceOut).result.workspaces ?? [])
            labels.set(w.workspace_id, w.label);
    } catch (_e) {
        // Fall back to folder names when workspace names are unavailable.
    }
    return (JSON.parse(agentOut).result.agents ?? []).map(a => ({
        machine,
        pane: a.pane_id,
        status: a.agent_status,
        completion: a.completion_seq ?? null,
        focused: Boolean(a.focused),
        workspace: labels.get(a.workspace_id) || GLib.path_get_basename(a.cwd ?? '') || a.pane_id,
    }));
}

// Teams app bar sections with something new, as the Chrome extension reports them.
function parseSections(value) {
    if (!Array.isArray(value))
        return [];
    return value.slice(0, 12).filter(s => typeof s?.name === 'string' && s.name.trim()).map(s => ({
        name: s.name.trim().slice(0, 30),
        count: Number.isInteger(s.count) && s.count > 0 ? s.count : 0,
        dot: s.dot === true,
    })).filter(s => s.count > 0 || s.dot);
}

// Turns a key press into an accelerator such as <Shift><Super>t. Returns
// null for a key that needs a modifier, so a bare letter cannot take over
// typing. Function keys may stand alone.
function acceleratorFor(keyval, state) {
    let name = Clutter.keyval_name(keyval);
    // A modifier on its own is still being held down for the real key.
    if (!name || /^((Shift|Control|Alt|Super|Meta|Hyper)_[LR]|ISO_Level3_Shift|Caps_Lock|Num_Lock)$/.test(name))
        return null;
    // Shift turns t into T, but accelerators name the unshifted key.
    if (name.length === 1)
        name = name.toLowerCase();
    const mods = MODIFIER_NAMES.filter(([mask]) => state & mask).map(([, id]) => `<${id}>`);
    const needsModifier = !/^F\d+$/.test(name);
    if (needsModifier && !mods.some(m => m !== '<Shift>'))
        return null;
    return `${mods.join('')}${name}`;
}

// <Shift><Super>t becomes Shift+Super+T for the tray menu.
function acceleratorLabel(accelerator) {
    if (!accelerator)
        return 'Off';
    const mods = [...accelerator.matchAll(/<(\w+)>/g)].map(m => m[1]);
    const key = accelerator.replace(/<\w+>/g, '');
    const names = MODIFIER_NAMES.filter(([, id]) => mods.includes(id) ||
        (id === 'Control' && mods.includes('Primary')) || (id === 'Super' && mods.includes('Mod4'))).map(([, , label]) => label);
    return [...names, key.length === 1 ? key.toUpperCase() : key].join('+');
}

function byStatus(a, b) {
    return (STATUS_ORDER[a.status] ?? 9) - (STATUS_ORDER[b.status] ?? 9);
}

function herdrSocketPath() {
    return GLib.build_filenamev([GLib.get_user_config_dir(), 'herdr', 'herdr.sock']);
}

// The shell's PATH often lacks ~/.local/bin, where the herdr installer puts it.
function herdrPath() {
    const local = GLib.build_filenamev([GLib.get_home_dir(), '.local', 'bin', 'herdr']);
    if (GLib.file_test(local, GLib.FileTest.IS_EXECUTABLE))
        return local;
    return GLib.find_program_in_path('herdr');
}

function firstProgram(names) {
    for (const name of names) {
        const path = GLib.find_program_in_path(name);
        if (path)
            return path;
    }
    return null;
}

const HERDR_INSTALL = 'curl -fsSL https://herdr.dev/install.sh | sh';
const CHROME_POLICY = '/etc/opt/chrome/policies/managed/noti.json';
// Each entry is a terminal and the arguments that make it run a command.
const TERMINALS = [
    ['ptyxis', '--'],
    ['gnome-terminal', '--'],
    ['x-terminal-emulator', '-e'],
];

// Reads metadata.json from disk, because the loader's copy is fixed at login.
function readMetadata(dir) {
    const [, bytes] = dir.get_child('metadata.json').load_contents(null);
    return JSON.parse(new TextDecoder().decode(bytes));
}

// A fresh schema source each time, so settings added by an update are found
// without logging out.
function loadSettings(dir, schemaId) {
    const source = Gio.SettingsSchemaSource.new_from_directory(
        dir.get_child('schemas').get_path(), Gio.SettingsSchemaSource.get_default(), false);
    return new Gio.Settings({settings_schema: source.lookup(schemaId, false)});
}

export default class NotiWidget {
    constructor(extension) {
        this.dir = extension.dir;
        this.uuid = extension.uuid;
    }

    enable() {
        this._metadata = readMetadata(this.dir);
        this._settings = loadSettings(this.dir, this._metadata['settings-schema']);
        this._cancellable = new Gio.Cancellable();
        this._timers = [];
        this._rows = {};
        this._minis = {};
        this._state = {};
        this._alerting = false;
        this._hits = new Map();
        this._counts = {teams: 0, outlook: 0, agents: 0};
        this._prevCounts = {teams: 0, outlook: 0, agents: 0};
        this._titleCounts = {teams: 0, outlook: 0};
        this._pending = {teams: new Set(), outlook: new Set()};
        this._web = {teams: {open: false, count: 0, sections: []}, outlook: {open: false, count: 0, sections: []}};
        this._webSeen = 0;
        this._chromeRunning = false;
        this._attention = [];
        this._agents = [];
        this._localAgents = [];
        this._machines = [];
        this._remotes = new Map();
        this._seen = this._loadSeen();
        this._working = 0;
        // Which list shows below the rows: 'agents', 'teams' or null.
        this._openList = null;
        this._sockets = new Set();
        this._pulseArmed = false;
        this._trackedSources = new Set();
        this._hovered = false;
        this._busy = {herdr: false, remotes: false};
        this._update = {state: 'idle', latest: null, error: null};
        this._chromeVersion = null;
        this._notifiedCall = null;
        this._ringing = null;
        this._ringPhase = false;
        this._chromeCommand = null;
        this._laters = {};
        this._agentPanes = [];
        this._subscribedSignature = null;

        this._buildActor();
        this._buildIndicator();
        this._watchNotifications();
        this._startServer();
        this._packChrome().catch(e => console.error(`noti: cannot pack the Chrome extension: ${e.message}`));

        this._settings.connectObject(
            'changed::ghost', () => this._applyMode(),
            'changed::hidden', () => this._applyMode(),
            'changed::show-for-calls', () => this._applyMode(),
            'changed::corner', () => this._reposition(),
            'changed::margin', () => this._reposition(),
            'changed::x', () => this._reposition(),
            'changed::y', () => this._reposition(),
            'changed::size', () => this._refresh(),
            'changed::theme', () => {
                this._dropdownSignature = null;
                this._refresh();
            },
            'changed::hidden-rows', () => this._refresh(),
            this);

        // Shortcuts are off while a menu is open, so the tray menu can
        // record a new one without the old one firing.
        const actions = {
            'toggle-hidden': () => this._toggle('hidden'),
            'toggle-ghost': () => this._toggle('ghost'),
            'toggle-teams': () => this._rowShortcut('teams'),
            'toggle-agents': () => this._rowShortcut('agents'),
        };
        for (const [name] of SHORTCUTS) {
            Main.wm.addKeybinding(name, this._settings, Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, actions[name]);
        }

        this._watchWindows();
        this._every(SAFETY_POLL_SECONDS, () => {
            this._pollHerdr();
            this._pollWindows();
        });
        // Re-evaluates whether the Chrome extension has gone quiet.
        this._every(15, () => this._refresh());
        this._every(REMOTE_POLL_SECONDS, () => this._pollRemotes());
        this._every(UPDATE_CHECK_SECONDS, () => this._checkForUpdates());
        this._armTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ARM_PULSE_SECONDS, () => {
            this._armTimer = 0;
            this._pulseArmed = true;
            this._prevCounts = {...this._counts};
            return GLib.SOURCE_REMOVE;
        });

        Main.layoutManager.connectObject('monitors-changed', () => this._reposition(), this);
        this._applyMode();
        this._refresh();
    }

    disable() {
        this._cancellable.cancel();
        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers = [];
        if (this._armTimer)
            GLib.source_remove(this._armTimer);
        this._armTimer = 0;
        this._stopRinging();
        this._stopHoverWatch();
        for (const id of Object.values(this._laters)) {
            if (id)
                GLib.source_remove(id);
        }
        this._herdrDisconnect();
        global.display.disconnectObject(this);
        for (const actor of global.get_window_actors())
            actor.meta_window.disconnectObject(this);
        if (this._alertTimer)
            GLib.source_remove(this._alertTimer);
        this._alertTimer = 0;
        global.stage.disconnectObject(this);

        for (const connection of this._sockets)
            connection.close(Soup.WebsocketCloseCode.GOING_AWAY, null);
        this._sockets.clear();
        if (this._server) {
            this._server.disconnect();
            this._server = null;
        }

        this._stopRecording();
        for (const [name] of SHORTCUTS)
            Main.wm.removeKeybinding(name);
        Main.layoutManager.disconnectObject(this);
        this._settings.disconnectObject(this);
        for (const source of this._trackedSources)
            source.disconnectObject(this);
        this._trackedSources.clear();
        Main.messageTray.disconnectObject(this);

        this._indicator.destroy();
        this._indicator = null;
        Main.layoutManager.removeChrome(this._actor);
        this._actor.destroy();
        this._actor = null;
        this._settings = null;
        this._rows = {};
        this._hits.clear();
    }

    _every(seconds, fn) {
        fn();
        this._timers.push(GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
            fn();
            return GLib.SOURCE_CONTINUE;
        }));
    }

    // Runs fn once shortly after the first call, merging bursts of events.
    _later(key, ms, fn) {
        if (this._laters[key])
            return;
        this._laters[key] = GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
            this._laters[key] = 0;
            fn();
            return GLib.SOURCE_REMOVE;
        });
    }

    _iconFile(name) {
        return Gio.FileIcon.new(this.dir.get_child('icons').get_child(`${name}-symbolic.svg`));
    }

    _icon(name, extraClass = '', size = 16) {
        return new St.Icon({
            style_class: `noti-icon ${extraClass}`.trim(),
            gicon: this._iconFile(name),
            icon_size: size,
            y_align: Clutter.ActorAlign.CENTER,
        });
    }

    // Small badge with a play icon and the number of running agents.
    _chip() {
        const box = new St.BoxLayout({style_class: 'noti-chip'});
        const icon = this._icon('status-working', '', 10);
        const label = new St.Label({style_class: 'noti-chip-label', y_align: Clutter.ActorAlign.CENTER});
        box.add_child(icon);
        box.add_child(label);
        box.hide();
        return {box, icon, label};
    }

    // Widget

    // Registers an actor as clickable. It stays unreactive in click through mode.
    _hit(actor, onClick) {
        actor.reactive = !this._settings.get_boolean('ghost');
        this._hits.set(actor, onClick);
    }

    _buildActor() {
        this._actor = new St.BoxLayout({style_class: 'noti-widget', vertical: true, reactive: true, track_hover: false});

        this._mini = new St.BoxLayout({style_class: 'noti-mini'});
        this._full = new St.BoxLayout({style_class: 'noti-full', vertical: true});
        this._dropdown = new St.BoxLayout({style_class: 'noti-dropdown', vertical: true});
        this._actor.add_child(this._mini);
        this._actor.add_child(this._full);
        this._actor.add_child(this._dropdown);
        this._dropdown.hide();

        for (const [key, source] of Object.entries(SOURCES)) {
            const row = new St.BoxLayout({style_class: 'noti-row'});
            const icon = this._icon(source.icon);
            const name = new St.Label({style_class: 'noti-name', text: source.name, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            const count = new St.Label({style_class: 'noti-count', text: '0', y_align: Clutter.ActorAlign.CENTER});
            count.set_pivot_point(0.5, 0.5);
            const chip = key === 'agents' ? this._chip() : null;
            row.add_child(icon);
            row.add_child(name);
            if (chip)
                row.add_child(chip.box);
            row.add_child(count);
            this._hit(row, () => this._onRowClick(key));
            this._full.add_child(row);
            this._rows[key] = {row, icon, name, count, chip};

            const box = new St.BoxLayout({style_class: 'noti-mini-item'});
            const miniIcon = this._icon(source.icon);
            const miniChip = key === 'agents' ? this._chip() : null;
            const miniCount = new St.Label({style_class: 'noti-count noti-mini-count', text: '', y_align: Clutter.ActorAlign.CENTER});
            miniCount.set_pivot_point(0.5, 0.5);
            box.add_child(miniIcon);
            if (miniChip)
                box.add_child(miniChip.box);
            box.add_child(miniCount);
            this._hit(box, () => this._onRowClick(key));
            this._mini.add_child(box);
            this._minis[key] = {box, icon: miniIcon, count: miniCount, chip: miniChip};
        }

        this._actor.connect('button-press-event', (_a, event) => this._onPress(event));
        this._actor.connect('notify::width', () => this._reposition());
        this._actor.connect('notify::height', () => this._reposition());

        // Wayland routes input by picking actors, so unreactive actors are
        // click through. affectsInputRegion would only matter on X11.
        Main.layoutManager.addTopChrome(this._actor, {affectsInputRegion: false});
    }

    _statusColor(t, status) {
        return {working: t.ghost, blocked: t.urgent, done: t.ok}[status] ?? t.dim;
    }

    // Lists every agent with its herdr workspace name and a status icon,
    // grouped by machine when remote herdr machines are saved.
    _rebuildDropdown() {
        if (this._openList === 'teams')
            this._rebuildTeamsList();
        else
            this._rebuildAgentList();
    }

    _clearDropdown() {
        for (const child of this._dropdown.get_children()) {
            this._hits.delete(child);
            child.destroy();
        }
    }

    // Lists the Teams sections with something new, such as Activity with a
    // count or Calls with a dot after a missed call, then a way to open Teams.
    _rebuildTeamsList() {
        const theme = this._settings.get_string('theme');
        const sections = this._web.teams.sections ?? [];
        const signature = JSON.stringify(['teams', theme, sections]);
        if (signature === this._dropdownSignature)
            return;
        this._dropdownSignature = signature;
        const t = paletteFor(theme);
        this._clearDropdown();
        this._dropdown.add_child(new St.Label({
            style_class: 'noti-agent-machine', text: sections.length > 0 ? 'TEAMS' : 'TEAMS · NOTHING NEW',
            style: `color: ${t.faint};`,
        }));
        for (const section of sections) {
            this._dropdown.add_child(this._listItem(t, section.name, section.count > 0 ? `${section.count}` : 'new',
                t.accent, 'dot', () => this._openTeamsSection(section.name)));
        }
        this._dropdown.add_child(this._listItem(t, 'Open Teams', '', t.dim, 'teams', () => this._showTeams()));
    }

    _showTeams() {
        this._tellChrome({openTeams: ''});
        this._raiseTeams();
    }

    _listItem(t, text, note, color, iconName, onClick) {
        const item = new St.BoxLayout({style_class: 'noti-agent'});
        const icon = this._icon(iconName, '', 12);
        icon.style = `color: ${color};`;
        const title = new St.Label({
            style_class: 'noti-agent-title', text, x_expand: true,
            y_align: Clutter.ActorAlign.CENTER, style: `color: ${t.text};`,
        });
        title.clutter_text.ellipsize = 3;
        item.add_child(icon);
        item.add_child(title);
        item.add_child(new St.Label({
            style_class: 'noti-agent-status', text: note,
            y_align: Clutter.ActorAlign.CENTER, style: `color: ${color};`,
        }));
        this._hit(item, onClick);
        return item;
    }

    _rebuildAgentList() {
        const theme = this._settings.get_string('theme');
        const groups = [{machine: null, title: 'This computer', online: true, agents: this._localAgents}];
        for (const label of this._machines) {
            const remote = this._remotes.get(label);
            groups.push({machine: label, title: label, online: remote?.online ?? true, agents: remote?.agents ?? []});
        }
        const showHeaders = groups.length > 1;
        const signature = JSON.stringify(['agents', theme, showHeaders, groups.map(g =>
            [g.machine, g.online, g.agents.map(a => [a.pane, a.workspace, a.status])])]);
        if (signature === this._dropdownSignature)
            return;
        this._dropdownSignature = signature;
        const t = paletteFor(theme);
        this._clearDropdown();

        let shown = 0;
        for (const group of groups) {
            if (showHeaders) {
                let note = '';
                if (!group.online)
                    note = ' · offline';
                else if (group.agents.length === 0)
                    note = ' · no agents';
                this._dropdown.add_child(new St.Label({
                    style_class: 'noti-agent-machine', text: `${group.title}${note}`.toUpperCase(),
                    style: `color: ${t.faint};`,
                }));
            }
            for (const agent of [...group.agents].sort(byStatus)) {
                if (shown++ >= MAX_AGENTS_SHOWN)
                    break;
                this._dropdown.add_child(this._agentItem(t, agent));
            }
        }
    }

    _agentItem(t, agent) {
        const color = this._statusColor(t, agent.status);
        const item = new St.BoxLayout({style_class: 'noti-agent'});
        const icon = this._icon(`status-${agent.status === 'unknown' ? 'idle' : agent.status}`, '', 12);
        icon.style = `color: ${color};`;
        const title = new St.Label({
            style_class: 'noti-agent-title', text: agent.workspace, x_expand: true,
            y_align: Clutter.ActorAlign.CENTER, style: `color: ${t.text};`,
        });
        title.clutter_text.ellipsize = 3;
        item.add_child(icon);
        item.add_child(title);
        item.add_child(new St.Label({
            style_class: 'noti-agent-status', text: STATUS_WORDS[agent.status] ?? agent.status,
            y_align: Clutter.ActorAlign.CENTER, style: `color: ${color};`,
        }));
        this._hit(item, () => this._focusAgent(agent));
        return item;
    }

    async _focusAgent(agent) {
        const herdr = herdrPath();
        if (!herdr)
            return;
        if (agent.completion !== null) {
            this._markSeen(agent);
            this._mergeAgents();
            this._refresh();
        }
        const machine = agent.machine ? ['--machine', agent.machine] : [];
        try {
            await run([herdr, ...machine, 'agent', 'focus', agent.pane], this._cancellable, REMOTE_TIMEOUT_SECONDS);
        } catch (e) {
            console.error(`noti: herdr focus failed: ${e.message}`);
        }
    }

    _reposition() {
        if (!this._actor)
            return;
        const monitor = Main.layoutManager.primaryMonitor;
        if (!monitor)
            return;
        const savedX = this._settings.get_int('x');
        const savedY = this._settings.get_int('y');
        if (savedX >= 0 && savedY >= 0) {
            this._moveTo(savedX, savedY);
            return;
        }
        const margin = this._settings.get_int('margin');
        const corner = this._settings.get_int('corner');
        const [w, h] = this._actor.get_size();
        const right = corner === 1 || corner === 3;
        const bottom = corner === 2 || corner === 3;
        this._actor.set_position(
            Math.round(right ? monitor.x + monitor.width - w - margin : monitor.x + margin),
            Math.round(bottom ? monitor.y + monitor.height - h - margin : monitor.y + margin));
    }

    _toggle(key) {
        this._settings.set_boolean(key, !this._settings.get_boolean(key));
        // Toggling click through while hidden should reveal the widget.
        if (key === 'ghost' && this._settings.get_boolean('hidden'))
            this._settings.set_boolean('hidden', false);
    }

    _applyMode() {
        if (!this._actor)
            return;
        const hidden = this._settings.get_boolean('hidden');
        const ghost = this._settings.get_boolean('ghost');
        // An incoming call shows the widget even when it is hidden.
        this._actor.visible = !hidden || Boolean(this._ringing && this._settings.get_boolean('show-for-calls'));
        // Every clickable child must be unreactive too, or it would catch clicks.
        this._actor.reactive = !ghost;
        for (const actor of this._hits.keys())
            actor.reactive = !ghost;
        this._paint();
        this._actor.remove_all_transitions();
        this._hovered = false;
        this._actor.opacity = ghost ? GHOST_OPACITY : 255;
        if (ghost && !hidden)
            this._startHoverWatch();
        else
            this._stopHoverWatch();
        this._reposition();
        this._syncMenu?.();
    }

    // Unreactive actors get no enter events, so poll the pointer instead.
    _startHoverWatch() {
        if (this._hoverTimer)
            return;
        this._hoverTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, HOVER_POLL_MS, () => {
            const [x, y] = global.get_pointer();
            const [ax, ay] = this._actor.get_transformed_position();
            const [aw, ah] = this._actor.get_transformed_size();
            const inside = x >= ax && x <= ax + aw && y >= ay && y <= ay + ah;
            if (inside !== this._hovered) {
                this._hovered = inside;
                this._actor.ease({
                    opacity: inside ? 0 : GHOST_OPACITY,
                    duration: 120,
                    mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                });
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopHoverWatch() {
        if (this._hoverTimer) {
            GLib.source_remove(this._hoverTimer);
            this._hoverTimer = 0;
        }
    }

    // Press starts a possible drag. If the pointer barely moves before release
    // it counts as a click on whatever clickable actor was under it.
    _onPress(event) {
        const button = event.get_button();
        if (button === Clutter.BUTTON_SECONDARY) {
            this._toggle('ghost');
            return Clutter.EVENT_STOP;
        }
        if (button !== Clutter.BUTTON_PRIMARY)
            return Clutter.EVENT_PROPAGATE;

        const [px, py] = global.get_pointer();
        const [ax, ay] = this._actor.get_position();
        let onClick = null;
        // Clutter 14 no longer fills in event.get_source(); ask the stage instead.
        for (let node = global.stage.get_event_actor(event); node && !onClick; node = node.get_parent())
            onClick = this._hits.get(node) ?? null;
        let dragging = false;

        global.stage.connectObject(
            'motion-event', () => {
                const [x, y] = global.get_pointer();
                if (!dragging && Math.hypot(x - px, y - py) > DRAG_THRESHOLD)
                    dragging = true;
                if (dragging)
                    this._moveTo(ax + x - px, ay + y - py);
                return Clutter.EVENT_PROPAGATE;
            },
            'button-release-event', () => {
                global.stage.disconnectObject(this);
                if (dragging)
                    this._finishDrag();
                else
                    onClick?.();
                return Clutter.EVENT_PROPAGATE;
            },
            this);
        return Clutter.EVENT_STOP;
    }

    _moveTo(x, y) {
        const monitor = Main.layoutManager.primaryMonitor;
        const [w, h] = this._actor.get_size();
        this._actor.set_position(
            Math.round(Math.min(Math.max(x, monitor.x), monitor.x + monitor.width - w)),
            Math.round(Math.min(Math.max(y, monitor.y), monitor.y + monitor.height - h)));
    }

    // Snap to a corner when dropped near one, otherwise remember the spot.
    _finishDrag() {
        const monitor = Main.layoutManager.primaryMonitor;
        const [x, y] = this._actor.get_position();
        const [w, h] = this._actor.get_size();
        const left = x - monitor.x;
        const right = monitor.x + monitor.width - (x + w);
        const top = y - monitor.y;
        const bottom = monitor.y + monitor.height - (y + h);
        const nearX = Math.min(left, right) < SNAP_DISTANCE;
        const nearY = Math.min(top, bottom) < SNAP_DISTANCE;
        if (nearX && nearY) {
            const corner = (bottom < top ? 2 : 0) + (right < left ? 1 : 0);
            this._snapTo(corner);
        } else {
            this._settings.set_int('x', x);
            this._settings.set_int('y', y);
        }
    }

    _snapTo(corner) {
        this._settings.set_int('x', -1);
        this._settings.set_int('y', -1);
        this._settings.set_int('corner', corner);
        this._reposition();
    }

    _onRowClick(key) {
        if (key === 'agents') {
            this._toggleList('agents');
            return;
        }
        if (key === 'teams' && this._ringing) {
            this._showCall();
            return;
        }
        // With the Chrome extension connected, Teams lists its sections.
        if (key === 'teams' && this._webMode() === 'live' && this._web.teams.open) {
            this._toggleList('teams');
            return;
        }
        this._pending[key].clear();
        this._refresh();
        Gio.AppInfo.launch_default_for_uri(SOURCES[key].uri, global.create_app_launch_context(0, -1));
    }

    // A shortcut does what clicking the row does, showing the widget first
    // if it is hidden.
    _rowShortcut(key) {
        if (this._settings.get_boolean('hidden'))
            this._settings.set_boolean('hidden', false);
        this._onRowClick(key);
    }

    _toggleList(name) {
        this._openList = this._openList === name ? null : name;
        this._refresh();
    }

    // Sends a command to the Chrome extension. Connected extensions get it at
    // once over their socket; others get it in the reply to their next report.
    _tellChrome(command) {
        this._chromeCommand = {...this._chromeCommand, ...command};
        const text = JSON.stringify(command);
        for (const connection of this._sockets) {
            if (connection.get_state() === Soup.WebsocketState.OPEN) {
                connection.send_text(text);
                this._chromeCommand = null;
            }
        }
    }

    // Opens a Teams section, such as Calls, in the Teams tab.
    _openTeamsSection(name) {
        this._tellChrome({openTeams: name});
        this._raiseTeams();
    }

    // Brings the ringing Teams tab forward. The Chrome extension switches to
    // the tab, and the shell then raises that Chrome window.
    _showCall() {
        this._tellChrome({focusCall: true});
        this._raiseTeams();
    }

    _raiseTeams() {
        const raise = () => {
            const win = global.get_window_actors().map(a => a.meta_window).find(w =>
                /chrome|chromium/i.test(w.get_wm_class() ?? '') && /teams/i.test(w.get_title() ?? ''));
            if (win)
                Main.activateWindow(win);
            return GLib.SOURCE_REMOVE;
        };
        raise();
        this._later('raise-teams', 1500, raise);
    }

    // The ringing call, from the Teams page when the Chrome extension is
    // connected, otherwise from a desktop notification.
    _currentCall() {
        // A ringing tab reports every second, so a quiet one has stopped.
        const quiet = (GLib.get_monotonic_time() - this._webSeen) / 1e6;
        if (this._webMode() === 'live' && this._web.teams.open && this._web.teams.call && quiet < CALL_QUIET_SECONDS)
            return this._web.teams.call;
        const notified = this._notifiedCall;
        if (notified && (GLib.get_monotonic_time() - notified.at) / 1e6 < NOTIFIED_CALL_SECONDS)
            return {caller: notified.caller};
        return null;
    }

    _startRinging() {
        if (this._ringTimer)
            return;
        this._ringTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, RING_PULSE_MS, () => {
            if (!this._currentCall()) {
                // The call ended without a report, for example Chrome closed.
                this._ringTimer = 0;
                this._ringPhase = false;
                this._refresh();
                return GLib.SOURCE_REMOVE;
            }
            this._ringPhase = !this._ringPhase;
            this._paint();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopRinging() {
        if (this._ringTimer)
            GLib.source_remove(this._ringTimer);
        this._ringTimer = 0;
        this._ringPhase = false;
    }

    // State

    _webMode() {
        const age = (GLib.get_monotonic_time() - this._webSeen) / 1e6;
        if (this._webSeen && age < WEB_STALE_SECONDS)
            return 'live';
        // The extension has reported before but is silent and Chrome is gone,
        // so the tabs are known to be closed.
        if (this._settings.get_boolean('browser-ext-seen') && !this._chromeRunning)
            return 'chrome-closed';
        return 'unknown';
    }

    _isClosed(key) {
        const mode = this._webMode();
        return mode === 'chrome-closed' || (mode === 'live' && !this._web[key].open);
    }

    _countFor(key) {
        if (key === 'agents')
            return this._attention.length;
        const mode = this._webMode();
        if (this._isClosed(key))
            return 0;
        if (mode === 'live')
            return this._web[key].count;
        return Math.max(this._titleCounts[key], this._pending[key].size);
    }

    _refresh() {
        if (!this._actor)
            return;
        const hiddenRows = this._settings.get_strv('hidden-rows');
        const small = this._settings.get_string('size') === 'small';
        let total = 0;
        const call = this._currentCall();
        const wasRinging = Boolean(this._ringing);
        this._ringing = call;
        for (const key of Object.keys(SOURCES)) {
            const visible = !hiddenRows.includes(key);
            const closed = key !== 'agents' && this._isClosed(key);
            const n = this._countFor(key);
            this._counts[key] = n;
            if (visible && !closed)
                total += n;

            let kind = 'idle';
            if (key === 'teams' && call)
                kind = 'ringing';
            else if (closed)
                kind = 'closed';
            else if (n > 0)
                kind = key === 'agents' ? 'urgent' : 'active';
            else if (key === 'agents' && this._working > 0)
                kind = 'running';
            this._state[key] = {kind};

            const {row, count, chip} = this._rows[key];
            const mini = this._minis[key];
            row.visible = visible;
            mini.box.visible = visible;
            count.text = closed ? '–' : (n > 99 ? '99+' : `${n}`);
            mini.count.visible = n > 0 && !closed;
            mini.count.text = n > 99 ? '99+' : `${n}`;
            if (kind === 'ringing') {
                count.text = 'CALL';
                mini.count.visible = true;
                mini.count.text = 'CALL';
            }
            if (key === 'teams')
                this._showRinging(call);
            if (chip) {
                chip.box.visible = this._working > 0;
                chip.label.text = `${this._working}`;
                mini.chip.box.visible = this._working > 0;
                mini.chip.label.text = `${this._working}`;
            }

            if (this._pulseArmed && visible && n > this._prevCounts[key])
                this._pulse(key);
            this._prevCounts[key] = n;
        }

        if (call && !wasRinging) {
            this._startRinging();
            this._applyMode();
        } else if (!call && wasRinging) {
            this._stopRinging();
            this._applyMode();
        }

        this._full.visible = !small;
        this._mini.visible = small;
        if (small)
            this._actor.add_style_class_name('small');
        else
            this._actor.remove_style_class_name('small');

        if (this._openList === 'agents' && this._agents.length === 0)
            this._openList = null;
        if (this._openList === 'teams' && (call || this._isClosed('teams') || this._webMode() !== 'live'))
            this._openList = null;
        if (this._openList)
            this._rebuildDropdown();
        this._dropdown.visible = Boolean(this._openList) && !hiddenRows.includes(this._openList);

        this._paint();
        this._indicatorLabel.text = total > 0 ? `${total}` : '';
        this._syncMenu?.();
    }

    // Swaps the Teams row to a phone icon and the caller's name while ringing.
    _showRinging(call) {
        const ringing = Boolean(call);
        if (ringing === this._rowShowsCall && (!ringing || call.caller === this._rowCaller))
            return;
        this._rowShowsCall = ringing;
        this._rowCaller = call?.caller;
        const icon = this._iconFile(ringing ? 'call' : SOURCES.teams.icon);
        this._rows.teams.icon.gicon = icon;
        this._minis.teams.icon.gicon = icon;
        this._rows.teams.name.text = ringing ? (call.caller || 'Incoming call') : SOURCES.teams.name;
        this._rows.teams.name.clutter_text.ellipsize = 3;
    }

    // Colours are set inline from the theme, so the stylesheet only has layout.
    _paint() {
        const t = paletteFor(this._settings.get_string('theme'));
        const ghost = this._settings.get_boolean('ghost');
        // The border doubles as the click through indicator.
        let border = ghost ? t.ghost : t.border;
        if (this._alerting)
            border = t.accent;
        if (this._ringing && this._ringPhase)
            border = t.ok;
        this._actor.style = `background-color: ${t.bg}; border-color: ${border};`;
        const looks = {
            idle: {icon: t.dim, name: t.dim, badge: 'transparent', badgeText: t.dim},
            running: {icon: t.ghost, name: t.text, badge: 'transparent', badgeText: t.dim},
            active: {icon: t.accent, name: t.text, badge: t.accent, badgeText: t.accentText},
            urgent: {icon: t.urgent, name: t.text, badge: t.urgent, badgeText: t.urgentText},
            closed: {icon: t.faint, name: t.faint, badge: 'transparent', badgeText: t.faint, strike: true},
            ringing: {icon: this._ringPhase ? t.text : t.ok, name: t.text, badge: t.ok, badgeText: t.okText},
        };
        for (const key of Object.keys(SOURCES)) {
            if (!this._state[key])
                continue;
            const look = looks[this._state[key].kind];
            const badge = `color: ${look.badgeText}; background-color: ${look.badge};`;
            const {icon, name, count, chip} = this._rows[key];
            icon.style = `color: ${look.icon};`;
            name.style = `color: ${look.name};${look.strike ? ' text-decoration: line-through;' : ''}`;
            count.style = badge;
            this._minis[key].icon.style = `color: ${look.icon};`;
            this._minis[key].count.style = badge;
            for (const c of [chip, this._minis[key].chip]) {
                if (!c)
                    continue;
                c.box.style = `background-color: ${t.ghost};`;
                c.icon.style = `color: ${t.ghostText};`;
                c.label.style = `color: ${t.ghostText};`;
            }
        }
    }

    _pulse(key) {
        for (const count of [this._rows[key].count, this._minis[key].count]) {
            count.remove_all_transitions();
            count.ease({
                scale_x: 1.5, scale_y: 1.5, duration: 160, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
                onComplete: () => count.ease({
                    scale_x: 1, scale_y: 1, duration: 260, mode: Clutter.AnimationMode.EASE_OUT_BOUNCE,
                }),
            });
        }
        this._alerting = true;
        if (this._alertTimer)
            GLib.source_remove(this._alertTimer);
        this._alertTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1800, () => {
            this._alerting = false;
            this._alertTimer = 0;
            this._paint();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Tray icon

    _buildIndicator() {
        this._indicator = new PanelMenu.Button(0.0, 'Noti', false);
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        box.add_child(new St.Icon({icon_name: 'preferences-system-notifications-symbolic', style_class: 'system-status-icon'}));
        this._indicatorLabel = new St.Label({text: '', y_align: Clutter.ActorAlign.CENTER});
        box.add_child(this._indicatorLabel);
        this._indicator.add_child(box);

        const menu = this._indicator.menu;
        const switches = {};
        const radios = [];
        // Overriding activate keeps the menu open after a click.
        const addSwitch = (target, label, key, onToggle) => {
            const item = new PopupMenu.PopupSwitchMenuItem(label, false);
            item.connect('toggled', (_i, state) => onToggle(state));
            item.activate = () => item.toggle();
            target.addMenuItem(item);
            switches[key] = item;
        };
        const addRadio = (target, label, setting, id) => {
            const item = new PopupMenu.PopupMenuItem(label);
            item.activate = () => this._settings.set_string(setting, id);
            target.addMenuItem(item);
            radios.push({item, setting, id});
        };

        addSwitch(menu, 'Show widget', 'show', state => this._settings.set_boolean('hidden', !state));
        addSwitch(menu, 'Click through', 'ghost', state => this._settings.set_boolean('ghost', state));
        addSwitch(menu, 'Show for incoming calls', 'calls', state => this._settings.set_boolean('show-for-calls', state));

        const size = new PopupMenu.PopupSubMenuMenuItem('Size');
        for (const [id, label] of Object.entries(SIZES))
            addRadio(size.menu, label, 'size', id);
        menu.addMenuItem(size);

        const theme = new PopupMenu.PopupSubMenuMenuItem('Theme');
        for (const [id, {name}] of Object.entries(THEMES))
            addRadio(theme.menu, name, 'theme', id);
        menu.addMenuItem(theme);

        const rows = new PopupMenu.PopupSubMenuMenuItem('Rows');
        for (const [key, source] of Object.entries(SOURCES)) {
            addSwitch(rows.menu, source.name, `row-${key}`, state => {
                const hidden = new Set(this._settings.get_strv('hidden-rows'));
                if (state)
                    hidden.delete(key);
                else
                    hidden.add(key);
                this._settings.set_strv('hidden-rows', [...hidden]);
            });
        }
        menu.addMenuItem(rows);

        const corners = new PopupMenu.PopupSubMenuMenuItem('Move to corner');
        CORNER_NAMES.forEach((name, corner) => {
            const item = new PopupMenu.PopupMenuItem(name);
            item.activate = () => this._snapTo(corner);
            corners.menu.addMenuItem(item);
        });
        menu.addMenuItem(corners);

        const keys = new PopupMenu.PopupSubMenuMenuItem('Keyboard shortcuts');
        this._shortcutItems = SHORTCUTS.map(([name, label]) => {
            const item = new PopupMenu.PopupMenuItem(label);
            const keysLabel = new St.Label({
                style_class: 'noti-accel', x_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.CENTER,
                opacity: 170,
            });
            item.add_child(keysLabel);
            item.activate = () => this._recordShortcut(name);
            keys.menu.addMenuItem(item);
            return {name, keysLabel};
        });
        this._shortcutHint = new PopupMenu.PopupMenuItem('', {reactive: false});
        this._shortcutHint.label.add_style_class_name('noti-accel-hint');
        this._shortcutHint.label.opacity = 170;
        keys.menu.addMenuItem(this._shortcutHint);
        menu.addMenuItem(keys);
        this._shortcutMenu = keys;

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._statusItem = new PopupMenu.PopupMenuItem('', {reactive: false});
        menu.addMenuItem(this._statusItem);
        this._chromeItem = menu.addAction('Install Chrome extension…', () => this._installChrome());
        this._herdrItem = menu.addAction('Install herdr…', () => this._installHerdr());

        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this._versionItem = new PopupMenu.PopupMenuItem('', {reactive: false});
        menu.addMenuItem(this._versionItem);
        this._updateItem = new PopupMenu.PopupMenuItem('');
        this._updateItem.activate = () => {
            if (this._update.state === 'available')
                this._installUpdate();
            else
                this._checkForUpdates();
        };
        menu.addMenuItem(this._updateItem);

        this._syncMenu = () => {
            if (!this._indicator)
                return;
            const hiddenRows = this._settings.get_strv('hidden-rows');
            switches.show.setToggleState(!this._settings.get_boolean('hidden'));
            switches.ghost.setToggleState(this._settings.get_boolean('ghost'));
            switches.calls.setToggleState(this._settings.get_boolean('show-for-calls'));
            for (const key of Object.keys(SOURCES))
                switches[`row-${key}`].setToggleState(!hiddenRows.includes(key));
            for (const {item, setting, id} of radios) {
                item.setOrnament(this._settings.get_string(setting) === id
                    ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);
            }
            const labels = {
                live: 'Chrome extension: connected',
                'chrome-closed': 'Chrome is closed',
                unknown: 'Chrome extension: not connected',
            };
            let status = labels[this._webMode()];
            if (this._webMode() === 'live' && this._chromeVersion !== this._metadata['version-name'])
                status = 'Chrome extension: outdated, reload it';
            this._statusItem.label.text = status;
            for (const {name, keysLabel} of this._shortcutItems) {
                keysLabel.text = this._recording === name
                    ? 'Press keys…' : acceleratorLabel(this._settings.get_strv(name)[0]);
            }
            this._shortcutHint.label.text = this._recording
                ? 'Esc cancels, Backspace turns it off' : 'Click one to change it';
            this._herdrItem.visible = Boolean(this._herdrMissing);
            this._chromeItem.visible = !this._chromePolicyOk;

            const version = this._metadata['version-name'];
            const update = this._update;
            const notes = {
                idle: '',
                checking: ' · checking…',
                current: ' · up to date',
                available: ` · ${update.latest} available`,
                installing: ` · installing ${update.latest}…`,
                'no-gh': ' · update checks need the GitHub CLI',
                error: ' · update check failed',
            };
            this._versionItem.label.text = `Version ${version}${notes[update.state]}`;
            this._updateItem.label.text = update.state === 'available'
                ? `Install update ${update.latest}` : 'Check for updates';
            this._updateItem.visible = update.state !== 'checking' && update.state !== 'installing';
        };

        menu.connect('open-state-changed', (_m, open) => {
            if (open)
                this._checkChromePolicy();
            else
                this._stopRecording();
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    // Waits for the next key press in the open tray menu and saves it as the
    // shortcut. The menu holds the keyboard, so its events are read there.
    _recordShortcut(name) {
        this._stopRecording();
        this._recording = name;
        const actor = this._indicator.menu.actor;
        this._recordHandler = actor.connect('captured-event', (_a, event) => {
            if (event.type() !== Clutter.EventType.KEY_PRESS)
                return Clutter.EVENT_PROPAGATE;
            const keyval = event.get_key_symbol();
            const state = event.get_state();
            const modifiers = MODIFIER_NAMES.some(([mask]) => state & mask);
            if (keyval === Clutter.KEY_Escape && !modifiers) {
                this._stopRecording();
            } else if (keyval === Clutter.KEY_BackSpace && !modifiers) {
                this._settings.set_strv(name, []);
                this._stopRecording();
            } else {
                const accelerator = acceleratorFor(keyval, state);
                if (accelerator) {
                    this._settings.set_strv(name, [accelerator]);
                    this._stopRecording();
                }
            }
            // Modifier keys alone, and keys that need a modifier, keep waiting.
            return Clutter.EVENT_STOP;
        });
        this._syncMenu?.();
    }

    _stopRecording() {
        if (this._recordHandler)
            this._indicator?.menu.actor.disconnect(this._recordHandler);
        this._recordHandler = 0;
        this._recording = null;
        this._syncMenu?.();
    }

    // Updates. The repository is private, so releases are read through the
    // GitHub CLI, which carries the user's login.

    _repo() {
        return (this._metadata.url ?? '').match(/github\.com\/([^/]+\/[^/]+?)(\.git)?\/?$/)?.[1] ?? null;
    }

    _setUpdate(state, extra = {}) {
        this._update = {...this._update, state, ...extra};
        this._syncMenu?.();
    }

    async _checkForUpdates() {
        if (this._update.state === 'checking' || this._update.state === 'installing')
            return;
        const gh = firstProgram(['gh']);
        const repo = this._repo();
        if (!gh || !repo) {
            this._setUpdate('no-gh');
            return;
        }
        this._setUpdate('checking');
        try {
            const out = await run([gh, 'release', 'view', '--repo', repo, '--json', 'tagName', '--jq', '.tagName'], this._cancellable);
            const latest = out.trim().replace(/^v/, '');
            if (!newerThan(latest, this._metadata['version-name'])) {
                this._setUpdate('current');
                return;
            }
            this._setUpdate('available', {latest});
            if (this._settings.get_string('notified-version') !== latest) {
                this._settings.set_string('notified-version', latest);
                Main.notify('Noti update', `Version ${latest} is available. Install it from the tray menu.`);
            }
        } catch (e) {
            if (!this._cancellable.is_cancelled()) {
                console.error(`noti: update check failed: ${e.message}`);
                this._setUpdate('error');
            }
        }
    }

    async _installUpdate() {
        const latest = this._update.latest;
        const gh = firstProgram(['gh']);
        const tool = firstProgram(['gnome-extensions']);
        if (!gh || !tool)
            return;
        this._setUpdate('installing');
        const folder = GLib.dir_make_tmp('noti-XXXXXX');
        const zip = GLib.build_filenamev([folder, `${this.uuid}.shell-extension.zip`]);
        try {
            await run([gh, 'release', 'download', `v${latest}`, '--repo', this._repo(),
                '--pattern', `${this.uuid}.shell-extension.zip`, '--dir', folder], this._cancellable);
            await run([tool, 'install', '--force', zip], this._cancellable);
        } catch (e) {
            console.error(`noti: update failed: ${e.message}`);
            this._setUpdate('error');
            return;
        } finally {
            for (const path of [zip, folder]) {
                try {
                    Gio.File.new_for_path(path).delete(null);
                } catch (_e) {
                    // Already gone, or the download never created it.
                }
            }
        }
        Main.notify('Noti updated', `Version ${latest} is installed and running.`);
        // Reloading builds a new loader, which imports the new widget code.
        // Done from an idle callback because it tears down this object.
        const uuid = this.uuid;
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            const extension = Main.extensionManager.lookup(uuid);
            if (extension)
                Main.extensionManager.reloadExtension(extension);
            return GLib.SOURCE_REMOVE;
        });
    }

    // Setup

    // Chrome installs extensions that are not in its store only when a policy
    // lists them. Noti packs and signs its Chrome extension with a key kept on
    // this computer, serves it from its local server, and adds that policy.

    _chromeDir() {
        return GLib.build_filenamev([GLib.get_user_data_dir(), 'noti', 'chrome']);
    }

    // Builds or refreshes the signed package, and returns its extension ID.
    async _packChrome() {
        const packer = this.dir.get_child('chrome-pack.py').get_path();
        const source = this.dir.get_child('chrome-extension').get_path();
        const out = await run(['python3', '-I', packer, source, this._chromeDir()], this._cancellable, 60);
        this._chromeId = out.trim();
        this._checkChromePolicy();
        return this._chromeId;
    }

    _checkChromePolicy() {
        try {
            const [, bytes] = GLib.file_get_contents(CHROME_POLICY);
            this._chromePolicyOk = Boolean(this._chromeId) && new TextDecoder().decode(bytes).includes(this._chromeId);
        } catch (_e) {
            this._chromePolicyOk = false;
        }
        this._syncMenu?.();
    }

    async _installChrome() {
        const pkexec = firstProgram(['pkexec']);
        if (!pkexec) {
            Main.notify('Noti', 'Cannot install the Chrome extension: pkexec is missing. Run install.sh instead.');
            return;
        }
        let id;
        try {
            id = await this._packChrome();
        } catch (e) {
            console.error(`noti: cannot pack the Chrome extension: ${e.message}`);
            Main.notify('Noti', 'Could not prepare the Chrome extension. Check that python3 and openssl are installed.');
            return;
        }
        const helper = this.dir.get_child('chrome-policy.sh').get_path();
        try {
            // pkexec shows the system password prompt, because the policy lives in /etc.
            await run([pkexec, '/bin/sh', helper, 'install', id], this._cancellable);
        } catch (e) {
            if (!this._cancellable.is_cancelled())
                Main.notify('Noti', 'The Chrome extension was not installed, because authentication was cancelled or failed.');
            return;
        }
        this._checkChromePolicy();
        Main.notify('Installing Noti for Chrome',
            'Chrome adds it within a minute; restart Chrome if it does not. ' +
            'Chrome then says it is managed by your organisation, because Noti installs it through a Chrome policy.');
    }

    _serveChrome(msg, path) {
        const files = {
            '/chrome/updates.xml': ['updates.xml', 'application/xml'],
            '/chrome/noti.crx': ['noti.crx', 'application/x-chrome-extension'],
        };
        const file = files[path];
        if (msg.get_method() !== 'GET' || !file) {
            msg.set_status(404, null);
            return;
        }
        try {
            const [, bytes] = GLib.file_get_contents(GLib.build_filenamev([this._chromeDir(), file[0]]));
            msg.set_status(200, null);
            msg.set_response(file[1], Soup.MemoryUse.COPY, bytes);
        } catch (_e) {
            msg.set_status(404, null);
        }
    }

    // Runs the official installer in a terminal so its output is visible.
    _installHerdr() {
        const script = `${HERDR_INSTALL}; echo; printf "Press Enter to close. "; read _`;
        for (const [name, flag] of TERMINALS) {
            const terminal = GLib.find_program_in_path(name);
            if (!terminal)
                continue;
            try {
                Gio.Subprocess.new([terminal, flag, 'sh', '-c', script], Gio.SubprocessFlags.NONE);
                return;
            } catch (e) {
                console.error(`noti: cannot start ${name}: ${e.message}`);
            }
        }
        Main.notify('Install herdr', `No terminal found. Run this yourself: ${HERDR_INSTALL}`);
    }

    // Data sources

    async _pollHerdr() {
        if (this._busy.herdr)
            return;
        this._busy.herdr = true;
        try {
            const herdr = herdrPath();
            this._herdrMissing = !herdr;
            if (!herdr)
                throw new Error('herdr is not installed');
            const [agentOut, workspaceOut] = await Promise.all([
                run([herdr, 'agent', 'list'], this._cancellable),
                run([herdr, 'workspace', 'list'], this._cancellable).catch(() => null),
            ]);
            this._localAgents = parseAgents(agentOut, workspaceOut, null);
            this._localLoaded = true;
            this._mergeAgents();
            this._agentPanes = this._localAgents.map(a => a.pane).sort();
            this._lastHerdrError = null;
            if (JSON.stringify(this._agentPanes) !== this._subscribedSignature)
                this._herdrConnect();
        } catch (e) {
            if (!this._cancellable.is_cancelled()) {
                if (e.message !== this._lastHerdrError)
                    console.error(`noti: herdr poll failed: ${e.message}`);
                this._lastHerdrError = e.message;
                this._localAgents = [];
                this._localLoaded = false;
                this._mergeAgents();
                if (!this._herdrConnection && !this._herdrRetryTimer)
                    this._herdrRetry();
            }
        } finally {
            this._busy.herdr = false;
            this._refresh();
        }
    }

    // herdr's CLI reports done only until its server marks a completion
    // seen, and each herdr window keeps its own seen state that the CLI
    // cannot read. So Noti keeps its own: a completion is done until its
    // agent is focused in herdr or clicked in Noti.
    _seenPath() {
        return GLib.build_filenamev([GLib.get_user_data_dir(), 'noti', 'seen.json']);
    }

    _loadSeen() {
        try {
            const [, bytes] = GLib.file_get_contents(this._seenPath());
            return new Map(Object.entries(JSON.parse(new TextDecoder().decode(bytes))));
        } catch (_e) {
            return new Map();
        }
    }

    _saveSeen() {
        const path = this._seenPath();
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
            GLib.file_set_contents(path, JSON.stringify(Object.fromEntries(this._seen)));
        } catch (e) {
            console.error(`noti: cannot save seen agents: ${e.message}`);
        }
    }

    _seenKey(agent) {
        return `${agent.machine ?? ''}|${agent.pane}`;
    }

    _markSeen(agent) {
        const key = this._seenKey(agent);
        if (this._seen.get(key) === agent.completion)
            return false;
        this._seen.set(key, agent.completion);
        this._seenDirty = true;
        return true;
    }

    _applySeen(agents) {
        for (const agent of agents) {
            if ((agent.status !== 'idle' && agent.status !== 'done') || agent.completion === null)
                continue;
            if (agent.focused)
                this._markSeen(agent);
            agent.status = this._seen.get(this._seenKey(agent)) === agent.completion ? 'idle' : 'done';
        }
    }

    // Forgets panes that have gone from machines that answered.
    _pruneSeen(all) {
        const live = new Set(all.map(a => this._seenKey(a)));
        const answered = new Set(this._machines.filter(m => this._remotes.get(m)?.online));
        for (const key of [...this._seen.keys()]) {
            const machine = key.slice(0, key.indexOf('|'));
            const listed = machine === '' ? this._localLoaded : answered.has(machine);
            if (listed && !live.has(key)) {
                this._seen.delete(key);
                this._seenDirty = true;
            }
        }
    }

    // Combines this computer's agents with those of every saved machine.
    _mergeAgents() {
        const all = [...this._localAgents];
        for (const label of this._machines)
            all.push(...(this._remotes.get(label)?.agents ?? []));
        this._applySeen(all);
        this._pruneSeen(all);
        if (this._seenDirty) {
            this._seenDirty = false;
            this._saveSeen();
        }
        this._agents = all.sort(byStatus);
        // blocked means waiting for input, done means finished and unseen.
        this._attention = this._agents.filter(a => a.status === 'blocked' || a.status === 'done');
        this._working = this._agents.filter(a => a.status === 'working').length;
    }

    // Saved machines come from "herdr machine add". Disabled ones are skipped,
    // and one that does not answer in time is shown as offline.
    async _pollRemotes() {
        const herdr = herdrPath();
        if (!herdr || this._busy.remotes)
            return;
        this._busy.remotes = true;
        try {
            try {
                const machines = JSON.parse(await run([herdr, 'machine', 'list', '--json'], this._cancellable, REMOTE_TIMEOUT_SECONDS));
                this._machines = machines.filter(m => m.enabled).map(m => m.label);
            } catch (_e) {
                // Keep the last known list, for example while herdr updates.
            }
            for (const label of [...this._remotes.keys()]) {
                if (!this._machines.includes(label))
                    this._remotes.delete(label);
            }
            await Promise.all(this._machines.map(async label => {
                const remote = ['--machine', label];
                try {
                    const [agentOut, workspaceOut] = await Promise.all([
                        run([herdr, ...remote, 'agent', 'list'], this._cancellable, REMOTE_TIMEOUT_SECONDS),
                        run([herdr, ...remote, 'workspace', 'list'], this._cancellable, REMOTE_TIMEOUT_SECONDS).catch(() => null),
                    ]);
                    this._remotes.set(label, {online: true, agents: parseAgents(agentOut, workspaceOut, label)});
                } catch (_e) {
                    if (!this._cancellable.is_cancelled())
                        this._remotes.set(label, {online: false, agents: []});
                }
            }));
        } finally {
            this._busy.remotes = false;
        }
        if (this._cancellable.is_cancelled())
            return;
        this._mergeAgents();
        this._refresh();
    }

    // Herdr pushes events over its socket. Status changes can only be
    // subscribed per pane, so the connection is reopened when panes change.
    _herdrConnect() {
        this._herdrDisconnect();
        this._subscribedSignature = JSON.stringify(this._agentPanes);
        const cancellable = new Gio.Cancellable();
        this._herdrCancellable = cancellable;
        const address = Gio.UnixSocketAddress.new(herdrSocketPath());
        new Gio.SocketClient().connect_async(address, cancellable, (client, result) => {
            let connection;
            try {
                connection = client.connect_finish(result);
            } catch (_e) {
                if (!cancellable.is_cancelled())
                    this._herdrRetry();
                return;
            }
            this._herdrConnection = connection;
            const subscriptions = HERDR_EVENTS.map(type => ({type}));
            for (const pane_id of this._agentPanes)
                subscriptions.push({type: 'pane.agent_status_changed', pane_id});
            const request = JSON.stringify({id: 'noti-notify', method: 'events.subscribe', params: {subscriptions}});
            try {
                connection.get_output_stream().write_all(new TextEncoder().encode(`${request}\n`), null);
            } catch (_e) {
                this._herdrRetry();
                return;
            }
            this._herdrReadLine(Gio.DataInputStream.new(connection.get_input_stream()), cancellable);
        });
    }

    _herdrReadLine(input, cancellable) {
        input.read_line_async(GLib.PRIORITY_DEFAULT, cancellable, (stream, result) => {
            let line = null;
            try {
                [line] = stream.read_line_finish_utf8(result);
            } catch (_e) {
                // Cancelled, or the socket broke.
            }
            if (cancellable.is_cancelled())
                return;
            if (line === null) {
                this._herdrRetry();
                return;
            }
            this._later('herdr', EVENT_DEBOUNCE_MS, () => this._pollHerdr());
            this._herdrReadLine(stream, cancellable);
        });
    }

    _herdrRetry() {
        this._herdrDisconnect();
        this._subscribedSignature = null;
        this._herdrRetryTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, HERDR_RETRY_SECONDS, () => {
            this._herdrRetryTimer = 0;
            this._herdrConnect();
            return GLib.SOURCE_REMOVE;
        });
    }

    _herdrDisconnect() {
        this._herdrCancellable?.cancel();
        this._herdrCancellable = null;
        this._herdrConnection?.close_async(GLib.PRIORITY_DEFAULT, null, null);
        this._herdrConnection = null;
        if (this._herdrRetryTimer)
            GLib.source_remove(this._herdrRetryTimer);
        this._herdrRetryTimer = 0;
    }

    _watchWindows() {
        global.display.connectObject('window-created', (_d, win) => this._trackWindow(win), this);
        for (const actor of global.get_window_actors())
            this._trackWindow(actor.meta_window);
    }

    _trackWindow(win) {
        const sync = () => this._later('windows', EVENT_DEBOUNCE_MS, () => this._pollWindows());
        win.connectObject('notify::title', sync, 'unmanaged', sync, this);
        sync();
    }

    // Fallback when the Chrome extension is absent: unread counts in titles,
    // for example "(3) Chat | Microsoft Teams". Also notes whether Chrome runs.
    _pollWindows() {
        const found = {teams: 0, outlook: 0};
        let chrome = false;
        for (const actor of global.get_window_actors()) {
            const win = actor.meta_window;
            if (/chrome/i.test(win.get_wm_class() ?? ''))
                chrome = true;
            const title = win.get_title() ?? '';
            const badge = title.match(/\((\d+)\)/);
            if (!badge)
                continue;
            for (const key of WEB_KEYS) {
                if (SOURCES[key].match.test(title))
                    found[key] = Math.max(found[key], parseInt(badge[1], 10));
            }
        }
        this._titleCounts = found;
        this._chromeRunning = chrome;
        this._refresh();
    }

    // The Chrome extension posts JSON like {"teams": {"open": true, "count": 2}}.
    _startServer() {
        this._server = new Soup.Server();
        this._server.add_handler('/state', (_server, msg) => this._onState(msg));
        this._server.add_handler('/chrome', (_server, msg, path) => this._serveChrome(msg, path));
        this._server.add_websocket_handler('/events', null, null, (_server, msg, _path, connection) => this._onSocket(msg, connection));
        try {
            this._server.listen_local(WEB_PORT, Soup.ServerListenOptions.IPV4_ONLY);
        } catch (e) {
            console.error(`noti: cannot listen on port ${WEB_PORT}: ${e.message}`);
            this._server = null;
        }
    }

    // The Chrome extension keeps a socket open so clicks in the widget reach
    // it at once. Browsers always send a page's real origin, so only
    // extensions get through.
    _onSocket(msg, connection) {
        const origin = msg.get_request_headers().get_one('Origin') ?? '';
        if (!origin.startsWith('chrome-extension://')) {
            connection.close(Soup.WebsocketCloseCode.POLICY_VIOLATION, null);
            return;
        }
        this._sockets.add(connection);
        connection.connect('closed', () => this._sockets.delete(connection));
        // Chrome keeps the extension's worker alive while messages flow.
        connection.set_keepalive_interval(20);
        if (this._chromeCommand) {
            connection.send_text(JSON.stringify(this._chromeCommand));
            this._chromeCommand = null;
        }
    }

    _onState(msg) {
        // A custom header cannot be sent by a web page without CORS approval.
        if (msg.get_method() !== 'POST' || msg.get_request_headers().get_one('X-Noti') !== '1') {
            msg.set_status(403, null);
            return;
        }
        try {
            const body = msg.get_request_body().flatten();
            const data = JSON.parse(new TextDecoder().decode(body.get_data()));
            for (const key of WEB_KEYS) {
                const entry = data[key];
                const caller = entry?.call?.caller;
                this._web[key] = {
                    open: entry?.open === true,
                    count: Number.isInteger(entry?.count) && entry.count > 0 ? entry.count : 0,
                    call: typeof caller === 'string' ? {caller: caller.slice(0, 80)} : null,
                    sections: parseSections(entry?.sections),
                };
            }
            this._webSeen = GLib.get_monotonic_time();
            this._chromeVersion = typeof data.version === 'string' ? data.version : null;
            if (!this._settings.get_boolean('browser-ext-seen'))
                this._settings.set_boolean('browser-ext-seen', true);
            // The Chrome extension reloads itself when this version differs from its own.
            msg.set_status(200, null);
            // focusCall asks the extension to switch to the ringing Teams tab.
            const reply = {version: this._metadata['version-name'], ...this._chromeCommand};
            this._chromeCommand = null;
            msg.set_response('application/json', Soup.MemoryUse.COPY, new TextEncoder().encode(JSON.stringify(reply)));
            this._refresh();
        } catch (_e) {
            msg.set_status(400, null);
        }
    }

    // Desktop notifications, used only when the Chrome extension is not connected.
    _watchNotifications() {
        const tray = Main.messageTray;
        tray.connectObject('source-added', (_t, source) => this._trackSource(source), this);
        for (const source of tray.getSources())
            this._trackSource(source);
    }

    _trackSource(source) {
        if (this._trackedSources.has(source))
            return;
        this._trackedSources.add(source);
        source.connectObject(
            'notification-added', (_s, notification) => this._onNotification(source, notification),
            'destroy', () => this._trackedSources.delete(source),
            this);
    }

    _onNotification(source, notification) {
        const text = [source.title, notification.title, notification.body].filter(Boolean).join(' ');
        if (SOURCES.teams.match.test(text) && CALL_TEXT.test(text)) {
            this._onCallNotification(notification);
            return;
        }
        for (const key of WEB_KEYS) {
            if (!SOURCES[key].match.test(text))
                continue;
            this._pending[key].add(notification);
            notification.connect('destroy', () => {
                this._pending[key].delete(notification);
                this._refresh();
            });
        }
        this._refresh();
    }

    // Teams names the caller in the title, for example "Jane Doe is calling".
    _onCallNotification(notification) {
        const caller = [notification.title, notification.body]
            .map(text => (text ?? '').match(/^(.+?)\s+is calling\b/i)?.[1] ?? (text ?? '').match(/\bcall from\s+(.+)/i)?.[1])
            .find(Boolean) ?? '';
        const entry = {caller: caller.trim(), at: GLib.get_monotonic_time()};
        this._notifiedCall = entry;
        notification.connect('destroy', () => {
            if (this._notifiedCall === entry) {
                this._notifiedCall = null;
                this._refresh();
            }
        });
        this._refresh();
    }
}
