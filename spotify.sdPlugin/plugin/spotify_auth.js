/**
 * Spotify authorization script.
 *
 * First setup:   node spotify_auth.js <CLIENT_ID> <CLIENT_SECRET>
 *                prints the values to put in config.js
 * Reconnecting:  node spotify_auth.js
 *                (the key shows "Reconectar") reuses the credentials in config.js and
 *                writes the new refresh token into it, without printing any secret.
 *                Rebuild the plugin afterwards: the token is bundled into it.
 */

const http = require('http');
const https = require('https');
const url = require('url');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const CONFIG_FILE = path.join(__dirname, 'config.js');
const RECONNECT = process.argv.length <= 2;

let CLIENT_ID = process.argv[2];
let CLIENT_SECRET = process.argv[3];
let oldRefreshToken = null;

if (RECONNECT && fs.existsSync(CONFIG_FILE)) {
    const config = require(CONFIG_FILE);
    CLIENT_ID = config.SPOTIFY_CLIENT_ID;
    CLIENT_SECRET = config.SPOTIFY_CLIENT_SECRET;
    oldRefreshToken = config.SPOTIFY_REFRESH_TOKEN;
}

const REDIRECT_URI = 'http://127.0.0.1:8888/callback';
const SCOPES = 'user-read-currently-playing user-read-playback-state user-modify-playback-state';
const PORT = 8888;

if (!CLIENT_ID || !CLIENT_SECRET || CLIENT_ID.startsWith('YOUR_')) {
    console.error('Usage: node spotify_auth.js <CLIENT_ID> <CLIENT_SECRET>');
    console.error('       node spotify_auth.js   (reconnect, once config.js is filled in)');
    process.exit(1);
}

const authUrl = `https://accounts.spotify.com/authorize?` +
    `client_id=${CLIENT_ID}` +
    `&response_type=code` +
    `&show_dialog=true` +
    `&redirect_uri=${encodeURIComponent(REDIRECT_URI)}` +
    `&scope=${encodeURIComponent(SCOPES)}`;

// Returns true when the token ended up in config.js
function saveToConfig(refreshToken) {
    const text = fs.readFileSync(CONFIG_FILE, 'utf8');
    if (!oldRefreshToken || !text.includes(oldRefreshToken)) return false;
    fs.writeFileSync(CONFIG_FILE, text.replace(oldRefreshToken, () => refreshToken));
    return true;
}

function print(refreshToken) {
    console.log('\n========================================');
    console.log('REFRESH TOKEN OBTAINED SUCCESSFULLY!');
    console.log('========================================');
    console.log('Save these values in the plugin:\n');
    console.log(`CLIENT_ID:     ${CLIENT_ID}`);
    console.log(`CLIENT_SECRET: ${CLIENT_SECRET}`);
    console.log(`REFRESH_TOKEN: ${refreshToken}`);
    console.log('========================================\n');
}

const server = http.createServer((req, res) => {
    const parsed = url.parse(req.url, true);
    if (!parsed.pathname.startsWith('/callback')) return;

    const code = parsed.query.code;
    if (!code) {
        res.end('Error: no code received.');
        return;
    }

    const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI
    }).toString();

    const creds = Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64');

    const options = {
        hostname: 'accounts.spotify.com',
        path: '/api/token',
        method: 'POST',
        headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'Authorization': `Basic ${creds}`,
            'Content-Length': Buffer.byteLength(body)
        }
    };

    const tokenReq = https.request(options, (tokenRes) => {
        let data = '';
        tokenRes.on('data', chunk => data += chunk);
        tokenRes.on('end', () => {
            const json = JSON.parse(data);
            if (json.refresh_token) {
                res.end('<h1>Success! You can close this window.</h1>');
                if (!RECONNECT) print(json.refresh_token);
                else if (saveToConfig(json.refresh_token)) console.log('Token saved to config.js. Now rebuild: .\\deploy.ps1 spotify');
                else console.error('Could not update config.js: previous token not found in it.');
                server.close();
            } else {
                res.end('<h1>Error getting token. Check the console.</h1>');
                console.error('Error:', json.error, json.error_description || '');
                server.close();
            }
        });
    });
    tokenReq.write(body);
    tokenReq.end();
});

server.listen(PORT, '127.0.0.1', () => {
    console.log(`Server running at ${REDIRECT_URI}`);
    console.log('Opening browser for authorization...\n');
    exec(`start "" "${authUrl}"`);
});
