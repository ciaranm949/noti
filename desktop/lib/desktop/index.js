import {DesktopReader} from './base.js';
import {MacReader} from './mac.js';
import {WindowsReader} from './windows.js';

export function desktopReader(platform = process.platform) {
    if (platform === 'win32')
        return new WindowsReader();
    if (platform === 'darwin')
        return new MacReader();
    return new DesktopReader();
}
