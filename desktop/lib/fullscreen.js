// The widget steps aside while a window fills the screen it is on, such as
// a fullscreen video, game or slideshow. On Windows and on Linux under X11 a
// small helper in native/ reports the screen the focused window fills, in
// the same line format as the caret helper, and CaretWatcher runs it. On
// macOS the widget simply does not join fullscreen Spaces (main.js).
import {spawnSync} from 'node:child_process';
import path from 'node:path';

// How to run the helper on this system, or null where there is none.
export function fullscreenCommand(native, platform = process.platform, env = process.env) {
    if (platform === 'win32') {
        const shell = path.join(env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
        return {file: shell, args: ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(native, 'fullscreen.ps1'), '-Parent', String(process.pid)]};
    }
    if (platform === 'linux') {
        if (env.XDG_SESSION_TYPE === 'wayland' || !env.DISPLAY || !x11ToolsReady())
            return null;
        return {file: 'sh', args: [path.join(native, 'fullscreen.sh'), String(process.pid)]};
    }
    return null;
}

// xprop and xwininfo, from x11-utils, which X11 desktops install.
let x11Checked = null;
function x11ToolsReady() {
    x11Checked ??= ['xprop', 'xwininfo'].every(tool => spawnSync('sh', ['-c', `command -v ${tool}`], {timeout: 5000}).status === 0);
    return x11Checked;
}

// True when the fullscreen area (in points) is on the widget's screen: its
// middle is inside the screen's bounds.
export function coversDisplay(area, bounds) {
    if (!area || !bounds)
        return false;
    const x = area.x + area.width / 2;
    const y = area.y + area.height / 2;
    return x >= bounds.x && x < bounds.x + bounds.width && y >= bounds.y && y < bounds.y + bounds.height;
}
