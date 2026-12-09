// Giant Cover: the album art split across every key that holds this action. Each key works
// out which piece it shows from its position, and together they show the whole picture.
const path = require('path');
const Jimp = require('jimp');
const { Plugins, Actions, log } = require('../utils/plugin');
const { httpsRequest } = require('../spotifyApi');
const R = require('../raster');
const nowPlaying = require('./nowplaying');

const plugin = new Plugins();

// Pixels of the picture skipped between neighbouring keys. 0 shows every part of the cover.
// Raising it (~18) lines shapes up as if seen through a window, but hides strips of the art
// behind the bezels, which looked cut off on the device.
const GAP = 0;
const FADE_FRAMES = 7;
const FADE_FRAME_MS = 55;
const PAUSED = { grey: 1, dim: 0.35 };

const tiles = new Map();   // context → { column, row, shown: raster | null }
let unwatch = null;
let state = { track: null, reconnect: false };
let art = null;            // { url, image } of the last picture loaded
let renderTimer = null;
let generation = 0;        // a newer render cancels the one in progress

const sleep = ms => new Promise(r => setTimeout(r, ms));
const staticFile = name => path.join(process.cwd(), '../static', name);

function layout() {
    const all = [...tiles.values()];
    const column = Math.min(...all.map(t => t.column)), row = Math.min(...all.map(t => t.row));
    const columns = Math.max(...all.map(t => t.column)) - column + 1;
    const rows = Math.max(...all.map(t => t.row)) - row + 1;
    return {
        column, row,
        width: columns * R.SIZE + (columns - 1) * GAP,
        height: rows * R.SIZE + (rows - 1) * GAP
    };
}

async function loadImage() {
    const url = state.reconnect ? staticFile('reconnect.png')
        : state.track?.art ?? staticFile('spotify.png');
    if (art?.url === url) return art.image;
    let source = url;
    if (url.startsWith('http')) {
        const res = await httpsRequest('GET', url, null);
        if (res.status !== 200) throw new Error('Image download failed: ' + res.status);
        source = res.body;
    }
    art = { url, image: await Jimp.read(source) };
    return art.image;
}

// The whole cover, never cropped. A block that isn't square (3×2 keys on the Vision 01)
// has room left over, filled with a blurred, darker copy of the cover.
function compose(image, width, height) {
    const front = image.clone().scaleToFit(width, height);
    const back = front.bitmap.width === width && front.bitmap.height === height
        ? new Jimp(width, height, 0x000000ff)
        : image.clone()
            .cover(Math.ceil(width / 12), Math.ceil(height / 12))   // shrink and enlarge: a cheap blur
            .blur(1)
            .resize(width, height, Jimp.RESIZE_BICUBIC)
            .brightness(-0.6);
    return back.composite(front, Math.round((width - front.bitmap.width) / 2), Math.round((height - front.bitmap.height) / 2));
}

// The piece of `picture` (already sized to the whole block) that belongs to one tile
function cut(picture, tile, area, look) {
    const x0 = (tile.column - area.column) * (R.SIZE + GAP);
    const y0 = (tile.row - area.row) * (R.SIZE + GAP);
    const { data, width } = picture.bitmap;
    const raster = R.newRaster();
    for (let y = 0; y < R.SIZE; y++) {
        const from = ((y0 + y) * width + x0) * 4;
        data.copy(raster, y * R.SIZE * 4, from, from + R.SIZE * 4);
    }
    const alphaFlatten = i => {
        const a = raster[i + 3] / 255;
        raster[i] *= a; raster[i + 1] *= a; raster[i + 2] *= a; raster[i + 3] = 255;
    };
    for (let i = 0; i < raster.length; i += 4) if (raster[i + 3] !== 255) alphaFlatten(i);
    return look ? R.drawCover(raster, R.newRaster(), look) : raster;
}

const send = (context, raster) => plugin.setImage(context, `data:image/jpeg;base64,${R.encodeJpeg(raster)}`);

async function render(fade) {
    const mine = ++generation;
    if (!tiles.size) return;
    const image = await loadImage();
    if (mine !== generation || !tiles.size) return;

    const area = layout();
    const picture = compose(image, area.width, area.height);
    const look = !state.reconnect && state.track && !state.track.isPlaying ? PAUSED : null;
    const jobs = [...tiles].map(([context, tile]) => ({
        context, tile, from: tile.shown, to: cut(picture, tile, area, look)
    }));

    const frames = fade && jobs.every(j => j.from) ? FADE_FRAMES : 1;
    const scratch = R.newRaster();
    for (let f = 1; f <= frames; f++) {
        if (mine !== generation) return;
        const t = f / frames;
        for (const { context, tile, from, to } of jobs) {
            const raster = f === frames ? to : R.blend(from, to, t, scratch);
            send(context, raster);
            tile.shown = Buffer.from(raster);
        }
        if (f < frames) await sleep(FADE_FRAME_MS);
    }
}

// Several keys appear at once when the page opens: wait for all of them before drawing
function renderSoon(fade) {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => render(fade).catch(err => log.error('mosaic render error:', err.message)), 80);
}

function onPlayer(track, reconnect) {
    state = { track, reconnect };
    renderSoon(true);
}

plugin.registerAction('com.hotspot.streamdock.spotifymosaic.action1', new Actions({
    default: {},

    _willAppear({ context, payload }) {
        const { column = 0, row = 0 } = payload?.coordinates ?? {};
        tiles.set(context, { column, row, shown: null });
        plugin.setTitle(context, '');
        if (!unwatch) unwatch = nowPlaying.watch(onPlayer);
        renderSoon(false);
    },

    _willDisappear({ context }) {
        tiles.delete(context);
        if (!tiles.size) {
            unwatch?.();
            unwatch = null;
            generation++;
            clearTimeout(renderTimer);
        } else {
            renderSoon(false);
        }
    },

    // Any tile toggles play/pause
    keyDown() { nowPlaying.press(); }
}));
