// A progress ring with the value in the middle and a short label under it.
const Jimp = require('jimp');
const parseBmfontXml = require('parse-bmfont-xml');
const fontData = require('./fontData');

const SIZE = 126;
const CENTER = SIZE / 2;
const OUTER_R = 60;
const INNER_R = 50;
const BACKGROUND = 0x1c1c1eff;
const TRACK = [0x3a, 0x3a, 0x3e];
const LABEL_HEIGHT = 20;

// The font is embedded as data (see claude-usage's renderGauge.js for why it can't be a
// file once bundled by ncc)
let fontPromise = null;
function loadFont() {
    if (!fontPromise) {
        fontPromise = (async () => {
            const raw = parseBmfontXml(fontData.xml);
            const chars = {};
            for (const c of raw.chars) chars[String.fromCharCode(c.id)] = c;
            const kernings = {};
            for (const k of raw.kernings) {
                const first = String.fromCharCode(k.first);
                kernings[first] = kernings[first] || {};
                kernings[first][String.fromCharCode(k.second)] = k.amount;
            }
            const page = await Jimp.read(Buffer.from(fontData.pngBase64, 'base64'));
            return { chars, kernings, pages: [page], common: raw.common, info: raw.info };
        })();
    }
    return fontPromise;
}

async function textLayer(text) {
    const font = await loadFont();
    const width = Jimp.measureText(font, text);
    const layer = new Jimp(width, Jimp.measureTextHeight(font, text, width + 1), 0x00000000);
    layer.print(font, 0, 0, text);
    return layer;
}

// fraction: how full the ring is (null = no data); color: [r, g, b] of the filled part
async function renderGauge(fraction, color, value, label, background = BACKGROUND) {
    const img = new Jimp(SIZE, SIZE, background);
    img.scan(0, 0, SIZE, SIZE, function (x, y, i) {
        const dx = x + 0.5 - CENTER, dy = y + 0.5 - CENTER;
        const r = Math.sqrt(dx * dx + dy * dy);
        const cover = Math.min(1, r - INNER_R + 0.5, OUTER_R - r + 0.5); // antialiased edges
        if (cover <= 0) return;
        const turn = (Math.atan2(dy, dx) / (2 * Math.PI) + 1.25) % 1;    // 0 at the top, clockwise
        const rgb = fraction !== null && turn <= fraction ? color : TRACK;
        for (let c = 0; c < 3; c++) this.bitmap.data[i + c] += (rgb[c] - this.bitmap.data[i + c]) * cover;
    });

    const big = await textLayer(value);
    img.composite(big, Math.round(CENTER - big.bitmap.width / 2), Math.round(CENTER - big.bitmap.height / 2) - 9);
    const small = (await textLayer(label)).resize(Jimp.AUTO, LABEL_HEIGHT, Jimp.RESIZE_BILINEAR).opacity(0.65);
    img.composite(small, Math.round(CENTER - small.bitmap.width / 2), Math.round(CENTER) + 13);

    return img.getBase64Async(Jimp.MIME_JPEG);
}

module.exports = { renderGauge };
