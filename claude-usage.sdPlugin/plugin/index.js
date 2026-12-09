const { Plugins, Actions, log } = require('./utils/plugin');
const { renderRing, renderFlat } = require('./renderGauge');
const planUsage = require('./planUsage');

const plugin = new Plugins();

const BACKGROUND = {
    idle: 0x1c1c1eff,
    session: 0x1c1c1eff,
    weekly: 0x1c1c1eff
};

// --- Pro/Max plan limits (session 5h + weekly) ---
// Both buttons share one planUsage poll: the usage API, asked on Claude Code activity
// (fs watch) plus a safety-net poll. Data that stops updating is drawn as stale.
(function setupPlanUsageActions() {
    let pollTimer = null;
    let stopWatching = null;
    let watchers = 0;
    const renderCallbacks = new Set();

    async function refreshAndRenderAll() {
        await planUsage.refresh(log);
        for (const cb of renderCallbacks) cb();
    }

    function ensurePolling() {
        watchers++;
        if (pollTimer) return;
        refreshAndRenderAll();
        pollTimer = setInterval(refreshAndRenderAll, planUsage.REFRESH_MS);
        stopWatching = planUsage.watchActivity(log, () => { for (const cb of renderCallbacks) cb(); });
    }

    function stopPolling() {
        watchers = Math.max(0, watchers - 1);
        if (watchers === 0 && pollTimer) {
            clearInterval(pollTimer);
            pollTimer = null;
            if (stopWatching) { stopWatching(); stopWatching = null; }
        }
    }

    // key: 'session' | 'weekly', background: gauge background color
    function createPlanAction(key, background) {
        const activeContexts = new Set();
        let showCountdown = false;
        let lastRenderKey = null;

        async function render() {
            if (activeContexts.size === 0) return;

            const snap = planUsage.getSnapshot();
            const entry = snap ? snap[key] : null;
            const stale = planUsage.isStale(snap);
            // Once the window has reset, an old percentage is certainly wrong
            const expired = stale && !!entry?.resetsAt && entry.resetsAt.getTime() <= Date.now();
            const countdown = entry && showCountdown ? planUsage.formatCountdown(entry.resetsAt) : null;
            const renderKey = entry ? `${countdown}:${entry.pct}:${stale}:${expired}` : 'loading';
            if (renderKey === lastRenderKey) return;
            lastRenderKey = renderKey;

            let imageB64;
            if (!entry) {
                imageB64 = await renderFlat(BACKGROUND.idle, '--');
            } else {
                const text = expired ? '--' : countdown ?? Math.round(entry.pct * 100) + '%';
                imageB64 = await renderRing(expired ? 0 : entry.pct, background, text, stale);
            }

            for (const ctx of activeContexts) {
                plugin.setImage(ctx, `data:image/jpeg;base64,${imageB64}`);
                plugin.setTitle(ctx, ''); // text is baked into the image, not the native title
            }
        }

        // Called after every shared /usage refresh so both buttons update together.
        renderCallbacks.add(() => render().catch(err => log.error('render error:', err.message)));

        return new Actions({
            default: {},

            _willAppear({ context }) {
                activeContexts.add(context);
                lastRenderKey = null;
                ensurePolling();
                render().catch(err => log.error('render error:', err.message));
            },

            _willDisappear({ context }) {
                activeContexts.delete(context);
                stopPolling();
            },

            keyUp() {
                showCountdown = !showCountdown;
                lastRenderKey = null;
                render().catch(err => log.error('render error:', err.message));
            }
        });
    }

    plugin.action2 = createPlanAction('session', BACKGROUND.session);
    plugin.action3 = createPlanAction('weekly', BACKGROUND.weekly);
})();
