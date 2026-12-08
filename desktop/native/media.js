ObjC.import('Foundation');

// JavaScript for Automation. Checking running() avoids launching either app.
function run(args) {
    const apps = {Music: 'com.apple.Music', Spotify: 'com.spotify.client'};
    if (args.length) {
        const [id, command] = args;
        const method = {Previous: 'previousTrack', PlayPause: 'playpause', Next: 'nextTrack'}[command];
        if (Object.hasOwnProperty.call(apps, id) && method) {
            const app = Application(apps[id]);
            if (app.running())
                app[method]();
        }
        return '[]';
    }

    const players = [];
    for (const id of Object.keys(apps)) {
        try {
            const app = Application(apps[id]);
            if (!app.running())
                continue;
            const state = app.playerState();
            if (state !== 'playing' && state !== 'paused')
                continue;
            const track = app.currentTrack;
            const player = {
                id, title: track.name(), artist: track.artist(), position: app.playerPosition(),
                duration: track.duration() / (id === 'Spotify' ? 1000 : 1), playing: state === 'playing',
                commands: ['Previous', 'PlayPause', 'Next'],
            };
            try {
                if (id === 'Spotify')
                    player.artwork = track.artworkUrl();
                else {
                    const script = $.NSAppleScript.alloc.initWithSource(
                        'tell application "Music" to get raw data of artwork 1 of current track');
                    const bytes = script.executeAndReturnError(null).data;
                    if (bytes.length <= 5 * 1024 * 1024)
                        player.artData = ObjC.unwrap(bytes.base64EncodedStringWithOptions(0));
                }
            } catch (_e) {
                // Some tracks have no artwork or the app cannot export it.
            }
            players.push(player);
        } catch (_e) {
            // Automation can be declined or an app can quit during the read.
        }
    }
    return JSON.stringify(players);
}
