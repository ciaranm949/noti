// Runs in the page world, where Media Session metadata and action handlers live.
(() => {
    const session = navigator.mediaSession;
    if (!session || globalThis[Symbol.for('noti.media.page')])
        return;
    globalThis[Symbol.for('noti.media.page')] = true;

    const handlers = new Map();
    const setHandler = session.setActionHandler.bind(session);
    session.setActionHandler = (action, handler) => {
        setHandler(action, handler);
        if (handler)
            handlers.set(action, handler);
        else
            handlers.delete(action);
    };

    let timeline = null;
    const setPosition = session.setPositionState.bind(session);
    session.setPositionState = state => {
        setPosition(state);
        timeline = state?.duration > 0 ? {...state, at: performance.now(), playing: isPlaying(element())} : null;
    };

    const actions = {Previous: 'previoustrack', Next: 'nexttrack'};
    function element() {
        const media = [...document.querySelectorAll('audio, video')].filter(item => item.readyState && !item.ended);
        return media.find(item => !item.paused) ?? media.sort((a, b) => b.currentTime - a.currentTime)[0];
    }

    function isPlaying(media) {
        return session.playbackState === 'playing' ||
            (session.playbackState !== 'paused' && Boolean(media && !media.paused));
    }

    document.addEventListener('noti-media-command', event => {
        const command = event.detail;
        if (command !== 'PlayPause' && !Object.hasOwn(actions, command))
            return;
        const media = element();
        const playing = isPlaying(media);
        const action = command === 'PlayPause' ? (playing ? 'pause' : 'play') : actions[command];
        const handler = handlers.get(action);
        if (handler)
            handler({action});
        else if (command === 'PlayPause' && media) {
            if (playing)
                media.pause();
            else
                media.play().catch(() => {});
        }
    });
    let last = '';
    let activeAt = 0;
    document.addEventListener('noti-media-read', () => {
        const media = element();
        const meta = session.metadata;
        const playing = isPlaying(media);
        if (timeline && timeline.playing !== playing) {
            if (timeline.playing)
                timeline.position = Math.min(timeline.duration, (timeline.position ?? 0) +
                    (performance.now() - timeline.at) / 1000 * (timeline.playbackRate ?? 1));
            timeline.at = performance.now();
            timeline.playing = playing;
        }
        const title = meta?.title;
        const signature = JSON.stringify([title, meta?.artist, playing]);
        if (signature !== last) {
            activeAt = Date.now();
            last = signature;
        }
        const duration = timeline?.duration ?? media?.duration;
        const position = timeline ? (timeline.position ?? 0) +
            (playing ? (performance.now() - timeline.at) / 1000 * (timeline.playbackRate ?? 1) : 0) : media?.currentTime;
        const commands = Object.keys(actions).filter(command => handlers.has(actions[command]));
        if (media || handlers.has(playing ? 'pause' : 'play'))
            commands.push('PlayPause');
        document.dispatchEvent(new CustomEvent('noti-media-state', {detail: JSON.stringify(
            title && (playing || media || session.playbackState === 'paused') ? {
                title: title.slice(0, 300), artist: meta.artist.slice(0, 300), playing: Boolean(playing),
                duration: Number.isFinite(duration) ? duration : null, position, commands, activeAt,
                rate: timeline?.playbackRate ?? media?.playbackRate,
                artwork: meta.artwork.at(-1)?.src?.slice(0, 4096),
            } : null)}));
    });
})();
