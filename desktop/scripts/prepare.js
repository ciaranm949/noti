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
for (const name of fs.readdirSync(path.join(root, 'core'))) {
    if (name.endsWith('.js') || name === 'package.json')
        fs.copyFileSync(path.join(root, 'core', name), path.join(shared, 'core', name));
}
fs.cpSync(path.join(root, 'gnome-extension', 'icons'), path.join(shared, 'icons'), {recursive: true});
fs.cpSync(path.join(root, 'chrome-extension'), path.join(shared, 'chrome-extension'), {recursive: true});

// The app and the Chrome extension report the same version.
const pkg = JSON.parse(fs.readFileSync(path.join(desktop, 'package.json'), 'utf8'));
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'chrome-extension', 'manifest.json'), 'utf8'));
if (pkg.version !== manifest.version)
    throw new Error(`desktop/package.json is ${pkg.version} but the Chrome extension is ${manifest.version}`);
console.log(`shared files ready in ${path.relative(root, shared)}`);
