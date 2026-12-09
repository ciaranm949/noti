// Noti for Windows and macOS: the floating widget, its tray menu and its
// keyboard shortcuts. The rows and lists come from lib/model.js.
import {spawn} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

import {
    BrowserWindow, Menu, Notification, clipboard, Tray, app, dialog, globalShortcut, ipcMain, nativeImage, powerMonitor, screen, shell, systemPreferences,
} from 'electron';

import {setHooks, updateOutdatedHooks} from './cli.js';
import {FullscreenWatcher} from './lib/fullscreen-watcher.js';
import {coversDisplay, fullscreenCommand} from './lib/fullscreen.js';
import {removeIntegrations} from './lib/cleanup.js';
import {desktopReader} from './lib/desktop/index.js';
import {Agents} from './lib/agents.js';
import {Herdr} from './lib/herdr.js';
import {Multiplexer} from './lib/multiplexers.js';
import {MULTIPLEXER_CHOICES, chosenMultiplexer, effectiveMultiplexerSetting, multiplexersFor} from './shared/core/multiplexers.js';
import {copyAppImageCli, currentShell, ghToken, shellInstalled} from './lib/setup.js';
import {Model, PORT} from './lib/model.js';
import {Server} from './lib/server.js';
import {DEFAULT_SETTINGS, SHORTCUTS, Settings} from './lib/settings.js';
import {PLACEMENT_SETTINGS, fetchText, pressTarget, run, sampleFlag, which, widgetBounds, widgetSize, writePrivate} from './lib/util.js';
import {windowColors} from './lib/windowcolors.js';
import {macUpdateScript} from './lib/update.js';
import {brandColor, iconFor} from './shared/core/brands.js';
import {CHROME_STORE_URL, DEFAULT_CONFIG, FIREFOX_STORE_URL, SOURCES} from './shared/core/common.js';
import {HOOK_APPS, HOOK_APP_KEYS} from './shared/core/hooks.js';
import {PROVIDER_LIST} from './shared/core/providers.js';
import {
    ALERT_RULES, DOCK_PLACEMENTS, LAYOUTS, PLACEMENT_CORNERS, SNOOZES, assignShortcut, dockPosition, isSnoozed, moveRow, nextLayout, orderRows,
    placementCornerIndex, rowShortcutName, shortcutRow, widgetDockEdge, widgetShown,
} from './shared/core/qol.js';
import {THEMES, paletteFor} from './shared/core/themes.js';
import {TOUR_STEPS, stepText} from './shared/core/tour.js';
import {CATEGORIES, catalogFor, rowAvailable, searchText, statusKind} from './shared/core/catalog.js';
import {geocodeUrl, parseGeocode} from './shared/core/weather.js';
import {WEB_APPS} from './shared/core/webapps.js';
import {CREDENTIAL_FILE_NAMES, EXPORT_EXTENSION, describeImport, isEncryptedExport, makeBundle, passwordProblem, readBundle, readExport, restoredSettings} from './shared/core/transfer.js';
import {decryptText, encryptText} from './lib/exportcrypt.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const isMac = process.platform === 'darwin';
const isWindows = process.platform === 'win32';
const isLinux = process.platform === 'linux';
const HOVER_POLL_MS = 80;
// The helper that reports a fullscreen window (lib/fullscreen.js).
const FULLSCREEN_COMMAND = fullscreenCommand(app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked', 'native') : path.join(here, 'native'));
const FULLSCREEN_POLL_MS = 500;

// The Windows and Linux helpers report pixels; Electron places windows in points.
function rectangleInPoints(rectangle) {
    if (!rectangle || isMac)
        return rectangle;
    if (process.platform === 'win32')
        return screen.screenToDipRect(null, rectangle);
    const scale = screen.getPrimaryDisplay().scaleFactor || 1;
    return {x: rectangle.x / scale, y: rectangle.y / scale, width: rectangle.width / scale, height: rectangle.height / scale};
}
const DRAG_THRESHOLD = 6;
const SNAP_DISTANCE = 70;
const INTEGRATIONS = [
    ...HOOK_APP_KEYS.map(app => [app, HOOK_APPS[app].name]),
    ['github', 'GitHub'],
    ['jenkins', 'Jenkins'],
    ['calendar', 'Calendar'],
    ['ticktick', 'TickTick'],
    ['apps', 'App badges'],
    ['system', 'System'],
    ['media', 'Media'],
    ['weather', 'Weather'],
    ['reminders', 'Reminders'],
    ['mstodo', 'Microsoft To Do'],
    ...PROVIDER_LIST.map(p => [p.key, p.name]),
    ['desktop', 'Teams and Outlook apps'],
];
// The test modes only run from source: the installers leave out their code.
const selfTestDir = sampleFlag(process.argv, app.isPackaged, 'self-test');
// --capture=FOLDER draws the README and store images from sample data (lib/capture.js).
const captureDir = sampleFlag(process.argv, app.isPackaged, 'capture');
// Both modes run on a throwaway data folder, without the real integrations.
const sampleMode = Boolean(selfTestDir || captureDir);

if (sampleMode) {
    // A throwaway data folder, so a test never touches real settings.
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-selftest-'));
    app.setPath('userData', dataDir);
    process.on('exit', () => fs.rmSync(dataDir, {recursive: true, force: true}));
}
// A second copy only tells the first to show its widget, then exits.
// app.quit() would let startup carry on, so exit at once.
const primary = sampleMode || app.requestSingleInstanceLock();
if (!primary)
    app.exit(0);

// Positioning and staying on top only work for X11 windows, which XWayland
// provides on a Wayland session. A test can still ask for native Wayland.
// Without XWayland (no DISPLAY) the app runs on native Wayland, where it cannot place itself.
if (isLinux && process.env.DISPLAY && !app.commandLine.hasSwitch('ozone-platform'))
    app.commandLine.appendSwitch('ozone-platform', 'x11');

if (isWindows)
    app.setAppUserModelId('io.github.ciaranm949.noti');

// Windows enforces a 32-pixel minimum width for the frameless window.
const SLIVER = process.platform === 'win32' ? 32 : 4;
const AUTO_HIDE_DELAY_MS = 1200;
// How long the pointer is away before an opened compact or strip widget goes
// back to its small look.
// Chat apps with a settings page of their own.
const CHAT_APPS = ['teams', 'outlook', 'gmail', 'slack', 'discord', 'whatsapp', 'telegram', 'imessage', 'facetime'];
const COLLAPSE_DELAY_MS = 1500;
const TRAY_BLINKS = 4;
const TRAY_BLINK_MS = 350;
const GLOW_WIDTH = 90;
const GLOW_MS = 2600;

class NotiApp {
    constructor() {
        this.dir = app.getPath('userData');
        this.port = Number(process.env.NOTI_PORT) || (sampleMode ? PORT + 9 : PORT);
        this.settings = new Settings(this.dir);
        this.herdr = new Herdr(this.dir);
        this.agents = new Agents(this.herdr, multiplexersFor(process.platform).map(spec => new Multiplexer(spec, this.dir)), this.settings.get('multiplexer'));
        this.useMultiplexer();
        this.agents.on('changed', () => this.sendMultiplexer());
        this.desktop = desktopReader();
        this.model = new Model({
            settings: this.settings, dir: this.dir, version: app.getVersion(), desktop: this.desktop, herdr: this.herdr, agents: this.agents,
            port: this.port, host: this.host(), offline: sampleMode,
        });
        this.server = new Server(this.model, this.port);
        this.model.server = this.server;
        this.size = {width: 200, height: 40};
        this.slide = 0;
        this.slideGoal = 0;
        this.shortcutErrors = {};
        this.notifications = new Set();
    }

    // What the model needs from the app.
    host() {
        return {
            home: os.homedir(),
            notify: (title, body, action) => this.notify(title, body, action),
            copy: text => clipboard.writeText(text),
            openUri: uri => /^https?:\/\//i.test(uri ?? '') && shell.openExternal(uri).catch(e => console.error(`noti: cannot open ${uri}: ${e.message}`)),
            openSettings: section => this.openSettings(section),
            connectHooks: key => this.connectHooks(key),
        };
    }

    async start() {
        try {
            await this.server.start();
        } catch (e) {
            const message = e.code === 'EADDRINUSE'
                ? `Port ${this.port} is in use, so Claude, Codex, jobs and the Chrome extension cannot reach Noti. Is Noti already running?`
                : e.message;
            console.error(`noti: cannot listen on port ${this.port}: ${e.message}`);
            if (!sampleMode)
                dialog.showErrorBox('Noti', message);
        }
        this.createWindow();
        this.createTray();
        this.model.on('view', () => {
            // A list that is no longer the one opened from the keyboard is no longer a keyboard list.
            if (this.keyList && this.model.openList !== this.keyList)
                this.keyList = null;
            this.sendView();
            this.sendTickTickStatus();
            this.watchCollapse();
            if (this.quickOn && this.model.openList !== 'quick')
                this.quickKeys(false);
            if (this.model.glow !== this.seenGlow) {
                this.seenGlow = this.model.glow;
                if (this.model.glow) {
                    this.flashEdge();
                    this.flashTray();
                }
            }
        });
        this.model.on('menu', () => this.updateMenuSoon());
        // Auto hide and click through cannot both be on: the one switched on last wins.
        // An old settings file with both keeps click through.
        if (this.settings.get('ghost') && this.settings.get('autoHide'))
            this.settings.set('autoHide', false);
        // Auto hide already puts the widget away, so it is never hidden as well.
        if (!this.dockEdge() && this.settings.get('autoHide') && this.settings.get('hidden'))
            this.settings.set('hidden', false);
        this.settings.on('changed', key => {
            if (key === 'ghost' && this.settings.get('ghost'))
                this.settings.set('autoHide', false);
            if (key === 'autoHide' && this.settings.get('autoHide')) {
                this.settings.set('ghost', false);
                this.settings.set('hidden', false);
            }
            if (key === 'shortcuts')
                this.registerShortcuts();
            if (key === 'multiplexer')
                this.useMultiplexer();
            // Regression: choosing a corner in Settings saved it but left the widget where it was.
            if (PLACEMENT_SETTINGS.includes(key))
                this.repositionSoon();
            if (key === 'layout') {
                this.model.trayOpen = false;
                this.edgeExpanded = false;
                if (!this.windowDocked)
                    this.win.setFocusable(false);
                this.model.refresh();
                if (this.windowDocked !== this.isDocked())
                    this.recreateWindow();
            }
            if (key === 'placement') {
                this.edgeExpanded = false;
                if (!this.windowDocked)
                    this.win.setFocusable(false);
                this.model.openList = null;
                this.model.refresh();
            }
            if (key === 'corner' && this.dockEdge())
                this.sendView();
            if (key === 'positionLocked')
                this.repositionSoon();
            if (key === 'theme') {
                // A saved theme ends any preview.
                this.setThemePreview(null);
                this.sendColors();
            }
            if (this.windowDocked === this.isDocked())
                this.applyMode();
            this.updateMenuSoon();
        });
        this.model.start();
        if (!sampleMode) {
            this.desktop.start();
            this.agents.start();
            // After sleep, poll again at once rather than keep errors from before the network came back.
            powerMonitor.on('resume', () => this.model.resume());
            this.registerShortcuts();
            this.checkAccessibilityAfterUpdate();
            this.startSetup().catch(e => console.error(`noti: setup: ${e.message}`));
            this.refreshCliLauncher();
            // An update's old uninstaller on Windows can take the command away; put it back.
            if (isWindows && this.settings.get('cliWanted') && !fs.existsSync(this.cliLauncher()))
                this.installCli({quiet: true}).catch(() => {});
            // GNOME may have no tray icon, so say once where the menu and Settings are.
            if (isLinux && /gnome/i.test(process.env.XDG_CURRENT_DESKTOP ?? '') && !this.settings.get('gnomeNotice')) {
                this.settings.set('gnomeNotice', true);
                this.notify('Noti is running', 'Right click the widget for its menu. Start Noti again from the app menu, or run noti settings, to open Settings.');
            }
            if (!this.settings.get('loginItemSet')) {
                this.setOpenAtLogin(true);
                this.settings.set('loginItemSet', true);
            }
        }
        this.applyMode();
    }

    stop() {
        this.stopping = true;
        clearTimeout(this.dockedDisplayTimer);
        this.dockedDisplayTimer = null;
        // The polls use the widget window, which is gone once quitting closes it.
        clearInterval(this.collapseTimer);
        this.collapseTimer = null;
        clearInterval(this.trayFlashTimer);
        for (const timer of [this.autoTimer, this.slideTimer, this.hoverTimer, this.dragTimer, this.fullscreenTimer])
            clearInterval(timer);
        this.fullscreenTimer = null;
        this.fullscreenWatcher?.stop();
        clearTimeout(this.glowTimer);
        clearTimeout(this.menuTimer);
        this.autoTimer = this.slideTimer = this.hoverTimer = this.dragTimer = null;
        globalShortcut.unregisterAll();
        this.desktop.stop();
        this.agents.stop();
        this.model.stop();
        this.server.stop();
    }

    // Widget window

    isDocked() {
        return this.settings.get('layout') === 'docked';
    }

    dockedBounds() {
        const area = this.workArea();
        const width = Math.min(340, area.width);
        return {x: area.x + area.width - width, y: area.y, width, height: area.height};
    }

    isWidgetSender(sender) {
        const win = this.win;
        return Boolean(win && !win.isDestroyed() && sender === win.webContents);
    }

    createWindow() {
        const docked = this.isDocked();
        const initialBounds = docked ? this.dockedBounds() : this.size;
        this.windowDocked = docked;
        this.win = new BrowserWindow({
            ...initialBounds, show: false,
            frame: docked, transparent: !docked, resizable: docked, movable: docked, minimizable: docked, maximizable: docked,
            fullscreenable: docked, skipTaskbar: !docked, hasShadow: docked, focusable: docked, alwaysOnTop: !docked,
            ...(docked ? {minWidth: 240, minHeight: 240} : {}),
            backgroundColor: docked ? windowColors(this.shownTheme()).bg : '#00000000', title: 'Noti',
            // macOS rounds a frameless window's corners, which cut into the
            // widget's own rounded border.
            roundedCorners: !docked,
            webPreferences: {preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false},
        });
        if (docked) {
            this.win.setMenuBarVisibility(false);
            this.placed = true;
            this.win.on('close', event => {
                if (!this.stopping && this.isDocked()) {
                    event.preventDefault();
                    this.settings.set('hidden', true);
                }
            });
            this.win.on('move', () => {
                const movedWindow = this.win;
                clearTimeout(this.dockedDisplayTimer);
                this.dockedDisplayTimer = setTimeout(() => {
                    if (movedWindow !== this.win || movedWindow.isDestroyed() || !this.isDocked())
                        return;
                    const display = screen.getDisplayMatching(movedWindow.getBounds());
                    if (this.settings.get('display') !== display.id)
                        this.settings.set('display', display.id);
                }, 250);
            });
        } else {
            this.win.setAlwaysOnTop(true, isMac ? 'floating' : 'screen-saver');
            if (isMac)
                // Not over fullscreen apps, such as a video: they have their own Space.
                this.win.setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: false});
            else if (isLinux)
                this.win.setVisibleOnAllWorkspaces(true);
        }
        this.win.loadFile(path.join(here, 'renderer', 'index.html'));
        this.win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
        this.win.webContents.on('will-navigate', event => event.preventDefault());
        this.win.webContents.on('before-input-event', (event, input) => {
            if (this.edgeExpanded && input.type === 'keyDown' && input.key === 'Escape') {
                event.preventDefault();
                this.toggleEdgePanel(false);
            }
        });
        this.win.on('blur', () => {
            if (this.edgeExpanded)
                this.toggleEdgePanel(false);
        });

        if (!this.widgetIpcBound) {
            this.widgetIpcBound = true;
            ipcMain.on('ready', event => {
                if (!this.isWidgetSender(event.sender))
                    return;
                this.ready = true;
                this.sendView();
                this.applyMode();
            });
            ipcMain.on('size', (event, size) => {
                const fitted = widgetSize(size);
                if (!this.isWidgetSender(event.sender) || this.isDocked() || !fitted)
                    return;
                const {width, height} = fitted;
                if (width === this.size.width && height === this.size.height && this.placed)
                    return;
                this.size = {width, height};
                this.reposition();
                this.applyMode();
                this.emitSized?.();
            });
            ipcMain.on('press', (event, target) => {
                if (this.isWidgetSender(event.sender))
                    this.onPress(pressTarget(target));
            });
            // A right click on the widget shows the same menu as the tray icon, where there is no tray.
            ipcMain.on('widget-menu', event => {
                if (this.isWidgetSender(event.sender) && this.trayMenu && !this.isDocked())
                    this.trayMenu.popup({window: this.win});
            });
            ipcMain.on('release', event => {
                if (this.isWidgetSender(event.sender))
                    this.onRelease();
            });
            ipcMain.on('toggle-edge-panel', event => {
                if (this.isWidgetSender(event.sender))
                    this.toggleEdgePanel(!this.edgeExpanded);
            });
            screen.on('display-added', () => this.reposition());
            screen.on('display-metrics-changed', () => this.reposition());
            screen.on('display-removed', () => this.reposition());
        }
    }

    recreateWindow() {
        const old = this.win;
        this.ready = false;
        this.stopAutoHide();
        this.stopHoverWatch();
        this.stopFullscreenWatch();
        clearInterval(this.collapseTimer);
        clearInterval(this.slideTimer);
        clearTimeout(this.dockedDisplayTimer);
        this.dockedDisplayTimer = null;
        this.collapseTimer = null;
        this.slideTimer = null;
        this.slide = 0;
        this.slideGoal = 0;
        this.press = null;
        this.placed = false;
        if (old && !old.isDestroyed()) {
            old.hide();
            old.destroy();
        }
        this.createWindow();
        this.applyMode();
    }

    sendView() {
        if (this.ready && !this.win.isDestroyed()) {
            const view = this.model.view();
            const edge = this.dockEdge();
            this.win.webContents.send('view', edge ? {
                ...view, layout: view.layout === 'compact' ? 'compact' : 'strip',
                edge, edgeRight: this.settings.get('corner') % 2 === 1,
                edgeExpanded: this.edgeExpanded || Boolean(this.model.ringing && this.settings.get('showForCalls')),
            } : view);
        }
        this.updateTray();
        if (Boolean(this.model.ringing) !== this.wasRinging) {
            this.wasRinging = Boolean(this.model.ringing);
            this.applyMode();
        }
    }

    // The display the widget lives on: the one chosen in the menu or the
    // settings window, or the primary display.
    display() {
        const id = this.settings.get('display');
        return screen.getAllDisplays().find(d => d.id === id) ?? screen.getPrimaryDisplay();
    }

    workArea() {
        return this.display().workArea;
    }

    dockEdge() {
        return widgetDockEdge(this.settings.get('layout'), this.settings.get('placement'));
    }

    toggleEdgePanel(open) {
        if (!this.dockEdge())
            return;
        this.edgeExpanded = open;
        this.win.setFocusable(open);
        if (open)
            this.win.focus();
        else if (this.win.isFocused())
            this.win.blur();
        this.model.openList = null;
        this.model.refresh();
    }

    // Where the widget sits when shown: its saved spot or its corner.
    shownBounds() {
        if (this.isDocked())
            return this.win && !this.win.isDestroyed() ? this.win.getBounds() : this.dockedBounds();
        if (this.isTray())
            return this.trayBounds();
        const edge = this.dockEdge();
        const area = this.workArea();
        if (edge) {
            const [x, y] = dockPosition(edge, this.settings.get('corner'), area, this.size);
            return {x, y, ...this.size};
        }
        return widgetBounds({
            x: this.settings.get('x'), y: this.settings.get('y'), size: this.size, area,
            margin: this.settings.get('margin'), corner: this.settings.get('corner'),
            areaAt: point => this.settings.get('positionLocked') ? area : screen.getDisplayNearestPoint(point).workArea,
        });
    }

    // Moves within the display nearest the window's centre, so a drag can
    // cross from one display to another.
    clampBounds(x, y) {
        return widgetBounds({x, y, size: this.size, area: this.workArea(), areaAt: point => screen.getDisplayNearestPoint(point).workArea});
    }

    hideEdge(b) {
        const area = screen.getDisplayNearestPoint({
            x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2),
        }).workArea;
        return {area, right: b.x + b.width / 2 > area.x + area.width / 2};
    }

    // Crop the sliding window at the work area edge so it cannot cover another display.
    slidBounds(b) {
        if (!this.settings.get('autoHide') || !this.slide)
            return b;
        const {area, right} = this.hideEdge(b);
        const edge = right ? area.x + area.width : area.x;
        const away = right ? edge - SLIVER : edge - b.width + SLIVER;
        const x = Math.round(b.x + (away - b.x) * this.slide);
        const left = Math.max(x, area.x);
        return {...b, x: left, width: Math.min(x + b.width, area.x + area.width) - left};
    }

    reposition() {
        if (!this.win || this.win.isDestroyed())
            return;
        if (this.isDocked()) {
            const current = this.win.getBounds();
            const area = this.workArea();
            const width = Math.min(current.width, area.width);
            const height = Math.min(current.height, area.height);
            const x = Math.min(Math.max(current.x, area.x), area.x + area.width - width);
            const y = Math.min(Math.max(current.y, area.y), area.y + area.height - height);
            this.win.setBounds({x, y, width, height});
            this.placed = true;
            return;
        }
        this.win.setBounds(this.slidBounds(this.shownBounds()));
        this.placed = true;
    }

    // Once, after a run of changes such as a drop's display, x and y, so the
    // widget never visits a half saved spot on the way.
    repositionSoon() {
        if (this.repositionPending)
            return;
        this.repositionPending = true;
        setImmediate(() => {
            this.repositionPending = false;
            if (this.placed)
                this.reposition();
        });
    }

    moveTo(x, y) {
        this.win.setBounds(this.clampBounds(x, y));
    }

    // Auto hide. The window slides to the edge when the pointer is away and
    // back when it touches the sliver. The pointer is polled because a
    // sliver that small may be click through.
    startAutoHide() {
        if (this.autoTimer)
            return;
        this.leftAt = Date.now();
        this.autoTimer = setInterval(() => {
            const point = screen.getCursorScreenPoint();
            const b = this.win.getBounds();
            const {area} = this.hideEdge(this.shownBounds());
            const near = point.x >= Math.max(b.x - 2, area.x) && point.x < Math.min(b.x + b.width + 2, area.x + area.width)
                && point.y >= b.y - 2 && point.y <= b.y + b.height + 2;
            // A list opened from the keyboard stays in view until it closes.
            const keyList = this.keyList && this.model.openList === this.keyList;
            if (near || keyList || this.press?.dragging || this.model.ringing || this.model.alerting)
                this.leftAt = Date.now();
            this.slideTo(!near && Date.now() - this.leftAt > AUTO_HIDE_DELAY_MS ? 1 : 0);
        }, 100);
    }

    // A list opened from the compact or strip look closes once the pointer
    // has been away for a moment. A list opened from the keyboard stays
    // until it is closed.
    openedSmall() {
        const layout = this.settings.get('layout');
        if (layout === 'tray')
            return this.model.trayOpen;
        if (this.dockEdge())
            return this.edgeExpanded || Boolean(this.model.openList);
        return (layout === 'compact' || layout === 'strip') && Boolean(this.model.openList);
    }

    watchCollapse() {
        if (!this.openedSmall() || this.collapseTimer)
            return;
        this.collapseLeftAt = Date.now();
        this.pointerEntered = false;
        this.collapseTimer = setInterval(() => {
            if (!this.openedSmall() || !this.win || this.win.isDestroyed()) {
                clearInterval(this.collapseTimer);
                this.collapseTimer = null;
                return;
            }
            const point = screen.getCursorScreenPoint();
            const b = this.win.getBounds();
            const near = point.x >= b.x - 2 && point.x <= b.x + b.width + 2 && point.y >= b.y - 2 && point.y <= b.y + b.height + 2;
            const keyList = this.keyList && this.model.openList === this.keyList;
            const onIcon = this.isTray() && this.nearTrayIcon(point);
            if (near)
                this.pointerEntered = true;
            // Where the tray icon is not known, as on Linux, the pointer may never have been over the
            // panel, so the away time only counts once it has been.
            const waiting = this.isTray() && !this.pointerEntered && !this.trayIconKnown();
            if (waiting || near || onIcon || keyList || (this.edgeExpanded && this.win.isFocused()) ||
                this.press?.dragging || this.model.openList === 'quick' || this.model.tour || (this.isTray() && this.model.ringing))
                this.collapseLeftAt = Date.now();
            if (Date.now() - this.collapseLeftAt > COLLAPSE_DELAY_MS) {
                this.model.trayOpen = false;
                if (this.edgeExpanded) {
                    this.toggleEdgePanel(false);
                    return;
                }
                this.model.openList = null;
                this.model.refresh();
                this.applyMode();
            }
        }, 150);
    }

    stopAutoHide() {
        clearInterval(this.autoTimer);
        this.autoTimer = null;
        this.slideTo(0);
    }

    slideTo(target) {
        if (this.slideGoal === target)
            return;
        this.slideGoal = target;
        clearInterval(this.slideTimer);
        const from = this.slide ?? 0;
        const started = Date.now();
        const length = 180;
        this.slideTimer = setInterval(() => {
            const t = Math.min(1, (Date.now() - started) / length);
            const eased = 1 - (1 - t) ** 3;
            this.slide = from + (target - from) * eased;
            this.reposition();
            if (t >= 1) {
                clearInterval(this.slideTimer);
                this.slideTimer = null;
            }
        }, 16);
    }

    // The widget is tucked away at the edge.
    isAway() {
        return this.settings.get('autoHide') && (this.slide ?? 0) > 0.9;
    }

    // A soft glow along the screen edge where the widget is tucked away,
    // for something new. It is its own click through window.
    flashEdge() {
        if (!this.isAway() || this.model.dndNow())
            return;
        const b = this.shownBounds();
        const {area, right} = this.hideEdge(b);
        const t = this.model.view().theme;
        const kind = this.model.view().urgency;
        const color = {ringing: t.ok, urgent: t.urgent}[kind] ?? t.accent;
        const height = Math.min(area.height, b.height + 260);
        const bounds = {
            x: right ? area.x + area.width - GLOW_WIDTH : area.x, width: GLOW_WIDTH, height,
            y: Math.round(Math.min(Math.max(b.y + b.height / 2 - height / 2, area.y), area.y + area.height - height)),
        };
        if (!this.glowWin || this.glowWin.isDestroyed()) {
            this.glowWin = new BrowserWindow({
                ...bounds, show: false, frame: false, transparent: true, resizable: false, movable: false, focusable: false,
                skipTaskbar: true, hasShadow: false, alwaysOnTop: true, backgroundColor: '#00000000', title: 'Noti glow',
                webPreferences: {contextIsolation: true, sandbox: true, nodeIntegration: false},
            });
            this.glowWin.setIgnoreMouseEvents(true);
            this.glowWin.setAlwaysOnTop(true, isMac ? 'floating' : 'screen-saver');
        }
        this.glowWin.setBounds(bounds);
        this.glowWin.loadFile(path.join(here, 'renderer', 'glow.html'), {query: {edge: right ? 'right' : 'left', color}})
            .then(() => this.glowWin.showInactive());
        clearTimeout(this.glowTimer);
        this.glowTimer = setTimeout(() => this.glowWin?.isDestroyed() || this.glowWin.hide(), GLOW_MS);
    }

    applyMode() {
        if (!this.win || this.win.isDestroyed())
            return;
        // The native frame cannot change on an existing BrowserWindow. Wait
        // for the replacement window when the saved layout crosses modes.
        if (this.windowDocked !== this.isDocked())
            return;
        if (this.isDocked()) {
            this.win.setIgnoreMouseEvents(false);
            this.stopAutoHide();
            this.stopHoverWatch();
            this.stopFullscreenWatch();
            const hidden = this.settings.get('hidden');
            const visible = !hidden || Boolean(this.model.ringing && this.settings.get('showForCalls'));
            if (visible && this.ready && this.placed && !this.win.isVisible())
                this.win.showInactive();
            else if (!visible && this.win.isVisible())
                this.win.hide();
            return;
        }
        if (this.isTray()) {
            // Only the rows under the tray icon, when opened or for a call.
            const open = this.model.trayOpen || Boolean(this.model.ringing);
            this.win.setIgnoreMouseEvents(false);
            this.stopAutoHide();
            this.stopHoverWatch();
            this.stopFullscreenWatch();
            if (open && this.placed) {
                this.reposition();
                if (!this.win.isVisible())
                    this.win.showInactive();
            } else if (!open && this.win.isVisible()) {
                this.win.hide();
            }
            return;
        }
        const hidden = this.settings.get('hidden');
        const ghost = this.settings.get('ghost');
        // A fullscreen video or game hides the widget; a call still shows it.
        if (hidden)
            this.stopFullscreenWatch();
        else
            this.startFullscreenWatch();
        const visible = widgetShown({hidden, fullscreen: this.fullscreen, ringing: this.model.ringing, showForCalls: this.settings.get('showForCalls')});
        this.win.setIgnoreMouseEvents(ghost, ghost ? {forward: true} : undefined);
        if (visible && this.placed && !this.win.isVisible())
            this.win.showInactive();
        else if (!visible && this.win.isVisible())
            this.win.hide();
        if (visible && !this.dockEdge() && this.settings.get('autoHide'))
            this.startAutoHide();
        else
            this.stopAutoHide();
        if (ghost && visible)
            this.startHoverWatch();
        else
            this.stopHoverWatch();
    }

    // Out of the way of a fullscreen window on the widget's screen.
    startFullscreenWatch() {
        if (this.fullscreenTimer || !FULLSCREEN_COMMAND)
            return;
        this.fullscreenWatcher ??= new FullscreenWatcher(FULLSCREEN_COMMAND);
        this.fullscreenWatcher.start();
        this.fullscreenTimer = setInterval(() => {
            if (!this.win || this.win.isDestroyed())
                return;
            const area = rectangleInPoints(this.fullscreenWatcher.rectangle);
            this.setFullscreen(coversDisplay(area, screen.getDisplayMatching(this.win.getBounds()).bounds));
        }, FULLSCREEN_POLL_MS);
    }

    stopFullscreenWatch() {
        if (!this.fullscreenTimer)
            return;
        clearInterval(this.fullscreenTimer);
        this.fullscreenTimer = null;
        this.fullscreenWatcher?.stop();
        this.fullscreen = false;
    }

    setFullscreen(on) {
        if (Boolean(this.fullscreen) === on)
            return;
        this.fullscreen = on;
        this.applyMode();
    }

    // For the self test.
    get fullscreenCommand() {
        return FULLSCREEN_COMMAND;
    }

    // In click through mode the widget fades away while the pointer is over it.
    // The window gets no mouse events then, so the pointer is polled.
    startHoverWatch() {
        if (this.hoverTimer)
            return;
        this.hoverTimer = setInterval(() => {
            const point = screen.getCursorScreenPoint();
            const b = this.win.getBounds();
            const inside = point.x >= b.x && point.x <= b.x + b.width && point.y >= b.y && point.y <= b.y + b.height;
            if (inside !== this.model.hover) {
                this.model.hover = inside;
                this.sendView();
            }
        }, HOVER_POLL_MS);
    }

    stopHoverWatch() {
        clearInterval(this.hoverTimer);
        this.hoverTimer = null;
        if (this.model.hover) {
            this.model.hover = false;
            this.sendView();
        }
    }

    toggle(key) {
        if (key === 'hidden' && this.isTray()) {
            this.toggleTrayOpen();
            return;
        }
        // With auto hide on, Hide does nothing: the widget is already out of the way.
        if (key === 'hidden' && !this.dockEdge() && this.settings.get('autoHide'))
            return;
        this.settings.toggle(key);
        // Toggling click through while hidden should reveal the widget.
        if (key === 'ghost' && this.settings.get('hidden'))
            this.settings.set('hidden', false);
    }

    // A press starts a possible drag. If the pointer barely moves before the
    // release, it is a click on the row or item under it.
    onPress(target) {
        clearInterval(this.dragTimer);
        this.dragTimer = null;
        const start = screen.getCursorScreenPoint();
        this.press = {target, start, dragging: false};
        if (this.isDocked() || this.isTray() || this.dockEdge() || this.settings.get('positionLocked'))
            return;
        const [wx, wy] = this.win.getPosition();
        this.dragTimer = setInterval(() => {
            const point = screen.getCursorScreenPoint();
            if (!this.press.dragging && Math.hypot(point.x - start.x, point.y - start.y) > DRAG_THRESHOLD)
                this.press.dragging = true;
            if (this.press.dragging)
                this.moveTo(wx + point.x - start.x, wy + point.y - start.y);
        }, 16);
    }

    onRelease() {
        clearInterval(this.dragTimer);
        this.dragTimer = null;
        const press = this.press;
        this.press = null;
        if (!press)
            return;
        if (press.dragging) {
            this.finishDrag();
            return;
        }
        const point = screen.getCursorScreenPoint();
        if (Math.hypot(point.x - press.start.x, point.y - press.start.y) > DRAG_THRESHOLD)
            return;
        if (press.target?.item)
            this.model.clickItem(press.target.item);
        else if (press.target?.row)
            this.model.clickRow(press.target.row);
    }

    // Snap to a corner when dropped near one, otherwise remember the spot.
    finishDrag() {
        const [x, y] = this.win.getPosition();
        const {width: w, height: h} = this.size;
        const display = screen.getDisplayNearestPoint({x: Math.round(x + w / 2), y: Math.round(y + h / 2)});
        const area = display.workArea;
        this.settings.set('display', display.id);
        const left = x - area.x;
        const right = area.x + area.width - (x + w);
        const top = y - area.y;
        const bottom = area.y + area.height - (y + h);
        if (Math.min(left, right) < SNAP_DISTANCE && Math.min(top, bottom) < SNAP_DISTANCE) {
            this.snapTo((bottom < top ? 2 : 0) + (right < left ? 1 : 0));
        } else {
            this.settings.set('x', x);
            this.settings.set('y', y);
        }
    }

    snapTo(corner) {
        this.settings.set('x', null);
        this.settings.set('y', null);
        this.settings.set('corner', corner);
        this.reposition();
    }

    toggleDnd() {
        const dnd = this.settings.get('dnd');
        this.settings.set('dnd', {...dnd, on: !dnd.on});
    }

    // The quick list: everything waiting, shown at once. Enter jumps to the
    // first and Escape closes it; both keys are only taken while it is open.
    quickList() {
        this.showForShortcut();
        this.model.toggleQuick();
        this.keyList = this.model.openList;
        this.quickKeys(this.model.openList === 'quick');
    }

    quickKeys(on) {
        this.quickOn = on;
        const keys = {
            Return: () => {
                const key = this.model.quickFirst();
                this.quickKeys(false);
                if (key)
                    this.model.jumpTo(key);
                else
                    this.model.toggleQuick();
            },
            Escape: () => {
                this.quickKeys(false);
                this.model.openList = null;
                this.model.refresh();
            },
        };
        for (const [key, action] of Object.entries(keys)) {
            if (on)
                globalShortcut.register(key, action);
            else
                globalShortcut.unregister(key);
        }
    }

    // A shortcut does what clicking the row does, showing the widget first.
    rowShortcut(key) {
        this.showForShortcut();
        this.model.clickRow(key);
        this.keyList = this.model.openList;
    }

    // The widget must be in view for a shortcut. In the System tray layout that means the panel is open.
    showForShortcut() {
        if (this.isTray()) {
            this.model.trayOpen = true;
            this.model.refresh();
            this.applyMode();
        } else if (this.settings.get('hidden')) {
            this.settings.set('hidden', false);
        }
    }

    // Applies the saved multiplexer. A program this system does not offer, for
    // example cmux from a macOS backup restored on Linux, is saved as "auto",
    // which is what the Agents page shows and what Noti does.
    useMultiplexer() {
        const saved = this.settings.get('multiplexer');
        const setting = effectiveMultiplexerSetting(saved, this.agents.offered());
        if (setting !== saved) {
            this.settings.set('multiplexer', setting);
        }
        this.agents.use(setting);
    }

    // The Agents page of the settings window shows whether the program in use
    // is running: send it again when that changes.
    sendMultiplexer() {
        const win = this.settingsWindow;
        if (win && !win.isDestroyed())
            win.webContents.send('multiplexer', this.multiplexerData());
    }

    registerShortcuts() {
        globalShortcut.unregisterAll();
        if (this.recordingShortcuts)
            return;
        const actions = {
            'toggle-hidden': () => this.toggle('hidden'),
            'toggle-ghost': () => this.toggle('ghost'),
            'toggle-teams': () => this.rowShortcut('teams'),
            'toggle-agents': () => this.rowShortcut('agents'),
            quick: () => this.quickList(),
            'toggle-dnd': () => this.toggleDnd(),
            // Turning auto hide on turns click through off (see the settings handler).
            'toggle-auto-hide': () => this.toggle('autoHide'),
            'next-layout': () => this.settings.set('layout', nextLayout(this.settings.get('layout'))),
            'toggle-color-icons': () => this.settings.toggle('colorIcons'),
            'open-settings': () => this.openSettings(),
            'clear-jobs': () => this.model.clearFinishedJobs(),
        };
        this.shortcutErrors = {};
        for (const [name, accelerator] of Object.entries(this.settings.get('shortcuts'))) {
            const action = actions[name] ?? this.rowShortcutAction(name);
            if (!accelerator || !action)
                continue;
            try {
                if (!globalShortcut.register(accelerator, action))
                    this.shortcutErrors[name] = 'in use';
            } catch (_e) {
                this.shortcutErrors[name] = 'invalid';
            }
        }
    }

    // A row's shortcut opens its list, for a row this system has.
    rowShortcutAction(name) {
        const row = shortcutRow(name);
        return row && SOURCES[row] && rowAvailable(row, process.platform) ? () => this.rowShortcut(row) : null;
    }

    // The shortcuts window's list: the widget's own actions, then every row.
    shortcutGroups() {
        const rows = orderRows(Object.keys(SOURCES), this.settings.get('rowOrder'))
            .filter(key => rowAvailable(key, process.platform))
            .map(key => [rowShortcutName(key), SOURCES[key].name]);
        return [['The widget', SHORTCUTS], ['Open a row\'s list', rows]];
    }

    // Tray

    createTray() {
        const image = isMac
            ? nativeImage.createFromPath(path.join(here, 'assets', 'trayTemplate.png'))
            : nativeImage.createFromPath(path.join(here, 'assets', 'tray.png'));
        if (isMac)
            image.setTemplateImage(true);
        this.trayImage = image;
        // The same size with nothing drawn, for blinking.
        const {width, height} = image.getSize();
        this.trayBlank = nativeImage.createFromBitmap(Buffer.alloc(width * height * 4), {width, height});
        this.tray = new Tray(image);
        this.tray.setToolTip('Noti');
        // In the System tray layout a left click opens the rows and a right
        // click the menu. Otherwise a left click shows the menu on Windows
        // too. Linux tray icons only offer the menu.
        this.tray.on('click', () => {
            if (this.isTray())
                this.toggleTrayOpen();
            else if (!isMac)
                this.tray.popUpContextMenu();
        });
        this.tray.on('right-click', () => {
            if (this.isTray())
                this.tray.popUpContextMenu(this.trayMenu);
        });
        this.updateMenu();
    }

    isTray() {
        return this.settings.get('layout') === 'tray';
    }

    toggleTrayOpen() {
        this.model.trayOpen = !this.model.trayOpen;
        this.model.openList = null;
        this.model.refresh();
        this.applyMode();
    }

    // Under the tray icon, or above it when the taskbar is at the bottom.
    // Where the icon is not known, as on Linux, the top right corner.
    trayBounds() {
        const {width, height} = this.size;
        const icon = this.tray?.getBounds();
        const known = icon && icon.width > 0;
        const point = known ? {x: icon.x + Math.round(icon.width / 2), y: icon.y} : screen.getCursorScreenPoint();
        const display = screen.getDisplayNearestPoint(point);
        const area = display.workArea;
        const below = !known || icon.y < display.bounds.y + display.bounds.height / 2;
        const x = known ? point.x - Math.round(width / 2) : area.x + area.width - width - 8;
        return {
            x: Math.round(Math.min(Math.max(x, area.x + 4), area.x + area.width - width - 4)),
            y: Math.round(below ? area.y + 4 : area.y + area.height - height - 4),
            width, height,
        };
    }

    trayIconKnown() {
        const b = this.tray?.getBounds();
        return Boolean(b && b.width > 0);
    }

    nearTrayIcon(point) {
        const b = this.tray?.getBounds();
        return Boolean(b && b.width > 0 && point.x >= b.x - 4 && point.x <= b.x + b.width + 4 && point.y >= b.y - 4 && point.y <= b.y + b.height + 4);
    }

    // The tray icon blinks for something new in the System tray layout.
    flashTray() {
        if (!this.tray || !this.isTray() || this.model.dndNow())
            return;
        clearInterval(this.trayFlashTimer);
        let step = 0;
        this.trayFlashTimer = setInterval(() => {
            step++;
            const done = step >= TRAY_BLINKS * 2;
            this.tray.setImage(done || step % 2 === 0 ? this.trayImage : this.trayBlank);
            if (done) {
                clearInterval(this.trayFlashTimer);
                this.trayFlashTimer = null;
            }
        }, TRAY_BLINK_MS);
    }

    updateTray() {
        if (!this.tray)
            return;
        const total = this.model.total;
        if (isMac)
            this.tray.setTitle(total > 0 ? ` ${total}` : '');
        this.tray.setToolTip(total > 0 ? `Noti · ${total} new` : 'Noti');
    }

    updateMenuSoon() {
        clearTimeout(this.menuTimer);
        this.menuTimer = setTimeout(() => this.updateMenu(), 150);
    }

    menuTemplate() {
        const s = this.settings;
        const tray = this.isTray();
        const floatingLayout = !tray && !this.isDocked();
        const update = this.model.update;
        const notes = {
            idle: '', checking: ' · checking…', current: ' · up to date', available: ` · ${update.latest} available`,
            installing: ` · installing ${update.latest}…`, 'no-token': ' · add a GitHub token to check for updates', error: ' · update check failed',
            'install-failed': ` · ${update.latest} could not be installed${update.message ? `: ${update.message}` : ''}`,
        };
        // Only what is used often. Everything else, integrations included,
        // is in Settings.
        return [
            {label: 'Settings…', click: () => this.openSettings()},
            {
                label: 'Layout',
                submenu: [
                    {label: 'Standard widget', type: 'radio', checked: s.get('layout') === 'standard', click: () => s.set('layout', 'standard')},
                    {label: 'Compact', type: 'radio', checked: s.get('layout') === 'compact', click: () => s.set('layout', 'compact')},
                    {label: 'Strip', type: 'radio', checked: s.get('layout') === 'strip', click: () => s.set('layout', 'strip')},
                    {label: 'System tray', type: 'radio', checked: s.get('layout') === 'tray', click: () => s.set('layout', 'tray')},
                    {label: 'Docked column', type: 'radio', checked: s.get('layout') === 'docked', click: () => s.set('layout', 'docked')},
                ],
            },
            {
                label: 'Placement', visible: floatingLayout,
                submenu: [
                    ...Object.entries(DOCK_PLACEMENTS).map(([key, label]) => ({
                        label, type: 'radio', checked: s.get('placement') === key, click: () => s.set('placement', key),
                    })),
                    {type: 'separator'},
                    {label: 'Lock position', type: 'checkbox', enabled: !this.dockEdge(), checked: s.get('positionLocked'),
                        click: () => s.toggle('positionLocked')},
                ],
            },
            {type: 'separator'},
            // Linux tray icons give no left click, so the rows open from here.
            {label: 'Show the rows', visible: tray && isLinux, click: () => this.toggleTrayOpen()},
            {label: 'Show widget', type: 'checkbox', visible: !tray, enabled: Boolean(this.dockEdge()) || !s.get('autoHide'), checked: !s.get('hidden'), click: () => this.toggle('hidden')},
            {label: 'Click through', type: 'checkbox', visible: !tray, checked: s.get('ghost'), click: () => this.toggle('ghost')},
            {label: 'Auto hide at the screen edge', type: 'checkbox', visible: !tray && !this.dockEdge(), checked: s.get('autoHide'), click: () => s.toggle('autoHide')},
            {label: 'Do not disturb', type: 'checkbox', checked: s.get('dnd').on, click: () => this.toggleDnd()},
            {
                label: 'Snooze a row', submenu: Object.entries(SOURCES).filter(([key]) => this.model.rows[key]?.visible || isSnoozed(s.get('snoozed'), key, Date.now()))
                    .map(([key, source]) => (isSnoozed(s.get('snoozed'), key, Date.now())
                        ? {label: `${source.name}: snoozed, bring back`, click: () => this.model.unsnooze(key)}
                        : {label: source.name, submenu: Object.entries(SNOOZES).map(([kind, label]) => ({label, click: () => this.model.snooze(key, kind)}))})),
            },
            {type: 'separator'},
            {label: `Version ${app.getVersion()}${notes[update.state] ?? ''}`, enabled: false},
            {
                label: update.state === 'available' ? `Install update ${update.latest}` : 'Check for updates',
                visible: update.state !== 'checking' && update.state !== 'installing',
                click: () => (update.state === 'available' ? this.installUpdate() : this.model.checkForUpdates()),
            },
            {label: 'Quit Noti', click: () => app.quit()},
        ];
    }

    updateMenu() {
        if (!this.tray)
            return;
        this.model.checkHooks();
        const template = this.menuTemplate();
        const signature = JSON.stringify(template, (key, value) => (typeof value === 'function' ? undefined : value));
        if (signature === this.menuSignature)
            return;
        this.menuSignature = signature;
        this.trayMenu = Menu.buildFromTemplate(template);
        // In the System tray layout a left click opens the rows, so the menu
        // is shown from a right click instead, except on Linux.
        this.tray.setContextMenu(this.isTray() && !isLinux ? null : this.trayMenu);
    }

    displayItems() {
        const chosen = this.settings.get('display');
        const displays = screen.getAllDisplays();
        const primary = screen.getPrimaryDisplay().id;
        const pick = id => {
            this.settings.set('display', id);
            this.snapTo(this.settings.get('corner'));
        };
        return [
            {label: 'Main display', type: 'radio', checked: chosen === null || !displays.some(d => d.id === chosen), click: () => pick(null)},
            ...displays.map((d, i) => ({
                label: `Display ${i + 1} (${d.bounds.width}×${d.bounds.height})${d.id === primary ? ' · main' : ''}`,
                type: 'radio', checked: chosen === d.id, click: () => pick(d.id),
            })),
        ];
    }

    setOpenAtLogin(on) {
        setOpenAtLogin(on);
        this.updateMenuSoon();
    }

    // Shortcuts are recorded in a small window, because native menus cannot
    // read key presses.
    openShortcuts() {
        if (this.shortcutWindow && !this.shortcutWindow.isDestroyed()) {
            this.shortcutWindow.focus();
            return;
        }
        this.recordingShortcuts = true;
        globalShortcut.unregisterAll();
        this.shortcutWindow = new BrowserWindow({
            width: 460, height: 620, minWidth: 380, minHeight: 300, minimizable: false, maximizable: false, title: 'Noti shortcuts',
            autoHideMenuBar: true, show: false,
            webPreferences: {preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false},
        });
        this.shortcutWindow.loadFile(path.join(here, 'renderer', 'shortcuts.html'));
        this.shortcutWindow.once('ready-to-show', () => this.shortcutWindow.show());
        this.shortcutWindow.on('closed', () => {
            this.shortcutWindow = null;
            this.recordingShortcuts = false;
            this.registerShortcuts();
            this.updateMenuSoon();
        });
    }

    // Integrations and setup

    notify(title, body, action = null) {
        // Do not disturb holds everything back; quiet hours show it silently.
        if (!Notification.isSupported() || this.model.dndNow())
            return;
        const notification = new Notification({title, body: body ?? '', silent: this.model.quietNow(),
            actions: isMac && action ? [{type: 'button', text: action[0]}] : []});
        // Kept so it is not garbage collected before it is clicked.
        this.notifications.add(notification);
        notification.on('close', () => this.notifications.delete(notification));
        if (action) {
            notification.on('click', () => action[1]());
            notification.on('action', () => action[1]());
        }
        notification.show();
    }

    configPath() {
        return path.join(this.dir, 'config.json');
    }

    // Whether macOS lets Noti use Accessibility. The version that was trusted is kept, to tell an update that lost the grant.
    accessibilityTrusted() {
        const trusted = systemPreferences.isTrustedAccessibilityClient(false);
        if (trusted)
            this.settings.set('trustedVersion', app.getVersion());
        return trusted;
    }

    // Noti is ad hoc signed, so each update invalidates the Accessibility grant while System Settings
    // still shows Noti ticked. Resetting the entry makes macOS ask again, once per version.
    checkAccessibilityAfterUpdate() {
        if (!isMac)
            return;
        const version = app.getVersion();
        if (this.accessibilityTrusted() || this.settings.get('trustedVersion') === version || this.settings.get('accessibilityAsked') === version)
            return;
        this.settings.set('accessibilityAsked', version);
        run('/usr/bin/tccutil', ['reset', 'Accessibility', 'io.github.ciaranm949.noti'])
            .catch(e => console.error(`noti: cannot reset Accessibility: ${e.message}`))
            .then(() => {
                systemPreferences.isTrustedAccessibilityClient(true);
                this.notify('Allow Noti again', 'After the update, macOS needs Noti allowed again under Accessibility.');
            });
    }

    // Settings window

    openSettings(section = null) {
        if (this.settingsWindow && !this.settingsWindow.isDestroyed()) {
            this.settingsWindow.show();
            this.settingsWindow.focus();
            if (section)
                this.settingsWindow.webContents.send('section', section);
            return;
        }
        const win = new BrowserWindow({
            width: 920, height: 680, minWidth: 680, minHeight: 440, title: 'Noti settings', autoHideMenuBar: true, show: false,
            webPreferences: {preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false},
        });
        this.settingsWindow = win;
        this.lastTickTickStatus = null;
        win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
        win.webContents.on('will-navigate', event => event.preventDefault());
        win.loadFile(path.join(here, 'renderer', 'settings.html'), {query: section ? {section} : {}});
        win.once('ready-to-show', () => win.show());
        win.on('closed', () => {
            this.settingsWindow = null;
            this.setThemePreview(null);
        });
    }

    // Welcome window: after the first run it says what Noti set up and what
    // is left, then offers the tour. From the menu it starts at the tour.
    openWelcome(start = null) {
        if (this.welcomeWindow && !this.welcomeWindow.isDestroyed()) {
            // An open window only ignores a new start, so a tour request opens it again.
            if (!start) {
                this.welcomeWindow.show();
                this.welcomeWindow.focus();
                return;
            }
            this.welcomeWindow.destroy();
            this.welcomeWindow = null;
        }
        const size = {width: 440, height: 560};
        const win = new BrowserWindow({
            ...size, ...this.besideWidget(size), resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
            title: 'Welcome to Noti', autoHideMenuBar: true, show: false, alwaysOnTop: true,
            webPreferences: {preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false},
        });
        this.welcomeWindow = win;
        win.webContents.setWindowOpenHandler(() => ({action: 'deny'}));
        win.webContents.on('will-navigate', event => event.preventDefault());
        win.loadFile(path.join(here, 'renderer', 'welcome.html'), {query: start ? {start} : {}});
        win.once('ready-to-show', () => {
            win.show();
            if (isMac)
                app.focus({steal: true});
        });
        win.on('closed', () => {
            // A window replaced by a new one leaves the new one alone.
            if (this.welcomeWindow !== win && this.welcomeWindow)
                return;
            this.welcomeWindow = null;
            if (this.model.tour)
                this.model.setTour(false);
        });
    }

    // A place for a window next to the widget, on the side towards the
    // middle of the screen, so the widget stays in view during the tour.
    besideWidget({width, height}) {
        const widget = this.win.getBounds();
        const area = screen.getDisplayMatching(widget).workArea;
        const gap = 16;
        const right = widget.x + widget.width / 2 > area.x + area.width / 2;
        const x = right ? widget.x - width - gap : widget.x + widget.width + gap;
        const y = Math.min(Math.max(widget.y, area.y), area.y + area.height - height);
        return {x: Math.round(Math.min(Math.max(x, area.x), area.x + area.width - width)), y: Math.round(y)};
    }

    // The theme being previewed from the settings window, or the saved one.
    shownTheme() {
        return this.model.themePreview ?? this.settings.get('theme');
    }

    // Shows a theme on the widget and the settings window without saving it. null ends the preview.
    setThemePreview(id) {
        const next = id && Object.hasOwn(THEMES, id) ? id : null;
        if (next === (this.model.themePreview ?? null))
            return;
        this.model.themePreview = next;
        this.model.changed();
        this.sendColors();
    }

    // The other windows take their colours from the theme: send them again
    // when it changes.
    sendColors() {
        const colors = windowColors(this.shownTheme());
        for (const win of [this.settingsWindow, this.welcomeWindow, this.shortcutWindow]) {
            if (win && !win.isDestroyed())
                win.webContents.send('colors', colors);
        }
    }

    welcomeData() {
        const shortcuts = this.settings.get('shortcuts');
        const t = paletteFor(this.settings.get('theme'), this.model.look());
        return {
            setup: this.setupItems().filter(i => i.state !== 'unavailable'),
            steps: TOUR_STEPS.map(step => ({...step, text: stepText(step, shortcuts, process.platform)})),
            palette: {urgent: t.urgent, accent: t.accent, ghost: t.ghost, dim: t.dim},
            colors: windowColors(this.settings.get('theme')),
            autoHide: this.settings.get('autoHide'),
        };
    }

    async welcomeAction(name, arg) {
        switch (name) {
        case 'setup':
            try {
                await this.setupStep(arg?.key, arg?.on !== false);
                this.model.changed();
                this.updateMenuSoon();
                return {data: this.welcomeData()};
            } catch (e) {
                return {error: e.message};
            }
        case 'tour':
            // The widget in plain view, so each step can be tried.
            if (arg) {
                this.settings.set('hidden', false);
                this.settings.set('ghost', false);
            }
            this.model.setTour(Boolean(arg));
            return true;
        case 'auto-hide':
            this.settings.set('autoHide', Boolean(arg));
            return this.settings.get('autoHide');
        case 'settings':
            // The welcome window stays on top of everything, so it goes before Settings opens.
            this.welcomeWindow?.close();
            this.openSettings('integrations');
            return true;
        case 'close':
            this.welcomeWindow?.close();
            return true;
        default:
            return null;
        }
    }

    // What the tour watches to see that a step was tried.
    welcomeState() {
        const s = this.settings;
        return {openList: this.model.openList, corner: s.get('corner'), x: s.get('x'), y: s.get('y'), hidden: s.get('hidden'), ghost: s.get('ghost')};
    }

    // The integrations page's cards: each one in the catalogue with its
    // status text, what that means (on, todo, off, missing or problem) and
    // the text a search looks in.
    // What each chat app's settings page shows: whether its row is on, and
    // where Noti reads it from.
    appStatus() {
        const hidden = this.settings.get('hiddenRows');
        const live = this.model.webLive();
        const out = {};
        for (const key of CHAT_APPS) {
            const desktop = this.desktop.state[key];
            out[key] = {
                on: !hidden.includes(key),
                chrome: live,
                tab: Boolean(live && this.model.web[key]?.open),
                running: Boolean(desktop?.running),
                installed: Boolean(this.desktop.installed?.[key]),
                count: this.model.rows[key]?.count ?? 0,
                ringing: this.model.ringing?.key === key,
            };
        }
        return out;
    }

    // The text and kind of a chat app's card, from the same facts as its settings page: on only when
    // Noti is really reading it.
    chatCardStatus(key, status, accessibility) {
        // Calls come from banners, so FaceTime needs only Accessibility.
        if (key === 'facetime')
            return accessibility ? ['on', 'on'] : ['set up', 'todo'];
        const needsAccessibility = isMac && (key === 'teams' || key === 'outlook' || key === 'imessage');
        if (status.running && needsAccessibility && !accessibility)
            return ['allow Accessibility', 'todo'];
        if (status.running)
            return [key === 'imessage' ? 'on' : 'desktop app', 'on'];
        if (key === 'imessage' && status.count > 0)
            return ['on', 'on'];
        if (status.tab)
            return ['in Chrome', 'on'];
        // The desktop reader could not read at all.
        if (needsAccessibility && this.desktop.error) {
            const [text] = this.desktop.status();
            return text === 'allow Accessibility' ? [text, 'todo'] : [text, 'problem'];
        }
        // Nothing is open. With the prerequisites done it only waits for the app or tab.
        const desktopReady = this.desktop.supported && status.installed && (!needsAccessibility || accessibility);
        const ready = key === 'imessage' ? desktopReady : status.chrome || desktopReady;
        return ready ? ['waiting', 'todo'] : ['set up', 'todo'];
    }

    integrationCards() {
        const chrome = this.model.webLive();
        // The brand mark replaces the generic icon; brand is its colour, for the Colour icons option.
        const card = (item, text, kind = statusKind(text)) =>
            ({...item, icon: iconFor(item.key, item.icon), brand: brandColor(item.key), text, kind, search: searchText(item)});
        const hidden = this.settings.get('hiddenRows');
        const accessibility = !isMac || this.accessibilityTrusted();
        const apps = this.appStatus();
        return catalogFor(process.platform).map(item => {
            if (CHAT_APPS.includes(item.key) && hidden.includes(item.key))
                return card(item, 'off', 'off');
            if (CHAT_APPS.includes(item.key) && apps[item.key])
                return card(item, ...this.chatCardStatus(item.key, apps[item.key], accessibility));
            if (WEB_APPS[item.key])
                return chrome ? card(item, 'in Chrome', 'on') : card(item, 'set up', 'todo');
            // Noti uses one multiplexer; the others are not used.
            if (MULTIPLEXER_CHOICES.includes(item.key) && item.key !== this.agents.active)
                return card(item, 'not used', 'off');
            if (item.key === 'herdr-tui')
                return this.model.herdr.missing ? card(item, 'not installed', 'missing') : card(item, 'installed', 'on');
            const mux = this.agents.muxes.find(m => m.spec.key === item.key);
            if (mux)
                return mux.missing ? card(item, 'not installed', 'missing') : card(item, mux.running ? 'running' : 'installed', 'on');
            if (item.key === 'terminal') {
                const state = this.setupItems().find(i => i.key === 'command')?.state;
                return card(item, state === 'done' ? 'ready' : 'set up');
            }
            const [text] = this.model.integrationStatus(item.key);
            // The calendar is off until a link or file is added.
            if (item.key === 'calendar' && text === 'off')
                return card(item, 'set up', 'todo');
            return card(item, text);
        });
    }

    sendTickTickStatus() {
        const win = this.settingsWindow;
        if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame())
            return;
        const [text, action] = this.model.integrationStatus('ticktick');
        if (this.lastTickTickStatus === text)
            return;
        this.lastTickTickStatus = text;
        win.webContents.send('ticktick-status', {text, action: Boolean(action), kind: statusKind(text)});
    }

    // The choice of multiplexer on the Agents page: the programs this system
    // can use, what "auto" finds, and the state of the one in use.
    multiplexerData() {
        const installed = this.agents.installed();
        const programs = [
            {key: 'herdr-tui', name: 'herdr TUI', site: 'https://herdr.dev', installed: installed['herdr-tui']},
            ...this.agents.muxes.map(m => ({key: m.spec.key, name: m.spec.name, site: m.spec.site, installed: installed[m.spec.key]})),
        ];
        // In the order of the choices.
        programs.sort((a, b) => MULTIPLEXER_CHOICES.indexOf(a.key) - MULTIPLEXER_CHOICES.indexOf(b.key));
        const detected = chosenMultiplexer('auto', installed);
        const active = programs.find(p => p.key === this.agents.active) ?? null;
        const program = this.agents.program(this.agents.active);
        return {
            setting: this.agents.effectiveSetting(),
            programs,
            detected: programs.find(p => p.key === detected)?.name ?? null,
            active: active && {
                ...active,
                running: this.agents.active === 'herdr-tui' ? this.model.herdr.localLoaded : program.running,
                noFocus: this.agents.active !== 'herdr-tui' && active.installed && !program.focusAvailable(),
            },
        };
    }

    // Everything the settings window shows.
    settingsData() {
        const displays = screen.getAllDisplays();
        const primary = screen.getPrimaryDisplay().id;
        const status = {};
        for (const [key] of INTEGRATIONS) {
            const [text, action] = this.model.integrationStatus(key);
            status[key] = {text, action: Boolean(action)};
        }
        return {
            settings: this.settings.values,
            colors: windowColors(this.shownTheme()),
            config: this.model.config,
            themes: Object.entries(THEMES).map(([id, t]) => [id, t.name, t.bg, t.text, t.accent]),
            // Only rows this system can read.
            rows: orderRows(Object.keys(SOURCES), this.settings.get('rowOrder')).filter(key => rowAvailable(key, process.platform)).map(key => [key, SOURCES[key].name]),
            layouts: [...Object.entries(LAYOUTS).filter(([key]) => key !== 'tray'), ['docked', 'Docked column'], ['tray', LAYOUTS.tray]],
            corners: PLACEMENT_CORNERS.map(({label}, index) => [index, label]),
            selectedCorner: placementCornerIndex(this.settings.get('placement'), this.settings.get('corner')),
            alertRules: Object.entries(ALERT_RULES),
            displays: displays.map((d, i) => ({id: d.id, label: `Display ${i + 1} (${d.bounds.width}×${d.bounds.height})${d.id === primary ? ', main' : ''}`})),
            status,
            setup: this.setupItems(),
            providers: PROVIDER_LIST.map(({key, name, icon, unit, guide, fields, tokenUrl}) => ({key, name, icon, unit, guide, fields, tokenUrl})),
            hooks: Object.fromEntries(HOOK_APP_KEYS.map(app => [app, {
                name: HOOK_APPS[app].name, installed: this.model.hookApps[app], connected: this.model.hooks[app],
            }])),
            platform: process.platform,
            apps: this.appStatus(),
            accessibility: !isMac || this.accessibilityTrusted(),
            version: app.getVersion(),
            redirect: this.model.ticktickRedirect(),
            mstodoSignedIn: Boolean(this.model.readData('mstodo.json')?.refresh_token),
            ticktickSignedIn: Boolean(this.model.readData('ticktick.json')?.access_token),
            chromeConnected: this.model.webLive(),
            categories: CATEGORIES,
            integrations: this.integrationCards(),
            multiplexer: this.multiplexerData(),
            openAtLogin: openAtLogin(),
            desktopSupported: this.desktop.supported,
        };
    }

    // Saves values into one section of config.json. Only keys that exist in
    // the defaults are accepted, with the same type as the default.
    saveConfig(section, values) {
        const defaults = DEFAULT_CONFIG[section];
        if (!defaults || typeof defaults !== 'object' || !values || typeof values !== 'object')
            return;
        let raw = {};
        if (fs.existsSync(this.configPath())) {
            try {
                raw = JSON.parse(fs.readFileSync(this.configPath(), 'utf8'));
            } catch (e) {
                // Saving one section over a file that cannot be read would lose the rest.
                console.error(`noti: config.json is not valid, not saving: ${e.message}`);
                this.notify('Settings not saved', 'config.json is not valid JSON. Fix or remove it, then try again.');
                return;
            }
            if (raw === null || typeof raw !== 'object' || Array.isArray(raw))
                return;
        }
        const next = {...(raw[section] ?? {})};
        for (const [key, value] of Object.entries(values)) {
            if (!(key in defaults))
                continue;
            const want = defaults[key];
            // A default of null stands for a number that is not set yet, such as Weather's coordinates.
            if (Array.isArray(want) ? (Array.isArray(value) && value.every(v => typeof v === 'string')) : (typeof value === typeof want || (want === null && Number.isFinite(value))))
                next[key] = typeof value === 'string' ? value.trim() : value;
        }
        raw[section] = next;
        writePrivate(this.configPath(), `${JSON.stringify(raw, null, 2)}\n`);
        this.model.reloadConfig();
    }

    // Writes the looks and integration settings to an encrypted file, with
    // every credential too when asked, including the saved sign ins.
    async exportSettings(file, password, credentials) {
        const files = credentials ? Object.fromEntries(CREDENTIAL_FILE_NAMES.map(name => [name, this.model.readData(name)])) : null;
        const bundle = makeBundle(this.settings.values, this.model.config, app.getVersion(), files);
        fs.writeFileSync(file, await encryptText(`${JSON.stringify(bundle)}\n`, password), {mode: 0o600});
    }

    // Reads an export, asking for the password when it is encrypted. Throws a
    // message fit to show when the file or the password is wrong.
    async readExportFile(file, password) {
        const bytes = fs.readFileSync(file);
        if (!isEncryptedExport(bytes))
            return readBundle(bytes.toString('utf8'));
        if (!password)
            throw new Error('Type the password for this file first.');
        return readExport(await decryptText(bytes, password));
    }

    // Applies what readExportFile returned.
    applyImport({settings, config, files, skipped}) {
        for (const [name, value] of Object.entries(restoredSettings(settings, this.settings.values)))
            this.settings.set(name, value);
        for (const [section, values] of Object.entries(config))
            this.saveConfig(section, values);
        for (const [name, value] of Object.entries(files))
            this.model.writeData(name, value);
        return skipped;
    }

    async settingsAction(name, arg) {
        switch (name) {
        case 'widget-corner': {
            const choice = Number.isInteger(arg) ? PLACEMENT_CORNERS[arg] : undefined;
            if (choice) {
                this.settings.set('x', null);
                this.settings.set('y', null);
                this.settings.set('corner', choice.corner);
                this.settings.set('placement', choice.placement);
            }
            return this.settingsData();
        }
        case 'export-settings': {
            const problem = passwordProblem(arg?.password, arg?.again);
            if (problem)
                return {message: problem};
            const {canceled, filePath} = await dialog.showSaveDialog(this.settingsWindow, {
                title: 'Export Noti settings', defaultPath: `noti-settings.${EXPORT_EXTENSION}`, filters: [{name: 'Noti export', extensions: [EXPORT_EXTENSION]}],
            });
            if (canceled || !filePath)
                return {message: ''};
            try {
                await this.exportSettings(filePath, arg.password, arg.credentials === true);
                return {message: `Exported to an encrypted file${arg.credentials === true ? ', with passwords and tokens' : ''}. Keep the password: it cannot be recovered.`, ok: true};
            } catch (e) {
                return {message: `Could not export: ${e.message}`};
            }
        }
        case 'import-settings': {
            const {canceled, filePaths} = await dialog.showOpenDialog(this.settingsWindow, {
                title: 'Import Noti settings', properties: ['openFile'], filters: [{name: 'Noti export', extensions: [EXPORT_EXTENSION, 'json']}],
            });
            if (canceled || !filePaths[0])
                return {message: ''};
            try {
                this.pendingImport = await this.readExportFile(filePaths[0], arg?.password);
                return {message: '', preview: describeImport(this.pendingImport)};
            } catch (e) {
                this.pendingImport = null;
                return {message: e.message};
            }
        }
        case 'import-apply': {
            const pending = this.pendingImport;
            this.pendingImport = null;
            if (!pending)
                return {message: 'Choose a file to import first.'};
            try {
                const skipped = this.applyImport(pending);
                return {message: `Imported${skipped ? `, ${skipped} unknown or invalid values skipped` : ''}.${pending.hasCredentials ? '' : ' Your passwords and tokens are unchanged.'}`, ok: true, data: this.settingsData()};
            } catch (e) {
                return {message: e.message};
            }
        }
        case 'import-cancel':
            this.pendingImport = null;
            return {message: ''};
        case 'tour':
            this.openWelcome('tour');
            return null;
        case 'setup': {
            const key = arg?.key;
            try {
                if (key === 'all')
                    await this.autoSetup({announce: true});
                else
                    await this.setupStep(key, arg?.on !== false);
            } catch (e) {
                return {error: e.message, data: this.settingsData()};
            }
            return this.settingsData();
        }
        case 'connect':
            if (HOOK_APP_KEYS.includes(arg))
                this.connectHooks(arg);
            return this.settingsData();
        case 'disconnect':
            if (HOOK_APP_KEYS.includes(arg)) {
                try {
                    setHooks(arg, false);
                } catch (e) {
                    this.notify(`Could not disconnect ${arg}`, e.message);
                }
                this.model.checkHooks();
                this.model.changed();
            }
            return this.settingsData();
        case 'remove-all':
            return this.removeAll();
        case 'test':
            return {error: await this.model.test(arg), data: this.settingsData()};
        case 'mstodo-sign-in':
            return this.model.mstodoSignIn();
        case 'ticktick-sign-in':
            this.model.ticktickSignIn();
            return null;
        case 'chrome':
            this.setUpChrome();
            return null;
        case 'firefox':
            this.setUpFirefox();
            return null;
        case 'open-url':
            if (typeof arg === 'string' && /^https:\/\/[\w.-]+(\/|$)/.test(arg))
                shell.openExternal(arg);
            return null;
        case 'weather-search': {
            // Only the words typed are sent, to Open-Meteo's place search.
            const query = typeof arg === 'string' ? arg.trim().slice(0, 80) : '';
            if (query.length < 2)
                return {matches: []};
            try {
                return {matches: parseGeocode(JSON.parse(await fetchText(geocodeUrl(query))))};
            } catch (e) {
                return {matches: [], error: `Could not search: ${e.message}`};
            }
        }
        case 'weather-test':
            return {error: await this.model.test('weather'), reading: this.model.weatherReading(), data: this.settingsData()};
        case 'open-app':
            if (CHAT_APPS.includes(arg))
                this.model.openApp(arg);
            return null;
        case 'notification-settings':
            // Where macOS lets FaceTime and WhatsApp show call banners.
            if (isMac)
                shell.openExternal('x-apple.systempreferences:com.apple.Notifications-Settings.extension');
            return null;
        case 'login':
            this.setOpenAtLogin(Boolean(arg));
            return null;
        case 'shortcuts':
            this.openShortcuts();
            return null;
        case 'move-row': {
            // arg: {key, delta: -1 or 1, shown: the rows the search shows}.
            const keys = Object.keys(SOURCES);
            if (!keys.includes(arg?.key) || ![-1, 1].includes(arg.delta))
                return null;
            const shown = Array.isArray(arg.shown) ? arg.shown.filter(k => keys.includes(k)) : null;
            this.settings.set('rowOrder', moveRow(keys, this.settings.get('rowOrder'), arg.key, arg.delta, shown));
            return this.settingsData();
        }
        case 'add-calendar-source': {
            // arg: 'file' or 'folder'. The choice joins the Calendar list, which
            // takes links, .ics files and folders of them.
            const folder = arg === 'folder';
            const {canceled, filePaths} = await dialog.showOpenDialog(this.settingsWindow, {
                title: folder ? 'Choose a folder of calendar files' : 'Choose calendar files',
                properties: folder ? ['openDirectory'] : ['openFile', 'multiSelections'],
                filters: folder ? [] : [{name: 'Calendar', extensions: ['ics']}],
            });
            if (!canceled && filePaths.length > 0) {
                const have = this.model.config.calendar.ics ?? [];
                this.saveConfig('calendar', {ics: [...have, ...filePaths.filter(p => !have.includes(p))]});
                this.model.pollCalendars();
            }
            return this.settingsData();
        }
        case 'clear-jobs': {
            const before = this.model.jobs.size;
            this.model.clearFinishedJobs();
            return before - this.model.jobs.size;
        }
        case 'preview-theme':
            this.setThemePreview(typeof arg === 'string' ? arg : null);
            return null;
        case 'click-through':
            // The same path as the tray menu and the shortcut.
            if (Boolean(arg) !== this.settings.get('ghost'))
                this.toggle('ghost');
            return null;
        case 'config-file':
            shell.showItemInFolder(this.configPath());
            return null;
        default:
            return null;
        }
    }

    connectHooks(key) {
        const name = HOOK_APPS[key].name;
        try {
            setHooks(key, true);
            this.model.checkHooks();
            this.notify(`${name} connected`, key === 'codex'
                ? 'Codex asks you to approve the new hooks the next time it starts. The ChatGPT app reports through the same hooks.'
                : `New ${name} sessions report to Noti.`);
        } catch (e) {
            this.notify(`Could not connect ${name}`, e.message);
        }
        this.model.changed();
        this.updateMenuSoon();
    }

    // Setup Noti can do for the user, shown on the Setup page and when Noti
    // first starts: [{key, name, hint, state, reason, ask}] where state is
    // done, todo or unavailable (with a reason). A step with ask changes
    // something the user should decide, so it waits for their click.
    setupItems() {
        const plan = currentShell();
        const hooks = key => ({installed: this.model.hookApps[key], connected: this.model.hooks[key]});
        const item = (key, name, hint, state, reason = '', ask = false) => ({key, name, hint, state, reason, ask});
        const claude = hooks('claude');
        const codex = hooks('codex');
        // Agents other than Claude Code and Codex are listed only when they are installed.
        const others = HOOK_APP_KEYS.filter(app => app !== 'claude' && app !== 'codex' && hooks(app).installed).map(app =>
            item(app, HOOK_APPS[app].name, 'Sessions report to Noti, so you see which need you.', hooks(app).connected ? 'done' : 'todo'));
        return [
            item('claude', 'Claude Code', 'Sessions report to Noti, so you see which need you.',
                !claude.installed ? 'unavailable' : (claude.connected ? 'done' : 'todo'), 'Claude Code is not installed.'),
            item('codex', 'Codex', 'Sessions report to Noti, also those of the ChatGPT app. Codex asks you to approve the hook once.',
                !codex.installed ? 'unavailable' : (codex.connected ? 'done' : 'todo'), 'Codex is not installed.'),
            ...others,
            item('command', 'The noti command', isMac ? 'Lets terminals and scripts report to Noti. macOS asks for your password to add it to /usr/local/bin.' : 'Lets terminals and scripts report to Noti.',
                this.cliInstalled() || (isMac && shellInstalled(plan)) ? 'done' : 'todo', '', isMac),
            item('github', 'GitHub sign in', 'Uses the sign in of the GitHub CLI, so you do not make a token.',
                this.model.config.github.token ? 'done' : (which('gh') ? 'todo' : 'unavailable'),
                'Install the GitHub CLI and run gh auth login, or add a token on the GitHub page.'),
            item('chrome', 'Chrome extension', 'Teams, Outlook, mail and chat tabs. Opens the Chrome Web Store.', this.model.webLive() ? 'done' : 'todo'),
            item('firefox', 'Firefox add-on', 'The same tabs in Firefox. Opens Firefox Add-ons.', this.model.webLive() ? 'done' : 'todo'),
            item('login', 'Start at login', 'Noti starts with your computer.', openAtLogin() ? 'done' : 'todo'),
            ...(isMac ? [item('accessibility', 'Teams and Outlook counts', 'Noti reads their badges from the Dock, which macOS allows only once you turn Noti on under Accessibility.',
                this.accessibilityTrusted() ? 'done' : 'todo', '', true)] : []),
            ...(process.env.APPIMAGE ? [item('menu', 'App menu', 'Adds Noti to your app menu, so you can start it like any other app.',
                fs.existsSync(menuEntryFile()) ? 'done' : 'todo')] : []),
        ];
    }

    // One step, on or off. Returns a short description of what happened.
    async setupStep(key, on) {
        switch (key) {
        case 'claude':
        case 'codex':
        case 'gemini':
        case 'copilot':
        case 'cursor':
        case 'opencode':
        case 'grok':
            if (on)
                this.connectHooks(key);
            else {
                setHooks(key, false);
                this.model.checkHooks();
                this.model.changed();
            }
            return `${key} ${on ? 'connected' : 'disconnected'}`;
        case 'command':
            if (on)
                await this.installCli();
            return 'installed the noti command';
        case 'github': {
            const token = on ? await ghToken() : '';
            if (!token)
                return '';
            this.saveConfig('github', {token});
            return 'took the GitHub token from the GitHub CLI';
        }
        case 'chrome':
            this.setUpChrome();
            return '';
        case 'firefox':
            this.setUpFirefox();
            return '';
        case 'login':
            this.setOpenAtLogin(on);
            return '';
        case 'accessibility':
            // Shows macOS's own prompt, which opens the Accessibility settings.
            if (on && !systemPreferences.isTrustedAccessibilityClient(true))
                shell.openExternal('x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
            return '';
        case 'menu':
            setMenuEntry(on);
            return on ? 'added Noti to the app menu' : '';
        default:
            return '';
        }
    }

    // Does every step that needs no decision from the user: connects
    // Claude Code and Codex when installed, and uses
    // the GitHub CLI's sign in. Runs once on a new install, and when asked.
    // Steps that need a password or a browser are left to the Setup page.
    async startSetup() {
        this.updateHooks();
        if (!this.settings.get('autoSetup')) {
            this.settings.set('autoSetup', app.getVersion());
            // An update from a version that did not record this has nothing to
            // set up and no tour to show: only a new install does.
            if (!this.settings.isNew)
                return;
            // The tour ends with what was done, so no notification.
            await this.autoSetup({announce: true});
            this.openWelcome('tour');
        }
    }

    // Hooks from before they sent the herdr pane are written again, so a
    // session open in herdr is not shown twice.
    updateHooks() {
        const {updated, failed} = updateOutdatedHooks();
        for (const failure of failed)
            console.error(`noti: updating the ${failure.app} hook: ${failure.error.message}`);
        if (updated.includes('codex'))
            this.notify('Noti updated its Codex hook', 'Codex asks you to approve it the next time it starts.');
        this.model.checkHooks();
    }

    async autoSetup({announce = false} = {}) {
        const done = [];
        // Hooks and the GitHub CLI's sign in. On Windows the noti command goes
        // on the user's path, and on Linux it is linked into ~/.local/bin, so
        // scripts and hooks outside a shell find it. On a Mac it needs a password.
        const quiet = isWindows ? [...HOOK_APP_KEYS, 'command', 'github'] : [...HOOK_APP_KEYS, 'github', ...(isLinux ? ['command'] : []), 'menu'];
        for (const key of quiet) {
            const item = this.setupItems().find(i => i.key === key);
            if (item?.state !== 'todo' || item.ask)
                continue;
            try {
                const text = await this.setupStep(key, true);
                if (HOOK_APP_KEYS.includes(key))
                    done.push(`connected ${item.name}`);
                else if (text)
                    done.push(text);
            } catch (e) {
                console.error(`noti: setup ${key}: ${e.message}`);
            }
        }
        if (done.length > 0 && !announce)
            this.notify('Noti set itself up', `${done.join(', ')}. Undo any of it in Settings, Setup.`);
        return done;
    }

    // Noti for Chrome comes from the Chrome Web Store, which keeps it up to date.
    setUpChrome() {
        shell.openExternal(CHROME_STORE_URL);
    }

    // Noti for Firefox comes from Firefox Add-ons, which keeps it up to date.
    setUpFirefox() {
        shell.openExternal(FIREFOX_STORE_URL);
    }

    // The noti command. Noti runs cli.js with its own Node, so nothing else
    // needs installing.

    cliScript() {
        // An AppImage's files only exist while it runs, so a copy lives in the data folder.
        if (process.env.APPIMAGE)
            return path.join(this.dir, 'cli', 'cli.js');
        const unpacked = path.join(process.resourcesPath, 'app.asar.unpacked', 'cli.js');
        return app.isPackaged ? unpacked : path.join(here, 'cli.js');
    }

    cliLauncher() {
        return path.join(this.dir, 'bin', isWindows ? 'noti.cmd' : 'noti');
    }

    writeCliLauncher() {
        const launcher = this.cliLauncher();
        fs.mkdirSync(path.dirname(launcher), {recursive: true});
        // A removed Noti leaves the launcher behind, which then says nothing instead of failing in every terminal.
        const binary = process.env.APPIMAGE || process.execPath;
        const gone = `[ -x "${binary}" ] || exit 0\n`;
        if (process.env.APPIMAGE) {
            const source = app.isPackaged ? path.join(process.resourcesPath, 'app.asar.unpacked') : here;
            copyAppImageCli(source, path.dirname(this.cliScript()));
            fs.writeFileSync(launcher, `#!/bin/sh\n${gone}ELECTRON_RUN_AS_NODE=1 exec ${startCommand({sandbox: false})} "${this.cliScript()}" "$@"\n`, {mode: 0o755});
        } else if (isWindows) {
            // A percent sign in a path would be read as a variable by cmd.
            const exe = process.execPath.replace(/%/g, '%%');
            const script = this.cliScript().replace(/%/g, '%%');
            fs.writeFileSync(launcher, `@echo off\r\n@chcp 65001 >nul\r\nsetlocal\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${exe}" "${script}" %*\r\n`);
        } else {
            fs.writeFileSync(launcher, `#!/bin/sh\n${gone}ELECTRON_RUN_AS_NODE=1 exec "${process.execPath}" "${this.cliScript()}" "$@"\n`, {mode: 0o755});
        }
    }

    // Keeps the launcher pointing at this copy of Noti, which moves on update.
    refreshCliLauncher() {
        if (fs.existsSync(this.cliLauncher()))
            this.writeCliLauncher();
    }

    // Linux links the command into the user's own bin folder, which needs no
    // password. macOS uses /usr/local/bin, which needs one.
    cliLink() {
        return isLinux ? path.join(os.homedir(), '.local', 'bin', 'noti') : '/usr/local/bin/noti';
    }

    cliInstalled() {
        if (!fs.existsSync(this.cliLauncher()))
            return false;
        if (isWindows)
            return (this.userPath ?? '').toLowerCase().split(';').includes(path.dirname(this.cliLauncher()).toLowerCase());
        try {
            return fs.realpathSync(this.cliLink()) === fs.realpathSync(this.cliLauncher());
        } catch (_e) {
            return false;
        }
    }

    async installCli({quiet = false} = {}) {
        this.writeCliLauncher();
        const bin = path.dirname(this.cliLauncher());
        try {
            if (isWindows) {
                // Adds the folder to the user's Path; new terminals pick it up.
                const quoted = bin.replace(/'/g, "''");
                await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                    `$b='${quoted}'; $p=[Environment]::GetEnvironmentVariable('Path','User'); ` +
                    "if (-not (($p -split ';') -contains $b)) { [Environment]::SetEnvironmentVariable('Path', (($p, $b) | Where-Object { $_ }) -join ';', 'User') }; " +
                    "[Environment]::GetEnvironmentVariable('Path','User')"]).then(out => {
                    this.userPath = out.trim();
                });
            } else if (isLinux) {
                fs.mkdirSync(path.dirname(this.cliLink()), {recursive: true});
                // Only a link is replaced; a file here belongs to something else, such as the GNOME extension.
                const existing = fs.lstatSync(this.cliLink(), {throwIfNoEntry: false});
                if (existing && !existing.isSymbolicLink())
                    throw new Error(`${this.cliLink()} already exists and is not a link`);
                fs.rmSync(this.cliLink(), {force: true});
                fs.symlinkSync(this.cliLauncher(), this.cliLink());
            } else {
                // /usr/local/bin is on every shell's PATH but belongs to root.
                const script = `mkdir -p /usr/local/bin && ln -sf '${this.cliLauncher().replace(/'/g, "'\\''")}' /usr/local/bin/noti`;
                await run('/usr/bin/osascript', ['-e', `do shell script "${script.replace(/["\\]/g, '\\$&')}" with prompt "Noti wants to add the noti command to /usr/local/bin." with administrator privileges`], {timeout: 120});
            }
            this.settings.set('cliWanted', true);
            if (!quiet)
                this.notify('noti command installed', isWindows ? 'Open a new terminal and run: noti --help' : 'Run noti --help in a terminal.');
        } catch (e) {
            this.notify('Could not install the noti command', e.message);
        }
        this.updateMenuSoon();
    }

    // The counterpart of installCli: takes away the link or Path entry that
    // makes the noti command work. The launcher itself is in the data folder.
    async removeCli() {
        if (isWindows) {
            const quoted = path.dirname(this.cliLauncher()).replace(/'/g, "''");
            await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                `$b='${quoted}'; $p=[Environment]::GetEnvironmentVariable('Path','User'); ` +
                "if ($p) { [Environment]::SetEnvironmentVariable('Path', ((($p -split ';') | Where-Object { $_ -and $_ -ne $b }) -join ';'), 'User') }"]);
            return;
        }
        // Only a link to Noti's own launcher is removed.
        const link = this.cliLink();
        const existing = fs.lstatSync(link, {throwIfNoEntry: false});
        if (!existing?.isSymbolicLink() || path.resolve(path.dirname(link), fs.readlinkSync(link)) !== this.cliLauncher())
            return;
        if (isLinux) {
            fs.rmSync(link, {force: true});
            return;
        }
        // /usr/local/bin belongs to root on macOS.
        const script = `rm -f '${link}'`;
        await run('/usr/bin/osascript', ['-e', `do shell script "${script}" with prompt "Noti wants to remove the noti command from /usr/local/bin." with administrator privileges`], {timeout: 120});
    }

    // "Remove Noti from this computer": takes away what Noti added outside its
    // own folder, deletes its data folder and quits. The program itself is
    // left for the user to remove, which the page explains.
    async removeAll() {
        const {problems} = removeIntegrations();
        if (problems.length)
            return {error: problems.join(' '), data: this.settingsData()};
        try {
            await this.removeCli();
        } catch (e) {
            // Cancelling the password prompt must not keep the rest from going.
            this.notify('The noti command was not removed', e.message);
        }
        this.setOpenAtLogin(false);
        if (process.env.APPIMAGE)
            setMenuEntry(false);
        const folder = app.getPath('userData');
        // Only a folder named for Noti is deleted; a development run uses another name.
        const own = /noti/i.test(path.basename(folder)) && folder !== os.homedir();
        // Leave a moment for the reply to reach the page, then go.
        setTimeout(() => {
            this.stop();
            if (own) {
                fs.rmSync(folder, {recursive: true, force: true});
                // Chromium writes into the folder as the app exits, so remove it again afterwards.
                if (isWindows)
                    spawn('cmd.exe', ['/d', '/s', '/c', `"ping -n 4 127.0.0.1 >nul & rmdir /s /q "${folder}""`], {detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true}).unref();
                else
                    spawn('/bin/sh', ['-c', `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done; rm -rf "$0"`, folder], {detached: true, stdio: 'ignore'}).unref();
            }
            app.exit(0);
        }, 800);
        return {ok: true, removed: own};
    }

    async readUserPath() {
        if (!isWindows)
            return;
        try {
            this.userPath = (await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                "[Environment]::GetEnvironmentVariable('Path','User')"])).trim();
        } catch (_e) {
            this.userPath = '';
        }
        this.updateMenuSoon();
    }

    // Updates come from the GitHub release through the GitHub CLI.
    async installUpdate() {
        const {latest, release} = this.model.update;
        if (!latest || !release)
            return;
        this.model.setUpdate('installing');
        const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'noti-update-'));
        try {
            if (isLinux && !process.env.APPIMAGE) {
                // A package from the system's package manager is replaced by installing the new one.
                fs.rmSync(folder, {recursive: true, force: true});
                shell.openExternal('https://github.com/ciaranm949/noti/releases/latest');
                this.model.setUpdate('available');
                return;
            }
            if (isMac)
                this.checkMacUpdatable();
            const asset = isWindows ? `Noti-${latest}-win-x64.exe` : isLinux ? `Noti-${latest}-linux-${process.arch === 'x64' ? 'x86_64' : process.arch}.AppImage` : `Noti-${latest}-mac-${process.arch}.zip`;
            const file = await this.model.downloadAsset(release, asset, folder);
            if (isWindows) {
                // The installer replaces this copy and starts the new one,
                // then its folder is removed.
                // /s keeps cmd from mangling the quotes, and start /wait holds the rmdir until the installer ends.
                spawn('cmd.exe', ['/d', '/s', '/c', `"start /wait "" "${file}" & rmdir /s /q "${folder}""`], {detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true}).unref();
            } else if (isLinux) {
                // Replace the AppImage in place, then start the new one.
                const target = process.env.APPIMAGE;
                const staged = `${target}.new`;
                fs.copyFileSync(file, staged);
                fs.chmodSync(staged, 0o755);
                fs.renameSync(staged, target);
                fs.rmSync(folder, {recursive: true, force: true});
                // Wait for this process to exit first, or the new one finds the single instance lock held.
                const script = `while kill -0 ${process.pid} 2>/dev/null; do sleep 0.2; done; exec "$0" ${appImageSandboxBlocked() ? '--no-sandbox' : ''}`;
                spawn('/bin/sh', ['-c', script, target], {detached: true, stdio: 'ignore'}).unref();
            } else {
                const bundle = path.resolve(process.execPath, '..', '..', '..');
                await run('/usr/bin/ditto', ['-x', '-k', file, folder], {timeout: 300});
                const fresh = path.join(folder, 'Noti.app');
                if (!fs.existsSync(path.join(fresh, 'Contents', 'MacOS')))
                    throw new Error('the update does not contain Noti.app');
                spawn('/bin/sh', ['-c', macUpdateScript, 'noti-update', String(process.pid), bundle, fresh, folder], {detached: true, stdio: 'ignore'}).unref();
            }
            app.quit();
        } catch (e) {
            console.error(`noti: update failed: ${e.message}`);
            fs.rmSync(folder, {recursive: true, force: true});
            if (e.code === 'no-token') {
                this.model.setUpdate('no-token');
                return;
            }
            this.model.setUpdate('install-failed', {message: e.message});
            this.notify('Noti could not update', e.message);
        }
    }

    // Throws a message fit to show when the app on macOS cannot replace itself.
    checkMacUpdatable() {
        const bundle = path.resolve(process.execPath, '..', '..', '..');
        if (bundle.includes('/AppTranslocation/') || bundle.startsWith('/Volumes/'))
            throw new Error('Noti is running from a disk image or a quarantined location. Move Noti to the Applications folder, open it from there and update again.');
        try {
            fs.accessSync(path.dirname(bundle), fs.constants.W_OK);
        } catch (_e) {
            throw new Error(`Noti cannot replace itself, because it has no permission to change ${path.dirname(bundle)}. Move Noti to the Applications folder, or download the update by hand.`);
        }
    }
}

function loginOptions() {
    return isWindows ? {name: 'Noti', path: process.execPath} : {};
}

// An AppImage is not installed, so Noti adds its own app menu entry, with
// the icon kept beside its data.
function menuEntryFile() {
    return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications', 'noti.desktop');
}

function appIcon() {
    if (!process.env.APPIMAGE)
        return 'noti';
    const icon = path.join(app.getPath('userData'), 'noti.png');
    if (!fs.existsSync(icon))
        fs.copyFileSync(path.join(here, 'assets', 'icon.png'), icon);
    return icon;
}

function setMenuEntry(on) {
    if (!on) {
        fs.rmSync(menuEntryFile(), {force: true});
        return;
    }
    fs.mkdirSync(path.dirname(menuEntryFile()), {recursive: true});
    fs.writeFileSync(menuEntryFile(), `[Desktop Entry]\nType=Application\nName=Noti\nComment=A floating widget for what needs you\nExec=${startCommand()}\nIcon=${appIcon()}\nTerminal=false\nCategories=Utility;\n`);
}

// Linux has no login item API: an autostart entry does the same.
function autostartFile() {
    return path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'noti.desktop');
}

// The command that starts this copy of Noti. An AppImage runs from a
// temporary mount, so its own file is the one to start.
function startCommand({sandbox = true} = {}) {
    if (!process.env.APPIMAGE)
        return `"${process.execPath}"`;
    // The flag is for running the app; the noti command runs Electron as Node,
    // which rejects it.
    return `"${process.env.APPIMAGE}"${appImageSandboxBlocked() && sandbox ? ' --no-sandbox' : ''}`;
}

// Ubuntu 24.04 and later stop an AppImage's sandbox from starting.
function appImageSandboxBlocked() {
    try {
        return fs.readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1';
    } catch (_e) {
        // Not an AppArmor system.
        return false;
    }
}

function openAtLogin() {
    if (isLinux)
        return fs.existsSync(autostartFile());
    // On Windows openAtLogin looks only for an entry named after the app ID,
    // and Noti's is named Noti.
    const settings = app.getLoginItemSettings(loginOptions());
    return isWindows ? settings.executableWillLaunchAtLogin : settings.openAtLogin;
}

function setOpenAtLogin(on) {
    if (!isLinux) {
        app.setLoginItemSettings({...loginOptions(), openAtLogin: on});
        return;
    }
    if (!on) {
        fs.rmSync(autostartFile(), {force: true});
        return;
    }
    fs.mkdirSync(path.dirname(autostartFile()), {recursive: true});
    fs.writeFileSync(autostartFile(), `[Desktop Entry]\nType=Application\nName=Noti\nComment=A floating widget for what needs you\nExec=${startCommand()}\nIcon=${appIcon()}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n`);
}

let noti = null;
// Starting Noti again, from the app menu or a launcher, opens Settings. That is the way in
// on desktops with no tray menu.
app.on('second-instance', () => {
    if (noti?.isTray())
        noti.showForShortcut();
    else
        noti?.settings.set('hidden', false);
    noti?.openSettings();
});
app.on('window-all-closed', () => {
    // The widget window is never closed by the user; keep running.
});
app.on('before-quit', () => noti?.stop());
app.whenReady().then(async () => {
    if (!primary)
        return;
    if (isMac)
        app.dock?.hide();
    noti = new NotiApp();
    const fromSettings = event => noti.settingsWindow && !noti.settingsWindow.isDestroyed() && event.sender === noti.settingsWindow.webContents;
    ipcMain.handle('settings:get', event => (fromSettings(event) ? noti.settingsData() : null));
    ipcMain.handle('settings:set', (event, {key, value}) => {
        if (!fromSettings(event))
            return null;
        const want = DEFAULT_SETTINGS[key];
        if (key === 'multiplexer' && value !== 'auto' && value !== 'none' && !MULTIPLEXER_CHOICES.includes(value))
            return noti.settingsData();
        const sameType = Array.isArray(want) ? Array.isArray(value) && value.every(v => typeof v === 'string') : typeof value === typeof want;
        // display and opacity default to null, which also means "the default".
        if (Object.hasOwn(DEFAULT_SETTINGS, key) && key !== 'shortcuts' && (sameType || (want === null && (value === null || typeof value === 'number'))))
            noti.settings.set(key, value);
        return noti.settingsData();
    });
    ipcMain.handle('config:set', (event, {section, values}) => {
        if (!fromSettings(event))
            return null;
        noti.saveConfig(section, values);
        return noti.settingsData();
    });
    ipcMain.handle('settings:action', (event, {name, arg}) => (fromSettings(event) ? noti.settingsAction(name, arg) : null));
    const fromWelcome = event => noti.welcomeWindow && !noti.welcomeWindow.isDestroyed() && event.sender === noti.welcomeWindow.webContents;
    ipcMain.handle('welcome:get', event => (fromWelcome(event) ? noti.welcomeData() : null));
    ipcMain.handle('welcome:state', event => (fromWelcome(event) ? noti.welcomeState() : null));
    ipcMain.handle('welcome:action', (event, {name, arg}) => (fromWelcome(event) ? noti.welcomeAction(name, arg) : null));
    const fromShortcuts = event => noti.shortcutWindow && !noti.shortcutWindow.isDestroyed() && event.sender === noti.shortcutWindow.webContents;
    ipcMain.handle('shortcuts', event => (fromShortcuts(event) ? {
        groups: noti.shortcutGroups(), values: noti.settings.get('shortcuts'), mac: isMac, colors: windowColors(noti.settings.get('theme')),
    } : null));
    ipcMain.handle('set-shortcut', (event, {name, accelerator}) => {
        const known = noti.shortcutGroups().some(([, list]) => list.some(([n]) => n === name));
        if (!fromShortcuts(event) || !known || typeof accelerator !== 'string' || accelerator.length > 60)
            return noti.settings.get('shortcuts');
        // One key does one thing: another shortcut with the same keys loses them.
        noti.settings.set('shortcuts', assignShortcut(noti.settings.get('shortcuts'), name, accelerator));
        return noti.settings.get('shortcuts');
    });
    await noti.start();
    noti.readUserPath();
    if (selfTestDir) {
        const {selfTest} = await import('./lib/selftest.js');
        const failed = await selfTest(noti, selfTestDir);
        app.exit(failed ? 1 : 0);
    }
    if (captureDir) {
        const {capture} = await import('./lib/capture.js');
        await capture(noti, captureDir);
        app.exit(0);
    }
});
