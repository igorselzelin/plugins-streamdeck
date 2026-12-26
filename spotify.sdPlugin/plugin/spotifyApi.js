const https = require('https');

// Keep TLS connections to api.spotify.com / i.scdn.co open between requests: without this
// every poll paid a fresh DNS + TCP + TLS handshake (~100-250ms) before Spotify even saw it.
const agent = new https.Agent({ keepAlive: true, maxSockets: 6, keepAliveMsecs: 15000 });
const REQUEST_TIMEOUT_MS = 6000;

// Credentials live in config.js (outside git — see config.example.js and .gitignore)
const { SPOTIFY_CLIENT_ID, SPOTIFY_CLIENT_SECRET, SPOTIFY_REFRESH_TOKEN } = require('./config');

function httpsRequest(method, url, body, headers = {}) {
    return new Promise((resolve, reject) => {
        const parsed = new URL(url);
        const isForm = typeof body === 'string';
        const data = body ? (isForm ? body : JSON.stringify(body)) : null;
        const options = {
            hostname: parsed.hostname,
            path: parsed.pathname + parsed.search,
            method,
            agent,
            headers: { ...headers }
        };
        if (data) {
            options.headers['Content-Type'] = isForm ? 'application/x-www-form-urlencoded' : 'application/json';
            options.headers['Content-Length'] = Buffer.byteLength(data);
        } else {
            options.headers['Content-Length'] = 0;
        }
        const req = https.request(options, (res) => {
            const chunks = [];
            res.on('data', chunk => chunks.push(chunk));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        });
        req.on('error', reject);
        // A hung request would otherwise stall the poll loop indefinitely
        req.setTimeout(REQUEST_TIMEOUT_MS, () => req.destroy(new Error(`Request timeout: ${parsed.hostname}${parsed.pathname}`)));
        if (data) req.write(data);
        req.end();
    });
}

async function refreshAccessToken() {
    const creds = Buffer.from(`${SPOTIFY_CLIENT_ID}:${SPOTIFY_CLIENT_SECRET}`).toString('base64');
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: SPOTIFY_REFRESH_TOKEN }).toString();
    const res = await httpsRequest('POST', 'https://accounts.spotify.com/api/token', body, {
        'Authorization': `Basic ${creds}`
    });
    const json = JSON.parse(res.body.toString());
    if (!json.access_token) {
        const err = new Error('Invalid token: ' + res.body.toString());
        // Revoked or expired authorization: retrying can't fix it, the user has to log in again
        err.authRevoked = json.error === 'invalid_grant';
        throw err;
    }
    return json.access_token;
}

// One token shared by every Spotify action in this plugin (a single process now hosts
// them all), instead of each feature refreshing its own copy.
let accessToken = null;
let tokenExpiry = 0;
let tokenInflight = null;
let revoked = null;             // { error, until } — don't hammer the token endpoint meanwhile
const REVOKED_RETRY_MS = 60000;

async function getAccessToken(log) {
    if (Date.now() < tokenExpiry - 30000) return accessToken;
    if (revoked && Date.now() < revoked.until) throw revoked.error;
    if (!tokenInflight) {
        tokenInflight = refreshAccessToken()
            .then(token => {
                accessToken = token;
                tokenExpiry = Date.now() + 3500 * 1000;
                revoked = null;
                if (log) log.info('Spotify token refreshed');
                return token;
            })
            .catch(error => {
                if (error.authRevoked) revoked = { error, until: Date.now() + REVOKED_RETRY_MS };
                throw error;
            })
            .finally(() => { tokenInflight = null; });
    }
    return tokenInflight;
}

async function authHeaders(log) {
    return { 'Authorization': `Bearer ${await getAccessToken(log)}` };
}

// Spotify answers 429 with a Retry-After (it has been ~23 min). Every call from every
// action waits that out: retrying during the block only keeps the quota exhausted.
const RATE_LIMIT_MARGIN_MS = 5000;
const RATE_LIMIT_DEFAULT_MS = 60000;
let rateLimitedUntil = 0;

function rateLimitError(label) {
    const err = new Error(`${label} failed: 429`);
    err.rateLimited = true;
    err.retryAfterMs = Math.max(1000, rateLimitedUntil - Date.now());
    return err;
}

// Milliseconds left in the current block, 0 when requests may go out
const rateLimitedFor = () => Math.max(0, rateLimitedUntil - Date.now());

// Every call to api.spotify.com goes through here
async function apiRequest(method, path, label, log) {
    if (rateLimitedFor() > 0) throw rateLimitError(label);
    const res = await httpsRequest(method, `https://api.spotify.com/v1/${path}`, null, await authHeaders(log));
    if (res.status === 429) {
        const seconds = Number(res.headers?.['retry-after']);
        const wait = (seconds > 0 ? seconds * 1000 : RATE_LIMIT_DEFAULT_MS) + RATE_LIMIT_MARGIN_MS;
        const fresh = rateLimitedFor() === 0;
        rateLimitedUntil = Date.now() + wait;
        if (fresh && log) log.error(`Spotify rate limit: pausing all requests for ${Math.round(wait / 60000)} min`);
        throw rateLimitError(label);
    }
    return res;
}

// GET /me/player — null when no device is active (Spotify answers 204 with no body)
async function getPlayerState(log) {
    const res = await apiRequest('GET', 'me/player', 'Player state', log);
    if (res.status === 204 || res.body.length === 0) return null;
    if (res.status !== 200) {
        // 5xx used to be parsed as "no item" and shown as Spotify closed
        throw new Error(`Player state failed: ${res.status}`);
    }
    return JSON.parse(res.body.toString());
}

// GET /me/player/queue — upcoming tracks, used to pre-download the next cover
async function getQueue(log) {
    const res = await apiRequest('GET', 'me/player/queue', 'Queue', log);
    if (res.status !== 200 || res.body.length === 0) return null;
    return JSON.parse(res.body.toString());
}

// Command on a /me/player/* endpoint (PUT, or POST for skipping tracks); Spotify answers
// 204 — or, lately, 200 — on success
async function playerCommand(path, label, log, method = 'PUT') {
    const res = await apiRequest(method, `me/player/${path}`, label, log);
    if (res.status < 200 || res.status >= 300) throw new Error(`${label} failed: ${res.status}`);
}

module.exports = { httpsRequest, getPlayerState, getQueue, playerCommand, authHeaders, rateLimitedFor };
