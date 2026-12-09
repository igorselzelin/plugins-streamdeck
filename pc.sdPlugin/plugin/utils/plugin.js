// Logs are one file per day: drop the ones older than two weeks
const LOG_KEEP_MS = 14 * 24 * 60 * 60 * 1000;
try {
    const fs = require('fs');
    for (const name of fs.readdirSync('./log')) {
        if (!/^\d{4}\.\d{1,2}\.\d{1,2}\.log(\.\d+)?$/.test(name)) continue;
        if (Date.now() - fs.statSync('./log/' + name).mtimeMs > LOG_KEEP_MS) fs.unlinkSync('./log/' + name);
    }
} catch (_) { /* no log folder yet, or a file in use: try again next start */ }

// Configure the log file
const now = new Date();
const log = require('log4js').configure({
    appenders: {
        file: { type: 'file', filename: `./log/${now.getFullYear()}.${now.getMonth() + 1}.${now.getDate()}.log` }
    },
    categories: {
        default: { appenders: ['file'], level: 'info' }
    }
}).getLogger();

// Main thread error handling
process.on('uncaughtException', (error) => {
    log.error('Uncaught Exception:', error);
});
process.on('unhandledRejection', (reason) => {
    log.error('Unhandled Rejection:', reason);
});

// Plugin class
const ws = require('ws');
class Plugins {
    static language = process.argv[5];
    constructor() {
        if (Plugins.instance) {
            return Plugins.instance;
        }
        this.ws = new ws("ws://127.0.0.1:" + process.argv[2]);
        this.ws.on('open', () => this.ws.send(JSON.stringify({ uuid: process.argv[3], event: process.argv[4] })));
        this.ws.on('close', process.exit);
        // One process hosts several actions whose UUIDs can end in the same suffix,
        // so handlers are registered by full action UUID (see registerAction).
        this.uuidActions = {};
        this.ws.on('message', e => {
            const data = JSON.parse(e.toString());
            const action = data.action?.split('.').pop();
            (this.uuidActions[data.action] ?? this[action])?.[data.event]?.(data);
            this[data.event]?.(data);
        });
        Plugins.instance = this;
    }
    // Register the handlers for one action, keyed by its full UUID from manifest.json
    registerAction(uuid, actions) {
        this.uuidActions[uuid] = actions;
    }
    // Set the title
    setTitle(context, str, rowOrParams = 0, num = 6) {
        let row = 0;
        let titleParameters = null;
        if (typeof rowOrParams === 'object' && rowOrParams !== null) {
            titleParameters = rowOrParams;
        } else {
            row = rowOrParams;
        }
        let newStr = '';
        if (row) {
            let nowRow = 1, strArr = str.split('');
            strArr.forEach((item, index) => {
                if (nowRow < row && index >= nowRow * num) { nowRow++; newStr += '\n'; }
                if (nowRow <= row && index < nowRow * num) { newStr += item; }
            });
            if (strArr.length > row * num) { newStr = newStr.substring(0, newStr.length - 1); newStr += '..'; }
        }
        const payload = { target: 0, title: newStr || str };
        if (titleParameters) payload.titleParameters = titleParameters;
        this.ws.send(JSON.stringify({ event: "setTitle", context, payload }));
    }
    // Set the image
    setImage(context, imagePath) {
        const fs = require('fs');
        const path = require('path');
        let imageData;
        if (typeof imagePath === 'string' && imagePath.startsWith('data:')) {
            imageData = imagePath;
        } else {
            const ext = path.extname(imagePath).toLowerCase();
            const mimeType = ext === '.png' ? 'image/png' : 'image/jpeg';
            const imageBuffer = fs.readFileSync(imagePath);
            imageData = `data:${mimeType};base64,${imageBuffer.toString('base64')}`;
        }
        this.ws.send(JSON.stringify({
            event: "setImage",
            context, payload: {
                target: 0,
                image: imageData
            }
        }));
    }
    // Set the state
    setState(context, state) {
        this.ws.send(JSON.stringify({
            event: "setState",
            context, payload: { state }
        }));
    }
    // Persist settings data
    setSettings(context, payload) {
        this.ws.send(JSON.stringify({
            event: "setSettings",
            context, payload
        }));
    }
    // Send to the property inspector
    sendToPropertyInspector(payload) {
        this.ws.send(JSON.stringify({
            action: Actions.currentAction,
            context: Actions.currentContext,
            payload, event: "sendToPropertyInspector"
        }));
    }
    // Open a URL in the default browser
    openUrl(url) {
        this.ws.send(JSON.stringify({
            event: "openUrl",
            payload: { url }
        }));
    }
};

// Actions class
class Actions {
    constructor(data) {
        this.data = {};
        this.default = {};
        Object.assign(this, data);
    }
    // When the property inspector appears
    static currentAction = null;
    static currentContext = null;
    propertyInspectorDidAppear(data) {
        Actions.currentAction = data.action;
        Actions.currentContext = data.context;
        this._propertyInspectorDidAppear?.(data);
    }
    // Initialize data
    willAppear(data) {
        const { context, payload: { settings } } = data;
        this.data[context] = Object.assign({ ...this.default }, settings);
        this._willAppear?.(data);
    }
    // Action teardown
    willDisappear(data) {
        this._willDisappear?.(data);
        delete this.data[data.context];
    }
}

module.exports = {
    log,
    Plugins,
    Actions,
};