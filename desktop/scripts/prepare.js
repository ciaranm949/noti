// Copies what the app shares with the GNOME extension into shared/: the
// core modules, the row icons and the Chrome extension.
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

// The Chrome extension's version moves only when the extension changes, so it may be older
// than the app, never newer.
const pkg = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'chrome-extension', 'manifest.json'), 'utf8'));
const parts = v => v.split('.').map(Number);
const newer = parts(manifest.version).some((n, i) => n !== parts(pkg.version)[i] && n > parts(pkg.version)[i] && parts(manifest.version).slice(0, i).every((m, j) => m === parts(pkg.version)[j]));
if (newer)
    throw new Error(`the Chrome extension ${manifest.version} is newer than desktop/package.json ${pkg.version}`);
console.log(`shared files ready in ${path.relative(root, shared)}`);
