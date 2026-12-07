// The isolated world owns extension messaging. Metadata from the page is data.
(() => {
    if (globalThis[Symbol.for('noti.media.content')])
        return;
    globalThis[Symbol.for('noti.media.content')] = true;
    const api = globalThis.browser ?? chrome;
    const commands = new Set(['Previous', 'PlayPause', 'Next']);
    const maxArt = 64 * 1024;
    let lastArtwork = '';
    let artData = null;


    async function readArtwork(src) {
        const url = new URL(src, location.href);
        if (!['https:', 'data:', 'blob:'].includes(url.protocol) || url.username || url.password)
            return null;
        const response = await fetch(url, {credentials: 'omit', signal: AbortSignal.timeout(3500)});
        if (!response.ok || !response.body)
            return null;
        const reader = response.body.getReader();
        const chunks = [];
        let size = 0;
        try {
            for (;;) {
                const {done, value} = await reader.read();
                if (done)
                    break;
                size += value.length;
                if (size > maxArt)
                    return null;
                chunks.push(value);
            }
        } finally {
            await reader.cancel().catch(() => {});
        }
        return new Promise(resolve => {
            const file = new FileReader();
            file.onload = () => resolve(file.result.split(',')[1] ?? null);
            file.onerror = () => resolve(null);
            file.readAsDataURL(new Blob(chunks));
        });
    }

    document.addEventListener('noti-media-state', async event => {
        if (typeof event.detail !== 'string' || event.detail.length > 10000)
            return;
        try {
            const state = JSON.parse(event.detail);
            const artwork = typeof state?.artwork === 'string' ? state.artwork : '';
            if (artwork !== lastArtwork) {
                lastArtwork = artwork;
                artData = null;
                if (artwork) {
                    readArtwork(artwork).catch(() => null).then(data => {
                        if (lastArtwork !== artwork || !data)
                            return;
                        artData = data;
                        // Sample again after the fetch, so a newer pause or seek wins.
                        document.dispatchEvent(new Event('noti-media-read'));
                    });
                }
            }
            if (!state) {
                api.runtime.sendMessage({media: null}).catch(() => {});
                return;
            }
            if (typeof state.title !== 'string')
                return;
            const number = value => Number.isFinite(value) ? value : null;
            api.runtime.sendMessage({media: {title: state.title.slice(0, 300),
                artist: typeof state.artist === 'string' ? state.artist.slice(0, 300) : '',
                playing: state.playing === true, duration: number(state.duration), position: number(state.position),
                activeAt: number(state.activeAt), rate: number(state.rate), artData,
                commands: Array.isArray(state.commands) ? state.commands.filter(command => commands.has(command)) : []}}).catch(() => {});
        } catch (_e) {
            // The page can emit events. Ignore malformed data.
        }
    });

    api.runtime.onMessage.addListener(message => {
        if (commands.has(message?.mediaCommand)) {
            document.dispatchEvent(new CustomEvent('noti-media-command', {detail: message.mediaCommand}));
            read();
        }
    });
    let pending = 0;
    const read = () => {
        clearTimeout(pending);
        pending = setTimeout(() => document.dispatchEvent(new Event('noti-media-read')), 150);
    };
    for (const event of ['playing', 'pause', 'seeked', 'ended', 'loadedmetadata'])
        document.addEventListener(event, read, true);
    setInterval(read, 10000);
    read();
})();
