// Copies what the app shares with the GNOME extension into shared/: the
// core modules, the row icons and the Chrome extension.
import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const desktop = path.dirname(here);
const root = path.dirname(desktop);
const shared = path.join(desktop, 'shared');

fs.rmSync(shared, {recursive: true, force: true});
fs.mkdirSync(path.join(shared, 'core'), {recursive: true});
// Everything in core/ except its tests, including the providers folder.
fs.cpSync(path.join(root, 'core'), path.join(shared, 'core'), {recursive: true, filter: source => !source.includes(`${path.sep}test`)});
fs.cpSync(path.join(root, 'gnome-extension', 'icons'), path.join(shared, 'icons'), {recursive: true});

// On macOS, the helper that reports where the text cursor is, for both
// kinds of Mac. Without the Xcode command line tools the app works the same,
// without the setting that uses it.
if (process.platform === 'darwin') {
    const source = path.join(desktop, 'native', 'caret.swift');
    const bin = path.join(shared, 'bin');
    fs.mkdirSync(bin, {recursive: true});
    // Compiling takes most of a minute, so the result is kept for the same source.
    const hash = crypto.createHash('sha256').update(fs.readFileSync(source)).digest('hex').slice(0, 16);
    const cache = path.join(desktop, 'node_modules', '.cache', 'noti-caret');
    const cached = path.join(cache, `noti-caret-${hash}`);
    try {
        if (!fs.existsSync(cached)) {
            fs.mkdirSync(cache, {recursive: true});
            const parts = ['arm64', 'x86_64'].map(arch => {
                const out = path.join(cache, `part-${arch}`);
                execFileSync('swiftc', ['-O', '-target', `${arch}-apple-macos12`, source, '-o', out], {stdio: ['ignore', 'ignore', 'inherit']});
                return out;
            });
            execFileSync('lipo', ['-create', ...parts, '-output', cached]);
            parts.forEach(part => fs.rmSync(part));
        }
        fs.copyFileSync(cached, path.join(bin, 'noti-caret'));
        fs.chmodSync(path.join(bin, 'noti-caret'), 0o755);
    } catch (e) {
        console.warn(`the text cursor helper was not built (${e.message.split('\n')[0]}), so "Out of the way of typing" is left out`);
        fs.rmSync(bin, {recursive: true, force: true});
    }
}

// The Chrome extension's version moves only when the extension changes, so it may be older
// than the app, never newer.
const pkg = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'chrome-extension', 'manifest.json'), 'utf8'));
const parts = v => v.split('.').map(Number);
const newer = parts(manifest.version).some((n, i) => n !== parts(pkg.version)[i] && n > parts(pkg.version)[i] && parts(manifest.version).slice(0, i).every((m, j) => m === parts(pkg.version)[j]));
if (newer)
    throw new Error(`the Chrome extension ${manifest.version} is newer than desktop/package.json ${pkg.version}`);
console.log(`shared files ready in ${path.relative(root, shared)}`);
