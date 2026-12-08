// Reading the players is cheap on Linux and macOS. On Windows each read starts
// PowerShell, so it is polled less often.
export function mediaPollSeconds(platform) {
    return platform === 'win32' ? 8 : 2;
}
export const MEDIA_ART_LIMIT = 5 * 1024 * 1024;
export const MEDIA_COMMANDS = {Previous: 'Previous', PlayPause: 'Play or pause', Next: 'Next'};

function mediaNumber(value) {
    return Number.isFinite(value) && value >= 0 ? value : null;
}

// Keep activity across reports. A heartbeat or ordinary progress should not
// make a paused player more recent than a player the user just interacted with.
export function updateMedia(previous, readings, now = Date.now()) {
    const players = new Map();
    for (const reading of readings) {
        if (typeof reading?.id !== 'string' || typeof reading.title !== 'string' || !reading.title.trim())
            continue;
        const id = reading.id.slice(0, 256);
        const title = reading.title.trim().slice(0, 300);
        const artist = typeof reading.artist === 'string' ? reading.artist.trim().slice(0, 300) : '';
        const playing = reading.playing === true;
        const position = mediaNumber(reading.position);
        const duration = mediaNumber(reading.duration);
        const old = previous.get(id);
        const changed = !old || old.title !== title || old.artist !== artist || old.playing !== playing ||
            (position !== null && old.position !== null && Math.abs(position - mediaPosition(old, now)) > 2);
        players.set(id, {
            ...reading, id, title, artist, playing, position, duration, rate: mediaNumber(reading.rate) || 1, sampledAt: now,
            activeAt: changed ? Math.min(mediaNumber(reading.activeAt) ?? now, now) : old.activeAt,
            commands: Array.isArray(reading.commands) ? reading.commands.filter(command => Object.hasOwn(MEDIA_COMMANDS, command)) : [],
        });
    }
    return players;
}

export function pickMedia(...sources) {
    return sources.flatMap(source => [...source.values()]).sort((a, b) =>
        Number(b.playing) - Number(a.playing) || b.activeAt - a.activeAt)[0] ?? null;
}

export function mediaTitle(player) {
    return [player.title, player.artist].filter(Boolean).join(' · ');
}

export function mediaPosition(player, now = Date.now()) {
    if (player.position === null)
        return null;
    const elapsed = player.playing ? Math.max(0, now - player.sampledAt) / 1000 * (player.rate ?? 1) : 0;
    return Math.min(player.position + elapsed, player.duration ?? Infinity);
}

export function mediaTime(seconds) {
    if (seconds === null)
        return '–:––';
    const minutes = Math.floor(seconds / 60);
    const remainder = String(Math.floor(seconds % 60)).padStart(2, '0');
    return minutes < 60 ? `${minutes}:${remainder}` :
        `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}:${remainder}`;
}

export function mprisMedia(id, properties) {
    const metadata = properties.Metadata ?? {};
    if (!['Playing', 'Paused'].includes(properties.PlaybackStatus))
        return null;
    const commands = [];
    if (properties.CanControl) {
        if (properties.CanGoPrevious)
            commands.push('Previous');
        if (properties.PlaybackStatus === 'Playing' ? properties.CanPause : properties.CanPlay)
            commands.push('PlayPause');
        if (properties.CanGoNext)
            commands.push('Next');
    }
    return {
        id, title: metadata['xesam:title'], artist: Array.isArray(metadata['xesam:artist']) ? metadata['xesam:artist'].join(', ') : '',
        artwork: metadata['mpris:artUrl'], playing: properties.PlaybackStatus === 'Playing',
        position: properties.Position / 1e6, duration: metadata['mpris:length'] / 1e6, rate: properties.Rate, commands,
    };
}

// Browser readings carry a worker ID and tab ID so a command can reach just
// the tab that supplied the card, including when two browsers are connected.
export function browserMedia(data) {
    if (!/^[a-f0-9]{32}$/.test(data?.mediaClient ?? '') || !Array.isArray(data.media))
        return [];
    return data.media.slice(0, 24).filter(player => Number.isInteger(player?.tab) && player.tab >= 0).map(player => ({
        id: `browser:${data.mediaClient}:${player.tab}`, title: player.title, artist: player.artist,
        position: player.position, duration: player.duration, playing: player.playing, rate: player.rate,
        activeAt: player.activeAt, artData: player.artData, commands: player.commands,
    }));
}

export function mediaImageType(bytes) {
    if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255)
        return 'jpeg';
    if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => bytes[i] === byte))
        return 'png';
    if ([82, 73, 70, 70].every((byte, i) => bytes[i] === byte) &&
        [87, 69, 66, 80].every((byte, i) => bytes[i + 8] === byte))
        return 'webp';
    if ([71, 73, 70, 56].every((byte, i) => bytes[i] === byte))
        return 'gif';
    return null;
}

export function updateBrowserMedia(clients, data, now = Date.now()) {
    if (!/^[a-f0-9]{32}$/.test(data?.mediaClient ?? ''))
        return;
    for (const [id, client] of clients) {
        if (now - client.at >= 45000)
            clients.delete(id);
    }
    const players = updateMedia(clients.get(data.mediaClient)?.players ?? new Map(), browserMedia(data), now);
    if (players.size)
        clients.set(data.mediaClient, {at: now, players});
    else
        clients.delete(data.mediaClient);
}

export function currentMedia(native, clients, now = Date.now()) {
    return pickMedia(native, ...[...clients.values()].filter(client => now - client.at < 45000).map(client => client.players));
}

export function browserMediaCommand(id, command) {
    const [, client, tab] = id.split(':');
    return {media: {client, tab: Number(tab), command}};
}
