'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { fingerprint } = require('./structure');

function integrity(db) {
    const checks = db.prepare('PRAGMA integrity_check').all();
    if (checks.length !== 1 || checks[0].integrity_check !== 'ok' || db.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('Database integrity or foreign-key verification failed.');
    }
}

function digest(file) {
    const hash = createHash('sha256'), buffer = Buffer.alloc(1024 * 1024);
    const fd = fs.openSync(file, 'r');
    try {
        let size;
        while ((size = fs.readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, size));
        return hash.digest('hex');
    } finally { fs.closeSync(fd); }
}

function durable(file, data) {
    const fd = fs.openSync(file, 'wx', 0o600);
    try { if (data !== undefined) fs.writeFileSync(fd, data); fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
}

// Caller holds BEGIN IMMEDIATE on source, before any migration writes. Like the
// Fix 07 fallback, SQLite VACUUM INTO includes committed WAL pages. A separate
// read-only connection sees exactly the pre-migration committed database.
function backupBeforeMigration(source, file) {
    const directory = path.join(path.dirname(file), 'migration-backups');
    fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const stat = fs.lstatSync(directory);
    if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Unsafe migration backup directory.');
    const created = new Date().toISOString();
    const target = path.join(directory, `before-migration-${created.replace(/:/g, '-')}-${randomUUID()}.sqlite`);
    durable(target);
    const reader = new DatabaseSync(file, { readOnly: true });
    try { reader.prepare('VACUUM INTO ?').run(target); } finally { reader.close(); }
    const finalizer = new DatabaseSync(target);
    try {
        if (finalizer.prepare('PRAGMA journal_mode=DELETE').get().journal_mode !== 'delete') throw new Error('Cannot finalize migration snapshot.');
    } finally { finalizer.close(); }
    const copy = new DatabaseSync(target, { readOnly: true });
    try {
        integrity(copy);
        if (fingerprint(source) !== fingerprint(copy)) throw new Error('Migration backup schema mismatch.');
        const tables = source.prepare("SELECT name FROM sqlite_schema WHERE type='table'").all();
        for (const { name } of tables) {
            const quoted = '"' + name.replace(/"/g, '""') + '"';
            if (source.prepare(`SELECT count(*) AS n FROM ${quoted}`).get().n !== copy.prepare(`SELECT count(*) AS n FROM ${quoted}`).get().n) {
                throw new Error('Migration backup record-count mismatch.');
            }
        }
    } finally { copy.close(); }
    const fd = fs.openSync(target, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    const sha256 = digest(target);
    durable(target + '.json', JSON.stringify({ format: 1, created, sha256, schema: fingerprint(source) }, null, 2) + '\n');
    return target;
}

module.exports = { backupBeforeMigration, integrity, digest };
