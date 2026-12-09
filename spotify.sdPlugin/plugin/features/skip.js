const { Plugins, Actions, log } = require('../utils/plugin');
const { playerCommand } = require('../spotifyApi');
const nowPlaying = require('./nowplaying');

const plugin = new Plugins();

// Previous / next track through the Web API: it drives Spotify even when another app is
// playing media, and lets the Now Playing key fetch the new cover right away.
const SKIPS = {
    'com.hotspot.streamdock.spotifyprev.action1': { command: 'previous', label: 'Previous track' },
    'com.hotspot.streamdock.spotifynext.action1': { command: 'next', label: 'Next track' }
};

for (const [uuid, { command, label }] of Object.entries(SKIPS)) {
    plugin.registerAction(uuid, new Actions({
        default: {},

        // On press rather than release, so the track changes sooner
        async keyDown() {
            try {
                await playerCommand(command, label, log, 'POST');
                nowPlaying.refreshSoon();
            } catch (err) {
                log.error(`${label} error:`, err.message); // e.g. nothing before the first track
            }
        }
    }));
}
