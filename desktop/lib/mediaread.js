import {execFile} from 'node:child_process';
import {constants} from 'node:fs';
import {open} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {MEDIA_ART_LIMIT, MEDIA_COMMANDS, mediaImageType, mprisMedia} from '../shared/core/media.js';

const exec = promisify(execFile);
const PATH = '/org/mpris/MediaPlayer2';
const PLAYER = 'org.mpris.MediaPlayer2.Player';
const MPRIS_NAME = /^org\.mpris\.MediaPlayer2\.[\w.-]+$/;

async function bus(...args) {
    return JSON.parse((await exec('busctl', ['--user', '--json=short', ...args], {timeout: 3500})).stdout).data;
}

function unbox(value) {
    return value?.type === 'a{sv}' ? Object.fromEntries(Object.entries(value.data).map(([key, member]) => [key, unbox(member)])) :
        value?.data;
}

async function nativeMedia(...args) {
    const script = name => fileURLToPath(new URL(`../native/${name}`, import.meta.url)).replace(/app\.asar(?=[/\\])/, 'app.asar.unpacked');
    const windows = process.platform === 'win32';
    const command = windows ? 'powershell.exe' : '/usr/bin/osascript';
    const flags = windows ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script('media.ps1')] :
        ['-l', 'JavaScript', script('media.js')];
    // A cold Windows PowerShell that loads the media APIs can take longer than 7 seconds on a slow or busy computer.
    const {stdout} = await exec(command, [...flags, ...args], {timeout: windows ? 20000 : 7000, maxBuffer: MEDIA_ART_LIMIT * 3, windowsHide: true});
    return stdout.trim() ? JSON.parse(stdout) : [];
}

export async function readMedia() {
    if (['darwin', 'win32'].includes(process.platform))
        return nativeMedia();
    if (process.platform !== 'linux')
        return [];
    const [names] = await bus('call', 'org.freedesktop.DBus', '/org/freedesktop/DBus', 'org.freedesktop.DBus', 'ListNames');
    return (await Promise.all(names.filter(name => MPRIS_NAME.test(name)).map(async name => {
        try {
            const [properties] = await bus('call', name, PATH, 'org.freedesktop.DBus.Properties', 'GetAll', 's', PLAYER);
            return mprisMedia(name, unbox({type: 'a{sv}', data: properties}));
        } catch (_e) {
            // Players can leave the bus while it is being queried.
            return null;
        }
    }))).filter(Boolean);
}

export async function controlMedia(id, command) {
    if (!Object.hasOwn(MEDIA_COMMANDS, command))
        return;
    if (process.platform === 'linux' && MPRIS_NAME.test(id)) {
        await exec('busctl', ['--user', 'call', id, PATH, PLAYER, command], {timeout: 3500});
    } else if (['darwin', 'win32'].includes(process.platform)) {
        await nativeMedia(id, command);
    }
}

async function fileArtwork(url) {
    const file = await open(fileURLToPath(url), constants.O_RDONLY | constants.O_NONBLOCK);
    try {
        const info = await file.stat();
        if (!info.isFile() || info.size > MEDIA_ART_LIMIT)
            return null;
        const buffer = Buffer.alloc(info.size);
        const {bytesRead} = await file.read(buffer, 0, info.size, 0);
        return buffer.subarray(0, bytesRead);
    } finally {
        await file.close();
    }
}

async function webArtwork(url) {
    const response = await fetch(url, {redirect: 'error', signal: AbortSignal.timeout(4500)});
    if (!response.ok || !response.body)
        return null;
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
        size += chunk.length;
        if (size > MEDIA_ART_LIMIT)
            return null;
        chunks.push(chunk);
    }
    return Buffer.concat(chunks);
}

export function mediaArtwork(url, data) {
    if (typeof data === 'string' && data.length <= Math.ceil(MEDIA_ART_LIMIT / 3) * 4 &&
        /^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
        const bytes = Buffer.from(data, 'base64');
        return Promise.resolve(artworkUrl(bytes));
    }
    if (typeof url !== 'string' || url.length > 4096)
        return Promise.resolve(null);
    const parsed = URL.parse(url);
    if (!parsed || parsed.username || parsed.password || !['file:', 'https:'].includes(parsed.protocol))
        return Promise.resolve(null);
    return (parsed.protocol === 'file:' ? fileArtwork(parsed) : webArtwork(parsed)).then(artworkUrl).catch(() => null);
}

function artworkUrl(bytes) {
    const type = bytes && bytes.length <= MEDIA_ART_LIMIT && mediaImageType(bytes);
    return type ? `data:image/${type};base64,${bytes.toString('base64')}` : null;
}
