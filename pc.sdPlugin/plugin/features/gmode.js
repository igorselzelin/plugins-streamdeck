// Dell G-series keys: G-Mode (the "boost") on/off, and CPU temperature / fan speed.
// Both need the elevated helper installed by ../../install-gmode.ps1.
const { Plugins, Actions, log } = require('../utils/plugin');
const { renderGauge } = require('../gauge');
const gmode = require('../gmodeClient');

const plugin = new Plugins();
const POLL_MS = 2000;     // also picks up the G key pressed on the keyboard
const FAN_MAX_RPM = 6000;

const GREEN = [46, 204, 113], YELLOW = [241, 196, 15], RED = [231, 76, 60];
const BLUE = [52, 152, 219], WHITE = [255, 255, 255];
const BOOST_BACKGROUND = 0x7a0f14ff;

const boostKeys = new Map();   // context → { drawn }
const tempKeys = new Map();    // context → { drawn, fans }
let state = null;              // last answer of the helper
let problem = null;            // 'setup' (not installed) | 'error'
let timer = null;
let busy = false;
let lastError = null;

function faceOfBoost() {
    if (problem) return [null, GREEN, 'G', problem === 'setup' ? 'SETUP' : 'ERRO'];
    if (!state) return [null, GREEN, 'G', '...'];
    return state.gmode ? [1, WHITE, 'G', 'BOOST', BOOST_BACKGROUND] : [null, GREEN, 'G', 'OFF'];
}

function faceOfTemp(key) {
    const label = key.fans ? 'RPM' : 'CPU';
    const fans = state && Math.max(state.fan1 ?? 0, state.fan2 ?? 0);
    const value = problem || !state ? null : key.fans ? fans : state.cpuTemp;
    if (value === null || value === undefined) return [null, GREEN, '--', label];
    if (key.fans) return [Math.min(1, value / FAN_MAX_RPM), BLUE, String(value), label];
    return [value / 100, value >= 90 ? RED : value >= 75 ? YELLOW : GREEN, `${value}°`, label];
}

async function draw(keys, context, face) {
    const key = keys.get(context);
    const signature = JSON.stringify(face);
    if (!key || key.drawn === signature) return;
    key.drawn = signature;
    const image = await renderGauge(...face);
    if (keys.get(context) === key && key.drawn === signature) plugin.setImage(context, image);
}

function drawAll() {
    const fail = err => log.error('gmode draw error:', err.message);
    for (const context of boostKeys.keys()) draw(boostKeys, context, faceOfBoost()).catch(fail);
    for (const [context, key] of tempKeys) draw(tempKeys, context, faceOfTemp(key)).catch(fail);
}

async function talk(command) {
    try {
        state = await gmode.request(command);
        problem = lastError = null;
    } catch (err) {
        problem = err.notInstalled ? 'setup' : 'error';
        if (err.message !== lastError) log.error('G-Mode:', err.message);
        lastError = err.message;
    }
    drawAll();
}

async function poll() {
    if (busy) return;
    busy = true;
    await talk('status');
    busy = false;
}

function watch() {
    if (!timer) timer = setInterval(poll, POLL_MS);
    drawAll();
    poll();
}

function unwatch() {
    if (!boostKeys.size && !tempKeys.size) {
        clearInterval(timer);
        timer = null;
        state = null;     // the helper exits on its own after a minute
    }
}

plugin.registerAction('com.hotspot.streamdock.pcgmode.action1', new Actions({
    default: {},
    _willAppear({ context }) {
        boostKeys.set(context, { drawn: null });
        plugin.setTitle(context, '');
        watch();
    },
    _willDisappear({ context }) {
        boostKeys.delete(context);
        unwatch();
    },
    keyUp() {
        if (state && !problem) {          // show the change at once, the answer confirms it
            state = { ...state, gmode: !state.gmode };
            drawAll();
        }
        talk('toggle');
    }
}));

plugin.registerAction('com.hotspot.streamdock.pccputemp.action1', new Actions({
    default: {},
    _willAppear({ context }) {
        tempKeys.set(context, { drawn: null, fans: false });
        plugin.setTitle(context, '');
        watch();
    },
    _willDisappear({ context }) {
        tempKeys.delete(context);
        unwatch();
    },
    // Switches between temperature and fan speed
    keyUp({ context }) {
        const key = tempKeys.get(context);
        if (!key) return;
        key.fans = !key.fans;
        drawAll();
    }
}));
