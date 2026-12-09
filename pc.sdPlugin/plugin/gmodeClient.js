// Talks to the elevated G-Mode helper (see ../gmode-helper.ps1), starting it when needed.
const net = require('net');
const { execFile } = require('child_process');

const PIPE = '\\\\.\\pipe\\StreamDockGMode';
const TASK = 'StreamDockGMode';
const TIMEOUT_MS = 6000;

function ask(command) {
    return new Promise((resolve, reject) => {
        const socket = net.connect(PIPE);
        let data = '';
        const done = (err, value) => {
            clearTimeout(timer);
            socket.destroy();
            if (err) reject(err);
            else resolve(value);
        };
        const timer = setTimeout(() => done(new Error('G-Mode helper timeout')), TIMEOUT_MS);
        socket.on('connect', () => socket.write(command + '\n'));
        socket.on('data', chunk => {
            data += chunk;
            if (!data.includes('\n')) return;
            try {
                const answer = JSON.parse(data.split('\n')[0]);
                done(answer.error ? new Error(answer.error) : null, answer);
            } catch (err) {
                done(err);
            }
        });
        socket.on('error', done);
        socket.on('close', () => done(new Error('G-Mode helper closed the connection')));
    });
}

// Resolves false when the task was never installed
function startHelper() {
    return new Promise(resolve => {
        execFile('schtasks.exe', ['/run', '/tn', TASK], { windowsHide: true }, err => resolve(!err));
    });
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

async function send(command) {
    try {
        return await ask(command);
    } catch (err) {
        if (err.code !== 'ENOENT') throw err;           // ENOENT: the helper isn't running
        if (!await startHelper()) {
            throw Object.assign(new Error('G-Mode task not installed'), { notInstalled: true });
        }
        for (let attempt = 0; ; attempt++) {
            await sleep(500);
            try {
                return await ask(command);
            } catch (retry) {
                if (retry.code !== 'ENOENT' || attempt >= 16) throw retry;
            }
        }
    }
}

// The helper serves one request at a time
let queue = Promise.resolve();
function request(command) {
    const result = queue.then(() => send(command));
    queue = result.catch(() => {});
    return result;
}

module.exports = { request };
