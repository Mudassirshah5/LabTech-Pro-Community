'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const sqlite = require('node:sqlite');
const { parentPort, workerData } = require('node:worker_threads');

const DAY = 86400000;
const requiredTables = ['tests', 'parameters', 'patients', 'visits', 'visit_tests', 'results', 'users',
    'pin_counters', 'report_settings', 'specimen_types', 'referral_sources', 'payment_requests', 'visit_creation_requests'];
const managedName = /^labtech-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[0-9a-f-]{36}\.sqlite$/;

function cataloged(row, now = Date.now()) {
    return !!row && Number.isSafeInteger(row.created) && row.created >= 0 && row.created <= now &&
        typeof row.digest === 'string' && /^[0-9a-f]{64}$/.test(row.digest) &&
        typeof row.name === 'string' && managedName.test(row.name) &&
        row.name.startsWith('labtech-' + new Date(row.created).toISOString().replace(/:/g, '-') + '-');
}

function verify(file) {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || !stat.size) throw new Error('Empty or unreadable snapshot');
    const db = new sqlite.DatabaseSync(file, { readOnly: true });
    try {
        const tables = new Set(db.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all().map(row => row.name));
        const version = db.prepare('PRAGMA user_version').get().user_version;
        const inventoryMissing = version >= 9 &&
            ['inventory_items', 'inventory_batches', 'inventory_movements'].some(table => !tables.has(table));
        if (inventoryMissing || !requiredTables.every(table => tables.has(table)) ||
            db.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok' ||
            db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Invalid snapshot');
    } finally { db.close(); }
}

async function checksum(file) {
    const hash = createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
    return hash.digest('hex');
}

async function snapshot(source, file, onlineBackup = sqlite.backup) {
    const reader = new sqlite.DatabaseSync(source, { readOnly: true });
    try {
        if (onlineBackup) await onlineBackup(reader, file);
        else reader.prepare('VACUUM INTO ?').run(file);
    } finally { reader.close(); }
    // Finalize the independent copy as a self-contained, single-file database.
    const copy = new sqlite.DatabaseSync(file);
    try {
        if (copy.prepare('PRAGMA journal_mode=DELETE').get().journal_mode !== 'delete') throw new Error('Cannot finalize snapshot');
    } finally { copy.close(); }
}

function failureMessage(error, stage) {
    if (error.code === 'ENOSPC' || error.errcode === 13) return 'Insufficient backup disk space.';
    if (['EACCES', 'EPERM'].includes(error.code)) return 'Access denied to backup storage.';
    if ([5, 6].includes(error.errcode & 0xff)) return 'Backup storage is busy. The application will try again later.';
    return 'Backup ' + stage + ' failed. Check storage access, free space and database integrity.';
}

async function runBackup(root, { now = Date.now(), create = snapshot, notify = () => {} } = {}) {
    const directory = path.join(root, 'backups');
    const status = { lastSuccess: null, lastName: null, lastFailure: null, count: null, unverified: null };
    let catalog, temporary;
    let stage = 'storage initialization';
    try {
        fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
        if (!fs.lstatSync(directory).isDirectory()) throw new Error('Unexpected directory');
        const catalogPath = path.join(directory, 'labtech-backups.sqlite');
        if (fs.existsSync(catalogPath) && !fs.lstatSync(catalogPath).isFile()) throw new Error('Unexpected catalog');
        catalog = new sqlite.DatabaseSync(catalogPath);
        // A short reader or another backup may hold the catalog while SQLite opens or commits it.
        catalog.exec(`PRAGMA busy_timeout=5000;
            CREATE TABLE IF NOT EXISTS snapshots(name TEXT PRIMARY KEY, created INTEGER NOT NULL, digest TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS failure(id INTEGER PRIMARY KEY CHECK(id=1), time INTEGER, message TEXT);
            BEGIN IMMEDIATE;`);
        status.lastFailure = catalog.prepare('SELECT time,message FROM failure WHERE id=1').get() ?? null;
        stage = 'inventory verification';
        const valid = [];
        const entries = catalog.prepare('SELECT * FROM snapshots ORDER BY created DESC').all();
        for (const row of entries) {
            if (!cataloged(row, now)) continue;
            const file = path.join(directory, row.name);
            const stat = fs.lstatSync(file, { throwIfNoEntry: false });
            // A matching digest identifies the exact bytes previously verified by SQLite.
            if (stat?.isFile() && await checksum(file) === row.digest) valid.push(row);
        }
        status.count = valid.length;
        status.unverified = entries.length - valid.length;
        status.lastSuccess = valid[0]?.created ?? null;
        status.lastName = valid[0]?.name ?? null;
        notify(status);
        if (valid.some(row => row.created <= now && now - row.created < DAY)) {
            catalog.exec('COMMIT');
            return status;
        }
        stage = 'snapshot creation';
        const name = 'labtech-' + new Date(now).toISOString().replace(/:/g, '-') + '-' + randomUUID() + '.sqlite';
        const final = path.join(directory, name);
        const candidate = final + '.partial';
        fs.closeSync(fs.openSync(candidate, 'wx', 0o600));
        temporary = candidate;
        await create(path.join(root, 'db', 'lab.db'), temporary);
        stage = 'snapshot verification';
        verify(temporary);
        const digest = await checksum(temporary);
        const fd = fs.openSync(temporary, 'r+');
        try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(temporary, final);
        temporary = null;
        catalog.prepare('INSERT INTO snapshots VALUES (?,?,?)').run(name, now, digest);
        catalog.exec('COMMIT');
        status.count++;
        status.lastSuccess = now;
        status.lastName = name;

        // Only prune after durable registration. Changed, missing and unknown files are left alone.
        stage = 'retention';
        catalog.exec('BEGIN IMMEDIATE');
        for (const row of valid.slice(13)) {
            const file = path.join(directory, row.name);
            if (fs.lstatSync(file).isFile() && await checksum(file) === row.digest) {
                fs.unlinkSync(file);
                catalog.prepare('DELETE FROM snapshots WHERE name=?').run(row.name);
                status.count--;
            }
        }
        catalog.exec('COMMIT');
    } catch (err) {
        status.lastFailure = { time: now, message: failureMessage(err, stage) };
        if (catalog) {
            try { catalog.exec('ROLLBACK'); } catch { /* No active transaction. */ }
            try {
                catalog.prepare('INSERT OR REPLACE INTO failure VALUES (1,?,?)').run(now, status.lastFailure.message);
            } catch { /* Storage itself may be unavailable. The administrator still sees this failure. */ }
        }
        status.failed = true;
    } finally {
        catalog?.close();
        if (temporary) {
            for (const suffix of ['', '-journal', '-shm', '-wal']) fs.rmSync(temporary + suffix, { force: true });
        }
    }
    return status;
}

if (parentPort) {
    runBackup(workerData.root, { notify: state => parentPort.postMessage({ state }) })
        .then(result => parentPort.postMessage({ result }));
}
module.exports = { runBackup, snapshot, verify, checksum, managedName, cataloged };
