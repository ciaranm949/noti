import Atspi from 'gi://Atspi';
import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Meta from 'gi://Meta';
import Shell from 'gi://Shell';
import Soup from 'gi://Soup?version=3.0';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import * as MessageTray from 'resource:///org/gnome/shell/ui/messageTray.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

Gio._promisify(Gio.DBusConnection.prototype, 'call');
Gio._promisify(Gio.File.prototype, 'read_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.File.prototype, 'query_filesystem_info_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');
Gio._promisify(Gio.InputStream.prototype, 'read_bytes_async');
Gio._promisify(Gio.InputStream.prototype, 'close_async');
Gio._promisify(Soup.Session.prototype, 'send_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');
Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

// Logic shared with the Windows and Mac app, inlined here by the build
// (scripts/inline-core.py), because widget.js cannot import sibling files.
// @include core/sessions.js
// @include core/multiplexers.js
// @include core/ollama.js
// @include core/jobs.js
// @include core/icssources.js
// @include core/github.js
// @include core/jenkins.js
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
// @include core/ticktick.js
// @include core/ics.js
// @include core/meetings.js
// @include core/qol.js
// @include core/localrows.js
// @include core/mstodo.js
// @include core/weather.js
// @include core/media.js
// @include core/checksums.js
// @include core/common.js
// @include core/catalog.js
// @include core/tour.js
// @include core/unseen.js
// @include core/typing.js

// Updates are event driven. This slow poll only recovers from missed events.
const SAFETY_POLL_SECONDS = 30;
const EVENT_DEBOUNCE_MS = 100;
const HERDR_RETRY_SECONDS = 10;
const HERDR_EVENTS = [
    'pane.created', 'pane.closed', 'pane.exited', 'pane.agent_detected', 'pane.updated',
    'pane.focused', 'tab.focused', 'workspace.focused', 'workspace.closed',
    'workspace.created', 'workspace.renamed', 'workspace.updated',
];
// The shortcuts with a settings key of their own, bound through Main.wm:
// Two clicks on a row this close together are a double click.
const DOUBLE_CLICK_MS = 400;
// [settings key, label]. The rest are in more-shortcuts (see _grabShortcuts).
const SHORTCUTS = [
    ['toggle-hidden', 'Show or hide widget'],
    ['toggle-ghost', 'Click through'],
    ['toggle-teams', 'Teams list'],
    ['toggle-agents', 'Agents list'],
    ['quick', 'Quick list: what is waiting'],
    ['toggle-dnd', 'Do not disturb'],
    ['toggle-auto-hide', 'Auto hide'],
];
const MODIFIER_NAMES = [
    [Clutter.ModifierType.SUPER_MASK | Clutter.ModifierType.MOD4_MASK, 'Super', 'Super'],
    [Clutter.ModifierType.CONTROL_MASK, 'Control', 'Ctrl'],
    [Clutter.ModifierType.MOD1_MASK, 'Alt', 'Alt'],
    [Clutter.ModifierType.SHIFT_MASK, 'Shift', 'Shift'],
];
const HOVER_POLL_MS = 80;
const TYPING_POLL_MS = 100;
const DRAG_THRESHOLD = 6;
const SNAP_DISTANCE = 70;
const WEB_PORT = 47821;
const WEB_STALE_SECONDS = 75;
const ARM_PULSE_SECONDS = 8;
// herdr only pushes events for this computer, so saved remote machines are polled.
const REMOTE_POLL_SECONDS = 10;
const REMOTE_TIMEOUT_SECONDS = 8;
// Integrations are polled; everything else is pushed to Noti.
const GITHUB_POLL_SECONDS = 120;
const JENKINS_POLL_SECONDS = 60;
const TICKTICK_POLL_SECONDS = 300;
const ICS_POLL_SECONDS = 900;
// Calendar files on this computer are read more often than links.
const ICS_LOCAL_POLL_SECONDS = 60;
// Outlook meetings from the Chrome extension older than this are dropped.
const WEB_MEETINGS_STALE_SECONDS = 3 * 3600;
const HOOK_MARK = '127.0.0.1:47821/hook/';
// Each agent's folder and hooks file under the home folder, as HOOK_APPS in
// core/hooks.js has them. A test keeps the two in step.
const HOOK_DIRS = {
    claude: ['.claude'],
    codex: ['.codex'],
    gemini: ['.gemini'],
    grok: ['.grok'],
    cursor: ['.cursor'],
    copilot: ['.copilot'],
    opencode: ['.config', 'opencode'],
};
const HOOK_PATHS = {
    claude: ['.claude', 'settings.json'],
    codex: ['.codex', 'hooks.json'],
    gemini: ['.gemini', 'settings.json'],
    grok: ['.grok', 'hooks', 'noti.json'],
    cursor: ['.cursor', 'hooks.json'],
    copilot: ['.copilot', 'hooks', 'noti.json'],
    opencode: ['.config', 'opencode', 'plugins', 'noti.js'],
};
const HOOK_NAMES = {
    claude: 'Claude Code', codex: 'Codex', gemini: 'Gemini CLI', grok: 'Grok', cursor: 'Cursor', copilot: 'Copilot CLI', opencode: 'opencode',
};
// @include core/themes.js
// @include core/brands.js
const AUTO_HIDE_DELAY_US = 1200 * 1000;
// How long the pointer is away before an opened compact or strip widget goes
// back to its small look.
const COLLAPSE_DELAY_US = 1500 * 1000;
const TRAY_BLINKS = 4;
const TRAY_BLINK_MS = 350;
// How long a call to another program on the accessibility bus may wait, and
// the library's own limits, put back when the watch stops.
const ATSPI_TIMEOUT_MS = 150;
const ATSPI_DEFAULT_TIMEOUT_MS = 800;
const ATSPI_DEFAULT_STARTUP_MS = 15000;
const SLIVER = 4;
const GLOW_WIDTH = 90;

const UPDATE_CHECK_SECONDS = 6 * 3600;
// Desktop notifications for Teams calls, used when the Chrome extension is
// not connected. A notification that is never dismissed stops ringing here.
const NOTIFIED_CALL_SECONDS = 60;
const RING_PULSE_MS = 650;
const CALL_QUIET_SECONDS = 5;
// Rows that can ring, in the order a call is looked for.
const CALL_KEYS = ['teams', 'whatsapp'];
const BROWSER_WINDOW = /chrome|chromium|firefox/i;


// Runs a command and returns its output. With a timeout, the process is
// killed if it runs longer, for example an SSH call to a machine that is off.
// A failure's message ends with the last line the command wrote to stderr.
async function run(argv, cancellable, timeoutSeconds = 0, input = null) {
    const flags = Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE;
    const proc = Gio.Subprocess.new(argv, input === null ? flags : flags | Gio.SubprocessFlags.STDIN_PIPE);
    let timer = 0;
    if (timeoutSeconds > 0) {
        timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSeconds, () => {
            timer = 0;
            proc.force_exit();
            return GLib.SOURCE_REMOVE;
        });
    }
    try {
        const [stdout, stderr] = await proc.communicate_utf8_async(input, cancellable);
        if (!proc.get_successful()) {
            const how = proc.get_if_exited() ? `exited with ${proc.get_exit_status()}` : 'was stopped';
            const said = (stderr ?? '').trim().split('\n').pop().slice(0, 300);
            throw new Error(`${argv[0]} ${how}${said ? `: ${said}` : ''}`);
        }
        return stdout ?? '';
    } finally {
        if (timer)
            GLib.source_remove(timer);
        // Cancelling stops the wait, not the program, and the timeout that
        // would have killed it is gone.
        if (cancellable?.is_cancelled())
            proc.force_exit();
    }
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

// herdr's own docs put its socket in ~/.config/herdr whatever XDG_CONFIG_HOME says, as the desktop app does.
function herdrSocketPath() {
    return GLib.build_filenamev([GLib.get_home_dir(), '.config', 'herdr', 'herdr.sock']);
}

// A program by full path, or by name in ~/.local/bin, ~/.cargo/bin or ~/bin,
// which the shell's PATH often lacks (the same folders as the desktop app),
// or on PATH.
function findProgram(name) {
    if (GLib.path_is_absolute(name))
        return GLib.file_test(name, GLib.FileTest.IS_EXECUTABLE) ? name : null;
    for (const folder of [['.local', 'bin'], ['.cargo', 'bin'], ['bin']]) {
        const path = GLib.build_filenamev([GLib.get_home_dir(), ...folder, name]);
        if (GLib.file_test(path, GLib.FileTest.IS_EXECUTABLE))
            return path;
    }
    return GLib.find_program_in_path(name);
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
        this._extension = extension;
    }

    enable() {
        this._metadata = readMetadata(this.dir);
        this._settings = loadSettings(this.dir, this._metadata['settings-schema']);
        // Whether any setting was ever changed here, read before this run saves anything.
        // An update from a version that did not record the setup has changed some; a new install has not.
        this._usedBefore = this._settings.settings_schema.list_keys().some(key => key !== 'auto-setup' && this._settings.get_user_value(key) !== null);
        this._cancellable = new Gio.Cancellable();
        this._timers = [];
        this._rows = {};
        this._minis = {};
        this._state = {};
        this._alerting = false;
        this._hits = new Map();
        this._counts = {};
        this._prevCounts = {};
        this._titleCounts = {teams: 0, outlook: 0};
        this._pending = {teams: new Set(), outlook: new Set()};
        this._web = {teams: {open: false, count: 0, sections: []}, outlook: {open: false, count: 0, sections: []},
            ...Object.fromEntries(WEB_APP_KEYS.map(key => [key, {open: false, count: 0}]))};
        this._webSeen = 0;
        this._chromeRunning = false;
        this._attention = [];
        this._agents = [];
        this._localAgents = [];
        // The programs in core/multiplexers.js, each with its agents.
        this._muxes = multiplexersFor('linux').map(spec => ({
            spec, agents: [], missing: true, running: false, busy: false, watcher: null, seen: this._loadMuxSeen(spec.key),
        }));
        // The one program in use: a key of MULTIPLEXER_CHOICES, or null. It is
        // undefined until _applyMux has chosen, so the first call starts it.
        this._muxKey = undefined;
        // Counts the changes of the program in use: a poll that began before a
        // change is dropped, whatever the program is now.
        this._muxGeneration = 0;
        this._machines = [];
        this._remotes = new Map();
        this._seen = this._loadSeen();
        // Items seen in each row's list, so its badge counts only new ones.
        this._seenItems = this._loadSeenItems();
        this._seenItemsSaved = JSON.stringify(this._seenItems);
        this._working = 0;
        // Which list shows below the rows: 'agents', 'teams' or null.
        this._openList = null;
        this._sockets = new Set();
        this._pulseArmed = false;
        this._tally = {};
        // In the System tray layout: whether the rows are open under the icon.
        this._trayOpen = false;
        this._slideGoal = 0;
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
        // True while the widget sits above a window of an app the user listed, and its size to test that with.
        this._covering = false;
        this._coverSize = [0, 0];
        // Builds other programs started, and the shells whose hook reports their own commands.
        this._agentPanes = [];
        this._subscribedSignature = null;
        // Before _loadConfig, which records a settings file it cannot read here.
        this._integrationErrors = {};
        this._config = this._loadConfig();
        this._http = new Soup.Session({timeout: 20});
        this._sessions = this._loadMap('sessions.json');
        this._jobs = this._loadMap('jobs.json');
        // Jobs that 0.5.25 to 0.5.31 found by themselves are not jobs now.
        if (dropAutoJobs(this._jobs))
            this._saveLater('jobs.json', this._jobs);
        this._hooks = Object.fromEntries(Object.keys(HOOK_PATHS).map(app => [app, false]));
        this._hooksOutdated = {...this._hooks};
        this._hookApps = {...this._hooks};
        // Which row each Codex session belongs to, so its rollout file is read once.
        this._codexApps = new Map();
        // The models Ollama has loaded, or null while it does not answer.
        this._ollama = null;
        this._prs = null;
        this._jenkins = null;
        // The forecast for the chosen place, from Open-Meteo.
        this._weather = null;
        this._nativeMedia = new Map();
        this._browserMedia = new Map();
        this._mediaArt = null;
        this._mediaArtVersion = 0;
        // The details that rotate beside the Weather row, which one shows, and the timer that changes it.
        this._details = [];
        this._detailRotate = 0;
        this._detailIndex = 0;
        this._detailTimer = 0;
        this._detailTimerSeconds = 0;
        this._providerData = {};
        // System, read from this computer.
        this._localData = {};
        this._vpnSeen = {};
        this._vpnDown = {};
        this._tasks = null;
        this._icsEvents = new Map();
        this._webMeetings = [];
        this._reminded = new Set();
        this._badges = new Map();
        this._ownNotifications = new Set();

        this._buildActor();
        this._buildIndicator();
        this._watchNotifications();
        this._startServer();

        // An old settings file with both on keeps click through.
        if (this._settings.get_boolean('ghost') && this._settings.get_boolean('auto-hide'))
            this._settings.set_boolean('auto-hide', false);
        if (this._settings.get_boolean('auto-hide') && this._settings.get_boolean('hidden'))
            this._settings.set_boolean('hidden', false);
        this._settings.connectObject(
            'changed::ghost', () => {
                this._excludeAutoHide('ghost');
                this._applyMode();
            },
            'changed::hidden', () => this._applyMode(),
            'changed::hide-above-apps', () => this._applyCover(),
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
            'changed::theme-preview', () => {
                this._dropdownSignature = null;
                this._refresh();
            },
            'changed::hidden-rows', () => this._refresh(),
            'changed::hide-empty-rows', () => this._refresh(),
            'changed::monitor', () => this._reposition(),
            'changed::opacity', () => this._refresh(),
            'changed::border-color', () => this._refresh(),
            'changed::locked-border-color', () => this._refresh(),
            'changed::color-icons', () => this._refresh(),
            'changed::layout', () => {
                this._trayOpen = false;
                this._refresh();
                this._applyMode();
            },
            'changed::auto-hide', () => {
                this._excludeAutoHide('auto-hide');
                // Auto hide already puts the widget away, so it is never hidden as well.
                if (this._settings.get_boolean('auto-hide') && this._settings.get_boolean('hidden'))
                    this._settings.set_boolean('hidden', false);
                this._applyMode();
            },
            'changed::dodge-typing', () => this._applyMode(),
            'changed::row-order', () => this._refresh(),
            'changed::multiplexer', () => this._applyMux(),
            'changed::snoozed', () => this._refresh(),
            'changed::dnd', () => this._syncMenu?.(),
            'changed::shell-request', () => this._shellRequest(),
            this);
        this._migrateLayout();
        // A preview left behind by a settings window that did not close cleanly.
        this._settings.set_string('theme-preview', '');

        // Shortcuts are off while a menu is open, so the tray menu can
        // record a new one without the old one firing.
        const actions = {
            'toggle-hidden': () => (this._isTray() ? this._toggleTrayOpen() : this._toggle('hidden')),
            'toggle-ghost': () => this._toggle('ghost'),
            'toggle-teams': () => this._rowShortcut('teams'),
            'toggle-agents': () => this._rowShortcut('agents'),
            quick: () => this._quickList(),
            'toggle-dnd': () => this._settings.set_boolean('dnd', !this._settings.get_boolean('dnd')),
            'toggle-auto-hide': () => this._settings.set_boolean('auto-hide', !this._settings.get_boolean('auto-hide')),
        };
        for (const [name] of SHORTCUTS) {
            Main.wm.addKeybinding(name, this._settings, Meta.KeyBindingFlags.NONE,
                Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, actions[name]);
        }
        // The other shortcuts, kept in more-shortcuts, are grabbed one by one.
        this._grabbed = new Map();
        global.display.connectObject('accelerator-activated', (_d, action) => {
            const name = this._grabbed.get(action);
            if (name)
                this._shortcutAction(name)?.();
        }, this);
        this._settings.connectObject('changed::more-shortcuts', () => this._grabShortcuts(), this);
        this._grabShortcuts();

        this._watchWindows();
        this._every(SAFETY_POLL_SECONDS, () => {
            this._pollHerdr();
            this._pollWindows();
        });
        // Re-evaluates whether the Chrome extension has gone quiet.
        this._every(15, () => this._refresh());
        this._every(60, () => this._dailyDigest());
        this._every(REMOTE_POLL_SECONDS, () => this._pollRemotes());
        this._every(MUX_POLL_SECONDS, () => {
            // A program installed or removed since the last look can change what "auto" picks.
            this._applyMux();
            for (const mux of this._muxes)
                this._pollMux(mux);
        });
        this._every(UPDATE_CHECK_SECONDS, () => this._checkForUpdates());
        this._startIntegrations();
        this._applyMux();
        this._armTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, ARM_PULSE_SECONDS, () => {
            this._armTimer = 0;
            this._pulseArmed = true;
            this._prevCounts = {...this._counts};
            return GLib.SOURCE_REMOVE;
        });

        Main.layoutManager.connectObject('monitors-changed', () => this._reposition(), this);
        this._applyMode();
        this._refresh();
        this._autoSetup();
    }

    disable() {
        this._cancellable.cancel();
        this._stopIntegrations();
        for (const id of this._timers)
            GLib.source_remove(id);
        this._timers = [];
        this._stopDetailTimer();
        if (this._armTimer)
            GLib.source_remove(this._armTimer);
        this._armTimer = 0;
        this._stopRinging();
        this._stopHoverWatch();
        this._stopTypingWatch();
        this._stopAutoHide();
        if (this._collapseTimer) {
            GLib.source_remove(this._collapseTimer);
            this._collapseTimer = 0;
        }
        this._closeWelcome();
        if (this._quickOn)
            this._quickKeys(false);
        this._glow?.destroy();
        this._glow = null;
        for (const id of Object.values(this._laters)) {
            if (id)
                GLib.source_remove(id);
        }
        this._herdrDisconnect();
        for (const mux of this._muxes) {
            mux.watcher?.force_exit();
            mux.watcher = null;
        }
        global.display.disconnectObject(this);
        global.workspace_manager.disconnectObject(this);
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
        this._ungrabShortcuts();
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

    // Takes the Weather row's details, and shows the one that is current.
    _setDetails(list, rotate) {
        const detail = this._rows.weather.detail;
        this._details = list;
        this._detailRotate = rotate;
        if (this._detailIndex >= list.length || rotate === 0)
            this._detailIndex = 0;
        detail.box.visible = list.length > 0;
        this._drawDetail();
    }

    _drawDetail() {
        const detail = this._rows.weather?.detail;
        const entry = this._details[this._detailIndex];
        if (!detail || !entry)
            return;
        detail.icon.gicon = this._iconFile(entry.icon);
        detail.label.text = entry.text;
    }

    // Starts or stops the rotation. It runs only while the Weather row is on
    // screen in the standard rows with more than one detail to show.
    _syncDetailTimer() {
        const wanted = this._full.visible && this._visibleRows.has('weather') && this._details.length > 1 && this._detailRotate > 0;
        if (!wanted) {
            this._stopDetailTimer();
            return;
        }
        if (this._detailTimer && this._detailTimerSeconds === this._detailRotate)
            return;
        this._stopDetailTimer();
        this._detailTimerSeconds = this._detailRotate;
        this._detailTimer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, this._detailRotate, () => {
            this._stepDetail();
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopDetailTimer() {
        if (this._detailTimer)
            GLib.source_remove(this._detailTimer);
        this._detailTimer = 0;
        this._detailTimerSeconds = 0;
    }

    // Fades to the next detail.
    _stepDetail() {
        const detail = this._rows.weather?.detail;
        if (!detail || this._details.length < 2)
            return;
        detail.box.remove_all_transitions();
        detail.box.ease({
            opacity: 0, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD,
            onComplete: () => {
                this._detailIndex = (this._detailIndex + 1) % this._details.length;
                this._drawDetail();
                detail.box.ease({opacity: 255, duration: 150, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
            },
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
        actor.reactive = !this._settings.get_boolean('ghost') && !this._typing;
        this._hits.set(actor, onClick);
    }

    _buildActor() {
        this._actor = new St.BoxLayout({style_class: 'noti-widget', vertical: true, reactive: true, track_hover: false});
        this._actor.connect('notify::x', () => this._clipSlide());

        this._mini = new St.BoxLayout({style_class: 'noti-mini'});
        this._full = new St.BoxLayout({style_class: 'noti-full', vertical: true});
        this._dropdown = new St.BoxLayout({style_class: 'noti-dropdown', vertical: true});
        this._actor.add_child(this._mini);
        this._actor.add_child(this._full);
        this._actor.add_child(this._dropdown);
        this._dropdown.hide();

        for (const [key, source] of Object.entries(SOURCES)) {
            const row = new St.BoxLayout({style_class: 'noti-row'});
            const icon = this._icon(iconFor(key, source.icon));
            const name = new St.Label({style_class: 'noti-name', text: source.name, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            const count = new St.Label({style_class: 'noti-count', text: '0', y_align: Clutter.ActorAlign.CENTER});
            count.set_pivot_point(0.5, 0.5);
            const chip = CHIP_ROWS.has(key) ? this._chip() : null;
            row.add_child(icon);
            row.add_child(name);
            if (chip)
                row.add_child(chip.box);
            row.add_child(count);
            // Weather shows a rotating detail, such as the chance of rain, where a count would be.
            let detail = null;
            if (key === 'weather') {
                const box = new St.BoxLayout({style_class: 'noti-detail', y_align: Clutter.ActorAlign.CENTER, visible: false});
                const detailIcon = this._icon('weather-rain-chance', '', 12);
                const label = new St.Label({style_class: 'noti-detail-label', text: '', y_align: Clutter.ActorAlign.CENTER});
                box.add_child(detailIcon);
                box.add_child(label);
                row.add_child(box);
                detail = {box, icon: detailIcon, label};
            }
            this._hit(row, () => this._onRowClick(key));
            this._full.add_child(row);
            this._rows[key] = {row, icon, name, count, chip, detail};

            const box = new St.BoxLayout({style_class: 'noti-mini-item'});
            const miniIcon = this._icon(iconFor(key, source.icon));
            const miniChip = CHIP_ROWS.has(key) ? this._chip() : null;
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

    // Rows and lists

    // How a row looks now: whether it shows, its count, an optional badge
    // text or name, its kind (idle, running, active, urgent, closed,
    // ringing) and how many things are running.
    _rowState(key, call) {
        if (key === 'media') {
            const player = this._mediaPlayer();
            return player ? {available: true, count: 0, kind: 'info', noCount: true, hasContent: true, name: mediaTitle(player),
                mediaTrack: player.playing ? JSON.stringify([player.id, player.title, player.artist]) : null} :
                {available: false, count: 0, kind: 'idle'};
        }
        // A ringing call takes over its row, which keeps its count. The
        // caller's name and phone icon are put on the row by _showRinging.
        if (call?.key === key)
            return ringingRow(call, key === 'teams' || key === 'outlook' ? this._countFor(key) : (this._web[key]?.count ?? 0));
        if (WEB_APPS[key])
            return webAppRow(this._web[key], this._webMode() === 'live');
        if (key === 'teams' || key === 'outlook') {
            const closed = this._isClosed(key);
            const unknown = !closed && this._webMode() === 'live' && this._web[key].count === null;
            return chatAppRow({count: this._countFor(key), closed, unknown});
        }
        if (key === 'meeting')
            return this._meetingRow();
        // Weather shows its text as the row's name, with a rotating detail where a count would be.
        if (key === 'weather') {
            const w = this._weather;
            if (!w)
                return {available: false, count: 0, kind: 'idle'};
            return {
                available: true, count: 0, kind: 'info', noCount: true, name: weatherText(w, this._config.weather), icon: w.icon, label: `${w.temp}°`,
                details: weatherDetails(this._config.weather, w), rotate: weatherRotateSeconds(this._config.weather),
            };
        }
        if (key === 'agents') {
            const n = this._attention.length;
            return {
                available: this._muxKey === 'herdr-tui' ? (!this._herdrMissing || this._machines.length > 0) : Boolean(this._muxes.find(m => m.spec.key === this._muxKey)?.running),
                count: n, running: this._working,
                kind: n > 0 ? 'urgent' : (this._working > 0 ? 'running' : 'idle'),
            };
        }
        const raw = this._summary(key);
        return summaryRow(key, raw, countsNew(key) ? newOnly(raw, this._seenItems[key]) : raw);
    }

    // Data for the integration rows, or null when the row has nothing to show.
    _summary(key) {
        if (SESSION_APPS[key]) {
            // Sessions open in herdr are in the Agents row. Without herdr the list is empty and every session shows here.
            const summary = summarizeApp(this._sessions, key, this._openInAgents());
            // The ChatGPT row appears with its first session; it shares Codex's hooks.
            const connected = key !== 'chatgpt' && this._hooks[hookApp(key)];
            return connected || summary.sessions.length > 0 ? summary : null;
        }
        if (key === 'ollama')
            return summarizeOllama(this._ollama);
        if (key === 'jobs') {
            const summary = summarizeJobs(this._jobs);
            return summary.jobs.length > 0 ? summary : null;
        }
        if (key === 'prs')
            return this._prs;
        if (key === 'jenkins')
            return this._jenkins;
        if (key === 'tasks')
            return this._tasks ? {...this._tasks, working: 0} : null;
        if (PROVIDERS[key])
            return this._providerData[key] ?? null;
        if (key === 'system' || key === 'mstodo')
            return this._localData[key] ?? null;
        if (key === 'apps') {
            const apps = this._badgeApps();
            return apps.length > 0 ? {apps, working: 0, attention: apps.reduce((sum, a) => sum + a.count, 0)} : null;
        }
        return null;
    }

    _statusColor(t, status) {
        return {
            working: t.ghost, blocked: t.urgent, failed: t.urgent, waiting: t.accent, done: t.ok,
        }[status] ?? t.dim;
    }

    // The list shown under the rows for a row, as groups of items, or null
    // when the row has no list. Items: {id, text, note, status, icon, action}.
    _listFor(key) {
        if (key === 'quick') {
            const waiting = waitingRows(Object.keys(SOURCES).filter(k => this._state[k]?.visible).map(k => ({key: k, kind: this._state[k].kind})));
            const item = (r) => ({
                id: `quick-${r.key}`, text: SOURCES[r.key].name, note: (this._counts[r.key] ?? 0) > 0 ? `${this._counts[r.key]}` : 'running',
                status: r.kind === 'ringing' || r.kind === 'urgent' ? 'blocked' : 'waiting', icon: statusIcon(r.kind === 'urgent' ? 'blocked' : 'waiting'),
                action: () => this._jumpTo(r.key),
            });
            return [{title: waiting.length > 0 ? 'Press Enter to jump to the first' : 'Nothing waiting', items: waiting.map(item)}];
        }
        const item = (id, text, note, status, action, icon) =>
            ({id, text, note, status, icon: icon ?? statusIcon(status), action});
        if (this._tour) {
            const lines = TOUR_LISTS[key];
            return lines ? [{title: null, items: lines.map(([text, note, status]) => item(text, text, note, status, () => {}))}] : null;
        }
        switch (key) {
        case 'teams': {
            if (this._webMode() !== 'live' || !this._web.teams.open)
                return null;
            const sections = this._web.teams.sections ?? [];
            return [{
                title: sections.length > 0 ? 'Teams' : 'Teams · nothing new',
                items: [
                    ...sections.map(s => item(s.name, s.name, s.count > 0 ? `${s.count}` : 'new', 'waiting',
                        () => this._openTeamsSection(s.name), 'dot')),
                    item('open', 'Open Teams', '', 'idle', () => this._showTeams(), 'teams'),
                ],
            }];
        }
        case 'agents': {
            if (this._agents.length === 0)
                return null;
            // Only the program in use has agents. herdr's TUI groups are titled by machine.
            const groups = [];
            if (this._muxKey === 'herdr-tui') {
                groups.push({source: 'herdr-tui', machine: null, title: 'This computer', online: true, agents: this._localAgents});
                for (const label of this._machines) {
                    const remote = this._remotes.get(label);
                    groups.push({source: 'herdr-tui', machine: label, title: label, online: remote?.online ?? true, agents: remote?.agents ?? []});
                }
            }
            for (const mux of this._muxes.filter(m => m.spec.key === this._muxKey && m.agents.length > 0)) {
                for (const machine of new Set(mux.agents.map(a => a.machine))) {
                    groups.push({source: mux.spec.key, machine, online: true, title: `${mux.spec.name}${machine ? ` · ${machine}` : ''}`,
                        agents: mux.agents.filter(a => a.machine === machine)});
                }
            }
            const headers = groups.length > 1;
            return groups.map(g => ({
                title: headers ? `${g.title}${!g.online ? ' · offline' : (g.agents.length === 0 ? ' · no agents' : '')}` : null,
                items: [...g.agents].sort(byStatus).map(a => ({...item(`${g.source}|${a.machine}|${a.pane}`, a.workspace,
                    STATUS_WORDS[a.status] ?? a.status, a.status, () => this._focusAgent(a)), turn: a.completion})),
            }));
        }
        case 'ollama': {
            const summary = this._summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.models.length > 0 ? null : 'Ollama · no model loaded',
                items: summary.models.map(m => item(m.name, m.name, m.size > 0 ? modelSize(m.size) : 'running', 'working', () => {})),
            }];
        }
        case 'claude':
        case 'codex':
        case 'chatgpt':
        case 'gemini':
        case 'copilot':
        case 'cursor':
        case 'opencode':
        case 'grok': {
            const summary = this._summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.sessions.length > 0 ? null : `${SESSION_APPS[key].name} · no sessions yet`,
                items: summary.sessions.map(sn => item(sn.key, sn.title, STATUS_WORDS[sn.shown], sn.shown,
                    () => this._seeSession(sn))),
            }];
        }
        case 'jobs': {
            const summary = this._summary(key);
            const finished = summary?.jobs.filter(j => j.status === 'done' || j.status === 'failed').length;
            return summary && [{
                title: null,
                items: summary.jobs.map(j => item(j.id, j.title, j.detail || STATUS_WORDS[j.status], j.status,
                    () => this._seeJob(j))),
            }, ...(finished ? [{
                title: null,
                // Job ids have no spaces, so this id is never a job's.
                items: [item('clear finished', 'Clear finished', finished === 1 ? '1 job' : `${finished} jobs`, 'idle',
                    () => this._clearFinishedJobs())],
            }] : [])];
        }
        case 'prs':
        case 'jenkins': {
            const summary = this._summary(key);
            if (!summary)
                return null;
            const empty = key === 'prs' ? 'GitHub · no open pull requests' : 'Jenkins · no jobs';
            return [{
                title: summary.items.length > 0 ? null : empty,
                items: summary.items.map(i => item(i.id, key === 'prs' ? `${i.repo.split('/').pop()}#${i.number} ${i.title}` : i.title,
                    i.note, i.status, () => this._openUri(i.url))),
            }];
        }
        case 'tasks': {
            const summary = this._summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.items.length > 0 ? null : 'Tasks · nothing due today',
                items: summary.items.map(i => item(i.id, i.title, i.status === 'failed' ? 'overdue' : this._clock(i.due),
                    i.status, () => this._openUri(i.url))),
            }];
        }
        case 'apps': {
            const summary = this._summary(key);
            return summary && [{
                title: null,
                items: summary.apps.map(a => ({...item(a.id, a.name, `${a.count}`, 'waiting', () => this._activateApp(a.id)), gicon: a.gicon})),
            }];
        }
        case 'meeting': {
            const meetings = this._upcoming();
            if (meetings.length === 0)
                return null;
            const now = Date.now();
            return [{
                title: 'Today',
                items: meetings.map(m => item(`${m.title}|${m.start}`, m.title,
                    m.start <= now ? 'now' : this._clock(m.start), m.start - now <= MEETING_SOON_MINUTES * 60000 ? 'waiting' : 'idle',
                    () => this._joinMeeting(m), 'meeting')),
            }];
        }
        case 'media': {
            const player = this._mediaPlayer();
            if (!player)
                return null;
            const key = player.artData || player.artwork;
            const artwork = this._mediaArt?.key === key ? this._mediaArt : null;
            return [{title: null, items: [{id: 'now-playing', text: player.title, media: player, artwork}]}];
        }
        case 'weather': {
            if (!this._weather)
                return null;
            const open = () => this._openUri(weatherPageUrl(this._config.weather.place));
            return [{
                title: this._config.weather.place,
                items: [
                    item('detail', 'Today', weatherDetail(this._weather), 'idle', open, this._weather.icon),
                    item('open', 'Open forecast', '', 'idle', open, 'weather'),
                ],
            }];
        }
        case 'system': {
            const summary = this._summary(key);
            return summary && [{
                title: null,
                items: summary.items.map(i => item(i.id, i.title, i.note, i.status, () => null)),
            }];
        }
        case 'mstodo': {
            const summary = this._summary(key);
            return summary && [{
                title: summary.items.length > 0 ? null : 'To Do · nothing due today',
                items: summary.items.map(i => item(i.id, i.title, i.status === 'failed' ? 'overdue' : this._clock(i.due), i.status, () => this._openUri(i.url))),
            }];
        }
        default: {
            const provider = PROVIDERS[key];
            const summary = provider && this._summary(key);
            if (!summary)
                return null;
            return [{
                title: summary.items.length > 0 ? null : `${provider.name} · ${provider.empty}`,
                items: summary.items.map(i => item(i.id, i.title, i.note, i.status, () => this._openUri(i.url))),
            }];
        }
        }
    }

    _rebuildDropdown() {
        const theme = JSON.stringify([this._themeId(), this._look()]);
        const groups = this._listFor(this._openList) ?? [];
        const signature = JSON.stringify([this._openList, theme, groups.map(g =>
            [g.title, g.items.map(i => [i.id, i.text, i.note, i.status, i.icon, i.turn, i.media?.sampledAt, i.artwork?.version])])]);
        if (signature === this._dropdownSignature)
            return;
        this._dropdownSignature = signature;
        const t = this._palette();
        this._clearDropdown();
        // The list's heading names the app it belongs to, underlined to match its row.
        this._dropdown.add_child(new St.Label({
            style_class: 'noti-heading', text: this._openList === 'quick' ? 'Waiting' : SOURCES[this._openList].name,
            style: `color: ${t.ui}; text-decoration: underline;`,
        }));
        // Entries that need the user come first when the list is cut off.
        const urgent = e => e.status === 'blocked' || e.status === 'done';
        const all = groups.flatMap(g => g.items);
        const visible = new Set([...all.filter(urgent), ...all.filter(e => !urgent(e))].slice(0, MAX_LIST_ITEMS));
        let hidden = 0;
        for (const group of groups) {
            if (group.title) {
                this._dropdown.add_child(new St.Label({
                    style_class: 'noti-agent-machine', text: group.title.toUpperCase(), style: `color: ${t.faint};`,
                }));
            }
            for (const entry of group.items) {
                if (!visible.has(entry)) {
                    hidden++;
                    continue;
                }
                this._dropdown.add_child(entry.media ? this._mediaCard(t, entry) : this._listItem(t, entry));
            }
        }
        if (hidden > 0) {
            this._dropdown.add_child(new St.Label({
                style_class: 'noti-agent-machine', text: `AND ${hidden} MORE`, style: `color: ${t.faint};`,
            }));
        }
    }

    _clearDropdown() {
        for (const child of this._dropdown.get_children()) {
            this._hits.delete(child);
            child.destroy();
        }
    }

    _mediaCard(t, entry) {
        const player = entry.media;
        const card = new St.BoxLayout({vertical: true, style_class: 'noti-media-card'});
        const track = new St.BoxLayout({style_class: 'noti-media-track'});
        track.add_child(entry.artwork?.icon ? new St.Icon({gicon: entry.artwork.icon, icon_size: 44}) : this._icon('media', '', 44));
        const names = new St.BoxLayout({vertical: true, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
        for (const [text, color] of [[player.title, t.text], [player.artist, t.dim]]) {
            const label = new St.Label({text, style: `color: ${color};`});
            label.clutter_text.ellipsize = 3;
            names.add_child(label);
        }
        track.add_child(names);
        const progress = new St.Bin({style_class: 'noti-media-progress', x_expand: true});
        const fill = new St.Widget({x_align: Clutter.ActorAlign.START, style: `background-color: ${t.ui}; border-radius: 2px;`});
        progress.set_child(fill);
        const time = new St.Label({x_align: Clutter.ActorAlign.CENTER, style: `color: ${t.dim};`});
        const tick = () => {
            const position = mediaPosition(player);
            const fraction = player.duration ? (position ?? 0) / player.duration : 0;
            fill.width = Math.floor(progress.width * fraction);
            time.text = `${mediaTime(position)} / ${mediaTime(player.duration)}`;
            return GLib.SOURCE_CONTINUE;
        };
        progress.connect('notify::width', tick);
        tick();
        if (player.playing) {
            const timer = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, 1, tick);
            card.connect('destroy', () => GLib.source_remove(timer));
        }
        const controls = new St.BoxLayout({x_align: Clutter.ActorAlign.CENTER, style_class: 'noti-media-controls'});
        const symbols = {Previous: '⏮', PlayPause: player.playing ? '⏸' : '▶', Next: '⏭'};
        for (const [command, label] of Object.entries(MEDIA_COMMANDS)) {
            const enabled = player.commands.includes(command);
            const button = new St.Button({label: symbols[command], accessible_name: command === 'PlayPause' ?
                (player.playing ? 'Pause' : 'Play') : label, style_class: 'noti-media-button',
                style: `color: ${enabled ? t.text : t.faint};`, can_focus: enabled});
            if (enabled) {
                // Use both the widget's pointer handling and the button's keyboard activation.
                this._hit(button, () => this._mediaControl(player.id, command));
                button.connect('clicked', () => this._mediaControl(player.id, command));
                button.connect('destroy', () => this._hits.delete(button));
            }
            controls.add_child(button);
        }
        for (const actor of [track, progress, time, controls])
            card.add_child(actor);
        return card;
    }

    _listItem(t, entry) {
        const color = entry.status === 'idle' && entry.icon !== 'status-idle' ? t.dim : this._statusColor(t, entry.status);
        const box = new St.BoxLayout({style_class: 'noti-agent'});
        const icon = entry.gicon
            ? new St.Icon({gicon: entry.gicon, icon_size: 12, y_align: Clutter.ActorAlign.CENTER})
            : this._icon(entry.icon, '', 12);
        if (!entry.gicon)
            icon.style = `color: ${color};`;
        const title = new St.Label({
            style_class: 'noti-agent-title', text: entry.text, x_expand: true,
            y_align: Clutter.ActorAlign.CENTER, style: `color: ${t.text};`,
        });
        title.clutter_text.ellipsize = 3;
        box.add_child(icon);
        box.add_child(title);
        box.add_child(new St.Label({
            style_class: 'noti-agent-status', text: entry.note ?? '',
            y_align: Clutter.ActorAlign.CENTER, style: `color: ${color};`,
        }));
        this._hit(box, entry.action);
        return box;
    }

    _showTeams() {
        this._tellChrome({openTeams: ''});
        this._raiseTeams();
    }

    _openUri(uri) {
        // Links come from services and calendars; only web links are opened.
        if (!/^https?:\/\//i.test(uri ?? ''))
            return;
        try {
            Gio.AppInfo.launch_default_for_uri(uri, global.create_app_launch_context(0, -1));
        } catch (e) {
            console.error(`noti: cannot open ${uri}: ${e.message}`);
        }
    }

    // 14:30, in this computer's time zone.
    _clock(ms) {
        return GLib.DateTime.new_from_unix_local(Math.floor(ms / 1000)).format('%H:%M');
    }

    async _focusAgent(agent) {
        const mux = this._muxes.find(m => m.spec.key === agent.source);
        if (mux) {
            await this._focusMuxAgent(mux, agent);
            return;
        }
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

    // The monitor the widget lives on: the chosen one, or the primary monitor.
    _monitor() {
        const index = this._settings.get_int('monitor');
        return Main.layoutManager.monitors[index] ?? Main.layoutManager.primaryMonitor;
    }

    // The monitor nearest a point, so a drag can cross onto another monitor.
    _monitorNear(x, y) {
        let best = null;
        let bestDistance = Infinity;
        for (const m of Main.layoutManager.monitors) {
            const dx = Math.max(m.x - x, 0, x - (m.x + m.width));
            const dy = Math.max(m.y - y, 0, y - (m.y + m.height));
            if (Math.hypot(dx, dy) < bestDistance) {
                best = m;
                bestDistance = Math.hypot(dx, dy);
            }
        }
        return best ?? Main.layoutManager.primaryMonitor;
    }

    // The part of a monitor the top bar and dock leave free.
    _area(monitor) {
        return Main.layoutManager.getWorkAreaForMonitor(monitor.index);
    }

    // Where the widget sits when shown: its saved spot or its corner.
    _shownPosition() {
        if (this._isTray())
            return this._trayPosition();
        const monitor = this._area(this._monitor());
        const savedX = this._settings.get_int('x');
        const savedY = this._settings.get_int('y');
        const [w, h] = this._actor.get_size();
        if (savedX >= 0 && savedY >= 0)
            return this._clamped(savedX, savedY);
        const margin = this._settings.get_int('margin');
        const corner = this._settings.get_int('corner');
        const right = corner === 1 || corner === 3;
        const bottom = corner === 2 || corner === 3;
        return [
            Math.round(right ? monitor.x + monitor.width - w - margin : monitor.x + margin),
            Math.round(bottom ? monitor.y + monitor.height - h - margin : monitor.y + margin)];
    }

    _reposition() {
        if (!this._actor)
            return;
        if (!this._monitor())
            return;
        const [x, y] = this._shownPosition();
        const [w] = this._actor.get_size();
        this._actor.set_position(this._slideGoal === 1 && this._settings.get_boolean('auto-hide') ? this._awayX(x, y, w).x : x, y);
        this._clipSlide();
        this._coverSoon();
    }

    // Auto hide and click through cannot both be on: the one switched on last wins.
    // Setting the other to false changes nothing when it is already off, so this does not loop.
    _excludeAutoHide(key) {
        if (!this._settings.get_boolean(key))
            return;
        this._settings.set_boolean(key === 'ghost' ? 'auto-hide' : 'ghost', false);
    }

    _toggle(key) {
        // With auto hide on, Hide does nothing: the widget is already out of the way.
        if (key === 'hidden' && this._settings.get_boolean('auto-hide'))
            return;
        this._settings.set_boolean(key, !this._settings.get_boolean(key));
        // Toggling click through while hidden should reveal the widget.
        if (key === 'ghost' && this._settings.get_boolean('hidden'))
            this._settings.set_boolean('hidden', false);
    }

    _applyMode() {
        if (!this._actor)
            return;
        if (this._isTray()) {
            // Only the rows under the top bar icon, when opened or for a call.
            this._actor.visible = this._trayOpen || Boolean(this._ringing);
            this._actor.reactive = true;
            for (const actor of this._hits.keys())
                actor.reactive = true;
            this._actor.opacity = 255;
            this._stopHoverWatch();
            this._stopTypingWatch();
            this._stopAutoHide();
            this._paint();
            this._reposition();
            this._syncMenu?.();
            return;
        }
        const hidden = this._settings.get_boolean('hidden');
        const ghost = this._settings.get_boolean('ghost');
        // An incoming call shows the widget even when it is hidden.
        // A fullscreen video or game on the widget's monitor hides it; a call still shows it.
        // So does sitting above a window of an app the user listed.
        const fullscreen = Boolean(this._monitor()?.inFullscreen) || this._covering;
        this._actor.visible = widgetShown({hidden, fullscreen, ringing: this._ringing, showForCalls: this._settings.get_boolean('show-for-calls')});
        // Every clickable child must be unreactive too, or it would catch clicks.
        // Faded for typing counts as click through.
        this._actor.reactive = !ghost && !this._typing;
        for (const actor of this._hits.keys())
            actor.reactive = !ghost && !this._typing;
        this._paint();
        this._actor.remove_all_transitions();
        this._hovered = false;
        // A click through widget looks as usual, and fades away under the pointer.
        this._actor.opacity = this._typing ? 0 : 255;
        if (ghost && !hidden)
            this._startHoverWatch();
        else
            this._stopHoverWatch();
        if (this._settings.get_boolean('dodge-typing') && this._actor.visible)
            this._startTypingWatch();
        else
            this._stopTypingWatch();
        if (this._settings.get_boolean('auto-hide') && this._actor.visible)
            this._startAutoHide();
        else
            this._stopAutoHide();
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
                    opacity: inside || this._typing ? 0 : 255,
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

    // Out of the way of typing. Apps tell the accessibility bus when their
    // text cursor moves, as the screen magnifier uses; the widget fades while
    // that cursor is behind it, until it moves on or the pointer moves.
    _startTypingWatch() {
        if (this._typingTimer)
            return;
        this._dodge ??= new TypingDodge();
        this._dodge.reset();
        this._caret = null;
        this._shellPid ??= new Gio.Credentials().get_unix_pid();
        const events = ['object:text-caret-moved', 'object:state-changed:focused'];
        const registered = [];
        try {
            Atspi.init();
            // The calls below wait on another program; a short wait keeps a
            // stuck editor from freezing the shell for long.
            Atspi.set_timeout(ATSPI_TIMEOUT_MS, ATSPI_TIMEOUT_MS);
            this._caretListener = Atspi.EventListener.new(event => this._onCaretEvent(event));
            for (const name of events) {
                this._caretListener.register(name);
                registered.push(name);
            }
        } catch (e) {
            console.warn(`Noti: the accessibility bus is not available, so the widget does not fade for typing (${e.message})`);
            for (const name of registered) {
                try {
                    this._caretListener.deregister(name);
                } catch (_e) {
                    // The bus may be gone already.
                }
            }
            this._caretListener = null;
            this._restoreAtspiTimeout();
            return;
        }
        // Another window: its text cursor is unknown until it moves. A
        // window that moves takes its text cursor with it.
        this._followCaretWindow();
        this._focusSignal = global.display.connect('notify::focus-window', () => {
            this._caret = null;
            this._followCaretWindow();
        });
        this._typingTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, TYPING_POLL_MS, () => {
            const [px, py] = global.get_pointer();
            const [x, y] = this._actor.get_transformed_position();
            const [width, height] = this._actor.get_transformed_size();
            const keep = Boolean(this._ringing || this._openList || this._dragging);
            if (keep)
                this._dodge.reset();
            const now = GLib.get_monotonic_time() / 1000;
            this._setTyping(!keep && this._dodge.update(this._caret, {x, y, width, height}, {x: px, y: py}, now));
            return GLib.SOURCE_CONTINUE;
        });
    }

    _followCaretWindow() {
        this._caretWindow?.disconnectObject(this);
        this._caretWindow = global.display.focus_window;
        const forget = () => {
            this._caret = null;
        };
        this._caretWindow?.connectObject('position-changed', forget, 'size-changed', forget, this);
    }

    _restoreAtspiTimeout() {
        try {
            Atspi.set_timeout(ATSPI_DEFAULT_TIMEOUT_MS, ATSPI_DEFAULT_STARTUP_MS);
        } catch (_e) {
            // Nothing to restore.
        }
    }

    _stopTypingWatch() {
        if (this._typingTimer) {
            GLib.source_remove(this._typingTimer);
            this._typingTimer = 0;
        }
        if (this._caretListener) {
            try {
                this._caretListener.deregister('object:text-caret-moved');
                this._caretListener.deregister('object:state-changed:focused');
            } catch (_e) {
                // The bus may be gone already.
            }
            this._caretListener = null;
        }
        if (this._focusSignal) {
            global.display.disconnect(this._focusSignal);
            this._focusSignal = 0;
            this._restoreAtspiTimeout();
        }
        this._caretWindow?.disconnectObject(this);
        this._caretWindow = null;
        this._caret = null;
        this._dodge?.reset();
        this._setTyping(false);
    }

    _onCaretEvent(event) {
        try {
            const source = event.source;
            // The shell's own text fields: asking about them from inside the
            // shell would wait on itself.
            const pid = source.get_process_id();
            if (pid === this._shellPid)
                return;
            // Only the app being typed in drives the widget; others change
            // their text cursors in the background.
            if (pid !== global.display.focus_window?.get_pid())
                return;
            if (event.type.startsWith('object:state-changed:focused') && !event.detail1) {
                this._caret = null;
                return;
            }
            if (!source.get_state_set().contains(Atspi.StateType.EDITABLE)) {
                this._caret = null;
                return;
            }
            this._caret = this._caretRect(source);
        } catch (_e) {
            // The app went away, or does not answer.
            this._caret = null;
        }
    }

    // Where the text cursor is on screen. A Wayland app only knows places in
    // its own window, so the window's place is added; an X11 app knows the screen.
    _caretRect(source) {
        const text = source.get_text_iface();
        if (!text)
            return null;
        const window = global.display.focus_window;
        const wayland = window && window.get_client_type() === Meta.WindowClientType.WAYLAND;
        const kind = wayland ? Atspi.CoordType.WINDOW : Atspi.CoordType.SCREEN;
        const offset = text.get_caret_offset();
        let box = text.get_character_extents(offset, kind);
        let x = box.x;
        // After the last character there is none: use the end of the one before.
        if ((box.height <= 0 || (box.x === 0 && box.y === 0)) && offset > 0) {
            box = text.get_character_extents(offset - 1, kind);
            x = box.x + box.width;
        }
        if (box.height <= 0 || box.height > 400 || (box.x === 0 && box.y === 0))
            return null;
        let y = box.y;
        if (wayland) {
            const frame = window.get_buffer_rect();
            x += frame.x;
            y += frame.y;
        }
        return {x, y, width: Math.max(box.width, 1), height: box.height};
    }

    // Faded for typing, clicks go to the app underneath, as in click through.
    _setTyping(on) {
        if (Boolean(this._typing) === on || !this._actor)
            return;
        this._typing = on;
        const through = on || this._settings.get_boolean('ghost');
        this._actor.reactive = !through;
        for (const actor of this._hits.keys())
            actor.reactive = !through;
        this._actor.remove_all_transitions();
        this._actor.ease({opacity: on || this._hovered ? 0 : 255, duration: 120, mode: Clutter.AnimationMode.EASE_OUT_QUAD});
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
                if (!dragging && !this._isTray() && Math.hypot(x - px, y - py) > DRAG_THRESHOLD) {
                    dragging = true;
                    this._dragging = true;
                }
                if (dragging)
                    this._moveTo(ax + x - px, ay + y - py);
                return Clutter.EVENT_PROPAGATE;
            },
            'button-release-event', () => {
                global.stage.disconnectObject(this);
                this._dragging = false;
                if (dragging)
                    this._finishDrag();
                else
                    onClick?.();
                return Clutter.EVENT_PROPAGATE;
            },
            this);
        return Clutter.EVENT_STOP;
    }

    _clamped(x, y) {
        const [w, h] = this._actor.get_size();
        const monitor = this._area(this._monitorNear(x + w / 2, y + h / 2));
        return [
            Math.round(Math.min(Math.max(x, monitor.x), monitor.x + monitor.width - w)),
            Math.round(Math.min(Math.max(y, monitor.y), monitor.y + monitor.height - h))];
    }

    _moveTo(x, y) {
        this._actor.set_position(...this._clamped(x, y));
    }

    // Snap to a corner when dropped near one, otherwise remember the spot.
    _finishDrag() {
        const [x, y] = this._actor.get_position();
        const [w, h] = this._actor.get_size();
        const screen = this._monitorNear(x + w / 2, y + h / 2);
        this._settings.set_int('monitor', Main.layoutManager.monitors.indexOf(screen));
        const monitor = this._area(screen);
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
        if (this._ringing && this._ringing.key === key) {
            this._showCall();
            return;
        }
        // A double click on Jobs clears the finished ones; the first click's
        // open or close is undone.
        if (key === 'jobs') {
            const now = Date.now();
            if (this._jobsClick && now - this._jobsClick.at < DOUBLE_CLICK_MS) {
                this._openList = this._jobsClick.openList;
                this._jobsClick = null;
                this._clearFinishedJobs();
                this._refresh();
                return;
            }
            this._jobsClick = {at: now, openList: this._openList};
        }
        // Rows with a list open it: Teams sections, agents, pull requests...
        if (this._listFor(key)) {
            this._toggleList(key);
            return;
        }
        if (!SOURCES[key].uri)
            return;
        this._pending[key]?.clear();
        this._refresh();
        // An open tab is brought forward; a new one only opens when there is none.
        if (this._webMode() === 'live' && this._web[key].open) {
            this._tellChrome({focusApp: key});
            this._raiseTeams(key);
            return;
        }
        Gio.AppInfo.launch_default_for_uri(SOURCES[key].uri, global.create_app_launch_context(0, -1));
    }

    // Shortcuts kept in more-shortcuts: name to accelerator.
    _moreShortcuts() {
        return this._settings.get_value('more-shortcuts').deep_unpack();
    }

    // The keys of any shortcut, or ''.
    _shortcutKeys(name) {
        if (SHORTCUTS.some(([n]) => n === name))
            return this._settings.get_strv(name)[0] ?? '';
        return this._moreShortcuts()[name] ?? '';
    }

    // Gives a shortcut its keys ('' turns it off). Another shortcut with the
    // same keys loses them, so one key press does one thing.
    _setShortcut(name, accelerator) {
        const all = {...this._moreShortcuts()};
        for (const [n] of SHORTCUTS)
            all[n] = this._shortcutKeys(n);
        const next = assignShortcut(all, name, accelerator);
        const more = {};
        for (const [n, keys] of Object.entries(next)) {
            if (SHORTCUTS.some(([own]) => own === n)) {
                if (keys !== this._shortcutKeys(n))
                    this._settings.set_strv(n, keys ? [keys] : []);
            } else if (keys) {
                more[n] = keys;
            }
        }
        this._settings.set_value('more-shortcuts', new GLib.Variant('a{ss}', more));
    }

    // What a shortcut from more-shortcuts does, or null for one this system lacks.
    _shortcutAction(name) {
        const actions = {
            'next-layout': () => this._settings.set_string('layout', nextLayout(this._settings.get_string('layout'))),
            'toggle-color-icons': () => this._toggle('color-icons'),
            'open-settings': () => this._openSettings(),
            'clear-jobs': () => this._clearFinishedJobs(),
        };
        if (actions[name])
            return actions[name];
        const row = shortcutRow(name);
        return row && SOURCES[row] && rowAvailable(row, 'gnome') ? () => this._rowShortcut(row) : null;
    }

    _grabShortcuts() {
        this._ungrabShortcuts();
        for (const [name, accelerator] of Object.entries(this._moreShortcuts())) {
            if (!accelerator || !this._shortcutAction(name))
                continue;
            const action = global.display.grab_accelerator(accelerator, Meta.KeyBindingFlags.NONE);
            if (action === Meta.KeyBindingAction.NONE)
                continue;
            Main.wm.allowKeybinding(Meta.external_binding_name_for_action(action), Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW);
            this._grabbed.set(action, name);
        }
    }

    _ungrabShortcuts() {
        for (const action of this._grabbed?.keys() ?? []) {
            global.display.ungrab_accelerator(action);
            Main.wm.allowKeybinding(Meta.external_binding_name_for_action(action), Shell.ActionMode.NONE);
        }
        this._grabbed?.clear();
    }

    // A shortcut does what clicking the row does, showing the widget first
    // if it is hidden.
    _rowShortcut(key) {
        if (this._settings.get_boolean('hidden'))
            this._settings.set_boolean('hidden', false);
        this._onRowClick(key);
        this._keyList = this._openList;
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

    // Raises the Chrome window showing the Teams or Outlook tab.
    _raiseTeams(key = 'teams') {
        const raise = () => {
            const win = global.get_window_actors().map(a => a.meta_window).find(w =>
                BROWSER_WINDOW.test(w.get_wm_class() ?? '') && SOURCES[key].match.test(w.get_title() ?? ''));
            if (win)
                Main.activateWindow(win);
            return GLib.SOURCE_REMOVE;
        };
        raise();
        this._later('raise-teams', 1500, raise);
    }

    // The ringing call, with the key of its row. Teams is looked for first,
    // then WhatsApp, each on its page when the Chrome extension is connected.
    // A hidden row's calls are ignored. Teams also rings from a desktop
    // notification.
    _currentCall() {
        const hidden = this._settings.get_strv('hidden-rows');
        // A ringing tab reports every second, so a quiet one has stopped.
        const quiet = (GLib.get_monotonic_time() - this._webSeen) / 1e6;
        for (const key of CALL_KEYS) {
            if (hidden.includes(key))
                continue;
            const web = this._web[key];
            if (this._webMode() === 'live' && web?.open && web.call && quiet < CALL_QUIET_SECONDS)
                return {...web.call, key};
            const notified = this._notifiedCall;
            if (key === 'teams' && notified && (GLib.get_monotonic_time() - notified.at) / 1e6 < NOTIFIED_CALL_SECONDS)
                return {caller: notified.caller, key};
        }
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
            return this._web[key].count ?? 0;
        return Math.max(this._titleCounts[key], this._pending[key].size);
    }

    _refresh() {
        if (!this._actor)
            return;
        // Return and Escape are only taken while the quick list is open, however it was closed.
        if (this._quickOn && this._openList !== 'quick')
            this._quickKeys(false);
        if (!this._tour)
            this._updateSeenItems();
        const hiddenRows = this._settings.get_strv('hidden-rows');
        const hideEmpty = this._settings.get_strv('hide-empty-rows');
        // The tray layout shows the rows in full when they open under the icon.
        const layout = this._isTray() ? 'standard' : this._settings.get_string('layout');
        const snoozed = pruneSnoozed(this._json('snoozed'), Date.now());
        if (Object.keys(snoozed).length !== Object.keys(this._json('snoozed')).length)
            this._settings.set_string('snoozed', JSON.stringify(snoozed));
        this._applyOrder();
        let total = 0;
        const call = this._currentCall();
        const wasRinging = Boolean(this._ringing);
        this._ringing = call;
        this._showRinging(call);
        this._visibleRows = new Set();
        for (const key of Object.keys(SOURCES)) {
            // The tour shows its sample rows, whatever is hidden or snoozed.
            const state = this._tour ? TOUR_ROWS[key] ?? {available: false, count: 0, kind: 'idle'} : this._rowState(key, call);
            const visible = this._tour ? state.available : state.available && !hiddenRows.includes(key) && !isSnoozed(snoozed, key, Date.now()) &&
                !(hideEmpty.includes(key) && rowIsEmpty(state));
            const n = state.count;
            this._counts[key] = n;
            if (visible && !state.closed)
                total += n;
            if (visible)
                this._visibleRows.add(key);
            this._state[key] = {kind: state.kind, open: this._openList === key, visible};

            const {row, name, count, chip} = this._rows[key];
            const mini = this._minis[key];
            row.visible = visible;
            mini.box.visible = visible;
            const number = n > 99 ? '99+' : `${n}`;
            count.text = state.closed ? '–' : state.badge ?? (state.noCount ? '' : number);
            count.visible = !state.noCount || Boolean(state.badge);
            if (this._rows[key].detail)
                this._setDetails(state.details ?? [], state.rotate ?? 0);
            // A row with a label, such as Weather's temperature, shows it in place of a count in small layouts.
            mini.count.visible = !state.closed && (state.badge || state.label ? true : n > 0);
            mini.count.text = state.badge ?? (state.label || number);
            // A row's own icon, such as the weather's, replaces its usual one, unless a call has taken it.
            if (state.icon && key !== this._ringRow && this._rows[key].iconName !== state.icon) {
                this._rows[key].iconName = state.icon;
                this._rows[key].icon.gicon = this._iconFile(state.icon);
                mini.icon.gicon = this._iconFile(state.icon);
            }
            if (key !== this._ringRow && name.text !== (state.name ?? SOURCES[key].name))
                name.text = state.name ?? SOURCES[key].name;
            if (chip) {
                const running = state.running ?? 0;
                chip.box.visible = running > 0;
                chip.label.text = `${running}`;
                mini.chip.box.visible = running > 0;
                mini.chip.label.text = `${running}`;
            }

            // Sample rows never alert, and are not counted in the daily summary.
            if (this._tour)
                continue;
            if (this._pulseArmed && visible && n > (this._prevCounts[key] ?? 0)) {
                this._tally[key] = (this._tally[key] ?? 0) + n - (this._prevCounts[key] ?? 0);
                this._pulse(key, state.kind === 'urgent' || state.kind === 'ringing');
            }
            if (key === 'media') {
                if (this._pulseArmed && visible && state.mediaTrack && state.mediaTrack !== this._mediaTrack)
                    this._pulse(key);
                if (state.mediaTrack || !state.available)
                    this._mediaTrack = state.mediaTrack;
            }
            this._prevCounts[key] = n;
        }

        if (call && !wasRinging) {
            this._startRinging();
            this._applyMode();
        } else if (!call && wasRinging) {
            this._stopRinging();
            this._applyMode();
        }

        this._full.visible = layout === 'standard';
        this._mini.visible = layout === 'compact' || layout === 'strip';
        for (const name of ['compact', 'strip'])
            this._actor.remove_style_class_name(name);
        if (layout !== 'standard')
            this._actor.add_style_class_name(layout);
        this._layout = layout;

        if (this._openList && this._openList !== 'quick' && (!this._visibleRows.has(this._openList) || !this._listFor(this._openList) ||
            (call && this._openList === call.key)))
            this._openList = null;
        if (this._openList)
            this._rebuildDropdown();
        this._dropdown.visible = Boolean(this._openList);
        this._watchCollapse();

        this._syncDetailTimer();
        this._paint();
        this._indicatorLabel.text = total > 0 ? `${total}` : '';
        this._syncMenu?.();
    }

    // Swaps the ringing row to a phone icon and the caller's name, and puts
    // the row that rang before back.
    _showRinging(call) {
        if (call?.key === this._ringRow && (!call || call.caller === this._rowCaller))
            return;
        const before = this._ringRow;
        this._ringRow = call?.key ?? null;
        this._rowCaller = call?.caller;
        for (const key of new Set([before, this._ringRow])) {
            if (!key || !this._rows[key])
                continue;
            const ringing = key === this._ringRow;
            const icon = this._iconFile(ringing ? 'call' : iconFor(key, SOURCES[key].icon));
            this._rows[key].icon.gicon = icon;
            this._minis[key].icon.gicon = icon;
            this._rows[key].name.text = ringing ? (call.caller || 'Incoming call') : SOURCES[key].name;
            this._rows[key].name.clutter_text.ellipsize = 3;
        }
    }

    // The settings that change how the widget looks, for paletteFor.
    _look() {
        const opacity = this._settings.get_double('opacity');
        return {
            opacity: opacity >= 0 ? opacity : null,
            border: this._settings.get_string('border-color'),
            lockedBorder: this._settings.get_string('locked-border-color'),
        };
    }

    // The theme shown: the one being previewed in the settings window, or the saved one.
    _themeId() {
        return this._settings.get_string('theme-preview') || this._settings.get_string('theme');
    }

    _palette() {
        return paletteFor(this._themeId(), this._look());
    }

    // Colours are set inline from the theme, so the stylesheet only has layout.
    _paint() {
        const t = this._palette();
        const ghost = this._settings.get_boolean('ghost');
        // The border doubles as the click through indicator.
        let border = ghost ? t.lockedBorder : t.border;
        if (this._alerting)
            border = t.accent;
        if (this._ringing && this._ringPhase)
            border = t.ok;
        this._actor.style = `background-color: ${t.bg}; border-color: ${border};`;
        // Icons are grey, in the theme's text colour, unless Colour icons is
        // on; the count beside them carries the colour of how urgent it is.
        const looks = {
            idle: {icon: t.dim, name: t.dim, badge: 'transparent', badgeText: t.dim},
            info: {icon: t.text, name: t.text, badge: 'transparent', badgeText: t.text},
            running: {icon: t.text, name: t.text, badge: 'transparent', badgeText: t.dim},
            active: {icon: t.text, name: t.text, badge: t.accent, badgeText: t.accentText},
            urgent: {icon: t.text, name: t.text, badge: t.urgent, badgeText: t.urgentText},
            closed: {icon: t.faint, name: t.faint, badge: 'transparent', badgeText: t.faint, strike: true},
            ringing: {icon: this._ringPhase ? t.text : t.ok, name: t.text, badge: t.ok, badgeText: t.okText},
        };
        for (const key of Object.keys(SOURCES)) {
            if (!this._state[key])
                continue;
            const look = looks[this._state[key].kind];
            const badge = `color: ${look.badgeText}; background-color: ${look.badge};`;
            const stripBadge = `color: ${look.badge === 'transparent' ? look.badgeText : look.badge}; background-color: transparent;`;
            const {icon, name, count, chip} = this._rows[key];
            // With colour icons on, the glyph takes the brand colour, except while urgent or
            // ringing, where the state's colour is the point.
            const tinted = this._settings.get_boolean('color-icons') && !['ringing', 'closed'].includes(this._state[key].kind);
            const iconColor = tinted ? tintFor(key, t.bgHex, t.text) : look.icon;
            icon.style = `color: ${iconColor};`;
            const decoration = look.strike ? 'line-through' : (this._state[key].open ? 'underline' : '');
            name.style = `color: ${look.name};${decoration ? ` text-decoration: ${decoration};` : ''}`;
            count.style = badge;
            const detail = this._rows[key].detail;
            if (detail) {
                detail.icon.style = `color: ${look.name};`;
                detail.label.style = `color: ${look.name};`;
            }
            this._minis[key].icon.style = `color: ${iconColor};`;
            this._minis[key].count.style = this._layout === 'strip' ? stripBadge : badge;
            this._minis[key].box.style = this._state[key].open ? `border-bottom: 2px solid ${t.ui};` : '';
            for (const c of [chip, this._minis[key].chip]) {
                if (!c)
                    continue;
                c.box.style = `background-color: ${t.ghost};`;
                c.icon.style = `color: ${t.ghostText};`;
                c.label.style = `color: ${t.ghostText};`;
            }
        }
    }

    // A new thing in a row: the count bounces, the border lights up, and a
    // tucked away widget glows at its screen edge. Do not disturb and the
    // row's alert rule can hold all of that back.
    _pulse(key, urgent = false) {
        if (this._dndNow() || !mayAlert(this._json('alert-rules'), key, urgent))
            return;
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
        this._flashEdge(urgent);
        this._flashIndicator();
        if (this._alertTimer)
            GLib.source_remove(this._alertTimer);
        this._alertTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1800, () => {
            this._alerting = false;
            this._alertTimer = 0;
            this._paint();
            return GLib.SOURCE_REMOVE;
        });
    }

    // Layouts, snooze, order and quiet times

    // The old Size setting became the layout, and the removed Dot layout
    // becomes Standard. Read once.
    _migrateLayout() {
        if (this._settings.get_string('size') === 'small' && this._settings.get_string('layout') === 'standard') {
            this._settings.set_string('layout', layoutFromSize('small'));
            this._settings.set_string('size', 'big');
        }
        if (this._settings.get_string('layout') === 'dot')
            this._settings.set_string('layout', 'standard');
    }

    _json(key) {
        try {
            const value = JSON.parse(this._settings.get_string(key));
            return value !== null && typeof value === 'object' ? value : {};
        } catch (_e) {
            return {};
        }
    }

    _dndNow() {
        const s = this._settings;
        return dndActive({
            on: s.get_boolean('dnd'), schedule: s.get_boolean('dnd-schedule'), from: s.get_string('dnd-from'), to: s.get_string('dnd-to'),
        }, new Date());
    }

    _quietNow() {
        const s = this._settings;
        return quietActive({on: s.get_boolean('quiet-hours'), from: s.get_string('quiet-from'), to: s.get_string('quiet-to')}, new Date());
    }

    _snooze(key, kind) {
        this._settings.set_string('snoozed', JSON.stringify({...this._json('snoozed'), [key]: snoozeEnd(kind, Date.now())}));
    }

    _unsnooze(key) {
        const {[key]: _gone, ...rest} = this._json('snoozed');
        this._settings.set_string('snoozed', JSON.stringify(rest));
    }

    // Puts the rows in the saved order.
    _applyOrder() {
        // A saved order from before Weather existed gets it at the top, once.
        const saved = this._settings.get_strv('row-order');
        const withWeather = putRowFirst(saved, 'weather');
        if (withWeather.length !== saved.length)
            this._settings.set_strv('row-order', withWeather);
        const order = orderRows(Object.keys(SOURCES), withWeather);
        const signature = order.join(',');
        if (signature === this._orderSignature)
            return;
        this._orderSignature = signature;
        order.forEach((key, i) => {
            this._full.set_child_at_index(this._rows[key].row, i);
            this._mini.set_child_at_index(this._minis[key].box, i);
        });
    }

    // Once a day, after the chosen hour, a notification with what came in.
    _dailyDigest() {
        if (!this._settings.get_boolean('digest'))
            return;
        const day = digestDue(new Date(), this._settings.get_int('digest-hour'), this._settings.get_string('digest-last'));
        // Held back under do not disturb or quiet hours; tried again until it can show.
        if (!day || this._dndNow() || this._quietNow())
            return;
        this._settings.set_string('digest-last', day);
        const names = Object.fromEntries(Object.entries(SOURCES).map(([key, source]) => [key, source.name]));
        this._notify('Noti daily summary', digestText(names, this._tally));
        this._tally = {};
    }

    // The quick list: everything waiting. Enter jumps to the first and
    // Escape closes it; both keys are only taken while it is open.
    _quickList() {
        if (this._settings.get_boolean('hidden'))
            this._settings.set_boolean('hidden', false);
        this._openList = this._openList === 'quick' ? null : 'quick';
        this._refresh();
        this._quickKeys(this._openList === 'quick');
    }

    _quickKeys(on) {
        this._quickOn = on;
        for (const [name, action] of [['quick-go', () => this._quickGo()], ['quick-close', () => this._quickClose()]]) {
            if (on)
                Main.wm.addKeybinding(name, this._settings, Meta.KeyBindingFlags.NONE, Shell.ActionMode.NORMAL, action);
            else
                Main.wm.removeKeybinding(name);
        }
    }

    _quickFirst() {
        const rows = Object.keys(SOURCES).filter(k => this._state[k]?.visible).map(k => ({key: k, kind: this._state[k].kind}));
        return waitingRows(rows)[0]?.key ?? null;
    }

    _quickGo() {
        const key = this._quickFirst();
        this._quickClose();
        if (key)
            this._jumpTo(key);
    }

    _quickClose() {
        this._quickKeys(false);
        this._openList = null;
        this._refresh();
    }

    // Goes to what a row is about: its first item, or the row's own action.
    _jumpTo(key) {
        const first = this._listFor(key)?.flatMap(g => g.items).find(i => i.id !== 'open');
        if (first)
            first.action?.();
        else
            this._onRowClick(key);
    }

    // Auto hide. The widget slides to the nearest side edge when the pointer
    // is away, and back when it touches the sliver left showing.
    _startAutoHide() {
        if (this._autoTimer)
            return;
        this._leftAt = GLib.get_monotonic_time();
        this._autoTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 100, () => {
            const [x, y] = global.get_pointer();
            const [ax, ay] = this._actor.get_transformed_position();
            const [aw, ah] = this._actor.get_transformed_size();
            const [shownX, shownY] = this._shownPosition();
            const {monitor} = this._awayX(shownX, shownY, aw);
            const near = x >= Math.max(ax - 2, monitor.x) && x < Math.min(ax + aw + 2, monitor.x + monitor.width)
                && y >= ay - 2 && y <= ay + ah + 2;
            const now = GLib.get_monotonic_time();
            if (near || this._dragging || this._ringing || this._alerting)
                this._leftAt = now;
            this._slideTo(!near && now - this._leftAt > AUTO_HIDE_DELAY_US ? 1 : 0);
            return GLib.SOURCE_CONTINUE;
        });
    }

    _isTray() {
        return this._settings.get_string('layout') === 'tray';
    }

    _toggleTrayOpen() {
        this._trayOpen = !this._trayOpen;
        this._openList = null;
        this._refresh();
        this._applyMode();
    }

    // Under the top bar icon, kept on its monitor.
    _trayPosition() {
        const [w] = this._actor.get_size();
        const [ix, iy] = this._indicator.get_transformed_position();
        const [iw, ih] = this._indicator.get_transformed_size();
        const monitor = Main.layoutManager.monitors[Main.layoutManager.findIndexForActor(this._indicator)] ?? Main.layoutManager.primaryMonitor;
        const x = Math.min(Math.max(ix + iw / 2 - w / 2, monitor.x + 4), monitor.x + monitor.width - w - 4);
        return [Math.round(x), Math.round(iy + ih + 4)];
    }

    _nearIndicator(x, y) {
        if (!this._indicator)
            return false;
        const [ix, iy] = this._indicator.get_transformed_position();
        const [iw, ih] = this._indicator.get_transformed_size();
        return x >= ix - 4 && x <= ix + iw + 4 && y >= iy - 4 && y <= iy + ih + 4;
    }

    // The top bar icon blinks for something new in the System tray layout.
    _flashIndicator() {
        if (!this._indicator || !this._isTray())
            return;
        const box = this._indicator.get_first_child();
        box.remove_all_transitions();
        let step = 0;
        const blink = () => {
            step++;
            if (step > TRAY_BLINKS * 2) {
                box.opacity = 255;
                return;
            }
            box.ease({opacity: step % 2 ? 40 : 255, duration: TRAY_BLINK_MS, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD, onComplete: blink});
        };
        blink();
    }

    // A list opened from the compact or strip look closes once the pointer
    // has been away for a moment. A list opened from the keyboard stays
    // until it is closed.
    _openedSmall() {
        const layout = this._settings.get_string('layout');
        if (layout === 'tray')
            return this._trayOpen;
        return (layout === 'compact' || layout === 'strip') && Boolean(this._openList);
    }

    _watchCollapse() {
        if (!this._openedSmall() || this._collapseTimer)
            return;
        this._collapseLeftAt = GLib.get_monotonic_time();
        this._collapseTimer = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 150, () => {
            if (!this._actor || !this._openedSmall()) {
                this._collapseTimer = 0;
                return GLib.SOURCE_REMOVE;
            }
            const [x, y] = global.get_pointer();
            const [ax, ay] = this._actor.get_transformed_position();
            const [aw, ah] = this._actor.get_transformed_size();
            const near = x >= ax - 2 && x <= ax + aw + 2 && y >= ay - 2 && y <= ay + ah + 2;
            const now = GLib.get_monotonic_time();
            const keyList = this._keyList && this._openList === this._keyList;
            const onIcon = this._isTray() && this._nearIndicator(x, y);
            if (near || onIcon || keyList || this._dragging || this._openList === 'quick' || this._tour || (this._isTray() && this._ringing))
                this._collapseLeftAt = now;
            if (now - this._collapseLeftAt > COLLAPSE_DELAY_US) {
                this._trayOpen = false;
                this._openList = null;
                this._refresh();
                this._applyMode();
            }
            return GLib.SOURCE_CONTINUE;
        });
    }

    _stopAutoHide() {
        if (this._autoTimer) {
            GLib.source_remove(this._autoTimer);
            this._autoTimer = 0;
        }
        this._slideTo(0);
    }

    // x for the widget when it is tucked away, and which side that is.
    _awayX(x, y, w) {
        const monitor = this._monitorNear(x + w / 2, y + this._actor.height / 2);
        const right = x + w / 2 > monitor.x + monitor.width / 2;
        return {x: right ? monitor.x + monitor.width - SLIVER : monitor.x - w + SLIVER, right, monitor};
    }

    _clipSlide() {
        if (this._dragging || !this._monitor() || (!this._slideGoal && !this._actor.get_transition('x'))) {
            this._actor.remove_clip();
            return;
        }
        const [x, y] = this._shownPosition();
        const [ax] = this._actor.get_position();
        const [w, h] = this._actor.get_size();
        const {monitor} = this._awayX(x, y, w);
        const left = Math.max(0, monitor.x - ax);
        const right = Math.min(w, monitor.x + monitor.width - ax);
        if (left === 0 && right === w)
            this._actor.remove_clip();
        else
            this._actor.set_clip(left, 0, Math.max(0, right - left), h);
    }

    _slideTo(goal) {
        if (this._slideGoal === goal || !this._actor)
            return;
        this._slideGoal = goal;
        const [x, y] = this._shownPosition();
        const [w] = this._actor.get_size();
        this._actor.remove_transition('x');
        this._actor.ease({
            x: goal ? this._awayX(x, y, w).x : x, duration: 180, mode: Clutter.AnimationMode.EASE_OUT_CUBIC,
            onComplete: () => this._clipSlide(),
        });
    }

    _isAway() {
        return this._settings.get_boolean('auto-hide') && this._slideGoal === 1;
    }

    // A soft glow along the screen edge where the widget is tucked away: a
    // thin bright bar with a wide blurred shadow, breathing twice.
    _flashEdge(urgent) {
        if (!this._isAway() || this._dndNow())
            return;
        const t = this._palette();
        const [x, y] = this._shownPosition();
        const [w, h] = this._actor.get_size();
        const {right, monitor} = this._awayX(x, y, w);
        const color = this._ringing ? t.ok : (urgent ? t.urgent : t.accent);
        const rgb = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)).join(',');
        if (!this._glow) {
            this._glow = new St.Widget({reactive: false});
            Main.layoutManager.addTopChrome(this._glow, {affectsInputRegion: false, trackFullscreen: false});
        }
        const height = Math.min(monitor.height, h + 160);
        this._glow.set_size(3, height);
        this._glow.set_position(right ? monitor.x + monitor.width - 3 : monitor.x,
            Math.round(Math.min(Math.max(y + h / 2 - height / 2, monitor.y), monitor.y + monitor.height - height)));
        this._glow.style = `background-color: rgba(${rgb},0.95); border-radius: 2px; box-shadow: ${right ? '-' : ''}6px 0 46px 18px rgba(${rgb},0.75);`;
        this._glow.remove_all_transitions();
        this._glow.opacity = 0;
        this._glow.show();
        this._glowCount = (this._glowCount ?? 0) + 1;
        const step = (opacity, duration, next) => () => this._glow?.ease({
            opacity, duration, mode: Clutter.AnimationMode.EASE_IN_OUT_QUAD, onComplete: next,
        });
        step(255, 320, step(110, 380, step(255, 380, step(0, 900, () => this._glow?.hide()))))();
    }

    // Tray icon

    _buildIndicator() {
        this._indicator = new PanelMenu.Button(0.0, 'Noti', false);
        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        box.add_child(new St.Icon({gicon: this._iconFile('noti'), style_class: 'system-status-icon'}));
        this._indicatorLabel = new St.Label({text: '', y_align: Clutter.ActorAlign.CENTER});
        box.add_child(this._indicatorLabel);
        this._indicator.add_child(box);
        // In the System tray layout a left click opens the rows and a right
        // click the menu.
        this._indicator.connect('event', (_actor, event) => {
            const type = event.type();
            const press = type === Clutter.EventType.BUTTON_PRESS && event.get_button() === Clutter.BUTTON_PRIMARY;
            if (!this._isTray() || !(press || type === Clutter.EventType.TOUCH_BEGIN))
                return Clutter.EVENT_PROPAGATE;
            this._toggleTrayOpen();
            return Clutter.EVENT_STOP;
        });

        const menu = this._indicator.menu;
        const switches = {};
        // Overriding activate keeps the menu open after a click.
        const addSwitch = (target, label, key, onToggle) => {
            const item = new PopupMenu.PopupSwitchMenuItem(label, false);
            item.connect('toggled', (_i, state) => onToggle(state));
            item.activate = () => item.toggle();
            target.addMenuItem(item);
            switches[key] = item;
        };

        const settingsItem = new PopupMenu.PopupMenuItem('Settings…');
        settingsItem.activate = () => {
            this._openSettings();
            menu.close();
        };
        menu.addMenuItem(settingsItem);
        const tourItem = new PopupMenu.PopupMenuItem('Take the tour…');
        tourItem.activate = () => {
            menu.close();
            this._openWelcome('tour');
        };
        menu.addMenuItem(tourItem);
        menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());

        // The layout is the choice most often changed, so it is here, not only in Settings.
        const layoutMenu = new PopupMenu.PopupSubMenuMenuItem('Layout');
        this._layoutItems = {};
        for (const [key, label] of Object.entries(LAYOUTS)) {
            const item = new PopupMenu.PopupMenuItem(label);
            item.connect('activate', () => this._settings.set_string('layout', key));
            layoutMenu.menu.addMenuItem(item);
            this._layoutItems[key] = item;
        }
        menu.addMenuItem(layoutMenu);
        const showLayout = () => {
            const current = this._settings.get_string('layout');
            for (const [key, item] of Object.entries(this._layoutItems))
                item.setOrnament(key === current ? PopupMenu.Ornament.DOT : PopupMenu.Ornament.NONE);
        };
        this._settings.connectObject('changed::layout', showLayout, this);
        showLayout();

        // Only what is used often. Everything else, integrations included,
        // is in Settings. Shortcuts stay, as only the shell can record them.
        addSwitch(menu, 'Show widget', 'show', state => this._settings.set_boolean('hidden', !state));
        addSwitch(menu, 'Click through', 'ghost', state => this._settings.set_boolean('ghost', state));
        addSwitch(menu, 'Auto hide at the screen edge', 'autohide', state => this._settings.set_boolean('auto-hide', state));
        addSwitch(menu, 'Do not disturb', 'dnd', state => this._settings.set_boolean('dnd', state));
        // Rows can change, so this submenu is filled when the menu opens.
        this._snoozeMenu = new PopupMenu.PopupSubMenuMenuItem('Snooze a row');
        menu.addMenuItem(this._snoozeMenu);

        // The widget's own shortcuts, then one per row, A to Z, in a second submenu.
        const keys = new PopupMenu.PopupSubMenuMenuItem('Keyboard shortcuts');
        const rowKeys = new PopupMenu.PopupSubMenuMenuItem('Shortcuts for rows');
        const rowShortcuts = Object.keys(SOURCES).filter(key => rowAvailable(key, 'gnome'))
            .map(key => [rowShortcutName(key), SOURCES[key].name, rowKeys])
            .sort((a, b) => a[1].localeCompare(b[1]));
        this._shortcutItems = [...SHORTCUT_ACTIONS.map(([name, label]) => [name, label, keys]), ...rowShortcuts].map(([name, label, parent]) => {
            const item = new PopupMenu.PopupMenuItem(label);
            const keysLabel = new St.Label({
                style_class: 'noti-accel', x_expand: true, x_align: Clutter.ActorAlign.END, y_align: Clutter.ActorAlign.CENTER,
                opacity: 170,
            });
            item.add_child(keysLabel);
            item.activate = () => this._recordShortcut(name);
            parent.menu.addMenuItem(item);
            return {name, keysLabel};
        });
        this._shortcutHints = [keys, rowKeys].map(parent => {
            const hint = new PopupMenu.PopupMenuItem('', {reactive: false});
            hint.label.add_style_class_name('noti-accel-hint');
            hint.label.opacity = 170;
            parent.menu.addMenuItem(hint);
            return hint;
        });
        menu.addMenuItem(keys);
        menu.addMenuItem(rowKeys);
        this._shortcutMenu = keys;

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
            for (const key of ['show', 'ghost', 'autohide'])
                switches[key].visible = !this._isTray();
            switches.show.setToggleState(!this._settings.get_boolean('hidden'));
            switches.show.setSensitive(!this._settings.get_boolean('auto-hide'));
            switches.ghost.setToggleState(this._settings.get_boolean('ghost'));
            switches.autohide.setToggleState(this._settings.get_boolean('auto-hide'));
            switches.dnd.setToggleState(this._settings.get_boolean('dnd'));
            for (const {name, keysLabel} of this._shortcutItems) {
                keysLabel.text = this._recording === name
                    ? 'Press keys…' : acceleratorLabel(this._shortcutKeys(name));
            }
            for (const hint of this._shortcutHints) {
                hint.label.text = this._recording
                    ? 'Esc cancels, Backspace turns it off' : 'Click one to change it';
            }

            const version = this._metadata['version-name'];
            const update = this._update;
            const notes = {
                idle: '',
                checking: ' · checking…',
                current: ' · up to date',
                available: ` · ${update.latest} available`,
                installing: ` · installing ${update.latest}…`,
                'no-token': ' · add a GitHub token to check for updates',
                error: ' · update check failed',
            };
            this._versionItem.label.text = `Version ${version}${notes[update.state]}`;
            this._updateItem.label.text = update.state === 'available'
                ? `Install update ${update.latest}` : 'Check for updates';
            this._updateItem.visible = update.state !== 'checking' && update.state !== 'installing';
        };

        menu.connect('open-state-changed', (_m, open) => {
            if (open) {
                this._buildSnoozeMenu();
                this._checkHooks();
                this._syncMenu();
            } else {
                this._stopRecording();
            }
        });
        Main.panel.addToStatusArea(this.uuid, this._indicator);
    }

    _buildSnoozeMenu() {
        const menu = this._snoozeMenu.menu;
        menu.removeAll();
        const snoozed = this._json('snoozed');
        for (const [key, source] of Object.entries(SOURCES)) {
            if (isSnoozed(snoozed, key, Date.now())) {
                const back = new PopupMenu.PopupMenuItem(`${source.name}: snoozed, bring back`);
                back.activate = () => {
                    this._unsnooze(key);
                    this._snoozeMenu.menu.close();
                };
                menu.addMenuItem(back);
            } else if (this._state[key]?.visible) {
                const row = new PopupMenu.PopupSubMenuMenuItem(source.name);
                for (const [kind, label] of Object.entries(SNOOZES)) {
                    const item = new PopupMenu.PopupMenuItem(label);
                    item.activate = () => {
                        this._snooze(key, kind);
                        this._indicator.menu.close();
                    };
                    row.menu.addMenuItem(item);
                }
                menu.addMenuItem(row);
            }
        }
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
                this._setShortcut(name, '');
                this._stopRecording();
            } else {
                const accelerator = acceleratorFor(keyval, state);
                if (accelerator) {
                    this._setShortcut(name, accelerator);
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

    // Integrations

    _startIntegrations() {
        this._checkHooks();
        this._updateHooks();
        this._watchConfig();
        this._watchBadges();
        this._every(GITHUB_POLL_SECONDS, () => this._pollGitHub());
        this._every(JENKINS_POLL_SECONDS, () => this._pollJenkins());
        for (const provider of PROVIDER_LIST)
            this._every(provider.poll, () => this._pollProvider(provider.key));
        this._every(TICKTICK_POLL_SECONDS, () => this._pollTickTick());
        this._every(60, () => this._pollSystem());
        this._every(mediaPollSeconds('linux'), () => this._pollMedia());
        this._every(OLLAMA_POLL_SECONDS, () => this._pollOllama());
        this._every(WEATHER_POLL_SECONDS, () => this._pollWeather());
        this._every(300, () => this._pollMsTodo());
        this._every(ICS_POLL_SECONDS, () => this._pollCalendars());
        this._every(ICS_LOCAL_POLL_SECONDS, () => this._pollLocalCalendars());
        this._every(600, () => {
            const now = Date.now();
            if (forgetOldSessions(this._sessions, now))
                this._saveLater('sessions.json', this._sessions);
            if (expireJobs(this._jobs, now))
                this._saveLater('jobs.json', this._jobs);
            this._refresh();
        });
    }

    _stopIntegrations() {
        this._configMonitor?.cancel();
        this._configMonitor = null;
        if (this._badgeSubscription)
            Gio.DBus.session.signal_unsubscribe(this._badgeSubscription);
        this._badgeSubscription = 0;
        // Save now rather than after the usual short delay.
        this._writeData('sessions.json', Object.fromEntries(this._sessions));
        this._writeData('jobs.json', Object.fromEntries(this._jobs));
        this._saveSeenItems(true);
    }

    // Settings file, shared with the Windows and Mac app: ~/.config/noti/config.json

    _configPath() {
        return GLib.build_filenamev([GLib.get_user_config_dir(), 'noti', 'config.json']);
    }

    _loadConfig() {
        let config = {};
        try {
            const [, bytes] = GLib.file_get_contents(this._configPath());
            config = JSON.parse(new TextDecoder().decode(bytes));
            this._integrationErrors.config = null;
        } catch (e) {
            if (!e.matches?.(GLib.FileError, GLib.FileError.NOENT))
                this._integrationErrors.config = `settings file: ${e.message}`;
        }
        return mergeConfig(config);
    }

    _watchConfig() {
        const file = Gio.File.new_for_path(this._configPath());
        try {
            this._configMonitor = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
            this._configMonitor.connect('changed', () => this._later('config', 500, () => {
                this._config = this._loadConfig();
                this._pollGitHub();
                this._pollSystem();
                this._pollMedia();
                this._pollWeather();
                this._pollMsTodo();
                this._pollJenkins();
                this._pollTickTick();
                this._pollCalendars();
                for (const provider of PROVIDER_LIST)
                    this._pollProvider(provider.key);
                this._refresh();
            }));
        } catch (e) {
            console.error(`noti: cannot watch the settings file: ${e.message}`);
        }
    }

    // Opens the settings window, on a page when given. The window runs in its
    // own process, so the page is passed in a file it reads at startup.
    _openSettings(page = null) {
        if (page) {
            const file = GLib.build_filenamev([GLib.get_user_cache_dir(), 'noti', 'prefs-page']);
            GLib.mkdir_with_parents(GLib.path_get_dirname(file), 0o700);
            GLib.file_set_contents(file, page);
        }
        this._extension.openPreferences();
    }

    // Noti's own data, such as sessions and jobs: ~/.local/share/noti

    _dataPath(name) {
        return GLib.build_filenamev([GLib.get_user_data_dir(), 'noti', name]);
    }

    _readData(name) {
        try {
            const [, bytes] = GLib.file_get_contents(this._dataPath(name));
            return JSON.parse(new TextDecoder().decode(bytes));
        } catch (_e) {
            return null;
        }
    }

    _writeData(name, value) {
        const path = this._dataPath(name);
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
            GLib.file_set_contents(path, JSON.stringify(value));
            GLib.chmod(path, 0o600);
            return true;
        } catch (e) {
            console.error(`noti: cannot save ${name}: ${e.message}`);
            return false;
        }
    }

    _loadMap(name) {
        const data = this._readData(name);
        return new Map(data && typeof data === 'object' ? Object.entries(data) : []);
    }

    _saveLater(name, map) {
        this._later(`save ${name}`, 2000, () => this._writeData(name, Object.fromEntries(map)));
    }

    _readBody(msg) {
        if (msg.get_request_body().length > 1024 * 1024)
            throw new Error('too large');
        const bytes = msg.get_request_body().flatten().get_data();
        return JSON.parse(new TextDecoder().decode(bytes ?? new Uint8Array()));
    }

    _hostOk(msg) {
        const host = (msg.get_request_headers().get_one('Host') ?? '').toLowerCase();
        return host === `127.0.0.1:${WEB_PORT}` || host === `localhost:${WEB_PORT}`;
    }

    _reply(msg, status, value) {
        msg.set_status(status, null);
        if (value !== undefined)
            msg.set_response('application/json', Soup.MemoryUse.COPY, new TextEncoder().encode(JSON.stringify(value)));
    }

    // A local POST must carry this header. Web pages cannot add it without
    // CORS approval, so they cannot write to Noti.
    _allowed(msg, methods = ['POST']) {
        if (!methods.includes(msg.get_method()) || msg.get_request_headers().get_one('X-Noti') !== '1') {
            this._reply(msg, 403);
            return false;
        }
        return true;
    }

    // Coding agent hooks: POST /hook/APP with the hook's own JSON, or
    // /hook/APP/EVENT for agents whose payload does not name the event.
    // Installed by "noti connect". Codex hooks are filed under Codex or
    // ChatGPT by the session's rollout file.

    _onHook(msg, path) {
        if (!this._allowed(msg))
            return;
        const [, , route, event = ''] = path.split('/');
        const headers = msg.get_request_headers();
        const pane = hookPane(headers.get_one('X-Herdr-Pane'), headers.get_one('X-Herdr-Socket'), herdrSocketPath(), headers.get_one('X-Hc-Terminal'), {
            orca: headers.get_one('X-Orca-Terminal'), 'agent-deck': headers.get_one('X-Agentdeck-Instance'),
            cmux: headers.get_one('X-Cmux-Surface'), rex: headers.get_one('X-Rex-Block'),
        }, this._muxKey ?? '');
        try {
            const payload = this._readBody(msg);
            if (!HOOK_ROUTES.includes(route) || !payload || typeof payload !== 'object') {
                this._reply(msg, 404);
                return;
            }
            const app = route === 'codex' ? resolveCodexApp(this._codexApps, this._sessions, payload, p => this._lookUpCodexApp(p)) : route;
            if (applyHookEvent(this._sessions, app, payload, Date.now(), pane, event)) {
                this._seeHerdrSessions();
                this._saveLater('sessions.json', this._sessions);
                this._refresh();
            }
            this._reply(msg, 204);
        } catch (_e) {
            this._reply(msg, 400);
        }
    }

    // Reads a Codex session's rollout file in the background and returns
    // null, so the hook is answered at once and counts as Codex for now.
    // Once read, the session moves to its row and later events go there.
    _lookUpCodexApp(payload) {
        const id = String(payload.session_id ?? payload.sessionId ?? '');
        this._codexLookups ??= new Set();
        if (this._codexLookups.has(id))
            return null;
        this._codexLookups.add(id);
        this._readCodexMeta(payload).then(meta => {
            if (!meta || this._cancellable.is_cancelled())
                return;
            resolveCodexApp(this._codexApps, this._sessions, payload, () => meta);
            this._saveLater('sessions.json', this._sessions);
            this._refresh();
        }).catch(e => console.error(`noti: cannot read the Codex session: ${e.message}`)).finally(() => this._codexLookups.delete(id));
        return null;
    }

    // The session_meta of the session a Codex hook reports, from its rollout
    // file: the payload's transcript_path inside ~/.codex, or the file found by
    // session id in the last days' folders. Null when it cannot be read yet.
    async _readCodexMeta(payload) {
        const codexDir = GLib.build_filenamev([GLib.get_home_dir(), '.codex']);
        let path = null;
        const given = payload.transcript_path;
        if (typeof given === 'string' && given.startsWith(`${codexDir}/`) && !given.includes('/../') && /^rollout-.+\.jsonl$/.test(GLib.path_get_basename(given)))
            path = given;
        const id = String(payload.session_id ?? payload.sessionId ?? '');
        for (let back = 0; !path && back < 7 && /^[\w-]{8,100}$/.test(id); back++) {
            const day = new Date(Date.now() - back * 86400000);
            const pad = n => String(n).padStart(2, '0');
            const dir = GLib.build_filenamev([codexDir, 'sessions', String(day.getFullYear()), pad(day.getMonth() + 1), pad(day.getDate())]);
            const name = (await this._listDirAsync(dir)).find(f => f.startsWith('rollout-') && f.endsWith(`-${id}.jsonl`));
            if (name)
                path = GLib.build_filenamev([dir, name]);
        }
        if (!path)
            return null;
        let stream;
        try {
            // The first line holds Codex's long instructions; read up to 256 KB of it.
            stream = await Gio.File.new_for_path(path).read_async(GLib.PRIORITY_DEFAULT, this._cancellable);
            const bytes = await stream.read_bytes_async(256 * 1024, GLib.PRIORITY_DEFAULT, this._cancellable);
            return parseSessionMeta(new TextDecoder().decode(bytes.get_data() ?? new Uint8Array()));
        } catch (_e) {
            return null;
        } finally {
            stream?.close_async(GLib.PRIORITY_DEFAULT, null).catch(() => {});
        }
    }

    _hookFiles() {
        const home = GLib.get_home_dir();
        return Object.fromEntries(Object.entries(HOOK_PATHS).map(([app, parts]) => [app, GLib.build_filenamev([home, ...parts])]));
    }

    // Whether each app's settings send hooks to Noti, and whether the app is there.
    _checkHooks() {
        for (const [app, path] of Object.entries(this._hookFiles())) {
            let text = '';
            try {
                text = new TextDecoder().decode(GLib.file_get_contents(path)[1]);
            } catch (_e) {
                // Not set up yet.
            }
            // The fallback without curl runs noti-cli.py, which reads the terminal itself.
            this._hooks[app] = text.includes(`${HOOK_MARK}${app}`) || text.includes('noti-cli.py hook');
            // Hooks from before they sent every terminal header.
            this._hooksOutdated[app] = text.includes(`${HOOK_MARK}${app}`) && !text.includes('X-Rex-Block');
        }
        const home = GLib.get_home_dir();
        for (const [app, parts] of Object.entries(HOOK_DIRS))
            this._hookApps[app] = GLib.file_test(GLib.build_filenamev([home, ...parts]), GLib.FileTest.IS_DIR);
    }

    _cliArgv(...args) {
        return ['python3', this.dir.get_child('noti-cli.py').get_path(), ...args];
    }

    // Outdated hooks are written again, so a session open in herdr is not
    // shown twice.
    async _updateHooks() {
        for (const app of Object.keys(HOOK_PATHS)) {
            if (this._cancellable.is_cancelled())
                return;
            if (!this._hooksOutdated[app])
                continue;
            try {
                await run(this._cliArgv('connect', app), this._cancellable, 20);
                if (this._cancellable.is_cancelled())
                    return;
                if (app === 'codex')
                    this._notify('Noti updated its Codex hook', 'Codex asks you to approve it the next time it starts.');
            } catch (e) {
                if (this._cancellable.is_cancelled())
                    return;
                console.error(`noti: updating the ${app} hook: ${e.message}`);
            }
        }
        this._checkHooks();
    }

    // The agents herdr's TUI, herdr desktop, Orca, agent-deck, cmux and Rex show on this computer.
    _herdrLocal() {
        return [...this._localAgents, ...muxPanes(this._muxes.flatMap(m => m.agents))];
    }

    // The sessions open in those agents. They are left out of their app's row
    // only while the Agents row shows them: hidden or snoozed, it does not.
    _openInAgents() {
        const hidden = this._settings.get_strv('hidden-rows').includes('agents') || isSnoozed(this._json('snoozed'), 'agents', Date.now());
        return hidden ? new Set() : herdrPanes(this._herdrLocal());
    }

    _seeHerdrSessions() {
        const local = this._herdrLocal();
        const linked = linkSessionsToHerdr(this._sessions, local);
        if (seeSessionsInHerdr(this._sessions, this._openInAgents()) || linked)
            this._saveLater('sessions.json', this._sessions);
    }

    async _connectHooks(app) {
        try {
            await run(this._cliArgv('connect', app), this._cancellable, 20);
            if (this._cancellable.is_cancelled())
                return;
            this._checkHooks();
            const name = HOOK_NAMES[app];
            this._notify(`${name} connected`, app === 'codex'
                ? 'Codex asks you to approve the new hook the next time it starts. The ChatGPT app reports through the same hooks.'
                : `New ${name} sessions report to Noti.`);
        } catch (e) {
            if (this._cancellable.is_cancelled())
                return;
            this._notify(`Could not connect ${HOOK_NAMES[app]}`, e.message);
        }
        this._refresh();
    }

    // After a new install the tour opens once. It ends by offering each setup
    // step, and no file outside Noti's own changes until one is chosen. An
    // update has nothing to show.
    _autoSetup() {
        if (this._settings.get_string('auto-setup'))
            return;
        this._settings.set_string('auto-setup', this._metadata['version-name']);
        if (!this._usedBefore)
            this._openWelcome('tour');
    }

    // Welcome and tour

    // A panel beside the widget: on the first run it shows what is set
    // up and offers the rest, then offers the tour. From the menu it starts at
    // the tour. It sits in the shell rather than the settings window, so
    // the widget can be tried while it shows.
    async _openWelcome(start = null) {
        if (this._welcome) {
            if (start === 'tour' && this._welcomeStep < 0)
                this._welcomeGo(0);
            return;
        }
        this._welcome = new St.BoxLayout({style_class: 'noti-welcome', vertical: true, reactive: true});
        Main.layoutManager.addTopChrome(this._welcome);
        this._welcomeStep = -1;
        this._welcomeItems = [];
        this._welcomeError = '';
        if (start === 'tour') {
            this._welcomeGo(0);
            return;
        }
        this._drawWelcome();
        this._welcomeItems = await this._readWelcomeItems();
        this._drawWelcome();
    }

    _closeWelcome() {
        this._stopTourWatch();
        if (this._welcome) {
            Main.layoutManager.removeChrome(this._welcome);
            this._welcome.destroy();
            this._welcome = null;
        }
        if (this._tour)
            this._setTour(false);
    }

    // The widget shows sample rows while the tour runs, in plain view so
    // each step can be tried.
    _setTour(on) {
        this._tour = on;
        if (on) {
            this._settings.set_boolean('hidden', false);
            this._settings.set_boolean('ghost', false);
        }
        this._openList = null;
        this._refresh();
    }

    _welcomeGo(step) {
        if (this._welcomeStep < 0 && step >= 0)
            this._setTour(true);
        this._welcomeStep = step;
        this._drawWelcome();
    }

    // Beside the widget, on the side towards the middle of the screen.
    _placeWelcome() {
        const panel = this._welcome;
        if (!panel || !this._actor)
            return;
        const monitor = this._monitor();
        const area = Main.layoutManager.getWorkAreaForMonitor(monitor.index);
        const [wx, wy] = this._shownPosition();
        const [ww] = this._actor.get_size();
        // The shell keeps the size of the page before, so the size is set
        // from what this page needs, measured with the last size cleared.
        panel.set_size(-1, -1);
        const [, pw] = panel.get_preferred_width(-1);
        const [, ph] = panel.get_preferred_height(pw);
        panel.set_size(pw, ph);
        const gap = 24;
        const right = wx + ww / 2 > area.x + area.width / 2;
        const x = right ? wx - pw - gap : wx + ww + gap;
        panel.set_position(
            Math.round(Math.min(Math.max(x, area.x), area.x + area.width - pw)),
            Math.round(Math.min(Math.max(wy, area.y), area.y + area.height - ph)));
    }

    // Setup Noti can do, as on the Setup page: [{key, name, hint, state,
    // ask}]. A step with ask needs the user's password, so it waits for a click.
    async _readWelcomeItems() {
        let status = {};
        try {
            status = JSON.parse(await run(this._cliArgv('setup', 'status'), this._cancellable, 20));
        } catch (e) {
            console.error(`noti: setup status: ${e.message}`);
        }
        const hook = info => (!info?.installed ? 'unavailable' : (info.connected ? 'done' : 'todo'));
        const item = (key, name, hint, state, ask = false) => ({key, name, hint, state, ask});
        return [
            item('claude', 'Claude Code', 'Sessions report to Noti, so you see which need you.', hook(status.claude)),
            item('codex', 'Codex', 'Sessions report to Noti, also those of the ChatGPT app. Codex asks you to approve the hook once.', hook(status.codex)),
            ...Object.keys(HOOK_PATHS).filter(app => app !== 'claude' && app !== 'codex').map(app =>
                item(app, HOOK_NAMES[app], 'Sessions report to Noti, so you see which need you.', hook(status[app]))),
            item('github', 'GitHub sign in', 'Uses the sign in of the GitHub CLI, so you do not make a token.',
                this._config.github.token ? 'done' : (status.gh?.available ? 'todo' : 'unavailable')),
            item('chrome', 'Chrome extension', 'Teams, Outlook, mail and chat tabs. Chrome takes it from a system policy, so this asks for your password.',
                this._webMode() === 'live' ? 'done' : 'todo', true),
        ].filter(i => i.state !== 'unavailable');
    }

    async _welcomeSetup(key, on) {
        this._welcomeError = '';
        try {
            if (key in HOOK_PATHS)
                await run(this._cliArgv(on ? 'connect' : 'disconnect', key), this._cancellable, 20);
            else if (key === 'github')
                await run(this._cliArgv('setup', 'github'), this._cancellable, 20);
            else if (key === 'chrome')
                await this._installChrome();
        } catch (e) {
            this._welcomeError = `Could not set that up: ${e.message}`;
        }
        this._config = this._loadConfig();
        this._checkHooks();
        this._refresh();
        if (!this._welcome)
            return;
        this._welcomeItems = await this._readWelcomeItems();
        this._drawWelcome();
    }

    // Drawn again for each page and step. Colours come from the theme, on
    // its solid background so the text stays readable.
    _drawWelcome() {
        const panel = this._welcome;
        if (!panel)
            return;
        this._stopTourWatch();
        panel.destroy_all_children();
        const t = this._palette();
        const solid = (THEMES[this._themeId()] ?? THEMES.dark).bg;
        panel.style = `background-color: ${solid}; border-color: ${t.border};`;
        const label = (text, styleClass, color = t.text) => {
            const widget = new St.Label({text, style_class: styleClass, style: `color: ${color};`, x_expand: true, y_align: Clutter.ActorAlign.CENTER});
            widget.clutter_text.line_wrap = true;
            widget.clutter_text.ellipsize = 0;
            return widget;
        };
        const primaryStyle = `background-color: ${t.ui}; color: ${t.uiText}; border: 1px solid ${t.ui};`;
        const plainStyle = `color: ${t.text}; border: 1px solid ${t.border};`;
        const button = (text, onClick, primary = false) => {
            const widget = new St.Button({
                label: text, style_class: 'noti-welcome-button', style: primary ? primaryStyle : plainStyle,
                can_focus: true, y_align: Clutter.ActorAlign.CENTER,
            });
            widget.connect('clicked', () => onClick(widget));
            return widget;
        };
        const row = (...children) => {
            const box = new St.BoxLayout({style_class: 'noti-welcome-row'});
            for (const child of children.filter(Boolean))
                box.add_child(child);
            return box;
        };
        const footer = new St.BoxLayout({style_class: 'noti-welcome-footer'});
        const spacer = () => new St.Widget({x_expand: true});

        if (this._welcomeStep < 0) {
            const done = this._welcomeItems.filter(i => i.state === 'done');
            const todo = this._welcomeItems.filter(i => i.state === 'todo');
            panel.add_child(label('Welcome to Noti', 'noti-welcome-title'));
            panel.add_child(label('A small widget that shows what needs you, from your apps, agents, builds and tasks.', 'noti-welcome-text', t.dim));
            if (done.length > 0) {
                panel.add_child(label('ALREADY SET UP', 'noti-welcome-heading', t.dim));
                for (const item of done) {
                    panel.add_child(row(new St.Label({text: '✓', style_class: 'noti-welcome-check', style: `color: ${t.ok};`, y_align: Clutter.ActorAlign.CENTER}),
                        label(item.name, 'noti-welcome-name'),
                        Object.keys(HOOK_PATHS).includes(item.key) ? button('Disconnect', () => this._welcomeSetup(item.key, false)) : null));
                }
            }
            panel.add_child(label(todo.length > 0 ? 'A FEW THINGS NEED YOU' : 'NOTHING ELSE NEEDS YOU', 'noti-welcome-heading', t.dim));
            for (const item of todo) {
                const text = new St.BoxLayout({vertical: true, x_expand: true});
                text.add_child(label(item.name, 'noti-welcome-name'));
                text.add_child(label(item.hint, 'noti-welcome-hint', t.dim));
                panel.add_child(row(text, button(item.ask ? 'Allow' : 'Set up', widget => {
                    widget.reactive = false;
                    this._welcomeSetup(item.key, true);
                }, true)));
            }
            if (todo.length === 0)
                panel.add_child(label('Connect services such as Jira, Linear or your calendar any time in Settings.', 'noti-welcome-hint', t.dim));
            if (this._welcomeError)
                panel.add_child(label(this._welcomeError, 'noti-welcome-hint', t.urgent));
            footer.add_child(button('Skip the tour', () => this._closeWelcome()));
            footer.add_child(spacer());
            footer.add_child(button('Take the tour', () => this._welcomeGo(0), true));
            panel.add_child(footer);
            this._placeWelcome();
            return;
        }

        const shortcuts = Object.fromEntries(SHORTCUTS.map(([name]) => {
            const accelerator = this._settings.get_strv(name)[0];
            return [name, accelerator ? acceleratorLabel(accelerator) : ''];
        }));
        const steps = TOUR_STEPS;
        const step = steps[this._welcomeStep];
        const last = this._welcomeStep === steps.length - 1;
        panel.add_child(label(`Step ${this._welcomeStep + 1} of ${steps.length}`, 'noti-welcome-count', t.dim));
        panel.add_child(label(step.title, 'noti-welcome-title'));
        panel.add_child(label(stepText(step, shortcuts, 'gnome'), 'noti-welcome-text'));
        if (step.legend) {
            for (const [color, text] of [[t.urgent, 'Needs you now'], [t.accent, 'Worth a look'], [t.ghost, 'Running'], [t.dim, 'Quiet']]) {
                const swatch = new St.Widget({style_class: 'noti-welcome-swatch', style: `background-color: ${color};`, y_align: Clutter.ActorAlign.CENTER});
                panel.add_child(row(swatch, label(text, 'noti-welcome-name')));
            }
        }
        const next = button(last ? 'Finish' : 'Next', () => (last ? this._closeWelcome() : this._welcomeGo(this._welcomeStep + 1)), !step.try);
        if (step.try) {
            const box = label('Try it now. This step ticks itself off when you do.', 'noti-welcome-try', t.dim);
            box.style += ` border-color: ${t.border};`;
            panel.add_child(box);
            this._startTourWatch(step.try, () => {
                box.text = '✓ Done';
                box.style = `color: ${t.ok}; border-color: ${t.ok};`;
                next.style = primaryStyle;
            });
        }
        if (step.action === 'auto-hide') {
            const text = () => (this._settings.get_boolean('auto-hide') ? 'Auto hide is on' : 'Turn on auto hide');
            panel.add_child(row(button(text(), widget => {
                this._settings.set_boolean('auto-hide', !this._settings.get_boolean('auto-hide'));
                widget.label = text();
            }), spacer()));
        }
        if (step.action === 'browser')
            panel.add_child(row(button('Add Noti for Chrome', () => this._installChrome(), true), spacer()));
        if (step.action === 'settings')
            panel.add_child(row(button('Open Settings', () => this._openSettings('setup')), spacer()));
        if (!last)
            footer.add_child(button('End tour', () => this._closeWelcome()));
        footer.add_child(spacer());
        if (this._welcomeStep > 0)
            footer.add_child(button('Back', () => this._welcomeGo(this._welcomeStep - 1)));
        footer.add_child(next);
        panel.add_child(footer);
        this._placeWelcome();
    }

    // Watches for the change a step asks the user to try.
    _startTourWatch(kind, onDone) {
        const s = this._settings;
        const state = () => ({
            openList: this._openList, corner: s.get_int('corner'), x: s.get_int('x'), y: s.get_int('y'),
            hidden: s.get_boolean('hidden'), ghost: s.get_boolean('ghost'),
        });
        const start = state();
        const seen = {};
        this._tourWatch = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 400, () => {
            const now = state();
            seen.hidden ||= now.hidden;
            seen.ghost ||= now.ghost;
            if (!tourTried(kind, start, now, seen))
                return GLib.SOURCE_CONTINUE;
            this._tourWatch = 0;
            onDone();
            return GLib.SOURCE_REMOVE;
        });
    }

    _stopTourWatch() {
        if (this._tourWatch)
            GLib.source_remove(this._tourWatch);
        this._tourWatch = 0;
    }

    // Looking at a finished session clears its done badge. Its terminal or
    // app window is raised when one has the project in its title.
    _seeSession(session) {
        if (markSessionSeen(this._sessions, session.key)) {
            this._saveLater('sessions.json', this._sessions);
            this._refresh();
        }
        const win = global.get_window_actors().map(a => a.meta_window).find(w =>
            session.title && (w.get_title() ?? '').includes(session.title));
        if (win)
            Main.activateWindow(win);
    }

    // Jobs: POST /jobs with a job, or {"clear": id}; GET /jobs lists them.

    _onJobs(msg) {
        if (!this._allowed(msg, ['GET', 'POST']))
            return;
        if (msg.get_method() === 'GET') {
            this._reply(msg, 200, summarizeJobs(this._jobs).jobs);
            return;
        }
        let input;
        try {
            input = this._readBody(msg);
        } catch (_e) {
            this._reply(msg, 400, {error: 'expected JSON'});
            return;
        }
        const error = this._applyJob(input);
        if (error) {
            this._reply(msg, 400, {error});
            return;
        }
        this._reply(msg, 200, {ok: true});
    }

    // Applies a job report from the endpoint. Returns an error text, or null.
    _applyJob(input) {
        const {error, changed, notice} = reportJob(this._jobs, input, this._config.jobs, Date.now());
        if (error)
            return error;
        if (notice)
            this._notify(...notice);
        if (changed) {
            this._saveLater('jobs.json', this._jobs);
            this._refresh();
        }
        return null;
    }

    // Clears done and failed jobs, from a double click on the Jobs row, its
    // list, a shortcut or the tray menu.
    _clearFinishedJobs() {
        if (clearFinishedJobs(this._jobs) === 0)
            return;
        if (this._openList === 'jobs' && this._jobs.size === 0)
            this._openList = null;
        this._saveLater('jobs.json', this._jobs);
        this._refresh();
    }

    _seeJob(job) {
        if (job.url)
            this._openUri(job.url);
        if (seeJob(this._jobs, job.id)) {
            this._saveLater('jobs.json', this._jobs);
            this._refresh();
        }
    }

    // HTTP for the integrations. Throws on a status outside 2xx.
    async _fetch(url, {method = 'GET', headers = {}, body = null, contentType = 'application/json', raw = false} = {}) {
        const msg = Soup.Message.new(method, url);
        if (!msg)
            throw new Error(`not a valid URL: ${url}`);
        for (const [name, value] of Object.entries(headers))
            msg.get_request_headers().append(name, value);
        if (body !== null)
            msg.set_request_body_from_bytes(contentType, new GLib.Bytes(new TextEncoder().encode(body)));
        const bytes = await this._http.send_and_read_async(msg, GLib.PRIORITY_DEFAULT, this._cancellable);
        const status = msg.get_status();
        if (status < 200 || status >= 300)
            throw Object.assign(new Error(`${GLib.Uri.parse(url, GLib.UriFlags.NONE).get_host()} answered ${status}`), {body: new TextDecoder().decode(bytes.get_data() ?? new Uint8Array())});
        return raw ? bytes.get_data() : new TextDecoder().decode(bytes.get_data() ?? new Uint8Array());
    }

    async _poll(name, fn) {
        if (this._busy[name])
            return;
        this._busy[name] = true;
        try {
            await fn();
            this._integrationErrors[name] = null;
        } catch (e) {
            if (!this._cancellable.is_cancelled()) {
                if (this._integrationErrors[name] !== e.message)
                    console.error(`noti: ${name}: ${e.message}`);
                this._integrationErrors[name] = e.message;
            }
        } finally {
            this._busy[name] = false;
            this._refresh();
        }
    }

    // Pull requests, from GitHub's API with the token set in the settings window.
    _pollGitHub() {
        return this._poll('github', async () => {
            const {enabled, token} = this._config.github;
            if (enabled === false || !token) {
                this._prs = null;
                return;
            }
            const out = await this._fetch(`${GITHUB_API}/graphql`, {
                method: 'POST', body: JSON.stringify({query: githubQuery(this._config.github)}),
                headers: {Authorization: `Bearer ${token}`, 'User-Agent': 'Noti'},
            }).catch(e => {
                throw new Error(/answered 401/.test(e.message) ? 'GitHub rejected the token' : e.message);
            });
            const prs = parsePullRequests(JSON.parse(out), this._config.github);
            this._prs = withFailedRuns(prs, await this._failedRuns(token, prs.login));
            if (prs.warning)
                throw new Error(prs.warning);
        });
    }

    // Failed GitHub Actions runs from your recently pushed repositories. A
    // failure here never hides the pull requests, so it only logs.
    async _failedRuns(token, login) {
        if (this._config.github.actions === false || !login)
            return [];
        const headers = {Authorization: `Bearer ${token}`, 'User-Agent': 'Noti', Accept: 'application/vnd.github+json'};
        try {
            const repos = parseActionRepos(JSON.parse(await this._fetch(actionsReposUrl(), {headers})));
            const runs = await Promise.all(repos.map(async repo =>
                ({repo, json: JSON.parse(await this._fetch(actionsRunsUrl(repo, login, Date.now()), {headers}))})));
            return parseFailedRuns(runs);
        } catch (e) {
            console.error(`noti: GitHub Actions: ${e.message}`);
            return [];
        }
    }

    _pollJenkins() {
        return this._poll('jenkins', async () => {
            const config = this._config.jenkins;
            const urls = jenkinsUrls(config);
            if (urls.length === 0) {
                this._jenkins = null;
                return;
            }
            const headers = {};
            if (config.user && config.token)
                headers.Authorization = `Basic ${GLib.base64_encode(new TextEncoder().encode(`${config.user}:${config.token}`))}`;
            const responses = await Promise.all(urls.map(async url => JSON.parse(await this._fetch(url, {headers}))));
            this._jenkins = parseJenkins(responses);
        });
    }

    _mediaPlayer() {
        return this._config?.media.enabled ? currentMedia(this._nativeMedia, this._browserMedia) : null;
    }

    _mediaBus(name, path, iface, method, parameters = null) {
        return Gio.DBus.session.call(name, path, iface, method, parameters, null,
            Gio.DBusCallFlags.NONE, 3500, this._cancellable);
    }

    async _readMpris() {
        const names = await this._mediaBus('org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames');
        const readings = await Promise.all(names.deepUnpack()[0].filter(name => name.startsWith('org.mpris.MediaPlayer2.')).map(async name => {
            try {
                const reply = await this._mediaBus(name, '/org/mpris/MediaPlayer2', 'org.freedesktop.DBus.Properties',
                    'GetAll', new GLib.Variant('(s)', ['org.mpris.MediaPlayer2.Player']));
                return mprisMedia(name, reply.recursiveUnpack()[0]);
            } catch (_e) {
                return null;
            }
        }));
        return readings.filter(Boolean);
    }

    _pollMedia() {
        return this._poll('media', async () => {
            if (!this._config.media.enabled) {
                this._nativeMedia.clear();
                this._browserMedia.clear();
                this._mediaArt = null;
                return;
            }
            const readings = await this._readMpris().catch(() => []);
            if (this._cancellable.is_cancelled())
                return;
            this._nativeMedia = updateMedia(this._nativeMedia, readings);
            this._loadMediaArtwork();
        });
    }

    async _mediaControl(id, command) {
        const player = this._mediaPlayer();
        if (player?.id !== id || !player.commands.includes(command))
            return;
        if (id.startsWith('browser:')) {
            this._tellChrome(browserMediaCommand(id, command));
        } else {
            await this._mediaBus(id, '/org/mpris/MediaPlayer2', 'org.mpris.MediaPlayer2.Player', command).catch(() => {});
            if (!this._cancellable.is_cancelled())
                this._pollMedia();
        }
    }

    async _loadMediaArtwork() {
        const player = this._mediaPlayer();
        const key = player?.artData || player?.artwork;
        if (this._mediaArt?.key === key)
            return;
        const entry = this._mediaArt = {key, version: ++this._mediaArtVersion, icon: null};
        if (!key)
            return;
        try {
            const bytes = await this._readMediaArtwork(player);
            if (bytes && mediaImageType(bytes) && this._mediaArt === entry) {
                entry.icon = Gio.BytesIcon.new(new GLib.Bytes(bytes));
                entry.version = ++this._mediaArtVersion;
                if (this._openList === 'media' && !this._cancellable.is_cancelled())
                    this._refresh();
            }
        } catch (_e) {
            // Artwork is optional and a track can change before it loads.
        }
    }

    async _readMediaArtwork({artData, artwork}) {
        if (typeof artData === 'string' && artData.length <= Math.ceil(MEDIA_ART_LIMIT / 3) * 4 &&
            /^[A-Za-z0-9+/]+={0,2}$/.test(artData))
            return GLib.base64_decode(artData);
        if (typeof artwork !== 'string' || artwork.length > 4096)
            return null;
        const uri = GLib.Uri.parse(artwork, GLib.UriFlags.NONE);
        const scheme = uri.get_scheme();
        if (uri.get_userinfo() || (scheme !== 'file' && scheme !== 'https'))
            return null;
        const priority = GLib.PRIORITY_DEFAULT;
        const cancellable = this._cancellable;
        let stream;
        if (scheme === 'file') {
            if (uri.get_host() && uri.get_host() !== 'localhost')
                return null;
            stream = await Gio.File.new_for_uri(artwork).read_async(priority, cancellable);
        } else {
            const msg = Soup.Message.new('GET', artwork);
            msg.add_flags(Soup.MessageFlags.NO_REDIRECT);
            stream = await this._http.send_async(msg, priority, cancellable);
            if (msg.get_status() !== 200) {
                await stream.close_async(priority, null);
                return null;
            }
        }
        try {
            const chunks = [];
            let size = 0;
            while (size <= MEDIA_ART_LIMIT) {
                const bytes = await stream.read_bytes_async(65536, priority, cancellable);
                if (bytes.get_size() === 0) {
                    const image = new Uint8Array(size);
                    let offset = 0;
                    for (const chunk of chunks) {
                        image.set(chunk, offset);
                        offset += chunk.length;
                    }
                    return image;
                }
                size += bytes.get_size();
                chunks.push(bytes.get_data());
            }
            return null;
        } finally {
            await stream.close_async(priority, null);
        }
    }

    // Low battery, low disk space and a VPN that dropped, read from /sys and
    // the file system. A VPN counts as dropped once seen and then gone, and
    // fades after 15 minutes so an intended disconnect does not linger.
    async _pollSystem() {
        const config = this._config?.system;
        if (!config || config.enabled === false) {
            this._localData.system = null;
            return;
        }
        const read = path => {
            try {
                return new TextDecoder().decode(GLib.file_get_contents(path)[1]);
            } catch (_e) {
                return '';
            }
        };
        let battery = null;
        const base = '/sys/class/power_supply';
        for (const name of this._listDir(base).filter(n => n.startsWith('BAT'))) {
            battery = batteryFromSysfs(read(`${base}/${name}/capacity`), read(`${base}/${name}/status`));
            if (battery)
                break;
        }
        const disks = await this._homeDisk();
        if (this._cancellable.is_cancelled())
            return;
        const up = this._listDir('/sys/class/net').filter(n => read(`/sys/class/net/${n}/operstate`).trim() !== 'down');
        const vpn = vpnFromInterfaces(up);
        const now = Date.now();
        for (const name of vpn) {
            this._vpnSeen[name] = true;
            delete this._vpnDown[name];
        }
        for (const name of droppedVpns(Object.keys(this._vpnSeen), vpn)) {
            this._vpnDown[name] ??= now;
            if (now - this._vpnDown[name] > 15 * 60 * 1000) {
                delete this._vpnSeen[name];
                delete this._vpnDown[name];
            }
        }
        const result = systemItems({battery, disks, vpn, vpnDropped: Object.keys(this._vpnDown)}, config);
        // The row only appears when something needs a look.
        this._localData.system = result.attention > 0 ? result : null;
        this._refresh();
    }

    // The home folder's free space, asked without blocking the shell, as a
    // stale network home can hang. While a question is still out, the last
    // answer is used.
    async _homeDisk() {
        if (this._diskQuery)
            return this._disks ?? [];
        this._diskQuery = true;
        try {
            const info = await Gio.File.new_for_path(GLib.get_home_dir()).query_filesystem_info_async('filesystem::free,filesystem::size',
                GLib.PRIORITY_DEFAULT, this._cancellable);
            const free = info.get_attribute_uint64('filesystem::free');
            const size = info.get_attribute_uint64('filesystem::size');
            this._disks = size > 0 ? [{name: '/', freePercent: free / size * 100, freeGb: free / 1e9}] : [];
        } catch (_e) {
            // No disk information.
            this._disks = [];
        } finally {
            this._diskQuery = false;
        }
        return this._disks;
    }

    async _listDirAsync(path) {
        try {
            const names = [];
            const enumerator = await Gio.File.new_for_path(path).enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NONE,
                GLib.PRIORITY_DEFAULT, this._cancellable);
            for (let batch; (batch = await enumerator.next_files_async(100, GLib.PRIORITY_DEFAULT, this._cancellable)).length > 0;)
                names.push(...batch.map(info => info.get_name()));
            return names;
        } catch (_e) {
            return [];
        }
    }

    _listDir(path) {
        try {
            const names = [];
            const enumerator = Gio.File.new_for_path(path).enumerate_children('standard::name', Gio.FileQueryInfoFlags.NONE, null);
            for (let info = enumerator.next_file(null); info; info = enumerator.next_file(null))
                names.push(info.get_name());
            return names;
        } catch (_e) {
            return [];
        }
    }

    // The temperature and today's forecast. Only the place's coordinates are sent.
    _pollWeather() {
        return this._poll('weather', async () => {
            const config = this._config.weather;
            const url = config.enabled === false ? '' : weatherUrl(config);
            if (!url) {
                this._weather = null;
                return;
            }
            const weather = parseWeather(JSON.parse(await this._fetch(url)));
            if (!weather)
                throw new Error('no forecast for this place');
            this._weather = weather;
        });
    }

    // The models Ollama has loaded. Ollama not running is normal, not an error.
    async _pollOllama() {
        try {
            this._ollama = parseOllama(JSON.parse(await this._fetch(OLLAMA_URL)));
        } catch (_e) {
            this._ollama = null;
        }
        this._refresh();
    }

    // One token based service, described in core/providers/.
    _pollProvider(key) {
        const provider = PROVIDERS[key];
        return this._poll(key, async () => {
            const config = this._config[key];
            if (!providerConfigured(provider, config)) {
                this._providerData[key] = null;
                return;
            }
            try {
                const responses = await runProvider(provider, config, async r => JSON.parse(await this._fetch(r.url, {
                    method: r.method ?? 'GET', headers: r.headers ?? {}, body: r.body ?? null,
                })));
                if (!responses) {
                    this._providerData[key] = null;
                    return;
                }
                this._providerData[key] = parseProvider(provider, responses, config);
            } catch (e) {
                throw new Error(providerError(provider, e));
            }
        });
    }

    // TickTick: sign in once in the browser; the token is kept in Noti's data.

    _ticktickRedirect() {
        return `http://127.0.0.1:${WEB_PORT}/ticktick/callback`;
    }

    // Microsoft To Do. Sign in uses the device code flow: Noti shows a code
    // in a notification and copies it, the person types it on Microsoft's
    // page, and Noti polls until it has a token.
    // The settings window runs apart from the shell, so its Sign in and
    // Install buttons ask through a setting. The time in it makes each
    // click a change.
    _shellRequest() {
        const request = this._settings.get_string('shell-request').split(' ')[0];
        if (!request)
            return;
        this._settings.set_string('shell-request', '');
        this._config = this._loadConfig();
        if (request === 'ticktick')
            this._ticktickSignIn();
        else if (request === 'mstodo')
            this._mstodoSignIn();
        else if (request === 'herdr')
            this._installHerdr();
        else if (request === 'chrome')
            this._installChrome();
    }

    async _mstodoSignIn() {
        const {clientId} = this._config.mstodo;
        if (!clientId) {
            this._openSettings('mstodo');
            return;
        }
        try {
            const login = parseDeviceCode(JSON.parse(await this._fetch(MSTODO_DEVICE_URL, {
                method: 'POST', body: mstodoDeviceBody(clientId), contentType: 'application/x-www-form-urlencoded',
            // Microsoft explains a refusal in the body of its 400 answer.
            }).catch(e => {
                if (e.body)
                    return e.body;
                throw e;
            })));
            const until = Date.now() + login.expiresIn * 1000;
            let interval = login.interval;
            // A newer sign in supersedes this one, even if a request of this one is still in flight.
            const generation = this._mstodoGeneration = (this._mstodoGeneration ?? 0) + 1;
            this._openUri(login.url);
            St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, login.userCode);
            this._notify('Microsoft To Do sign in', `Enter ${login.userCode} on the page that opened. The code is copied.`, null, true);
            const poll = async () => {
                if (this._cancellable.is_cancelled() || Date.now() > until || generation !== this._mstodoGeneration)
                    return;
                let reply;
                try {
                    reply = parseTokenReply(JSON.parse(await this._fetch(MSTODO_TOKEN_URL, {
                        method: 'POST', body: mstodoPollBody(clientId, login.deviceCode), contentType: 'application/x-www-form-urlencoded',
                    }).catch(e => e.body ?? '{}')));
                } catch (_e) {
                    reply = {state: 'pending'};
                }
                if (generation !== this._mstodoGeneration)
                    return;
                if (reply.state === 'ok') {
                    if (!this._writeData('mstodo.json', {refresh_token: reply.refreshToken, access_token: reply.accessToken, expires: Date.now() + reply.expiresIn * 1000})) {
                        this._notify('Microsoft To Do sign in failed', 'Noti could not save the sign in. Check ~/.local/share/noti.', null, true);
                        return;
                    }
                    this._notify('Microsoft To Do connected', 'Tasks due today and overdue show in the To Do row.', null, true);
                    this._pollMsTodo();
                    return;
                }
                if (reply.state === 'failed') {
                    this._notify('Microsoft To Do sign in failed', reply.message, null, true);
                    return;
                }
                if (reply.state === 'slow')
                    interval += 5;
                this._later('mstodo-poll', interval * 1000, () => {
                    poll();
                    return GLib.SOURCE_REMOVE;
                });
            };
            this._later('mstodo-poll', interval * 1000, () => {
                poll();
                return GLib.SOURCE_REMOVE;
            });
        } catch (e) {
            this._notify('Microsoft To Do sign in failed', e.message, null, true);
        }
    }

    // A working access token, refreshed when it is about to run out.
    async _mstodoToken() {
        const saved = this._readData('mstodo.json');
        if (!saved?.refresh_token)
            return null;
        if (saved.access_token && saved.expires > Date.now() + 120000)
            return saved.access_token;
        let reply;
        try {
            reply = parseTokenReply(JSON.parse(await this._fetch(MSTODO_TOKEN_URL, {
                method: 'POST', body: mstodoRefreshBody(this._config.mstodo.clientId, saved.refresh_token), contentType: 'application/x-www-form-urlencoded',
            })));
        } catch (e) {
            throw new Error(/answered 400/.test(e.message) ? 'sign in again' : e.message);
        }
        this._writeData('mstodo.json', {refresh_token: reply.refreshToken || saved.refresh_token, access_token: reply.accessToken, expires: Date.now() + reply.expiresIn * 1000});
        return reply.accessToken;
    }

    _pollMsTodo() {
        return this._poll('mstodo', async () => {
            const config = this._config.mstodo;
            if (config.enabled === false || !config.clientId) {
                this._localData.mstodo = null;
                return;
            }
            const token = await this._mstodoToken();
            if (!token) {
                this._localData.mstodo = null;
                return;
            }
            const headers = {Authorization: `Bearer ${token}`};
            const lists = JSON.parse(await this._fetch(mstodoListsUrl(), {headers})).value ?? [];
            const withTasks = await Promise.all(lists.map(async list => ({
                list, tasks: JSON.parse(await this._fetch(mstodoTasksUrl(list.id), {headers}).catch(() => '{"value":[]}')).value ?? [],
            })));
            this._localData.mstodo = parseTodo(withTasks, Date.now(), this._endOfToday());
            this._refresh();
        });
    }

    _ticktickSignIn() {
        const {clientId} = this._config.ticktick;
        if (!clientId) {
            this._openSettings('ticktick');
            return;
        }
        this._ticktickState = GLib.uuid_string_random();
        const params = {
            scope: 'tasks:read', client_id: clientId, state: this._ticktickState,
            redirect_uri: this._ticktickRedirect(), response_type: 'code',
        };
        this._openUri(`${TICKTICK_AUTHORIZE}?${Object.entries(params).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`);
    }

    _onTickTick(msg, path, query) {
        if (path !== '/ticktick/callback' || !query?.code || !this._ticktickState || query.state !== this._ticktickState) {
            this._reply(msg, 400);
            return;
        }
        this._ticktickState = null;
        const page = text => msg.set_response('text/html', Soup.MemoryUse.COPY,
            new TextEncoder().encode(`<!DOCTYPE html><meta charset="utf-8"><title>Noti</title><p style="font:16px sans-serif;margin:40px">${text}</p>`));
        msg.pause();
        const {clientId, clientSecret} = this._config.ticktick;
        const form = {client_id: clientId, client_secret: clientSecret, code: query.code, grant_type: 'authorization_code', scope: 'tasks:read', redirect_uri: this._ticktickRedirect()};
        this._fetch(TICKTICK_TOKEN, {
            method: 'POST', contentType: 'application/x-www-form-urlencoded',
            body: Object.entries(form).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&'),
        }).then(text => {
            const token = JSON.parse(text);
            if (!token.access_token)
                throw new Error('TickTick sent no token');
            this._writeData('ticktick.json', {access_token: token.access_token, saved: Date.now()});
            msg.set_status(200, null);
            page('TickTick is connected to Noti. You can close this tab.');
            this._pollTickTick();
        }).catch(e => {
            msg.set_status(500, null);
            page(`TickTick sign in failed: ${GLib.markup_escape_text(e.message, -1)}`);
        }).finally(() => msg.unpause());
    }

    _endOfToday() {
        const now = GLib.DateTime.new_now_local();
        return GLib.DateTime.new_local(now.get_year(), now.get_month(), now.get_day_of_month(), 0, 0, 0).add_days(1).to_unix() * 1000;
    }

    _pollTickTick() {
        return this._poll('ticktick', async () => {
            const token = this._readData('ticktick.json')?.access_token;
            if (!token) {
                this._tasks = null;
                return;
            }
            const headers = {Authorization: `Bearer ${token}`};
            const get = async path => JSON.parse(await this._fetch(`${TICKTICK_API}${path}`, {headers}));
            const projects = [{id: 'inbox', name: 'Inbox'}, ...(await get('/project')).filter(p => !p.closed)];
            const data = await Promise.all(projects.map(async project => {
                const result = await get(`/project/${encodeURIComponent(project.id)}/data`).catch(() => ({tasks: []}));
                return {project, tasks: result.tasks ?? []};
            }));
            this._tasks = dueTasks(data, Date.now(), this._endOfToday());
        });
    }

    // Calendars: ICS links from the settings file, and Outlook on the web
    // through the Chrome extension.

    // The calendars in the settings: links, and local files and folders. Links
    // are read every 15 minutes, local ones every minute.
    _pollCalendars() {
        return this._poll('calendar', () => this._readCalendars(true));
    }

    _pollLocalCalendars() {
        const home = GLib.get_home_dir();
        const entries = this._config.calendar.ics ?? [];
        if (!entries.some(entry => localIcsPath(entry, home)) && ![...this._icsEvents.keys()].some(key => localIcsPath(key, home)))
            return Promise.resolve();
        return this._poll('calendar', () => this._readCalendars(false));
    }

    async _readCalendars(remote) {
        const home = GLib.get_home_dir();
        const entries = [...new Set((this._config.calendar.ics ?? []).filter(e => typeof e === 'string' && e.trim()).map(e => e.trim()))];
        const now = Date.now();
        const window = text => eventsBetween(text, now - 86400000, now + 2 * 86400000);
        const wanted = entries.filter(entry => isIcsLink(entry) ? remote : localIcsPath(entry, home));
        // One bad entry must not freeze the others.
        const results = await Promise.allSettled(wanted.map(async entry => {
            if (isIcsLink(entry))
                return [entry, window(await this._fetch(entry.replace(/^webcal:/i, 'https:')))];
            return [entry, (await this._readIcsPath(entry)).flatMap(text => window(text))];
        }));
        const read = new Map(results.filter(r => r.status === 'fulfilled').map(r => r.value));
        // Keep what the other kind read last time, and drop entries taken out of the list.
        const next = new Map();
        for (const entry of entries) {
            if (read.has(entry))
                next.set(entry, read.get(entry));
            else if (this._icsEvents.has(entry) && !wanted.includes(entry))
                next.set(entry, this._icsEvents.get(entry));
        }
        this._icsEvents = next;
        const bad = results.find(r => r.status === 'rejected');
        // A failed link stays reported until the next read of the links, not cleared by the local reads in between.
        if (remote)
            this._calendarLinkError = results.some((r, i) => r.status === 'rejected' && isIcsLink(wanted[i])) ? bad.reason : null;
        const failure = bad?.reason ?? (!remote ? this._calendarLinkError : null);
        if (failure)
            throw failure;
    }

    // The texts of the calendars a file or folder entry names.
    async _readIcsPath(entry) {
        const place = localIcsPath(entry, GLib.get_home_dir());
        if (!place)
            throw new Error(`not a file or folder: ${entry}`);
        const file = Gio.File.new_for_path(place);
        const async = (call, finish) => new Promise((resolve, reject) => call((source, result) => {
            try {
                resolve(finish(source, result));
            } catch (e) {
                reject(e);
            }
        }));
        let type;
        try {
            const info = await async(done => file.query_info_async('standard::type', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, this._cancellable, done),
                (f, result) => f.query_info_finish(result));
            type = info.get_file_type();
        } catch (e) {
            throw new Error(`cannot read ${place}: ${e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.NOT_FOUND) ? 'not found' : e.message}`);
        }
        let files = [file];
        if (type === Gio.FileType.DIRECTORY) {
            const names = [];
            const enumerator = await async(done => file.enumerate_children_async('standard::name', Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, this._cancellable, done),
                (f, result) => f.enumerate_children_finish(result));
            for (;;) {
                const batch = await async(done => enumerator.next_files_async(100, GLib.PRIORITY_DEFAULT, this._cancellable, done), (e, result) => e.next_files_finish(result));
                if (batch.length === 0)
                    break;
                names.push(...batch.map(info => info.get_name()));
            }
            files = icsFilesIn(names).map(name => file.get_child(name));
        }
        const texts = [];
        for (const f of files) {
            const [, bytes] = await async(done => f.load_contents_async(this._cancellable, done), (source, result) => source.load_contents_finish(result));
            if (bytes.length <= ICS_MAX_BYTES)
                texts.push(new TextDecoder().decode(bytes));
        }
        return texts;
    }

    _upcoming() {
        const events = [...this._icsEvents.values()].flat();
        const fresh = (GLib.get_monotonic_time() - (this._webMeetingsAt ?? 0)) / 1e6 < WEB_MEETINGS_STALE_SECONDS;
        if (this._config.calendar.outlook !== false && fresh)
            events.push(...this._webMeetings);
        return upcomingMeetings(events, Date.now(), this._endOfToday());
    }

    // The next meeting, with a countdown, highlighted when it is close.
    _meetingRow() {
        const [next] = this._upcoming();
        if (!next)
            return {available: false, count: 0, kind: 'idle'};
        const now = Date.now();
        const minutes = (next.start - now) / 60000;
        const key = `${next.title}|${next.start}`;
        if (minutes > 0 && minutes <= MEETING_REMIND_MINUTES && !this._reminded.has(key)) {
            this._reminded.add(key);
            this._notify(`${next.title} in ${Math.ceil(minutes)} min`, next.location,
                next.join ? ['Join', () => this._joinMeeting(next)] : null);
            this._pulse('meeting');
        }
        return {
            available: true, count: 0, name: next.title,
            badge: meetingWhen(next, now, t => this._clock(t)),
            kind: minutes <= MEETING_SOON_MINUTES ? 'active' : 'idle',
        };
    }

    _joinMeeting(meeting) {
        this._openUri(meeting.join || 'https://outlook.office.com/calendar');
    }

    // Badges other apps publish for their dock icons, such as Slack or
    // Signal, over the Unity launcher API that docks use.
    _watchBadges() {
        this._badgeSubscription = Gio.DBus.session.signal_subscribe(null, 'com.canonical.Unity.LauncherEntry', 'Update',
            null, null, Gio.DBusSignalFlags.NONE, (_c, _sender, _path, _iface, _signal, params) => {
                const [uri, props] = params.deepUnpack();
                const id = String(uri).replace(/^application:\/\//, '');
                const entry = this._badges.get(id) ?? {count: 0, visible: false};
                if (props.count)
                    entry.count = Number(props.count.deepUnpack());
                if (props['count-visible'])
                    entry.visible = props['count-visible'].deepUnpack();
                this._badges.set(id, entry);
                this._later('badges', 200, () => this._refresh());
            });
    }

    _badgeApps() {
        const config = this._config.appBadges;
        if (config.enabled === false)
            return [];
        // Names and ids are matched alike, whatever their case, as on the desktop app.
        const ignore = new Set((Array.isArray(config.ignore) ? config.ignore : []).map(s => String(s).toLowerCase()));
        const apps = [];
        for (const [id, entry] of this._badges) {
            if (!entry.visible || entry.count <= 0)
                continue;
            const info = Shell.AppSystem.get_default().lookup_app(id);
            const name = info?.get_name() ?? id.replace(/\.desktop$/, '');
            if ([id, id.replace(/\.desktop$/, ''), name].some(v => ignore.has(v.toLowerCase())))
                continue;
            apps.push({id, count: entry.count, name, gicon: info?.get_icon() ?? null});
        }
        return apps.sort((a, b) => b.count - a.count);
    }

    _activateApp(id) {
        Shell.AppSystem.get_default().lookup_app(id)?.activate();
    }

    // A desktop notification from Noti, optionally with one button.
    _notify(title, body, action = null, force = false) {
        // GNOME has no way to silence one notification, so do not disturb and
        // quiet hours both hold them back.
        if (!force && (this._dndNow() || this._quietNow()))
            return;
        const source = MessageTray.getSystemSource();
        const notification = new MessageTray.Notification({source, title, body: body ?? '', isTransient: false});
        if (action)
            notification.addAction(action[0], action[1]);
        this._ownNotifications.add(notification);
        notification.connect('destroy', () => this._ownNotifications.delete(notification));
        source.addNotification(notification);
    }

    // The owner/name of this extension's GitHub repo, from metadata.json.
    _repo() {
        return (this._metadata.url ?? '').match(/github\.com\/([^/]+\/[^/]+?)(\.git)?\/?$/)?.[1] ?? null;
    }

    _setUpdate(state, extra = {}) {
        this._update = {...this._update, state, ...extra};
        this._syncMenu?.();
    }

    _githubHeaders(accept = 'application/vnd.github+json') {
        return {Authorization: `Bearer ${this._config.github.token}`, 'User-Agent': 'Noti', Accept: accept};
    }

    // The newest release: {tag, assets: [{name, url, auth}]}. auth says the
    // download needs the token.
    async _latestRelease() {
        const repo = this._repo();
        const token = this._config.github.token;
        if (repo) {
            try {
                const headers = token ? this._githubHeaders() : {'User-Agent': 'Noti', Accept: 'application/vnd.github+json'};
                const release = JSON.parse(await this._fetch(`${GITHUB_API}/repos/${repo}/releases/latest`, {headers}));
                return {tag: release.tag_name, assets: (release.assets ?? []).map(a => ({name: a.name, url: token ? a.url : a.browser_download_url, auth: Boolean(token)}))};
            } catch (e) {
                // A private repository answers 404 to anyone without access.
                if (!/answered (401|403|404)/.test(e.message))
                    throw e;
            }
        }
        const gh = firstProgram(['gh']);
        if (!gh || !repo)
            throw Object.assign(new Error('no token'), {code: 'no-token'});
        const out = await run([gh, 'release', 'view', '--repo', repo, '--json', 'tagName', '--jq', '.tagName'], this._cancellable);
        return {tag: out.trim(), assets: []};
    }

    async _checkForUpdates() {
        if (this._update.state === 'checking' || this._update.state === 'installing')
            return;
        this._setUpdate('checking');
        try {
            const release = await this._latestRelease();
            const latest = release.tag.replace(/^v/, '');
            if (!newerThan(latest, this._metadata['version-name'])) {
                this._setUpdate('current');
                return;
            }
            this._setUpdate('available', {latest, release});
            if (this._settings.get_string('notified-version') !== latest) {
                this._settings.set_string('notified-version', latest);
                Main.notify('Noti update', `Version ${latest} is available. Install it from the tray menu.`);
            }
        } catch (e) {
            if (e.code === 'no-token') {
                this._setUpdate('no-token');
            } else if (!this._cancellable.is_cancelled()) {
                console.error(`noti: update check failed: ${e.message}`);
                this._setUpdate('error');
            }
        }
    }

    // Saves one release asset into a folder, without checking it.
    async _fetchAsset(release, name, folder) {
        const file = GLib.build_filenamev([folder, name]);
        const asset = release.assets.find(a => a.name === name);
        if (asset) {
            const bytes = await this._fetch(asset.url, {headers: asset.auth ? this._githubHeaders('application/octet-stream') : {'User-Agent': 'Noti'}, raw: true});
            GLib.file_set_contents(file, bytes);
        } else {
            const gh = firstProgram(['gh']);
            await run([gh, 'release', 'download', release.tag, '--repo', this._repo(), '--pattern', name, '--dir', folder], this._cancellable);
        }
        return file;
    }

    // Throws unless the release's SHA256SUMS file lists the download with a
    // matching checksum. A release without the file is not installed.
    async _verifyAsset(release, name, file, folder) {
        if (lacksSums(release))
            throw new Error(missingSumsMessage(name));
        let sumsFile;
        try {
            sumsFile = await this._fetchAsset(release, 'SHA256SUMS', folder);
        } catch (e) {
            if (isMissingAsset(e))
                throw new Error(missingSumsMessage(name));
            throw e;
        }
        try {
            const [, sumsBytes] = GLib.file_get_contents(sumsFile);
            const [, bytes] = GLib.file_get_contents(file);
            const problem = sumsProblem(new TextDecoder().decode(sumsBytes), name, GLib.compute_checksum_for_data(GLib.ChecksumType.SHA256, bytes));
            if (problem)
                throw new Error(problem);
        } finally {
            try {
                Gio.File.new_for_path(sumsFile).delete(null);
            } catch (_e) {
                // Already gone.
            }
        }
    }

    async _installUpdate() {
        const {latest, release} = this._update;
        const tool = firstProgram(['gnome-extensions']);
        if (!tool || !release)
            return;
        this._setUpdate('installing');
        const folder = GLib.dir_make_tmp('noti-XXXXXX');
        const name = `${this.uuid}.shell-extension.zip`;
        const zip = GLib.build_filenamev([folder, name]);
        try {
            await this._fetchAsset(release, name, folder);
            await this._verifyAsset(release, name, zip, folder);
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

    // Noti for Chrome comes from the Chrome Web Store, which keeps it up to date.
    _installChrome() {
        try {
            Gio.AppInfo.launch_default_for_uri(CHROME_STORE_URL, global.create_app_launch_context(0, -1));
        } catch (e) {
            Main.notify('Noti', `Could not open the Chrome Web Store: ${e.message}`);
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
        if (this._muxKey !== 'herdr-tui' || this._busy.herdr)
            return;
        const generation = this._muxGeneration;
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
            // The program in use changed while herdr answered.
            if (generation !== this._muxGeneration)
                return;
            this._localAgents = parseAgents(agentOut, workspaceOut, null);
            this._localLoaded = true;
            this._mergeAgents();
            this._agentPanes = this._localAgents.map(a => a.pane).sort();
            this._lastHerdrError = null;
            if (JSON.stringify(this._agentPanes) !== this._subscribedSignature)
                this._herdrConnect();
        } catch (e) {
            if (!this._cancellable.is_cancelled() && generation === this._muxGeneration) {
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
            if (generation === this._muxGeneration)
                this._busy.herdr = false;
            this._refresh();
        }
    }

    // herdr's CLI reports done only until its server marks a completion
    // seen, and each herdr window keeps its own seen state that the CLI
    // cannot read. So Noti keeps its own: a completion is done until its
    // agent is focused in herdr or clicked in Noti.
    _seenItemsPath() {
        return GLib.build_filenamev([GLib.get_user_data_dir(), 'noti', 'seen-items.json']);
    }

    _loadSeenItems() {
        try {
            const value = JSON.parse(new TextDecoder().decode(GLib.file_get_contents(this._seenItemsPath())[1]));
            return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
        } catch (_e) {
            return {};
        }
    }

    // An open list marks what it shows as seen, and items that went away
    // are forgotten. Rows without data yet keep what they had.
    _updateSeenItems() {
        let changed = false;
        for (const key of Object.keys(SOURCES)) {
            let items = countsNew(key) ? this._summary(key)?.items : null;
            // The System row has no summary once nothing needs a look. That is an empty list, so a problem
            // that comes back is new. Before the first poll the row has no data and keeps what it had.
            if (!items && key === 'system' && this._localData.system === null)
                items = [];
            if (!Array.isArray(items))
                continue;
            const before = this._seenItems[key] ?? [];
            const after = seenMarks(before, items, this._openList === key);
            if (after.length !== before.length || after.some((mark, i) => mark !== before[i])) {
                this._seenItems[key] = after;
                changed = true;
            }
        }
        if (changed)
            this._later('save seen-items', 1000, () => this._saveSeenItems());
    }

    // Written without blocking the shell. With sync, as disable() does, the
    // write happens now.
    async _saveSeenItems(sync = false) {
        const text = JSON.stringify(this._seenItems);
        if (text === this._seenItemsSaved)
            return;
        const path = this._seenItemsPath();
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
            if (sync) {
                GLib.file_set_contents(path, text);
            } else {
                await Gio.File.new_for_path(path).replace_contents_bytes_async(new GLib.Bytes(new TextEncoder().encode(text)),
                    null, false, Gio.FileCreateFlags.REPLACE_DESTINATION, this._cancellable);
            }
            this._seenItemsSaved = text;
        } catch (e) {
            if (!e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                console.error(`noti: cannot save seen items: ${e.message}`);
        }
    }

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

    // Combines this computer's agents with those of every saved machine,
    // and with the agents of the other programs.
    _mergeAgents() {
        this._seeHerdrSessions();
        const all = [...this._localAgents];
        for (const label of this._machines)
            all.push(...(this._remotes.get(label)?.agents ?? []));
        this._applySeen(all);
        this._pruneSeen(all);
        if (this._seenDirty) {
            this._seenDirty = false;
            this._saveSeen();
        }
        this._agents = [...all, ...this._muxes.flatMap(m => m.agents)].sort(byStatus);
        // blocked means waiting for input, done means finished and unseen.
        this._attention = this._agents.filter(a => a.status === 'blocked' || a.status === 'done');
        this._working = this._agents.filter(a => a.status === 'working').length;
    }

    // The programs this computer can use: herdr's TUI and the ones in core/multiplexers.js.
    _muxAvailable() {
        return MULTIPLEXER_CHOICES.filter(key => key === 'herdr-tui' || this._muxes.some(m => m.spec.key === key));
    }

    // The program the "multiplexer" setting names, or with "auto" the first installed one.
    _chooseMux() {
        const installed = {};
        for (const key of MULTIPLEXER_CHOICES) {
            const mux = this._muxes.find(m => m.spec.key === key);
            installed[key] = key === 'herdr-tui' ? Boolean(herdrPath()) : Boolean(mux && this._muxBin(mux.spec.bins.linux));
        }
        // A program from a backup made on another system does not exist here: it means "auto".
        const setting = effectiveMultiplexerSetting(this._settings.get_string('multiplexer'), this._muxAvailable());
        const key = chosenMultiplexer(setting, installed);
        return this._muxAvailable().includes(key) ? key : null;
    }

    // Uses the chosen program and no other: stops the others, drops their
    // agents, and lists the chosen one's agents now.
    _applyMux() {
        // A saved program this system does not offer is saved as "auto", which is what the settings show.
        const saved = this._settings.get_string('multiplexer');
        const setting = effectiveMultiplexerSetting(saved, this._muxAvailable());
        if (setting !== saved)
            this._settings.set_string('multiplexer', setting);
        const key = this._chooseMux();
        if (key === this._muxKey)
            return;
        this._muxKey = key;
        this._muxGeneration++;
        this._busy.herdr = false;
        this._busy.remotes = false;
        if (key !== 'herdr-tui') {
            this._herdrDisconnect();
            this._subscribedSignature = null;
            this._localAgents = [];
            this._localLoaded = false;
            this._agentPanes = [];
            this._machines = [];
            this._remotes.clear();
        }
        for (const mux of this._muxes) {
            if (mux.spec.key === key)
                continue;
            mux.watcher?.force_exit();
            mux.watcher = null;
            mux.agents = [];
            mux.running = false;
            mux.busy = false;
            mux.again = false;
        }
        this._mergeAgents();
        this._refresh();
        if (key === 'herdr-tui') {
            this._pollHerdr();
            this._pollRemotes();
        } else {
            const mux = this._muxes.find(m => m.spec.key === key);
            if (mux)
                this._pollMux(mux);
        }
    }

    _muxSeenPath(key) {
        return GLib.build_filenamev([GLib.get_user_data_dir(), 'noti', `seen-${key}.json`]);
    }

    _loadMuxSeen(key) {
        try {
            const [, bytes] = GLib.file_get_contents(this._muxSeenPath(key));
            return new Map(Object.entries(JSON.parse(new TextDecoder().decode(bytes))));
        } catch (_e) {
            return new Map();
        }
    }

    _saveMuxSeen(mux) {
        const path = this._muxSeenPath(mux.spec.key);
        try {
            GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
            GLib.file_set_contents(path, JSON.stringify(Object.fromEntries(mux.seen)));
        } catch (e) {
            console.error(`noti: cannot save seen agents: ${e.message}`);
        }
    }

    _muxBin(names) {
        for (const name of names) {
            const found = findProgram(name);
            if (found)
                return found;
        }
        return null;
    }

    // Lists one program's agents. One that is not installed or not running
    // has none.
    async _pollMux(mux) {
        // Only the program in use runs any command.
        if (mux.spec.key !== this._muxKey)
            return;
        if (mux.busy) {
            // A change arrived during this poll, so list again when it ends.
            mux.again = true;
            return;
        }
        const generation = this._muxGeneration;
        mux.busy = true;
        mux.again = false;
        const before = JSON.stringify([mux.agents, mux.running]);
        let listed = false;
        try {
            const bin = this._muxBin(mux.spec.bins.linux);
            mux.missing = !bin;
            if (!bin)
                throw new Error('not installed');
            // Once the program in use changes, no further command starts and a late answer is dropped.
            const stop = () => Object.assign(new Error('stopped'), {stopped: true});
            const exec = async (args, input = null) => {
                if (generation !== this._muxGeneration)
                    throw stop();
                const out = await run([bin, ...args], this._cancellable, MUX_TIMEOUT_SECONDS, input);
                if (generation !== this._muxGeneration)
                    throw stop();
                return out;
            };
            const agents = mux.spec.load ? await mux.spec.load(exec)
                : mux.spec.parse(await exec(mux.spec.list.args, mux.spec.list.input ?? null));
            // The program in use changed while it answered.
            if (generation !== this._muxGeneration || mux.spec.key !== this._muxKey)
                throw new Error('not in use');
            mux.agents = agents.filter(a => !a.pid || GLib.file_test(`/proc/${a.pid}`, GLib.FileTest.EXISTS));
            mux.running = true;
            listed = true;
            this._watchMux(mux, bin);
        } catch (_e) {
            if (generation === this._muxGeneration) {
                mux.agents = [];
                mux.running = false;
            }
        } finally {
            if (generation === this._muxGeneration)
                mux.busy = false;
        }
        if (this._cancellable.is_cancelled() || generation !== this._muxGeneration)
            return;
        // A failed listing says nothing about which agents are gone, so the
        // seen turns are kept.
        if (listed && applySeen(mux.agents, mux.seen))
            this._saveMuxSeen(mux);
        if (JSON.stringify([mux.agents, mux.running]) !== before) {
            this._mergeAgents();
            this._refresh();
        }
        if (mux.again)
            this._later(`mux-${mux.spec.key}`, EVENT_DEBOUNCE_MS, () => this._pollMux(mux));
    }

    // A program that prints a line on each change is followed, so a change
    // shows at once instead of at the next poll.
    _watchMux(mux, bin) {
        if (!mux.spec.watch || mux.watcher || mux.spec.key !== this._muxKey || this._cancellable.is_cancelled())
            return;
        let proc;
        try {
            proc = Gio.Subprocess.new([bin, ...mux.spec.watch], Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_SILENCE);
        } catch (_e) {
            return;
        }
        mux.watcher = proc;
        const input = Gio.DataInputStream.new(proc.get_stdout_pipe());
        const readLine = () => {
            input.read_line_async(GLib.PRIORITY_DEFAULT, this._cancellable, (stream, result) => {
                let line = null;
                try {
                    [line] = stream.read_line_finish_utf8(result);
                } catch (_e) {
                    // Cancelled, or the program exited.
                }
                if (line === null) {
                    // Stop the program before it is forgotten, so the next
                    // poll starts one watcher and disable() has none left.
                    proc.force_exit();
                    proc.wait_async(null, () => {});
                    if (mux.watcher === proc)
                        mux.watcher = null;
                    return;
                }
                this._later(`mux-${mux.spec.key}`, EVENT_DEBOUNCE_MS, () => this._pollMux(mux));
                readLine();
            });
        };
        readLine();
    }

    // Marks the finished turn seen and runs the program's steps to show it.
    async _focusMuxAgent(mux, agent) {
        if (agent.completion !== null && mux.seen.get(seenKey(agent)) !== agent.completion) {
            mux.seen.set(seenKey(agent), agent.completion);
            this._saveMuxSeen(mux);
            if (agent.status === 'done')
                agent.status = 'idle';
            this._mergeAgents();
            this._refresh();
        }
        for (const step of mux.spec.focus(agent)) {
            const bin = this._muxBin(step.bins ?? mux.spec.bins.linux);
            if (!bin)
                continue;
            if (step.terminal) {
                this._openInTerminal([bin, ...step.args]);
                continue;
            }
            try {
                await run([bin, ...step.args], this._cancellable, MUX_TIMEOUT_SECONDS);
            } catch (e) {
                console.error(`noti: ${mux.spec.name} focus failed: ${e.message}`);
            }
        }
    }

    _openInTerminal(argv) {
        for (const [name, flag] of TERMINALS) {
            const terminal = GLib.find_program_in_path(name);
            if (!terminal)
                continue;
            try {
                Gio.Subprocess.new([terminal, flag, ...argv], Gio.SubprocessFlags.NONE);
                return;
            } catch (e) {
                console.error(`noti: cannot start ${name}: ${e.message}`);
            }
        }
    }

    // Saved machines come from "herdr machine add". Disabled ones are skipped,
    // and one that does not answer in time is shown as offline.
    async _pollRemotes() {
        const herdr = herdrPath();
        if (this._muxKey !== 'herdr-tui' || !herdr || this._busy.remotes)
            return;
        const generation = this._muxGeneration;
        this._busy.remotes = true;
        try {
            try {
                const machines = JSON.parse(await run([herdr, 'machine', 'list', '--json'], this._cancellable, REMOTE_TIMEOUT_SECONDS));
                if (generation === this._muxGeneration)
                    this._machines = machines.filter(m => m.enabled).map(m => m.label);
            } catch (_e) {
                // Keep the last known list, for example while herdr updates.
            }
            // The program in use changed while the list was asked for: no more commands.
            if (generation !== this._muxGeneration)
                return;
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
                    if (generation === this._muxGeneration)
                        this._remotes.set(label, {online: true, agents: parseAgents(agentOut, workspaceOut, label)});
                } catch (_e) {
                    if (!this._cancellable.is_cancelled() && generation === this._muxGeneration)
                        this._remotes.set(label, {online: false, agents: []});
                }
            }));
        } finally {
            if (generation === this._muxGeneration)
                this._busy.remotes = false;
        }
        if (this._cancellable.is_cancelled() || generation !== this._muxGeneration)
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
        // The layout manager marks each monitor's inFullscreen on this signal.
        global.display.connectObject('in-fullscreen-changed', () => this._applyMode(), 'restacked', () => this._coverSoon(), this);
        global.workspace_manager.connectObject('active-workspace-changed', () => this._coverSoon(), this);
        for (const actor of global.get_window_actors())
            this._trackWindow(actor.meta_window);
        // The window signals above do not report every move, so while apps are listed the place is also checked now and then.
        this._timers.push(GLib.timeout_add(GLib.PRIORITY_DEFAULT, 300, () => {
            if (this._settings.get_strv('hide-above-apps').length > 0)
                this._applyCover();
            return GLib.SOURCE_CONTINUE;
        }));
        this._applyCover();
    }

    _coverSoon() {
        this._later('cover', 60, () => this._applyCover());
    }

    // Hides the widget while it sits above a window of one of the apps in
    // hide-above-apps, as the desktop file IDs the shell knows them by, and
    // shows it again when it does not. Only the widget's own place is
    // tested, so a window that is somewhere else changes nothing.
    _applyCover() {
        if (!this._actor)
            return;
        const ids = this._settings.get_strv('hide-above-apps');
        let covering = false;
        if (ids.length > 0 && !this._isTray()) {
            // A hidden actor may report no size, so the last shown size is kept.
            if (this._actor.visible) {
                const [width, height] = this._actor.get_transformed_size();
                if (width > 0 && height > 0)
                    this._coverSize = [width, height];
            }
            // Where it is placed, which holds while it is hidden, unlike what a hidden actor reports.
            const [x, y] = this._shownPosition();
            const [width, height] = this._coverSize;
            const tracker = Shell.WindowTracker.get_default();
            const workspace = global.workspace_manager.get_active_workspace();
            covering = width > 0 && global.get_window_actors().some(actor => {
                const win = actor.meta_window;
                if (win.minimized || win.get_window_type() !== Meta.WindowType.NORMAL || !win.located_on_workspace(workspace))
                    return false;
                const id = tracker.get_window_app(win)?.get_id();
                if (!id || !ids.includes(id))
                    return false;
                const frame = win.get_frame_rect();
                return frame.x < x + width && frame.x + frame.width > x && frame.y < y + height && frame.y + frame.height > y;
            });
        }
        if (covering === this._covering)
            return;
        this._covering = covering;
        this._applyMode();
    }

    _trackWindow(win) {
        const sync = () => this._later('windows', EVENT_DEBOUNCE_MS, () => this._pollWindows());
        // A Meta.Window is not an actor, so its handlers stay until disconnected.
        const cover = () => this._coverSoon();
        win.connectObject('notify::title', sync, 'position-changed', cover, 'size-changed', cover, 'notify::minimized', cover,
            'workspace-changed', cover, 'unmanaged', () => {
                win.disconnectObject(this);
                sync();
                cover();
            }, this);
        sync();
    }

    // Fallback when the Chrome extension is absent: unread counts in titles,
    // for example "(3) Chat | Microsoft Teams". Also notes whether Chrome runs.
    _pollWindows() {
        const found = {teams: 0, outlook: 0};
        let chrome = false;
        for (const actor of global.get_window_actors()) {
            const win = actor.meta_window;
            if (BROWSER_WINDOW.test(win.get_wm_class() ?? ''))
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

    // The browser extension posts JSON like {"teams": {"open": true, "count": 2}}.
    _startServer() {
        this._server = new Soup.Server();
        // Handlers only answer requests whose Host names this computer, so a page
        // cannot reach Noti through a DNS name that points at 127.0.0.1.
        const guard = handler => (_server, msg, ...rest) => (this._hostOk(msg) ? handler(msg, ...rest) : this._reply(msg, 403));
        this._server.add_handler('/state', guard(msg => this._onState(msg)));
        this._server.add_handler('/hook', guard((msg, path) => this._onHook(msg, path)));
        this._server.add_handler('/jobs', guard(msg => this._onJobs(msg)));
        this._server.add_handler('/ticktick', guard((msg, path, query) => this._onTickTick(msg, path, query)));
        // Refused before the upgrade completes, so a web page never gets a socket.
        this._server.add_early_handler('/events', (_server, msg) => {
            const origin = msg.get_request_headers().get_one('Origin') ?? '';
            if (!isBrowserExtensionOrigin(origin) || !this._hostOk(msg))
                msg.set_status(403, null);
        });
        this._server.add_websocket_handler('/events', null, null, (_server, msg, _path, connection) => this._onSocket(msg, connection));
        try {
            this._server.listen_local(WEB_PORT, Soup.ServerListenOptions.IPV4_ONLY);
        } catch (e) {
            console.error(`noti: cannot listen on port ${WEB_PORT}: ${e.message}`);
            this._server = null;
        }
    }

    // The browser extension keeps a socket open so clicks in the widget reach
    // it at once. Browsers always send a page's real origin, so only
    // extensions get through.
    _onSocket(msg, connection) {
        const origin = msg.get_request_headers().get_one('Origin') ?? '';
        if (!isBrowserExtensionOrigin(origin) || !this._hostOk(msg)) {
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
            if (body.get_data().length > 1024 * 1024)
                throw new Error('too large');
            const data = JSON.parse(new TextDecoder().decode(body.get_data()));
            if (this._config.media.enabled) {
                updateBrowserMedia(this._browserMedia, data);
                this._loadMediaArtwork();
            }
            for (const key of WEB_KEYS)
                this._web[key] = parseWebEntry(data[key]);
            for (const key of WEB_APP_KEYS)
                this._web[key] = parseWebAppEntry(data[key]);
            if (Array.isArray(data.outlook?.meetings)) {
                this._webMeetings = parseWebMeetings(data.outlook.meetings);
                this._webMeetingsAt = GLib.get_monotonic_time();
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
        // Noti's own reminders mention Teams meetings; they are not Teams activity.
        if (this._ownNotifications.has(notification))
            return;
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
        const entry = {caller: callerFrom(notification.title, notification.body), at: GLib.get_monotonic_time()};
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
