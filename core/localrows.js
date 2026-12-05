// Rows read from this computer rather than a web service: System (low
// battery, low disk space, a VPN that dropped) and Reminders (Apple
// Reminders on a Mac). Pure parsing, so both widgets share it; each reads
// the computer its own way.

export const SYSTEM_DEFAULTS = {
    enabled: true, battery: true, disk: true, vpn: true,
    // Warn at or below this percentage of battery left, and of disk free.
    batteryPercent: 20, diskPercent: 10,
};
export const REMINDERS_DEFAULTS = {enabled: true};

// "Now drawing from 'Battery Power'" and a line such as
// "-InternalBattery-0 (id=1)  87%; discharging; 4:12 remaining" from pmset -g batt.
export function parsePmset(text) {
    const m = /(\d{1,3})%;\s*([^;]+)/.exec(String(text ?? ''));
    if (!m)
        return null;
    return {percent: Number(m[1]), charging: !/^discharging/.test(m[2].trim())};
}

// The files in /sys/class/power_supply/BAT*: capacity and status.
export function batteryFromSysfs(capacity, status) {
    const percent = Number.parseInt(String(capacity ?? '').trim(), 10);
    if (Number.isNaN(percent))
        return null;
    return {percent, charging: String(status ?? '').trim() !== 'Discharging'};
}

const VPN_NAME = /^(tun|tap|wg|ppp|ipsec|zt|nordlynx|proton|mullvad|tailscale)|vpn|wireguard|tailscale|zerotier|openconnect|anyconnect|globalprotect/i;

// VPN connections among network interface names. On a Mac the utun
// interfaces always exist, so the Mac uses parseScutil instead.
export function vpnFromInterfaces(names) {
    return names.filter(n => VPN_NAME.test(n));
}

// Connected VPNs in macOS "scutil --nc list" output.
export function parseScutil(text) {
    const out = [];
    for (const line of String(text ?? '').split('\n')) {
        const m = /\(Connected\).*?"([^"]+)"/.exec(line);
        if (m)
            out.push(m[1]);
    }
    return out;
}

// info: {battery: {percent, charging} | null, disks: [{name, freePercent, freeGb}],
// vpn: [names], vpnDropped: names that were connected and are not now}.
// Returns list items, problems first.
export function systemItems(info, options = SYSTEM_DEFAULTS) {
    const o = {...SYSTEM_DEFAULTS, ...options};
    const items = [];
    const b = info?.battery;
    if (o.battery && b && !b.charging && b.percent <= o.batteryPercent) {
        items.push({id: 'battery', title: 'Battery low', note: `${b.percent}%`, status: b.percent <= 10 ? 'failed' : 'waiting', url: ''});
    }
    if (o.disk) {
        for (const d of info?.disks ?? []) {
            if (d.freePercent <= o.diskPercent) {
                items.push({
                    id: `disk-${d.name}`, title: `${d.name} is nearly full`, note: `${d.freeGb.toFixed(d.freeGb < 10 ? 1 : 0)} GB free`,
                    status: d.freePercent <= o.diskPercent / 2 ? 'failed' : 'waiting', url: '',
                });
            }
        }
    }
    if (o.vpn) {
        for (const name of info?.vpnDropped ?? [])
            items.push({id: `vpn-${name}`, title: `${name} disconnected`, note: 'VPN', status: 'failed', url: ''});
    }
    const problems = items.length;
    if (o.vpn) {
        for (const name of info?.vpn ?? [])
            items.push({id: `vpn-up-${name}`, title: `${name} connected`, note: 'VPN', status: 'idle', url: ''});
    }
    return {items, attention: problems, working: 0};
}

// Which of the VPNs seen before are gone now.
export function droppedVpns(before, now) {
    return before.filter(n => !now.includes(n));
}

// JavaScript for Automation that lists open reminders with a due date.
export const REMINDERS_SCRIPT = `
const app = Application('Reminders');
const out = [];
for (const list of app.lists()) {
  for (const r of list.reminders.whose({completed: false})()) {
    const due = r.dueDate();
    if (due) out.push({id: r.id(), title: r.name(), list: list.name(), due: due.toISOString(), allDay: Boolean(r.alldayFlag && r.alldayFlag())});
  }
}
JSON.stringify(out);`;

// Reminders due before the end of today, from the script's output.
export function parseReminders(text, now, endOfToday) {
    let list;
    try {
        list = JSON.parse(String(text ?? '').trim() || '[]');
    } catch (_e) {
        throw new Error('Reminders answered something unexpected');
    }
    const items = [];
    const startOfToday = new Date(endOfToday - 1).setHours(0, 0, 0, 0);
    for (const r of Array.isArray(list) ? list : []) {
        const due = Date.parse(r?.due);
        if (!r?.id || typeof r.title !== 'string' || Number.isNaN(due) || due >= endOfToday)
            continue;
        items.push({
            id: String(r.id), title: r.title.slice(0, 80) || 'Reminder', list: String(r.list ?? ''), due,
            // An all day reminder is late only once its day is over.
            status: (r.allDay ? due < startOfToday : due < now) ? 'failed' : 'waiting', url: 'x-apple-reminderkit://',
        });
    }
    items.sort((a, b) => a.due - b.due);
    return {items, attention: items.length, overdue: items.filter(i => i.status === 'failed').length, working: 0};
}
