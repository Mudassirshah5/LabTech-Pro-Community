'use strict';

const path = require('node:path');
const sea = require('node:sea');
const { Worker } = require('node:worker_threads');

function automaticBackups(root) {
    const hour = 3600000;
    const status = { enabled: true, directory: path.join(root, 'backups'), running: false, count: null,
        lastSuccess: null, lastName: null, lastFailure: null, unverified: null, checkedAt: null, nextCheck: null, checkFailed: false };
    let timer, stopped = false;
    function run() {
        if (stopped || status.running) return;
        status.running = true;
        const finish = (result) => {
            // Preserve any previous inventory when the catalog itself is inaccessible.
            if (result.count !== null) {
                const { count, lastSuccess, lastName, unverified } = result;
                Object.assign(status, { count, lastSuccess, lastName, unverified });
            }
            if (result.lastFailure) status.lastFailure = result.lastFailure;
            status.running = false;
            status.checkFailed = Boolean(result.failed);
            status.checkedAt = Date.now();
            if (result.failed) console.warn('[Backup]', status.lastFailure.message);
            const due = result.failed ? hour : Math.max(1000, Math.min(24 * hour, status.lastSuccess + 24 * hour - status.checkedAt));
            if (!stopped) {
                status.nextCheck = status.checkedAt + due;
                timer = setTimeout(run, due).unref();
            }
        };
        const failed = { failed: true, count: null, lastFailure: { time: Date.now(), message: 'Backup worker could not complete.' } };
        try {
            const packaged = sea.isSea();
            const worker = new Worker(packaged ? sea.getAsset('backup-worker', 'utf8') : path.join(root, 'utils', 'backup-worker.js'),
                { eval: packaged, workerData: { root } });
            let result;
            worker.on('message', message => {
                if (message.state) Object.assign(status, message.state);
                if (message.result) result = message.result;
            });
            worker.on('error', () => { result = failed; });
            worker.once('exit', code => finish(code === 0 && result ? result : failed));
        } catch { finish(failed); }
    }
    return { status, run, stop() { stopped = true; clearTimeout(timer); } };
}

module.exports = { automaticBackups };
