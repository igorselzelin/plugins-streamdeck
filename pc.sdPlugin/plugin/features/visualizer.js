// Audio visualizer: bars that follow what the PC is playing, spread over every key that
// holds this action (each one finds its piece from its position). Press changes the colors.
const zlib = require('zlib');
const { Plugins, Actions, log } = require('../utils/plugin');
const { AudioWorker } = require('../audioWorker');

const plugin = new Plugins();

const SIZE = 126;
const GAP = 18;            // space between keys, so a bar keeps going "behind" the frame
const BARS_PER_KEY = 4;
const BANDS = 12;          // what the worker reports; resampled to the number of bars
const FRAME_MS = 66;       // ~15 fps — lower it here if the device seems to lag behind
const FALL = 0.82;         // how much of a bar's height survives each frame
const PEAK_FALL = 0.025;
const MAX_BACKLOG = 256 * 1024;

const BACKGROUND = [12, 12, 14];
const THEMES = [   // bottom → middle → top
    [[30, 215, 96], [241, 196, 15], [231, 76, 60]],
    [[0, 190, 255], [120, 90, 255], [255, 60, 170]],
    [[255, 90, 30], [255, 180, 40], [255, 240, 170]]
];

const tiles = new Map();   // context → { column, row, drawn }
let theme = 0;
let timer = null;
let latest = new Array(BANDS).fill(0);
let latestAt = 0;
let bars = [], peaks = [];

const worker = new AudioWorker(BANDS, levels => { latest = levels; latestAt = Date.now(); }, log);

// ── Tiny PNG writer: flat colored bars compress to a few hundred bytes, far cheaper
// than JPEG when nine keys change many times a second
const CRC = new Int32Array(256).map((_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
});
function chunk(type, data) {
    const out = Buffer.alloc(data.length + 12);
    out.writeUInt32BE(data.length, 0);
    out.write(type, 4, 'latin1');
    data.copy(out, 8);
    let c = -1;
    for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ out[i]) & 255] ^ (c >>> 8);
    out.writeUInt32BE((c ^ -1) >>> 0, data.length + 8);
    return out;
}
const HEADER = (() => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(SIZE, 0);
    ihdr.writeUInt32BE(SIZE, 4);
    ihdr.set([8, 2, 0, 0, 0], 8);   // 8 bits, RGB
    return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr)]);
})();
function encodePng(rows) {          // rows: SIZE × (1 filter byte + SIZE × RGB)
    return Buffer.concat([HEADER, chunk('IDAT', zlib.deflateSync(rows, { level: 1 })), chunk('IEND', Buffer.alloc(0))]);
}

// ── Drawing ─────────────────────────────────────────────────────────────────
function layout() {
    const all = [...tiles.values()];
    const column = Math.min(...all.map(t => t.column)), row = Math.min(...all.map(t => t.row));
    const columns = Math.max(...all.map(t => t.column)) - column + 1;
    const rows = Math.max(...all.map(t => t.row)) - row + 1;
    return { column, row, columns, height: rows * SIZE + (rows - 1) * GAP };
}

function colorAt(h) {   // h: 0 = bottom, 1 = top
    const [low, mid, high] = THEMES[theme];
    const [a, b, k] = h < 0.55 ? [low, mid, h / 0.55] : [mid, high, (h - 0.55) / 0.45];
    return [0, 1, 2].map(i => Math.round(a[i] + (b[i] - a[i]) * Math.min(1, k)));
}

function resample(levels, count) {
    return Array.from({ length: count }, (_, i) => {
        const at = count === 1 ? 0 : i * (levels.length - 1) / (count - 1);
        const j = Math.floor(at), k = Math.min(levels.length - 1, j + 1);
        return levels[j] + (levels[k] - levels[j]) * (at - j);
    });
}

// heights/caps: pixels from the bottom of the whole picture, for this key's bars
function drawTile(heights, caps, bottomOffset, total) {
    const stride = SIZE * 3 + 1;
    const rows = Buffer.alloc(stride * SIZE);
    const barWidth = SIZE / BARS_PER_KEY;
    for (let y = 0; y < SIZE; y++) {
        const fromBottom = bottomOffset + SIZE - 1 - y;
        const color = colorAt(fromBottom / total);
        for (let x = 0; x < SIZE; x++) {
            const bar = Math.floor(x / barWidth);
            const inside = x - bar * barWidth;
            let rgb = BACKGROUND;
            if (inside >= 3 && inside < barWidth - 3) {
                if (fromBottom < heights[bar]) rgb = color;
                else if (caps[bar] > 6 && fromBottom >= caps[bar] - 5 && fromBottom < caps[bar]) rgb = [235, 235, 240];
            }
            const o = y * stride + 1 + x * 3;
            rows[o] = rgb[0]; rows[o + 1] = rgb[1]; rows[o + 2] = rgb[2];
        }
    }
    return encodePng(rows);
}

function frame() {
    if (!tiles.size || plugin.ws?.bufferedAmount > MAX_BACKLOG) return;
    const area = layout();
    const count = area.columns * BARS_PER_KEY;
    const target = resample(Date.now() - latestAt < 500 ? latest : new Array(BANDS).fill(0), count);
    if (bars.length !== count) { bars = new Array(count).fill(0); peaks = new Array(count).fill(0); }
    for (let i = 0; i < count; i++) {
        bars[i] = Math.max(target[i], bars[i] * FALL);
        if (bars[i] < 0.01) bars[i] = 0;
        peaks[i] = Math.max(bars[i], peaks[i] - PEAK_FALL);
    }

    for (const [context, tile] of tiles) {
        const first = (tile.column - area.column) * BARS_PER_KEY;
        const rowsBelow = Math.round((area.height - SIZE) / (SIZE + GAP)) - (tile.row - area.row);
        const bottom = rowsBelow * (SIZE + GAP);
        const heights = [], caps = [];
        for (let i = 0; i < BARS_PER_KEY; i++) {
            heights.push(Math.round(bars[first + i] * area.height));
            caps.push(Math.round(peaks[first + i] * area.height));
        }
        // send only what changed on this key
        const visible = v => Math.max(0, Math.min(SIZE + 5, v - bottom));
        const signature = `${theme}|${heights.map(visible)}|${caps.map(visible)}`;
        if (tile.drawn === signature) continue;
        tile.drawn = signature;
        plugin.setImage(context, `data:image/png;base64,${drawTile(heights, caps, bottom, area.height).toString('base64')}`);
    }
}

plugin.registerAction('com.hotspot.streamdock.pcvisualizer.action1', new Actions({
    default: {},

    _willAppear({ context, payload }) {
        const { column = 0, row = 0 } = payload?.coordinates ?? {};
        tiles.set(context, { column, row, drawn: null });
        plugin.setTitle(context, '');
        for (const t of tiles.values()) t.drawn = null;   // the layout may have changed
        worker.start();
        if (!timer) timer = setInterval(frame, FRAME_MS);
    },

    _willDisappear({ context }) {
        tiles.delete(context);
        if (!tiles.size) {
            clearInterval(timer);
            timer = null;
            worker.stop();
        }
    },

    keyDown() {
        theme = (theme + 1) % THEMES.length;
    }
}));
