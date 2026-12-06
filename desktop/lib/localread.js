// Reads this computer for the System and Reminders rows.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    batteryFromSysfs, parsePmset, parseScutil, vpnFromInterfaces,
} from '../shared/core/localrows.js';
import {run} from './util.js';

// The first readable battery under a power_supply folder; one that cannot be
// read or parsed is skipped.
export function readSysfsBattery(base = '/sys/class/power_supply') {
    for (const name of fs.readdirSync(base)) {
        if (!name.startsWith('BAT'))
            continue;
        try {
            const found = batteryFromSysfs(fs.readFileSync(path.join(base, name, 'capacity'), 'utf8'), fs.readFileSync(path.join(base, name, 'status'), 'utf8'));
            if (found)
                return found;
        } catch (_e) {
            // This one cannot be read; try the next.
        }
    }
    return null;
}

async function battery() {
    try {
        if (process.platform === 'darwin')
            return parsePmset(await run('/usr/bin/pmset', ['-g', 'batt'], {timeout: 5}));
        if (process.platform === 'win32') {
            const out = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
                '$b = Get-CimInstance Win32_Battery | Select-Object -First 1; if ($b) { "$($b.EstimatedChargeRemaining) $($b.BatteryStatus)" }'], {timeout: 15});
            const m = /^(\d+) (\d+)/.exec(out.trim());
            // BatteryStatus 1 is discharging.
            return m ? {percent: Number(m[1]), charging: m[2] !== '1'} : null;
        }
        return readSysfsBattery();
    } catch (_e) {
        // No battery, or it cannot be read.
    }
    return null;
}

function disks() {
    const where = process.platform === 'win32' ? path.parse(os.homedir()).root : os.homedir();
    try {
        const s = fs.statfsSync(where);
        const size = s.blocks * s.bsize;
        if (size <= 0)
            return [];
        return [{name: process.platform === 'win32' ? where.replace(/\\$/, '') : '/', freePercent: s.bavail * s.bsize / size * 100, freeGb: s.bavail * s.bsize / 1e9}];
    } catch (_e) {
        return [];
    }
}

async function vpns() {
    if (process.platform === 'darwin') {
        try {
            return parseScutil(await run('/usr/sbin/scutil', ['--nc', 'list'], {timeout: 5}));
        } catch (_e) {
            return [];
        }
    }
    const up = Object.entries(os.networkInterfaces()).filter(([, addrs]) => (addrs ?? []).some(a => !a.internal)).map(([name]) => name);
    return vpnFromInterfaces(up);
}

export async function readSystem() {
    return {battery: await battery(), disks: disks(), vpn: await vpns()};
}

// The process list as lines of "PID PPID AGE COMMAND", for the build watcher.
export async function readProcesses() {
    if (process.platform === 'win32') {
        return run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
            '$now = Get-Date; Get-CimInstance Win32_Process | Where-Object { $_.CommandLine } | ForEach-Object { ' +
            '"$($_.ProcessId) $($_.ParentProcessId) $([int]($now - $_.CreationDate).TotalSeconds) $($_.CommandLine)" }'], {timeout: 20});
    }
    return run('ps', ['-axww', '-o', 'pid=,ppid=,etime=,command='], {timeout: 10});
}

export async function readReminders(script) {
    return run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', script], {timeout: 60});
}
