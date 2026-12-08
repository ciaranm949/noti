import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {readSysfsBattery, readSystem} from '../lib/localread.js';
import {currentShell, ghToken, profileBlocked, setShell, shellInstalled} from '../lib/setup.js';
import {BLOCK_END, BLOCK_START} from '../shared/core/shellsetup.js';
import {fakeBin, sandbox} from './support.js';

const posix = process.platform !== 'win32' ? {} : {skip: 'posix only'};

function battery(root, name, capacity, status) {
    const dir = path.join(root, name);
    fs.mkdirSync(dir, {recursive: true});
    if (capacity !== null)
        fs.writeFileSync(path.join(dir, 'capacity'), capacity);
    if (status !== null)
        fs.writeFileSync(path.join(dir, 'status'), status);
}

test('Linux battery: the first BAT folder that can be read is used, and AC adapters are ignored', () => {
    const box = sandbox();
    try {
        battery(box.root, 'AC', '100\n', 'Full\n');
        battery(box.root, 'BAT0', null, null);
        battery(box.root, 'BAT1', '57\n', 'Discharging\n');
        assert.deepEqual(readSysfsBattery(box.root), {percent: 57, charging: false});
        battery(box.root, 'BAT1', '80\n', 'Charging\n');
        assert.deepEqual(readSysfsBattery(box.root), {percent: 80, charging: true});
    } finally {
        box.restore();
    }
});

test('Linux battery: no battery, or garbage in the files, gives none', () => {
    const box = sandbox();
    try {
        assert.equal(readSysfsBattery(box.root), null);
        battery(box.root, 'BAT0', 'abc', 'Discharging');
        assert.equal(readSysfsBattery(box.root), null);
    } finally {
        box.restore();
    }
});

test('reading the system gives a battery or none, the home disk with sane numbers, and a list of VPNs', async () => {
    const info = await readSystem();
    assert.ok(info.battery === null || (info.battery.percent >= 0 && info.battery.percent <= 100 && typeof info.battery.charging === 'boolean'));
    assert.equal(info.disks.length, 1);
    assert.ok(info.disks[0].freePercent >= 0 && info.disks[0].freePercent <= 100);
    assert.ok(info.disks[0].freeGb >= 0);
    assert.ok(Array.isArray(info.vpn));
});

test('the shell hook goes in the right startup file for each shell and system', () => {
    const env = shell => ({SHELL: shell});
    assert.equal(currentShell('/h', env('/bin/zsh'), 'darwin').file, '/h/.zshrc');
    assert.equal(currentShell('/h', {SHELL: '/bin/zsh', ZDOTDIR: '/z'}, 'darwin').file, '/z/.zshrc');
    assert.equal(currentShell('/h', env('/bin/bash'), 'linux').file, '/h/.bashrc');
    assert.equal(currentShell('/h', env('/usr/bin/fish'), 'linux').file, '/h/.config/fish/conf.d/noti.fish');
    assert.equal(currentShell('/h', env('/bin/tcsh'), 'linux'), null);
    assert.equal(currentShell('/h', {}, 'linux'), null);
});

test('macOS bash uses the first login file that exists, so a new .bash_profile never hides .profile', posix, () => {
    const box = sandbox();
    try {
        fs.writeFileSync(path.join(box.home, '.profile'), '');
        assert.equal(currentShell(box.home, {SHELL: '/bin/bash'}, 'darwin').file, path.join(box.home, '.profile'));
        fs.writeFileSync(path.join(box.home, '.bash_profile'), '');
        assert.equal(currentShell(box.home, {SHELL: '/bin/bash'}, 'darwin').file, path.join(box.home, '.bash_profile'));
    } finally {
        box.restore();
    }
});

test('Windows always gets a PowerShell profile, in the PowerShell 7 folder when that exists', () => {
    const plan = currentShell('C:\\Users\\me', {SHELL: '/bin/bash'}, 'win32');
    assert.equal(plan.shell, 'powershell');
    assert.match(plan.file, /WindowsPowerShell\\Microsoft\.PowerShell_profile\.ps1$/);
});

test('adding the terminal hook twice adds it once; removing it restores the file; the first state is backed up once', () => {
    const box = sandbox();
    try {
        const plan = {shell: 'zsh', file: path.join(box.home, '.zshrc'), whole: false};
        fs.writeFileSync(plan.file, 'export A=1\n');
        assert.equal(shellInstalled(plan), false);
        setShell(true, plan, '/opt/noti/bin');
        setShell(true, plan, '/opt/noti/bin');
        const text = fs.readFileSync(plan.file, 'utf8');
        assert.equal(text.split(BLOCK_START).length - 1, 1);
        assert.ok(text.includes(BLOCK_END));
        assert.ok(text.startsWith('export A=1\n'));
        assert.equal(shellInstalled(plan), true);
        assert.equal(fs.readFileSync(`${plan.file}.noti-backup`, 'utf8'), 'export A=1\n');
        setShell(false, plan);
        assert.equal(fs.readFileSync(plan.file, 'utf8'), 'export A=1\n');
        assert.equal(shellInstalled(plan), false);
        // Removing again changes nothing and does not fail.
        setShell(false, plan);
    } finally {
        box.restore();
    }
});

test('the fish file is created with its folders, and removing the hook leaves no stray text', () => {
    const box = sandbox();
    try {
        const plan = currentShell(box.home, {SHELL: '/usr/bin/fish'}, 'linux');
        setShell(true, plan);
        assert.ok(shellInstalled(plan));
        setShell(false, plan);
        assert.equal(shellInstalled(plan), false);
        assert.equal((fs.readFileSync(plan.file, 'utf8')).trim(), '');
    } finally {
        box.restore();
    }
});

test('an unsupported shell cannot be set up, and says which are supported', () => {
    assert.throws(() => setShell(true, null), /zsh, bash and fish/);
    assert.equal(shellInstalled(null), false);
});

test('a startup file that cannot be read counts as not installed', () => {
    assert.equal(shellInstalled({shell: 'zsh', file: '/no/such/dir/.zshrc', whole: false}), false);
});

test('the PowerShell script policy is not checked off Windows', async () => {
    assert.equal(await profileBlocked({shell: 'powershell', file: 'x'}), false);
});

test('the GitHub token comes from gh when signed in, and is empty when gh is missing or signed out', posix, async () => {
    const box = sandbox();
    try {
        // Only the sandbox's bin folder is searched, never the real gh.
        const find = name => {
            const file = path.join(box.bin, name);
            return fs.existsSync(file) ? file : null;
        };
        assert.equal(await ghToken(find), '');
        fakeBin(box.bin, 'gh', 'echo "gho_abc123"');
        assert.equal(await ghToken(find), 'gho_abc123');
        fakeBin(box.bin, 'gh', 'echo "not logged in" >&2; exit 1');
        assert.equal(await ghToken(find), '');
    } finally {
        box.restore();
    }
});
