// GPU load, GPU temperature, CPU load and RAM, one key each. Press opens Task Manager.
const os = require('os');
const { execFile, spawn } = require('child_process');
const { Plugins, Actions, log } = require('../utils/plugin');
const { renderGauge } = require('../gauge');

const plugin = new Plugins();
const SAMPLE_MS = 2000;

const GREEN = [46, 204, 113], YELLOW = [241, 196, 15], RED = [231, 76, 60];
const colorFor = (v, warn, hot) => v >= hot ? RED : v >= warn ? YELLOW : GREEN;
const percent = v => `${Math.round(v)}%`;

const METRICS = {
    'com.hotspot.streamdock.pcgpu.action1':     { key: 'gpu',     label: 'GPU',  format: percent, warn: 60, hot: 85 },
    'com.hotspot.streamdock.pcgputemp.action1': { key: 'gpuTemp', label: 'TEMP', format: v => `${Math.round(v)}°`, warn: 70, hot: 82 },
    'com.hotspot.streamdock.pccpu.action1':     { key: 'cpu',     label: 'CPU',  format: percent, warn: 60, hot: 85 },
    'com.hotspot.streamdock.pcram.action1':     { key: 'ram',     label: 'RAM',  format: percent, warn: 70, hot: 88 }
};

const keys = new Map();   // context → { metric, drawn }
const values = { gpu: null, gpuTemp: null, cpu: null, ram: null };
let timer = null;
let lastCpu = null;
let gpuBusy = false;
let gpuFailed = false;

function cpuTimes() {
    let idle = 0, total = 0;
    for (const { times } of os.cpus()) {
        idle += times.idle;
        total += times.user + times.nice + times.sys + times.idle + times.irq;
    }
    return { idle, total };
}

function sampleCpu() {
    const now = cpuTimes();
    if (lastCpu && now.total > lastCpu.total) {
        values.cpu = 100 * (1 - (now.idle - lastCpu.idle) / (now.total - lastCpu.total));
    }
    lastCpu = now;
}

// One short-lived nvidia-smi per sample: nothing is left running if the plugin is killed
function sampleGpu() {
    if (gpuBusy) return Promise.resolve();
    gpuBusy = true;
    return new Promise(resolve => {
        execFile('nvidia-smi', ['--query-gpu=utilization.gpu,temperature.gpu', '--format=csv,noheader,nounits'],
            { windowsHide: true, timeout: 5000 }, (err, stdout) => {
                gpuBusy = false;
                const [load, temp] = String(stdout).split('\n')[0].split(',').map(Number);
                if (err || !Number.isFinite(load)) {
                    if (!gpuFailed) log.error('nvidia-smi failed:', err ? err.message : stdout);
                    gpuFailed = true;
                    values.gpu = values.gpuTemp = null;
                } else {
                    gpuFailed = false;
                    values.gpu = load;
                    values.gpuTemp = temp;
                }
                resolve();
            });
    });
}

async function draw(context, key) {
    const { metric } = key;
    const value = values[metric.key];
    const text = value === null ? '--' : metric.format(value);
    const color = value === null ? GREEN : colorFor(value, metric.warn, metric.hot);
    const signature = `${text}:${color}`;
    if (key.drawn === signature) return;
    key.drawn = signature;
    const image = await renderGauge(value === null ? null : value / 100, color, text, metric.label);
    if (keys.get(context) === key) plugin.setImage(context, image);
}

function drawAll() {
    for (const [context, key] of keys) draw(context, key).catch(err => log.error('monitor draw error:', err.message));
}

async function sample() {
    sampleCpu();
    values.ram = 100 * (1 - os.freemem() / os.totalmem());
    // Querying a laptop GPU keeps it awake, so only do it while a GPU key is on screen
    if ([...keys.values()].some(k => k.metric.key.startsWith('gpu'))) await sampleGpu();
    drawAll();
}

for (const [uuid, metric] of Object.entries(METRICS)) {
    plugin.registerAction(uuid, new Actions({
        default: {},

        _willAppear({ context }) {
            keys.set(context, { metric, drawn: null });
            plugin.setTitle(context, '');
            if (!timer) {
                lastCpu = cpuTimes();
                timer = setInterval(sample, SAMPLE_MS);
            }
            sample();
        },

        _willDisappear({ context }) {
            keys.delete(context);
            if (!keys.size) {
                clearInterval(timer);
                timer = null;
            }
        },

        keyUp() {
            spawn('cmd.exe', ['/c', 'start', '', 'taskmgr'], { windowsHide: true, stdio: 'ignore' }).unref();
        }
    }));
}
