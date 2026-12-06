// Helpers for the tests that run fake programs: a temporary home and PATH, so
// nothing on the developer's own machine (a real herdr, hc or gh) is found.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// A temporary home with an empty bin folder that is the whole PATH (plus the
// system folders the fake scripts need). Call restore() when done.
export function sandbox() {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(process.platform === 'win32' ? os.tmpdir() : '/tmp', 'noti-t-')));
    const home = path.join(root, 'home');
    const bin = path.join(root, 'bin');
    const data = path.join(root, 'data');
    for (const dir of [home, bin, data])
        fs.mkdirSync(dir, {recursive: true});
    const saved = {HOME: process.env.HOME, PATH: process.env.PATH, USERPROFILE: process.env.USERPROFILE};
    process.env.HOME = home;
    // Windows takes the home folder from USERPROFILE.
    process.env.USERPROFILE = home;
    process.env.PATH = [bin, '/usr/bin', '/bin'].join(path.delimiter);
    return {
        root, home, bin, data,
        restore() {
            for (const [key, value] of Object.entries(saved)) {
                if (value === undefined)
                    delete process.env[key];
                else
                    process.env[key] = value;
            }
            fs.rmSync(root, {recursive: true, force: true});
        },
    };
}

// Writes an executable shell script.
export function fakeBin(dir, name, body) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), {recursive: true});
    fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, {mode: 0o755});
    return file;
}

// A script that prints a fixed text and exits with a status.
export function printing(text, code = 0) {
    return `cat <<'NOTI_EOF'\n${text}\nNOTI_EOF\nexit ${code}`;
}

export function waitFor(check, {timeout = 4000, step = 10} = {}) {
    const start = Date.now();
    return new Promise((resolve, reject) => {
        const look = () => {
            let value;
            try {
                value = check();
            } catch (e) {
                value = false;
            }
            if (value)
                resolve(value);
            else if (Date.now() - start > timeout)
                reject(new Error(`timed out waiting for ${check}`));
            else
                setTimeout(look, step);
        };
        look();
    });
}

export const tmpName = prefix => path.join(os.tmpdir(), `${prefix}-${process.pid}-${Date.now()}`);
