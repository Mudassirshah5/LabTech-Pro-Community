'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createInterface } = require('node:readline/promises');
const { DatabaseSync } = require('node:sqlite');
const { isSea } = require('node:sea');

function account(req, refresh = false) {
    const { checkAdminSession } = require('../routes/auth');
    if (!checkAdminSession(req, refresh)) return null;
    const db = require('../db');
    return db.prepare('SELECT id, username, can_verify FROM users WHERE id = ?').get(req.session.userId) ?? null;
}

function authorized(req) {
    const current = account(req);
    return current?.can_verify === 1 ? { id: current.id, username: current.username } : null;
}

function requireClinical(req, res, next) {
    const current = account(req, true);
    if (!current) return res.status(401).json({ error: 'Admin session expired. Please log in again.' });
    if (current.can_verify !== 1) return res.status(403).json({ error: 'Clinical verification permission is required.' });
    next();
}

// Only the owner-operated offline command calls this function in production.
// Recheck ID and username under the write lock after console confirmation.
function setClinicalPermission(id, username, enabled) {
    const db = require('../db');
    const audit = require('./audit');
    return db.transaction(() => {
        const current = db.prepare('SELECT can_verify FROM users WHERE id = ? AND username = ? COLLATE BINARY').get(id, username);
        if (!current) throw new Error('No admin account matches both the ID and exact username.');
        if (current.can_verify === Number(enabled)) return false;
        db.prepare('UPDATE users SET can_verify = ? WHERE id = ?').run(Number(enabled), id);
        audit.append({}, enabled ? 'clinical.permission_granted' : 'clinical.permission_revoked', id);
        return true;
    })();
}

function installedDatabase(dbPath) {
    const stat = fs.lstatSync(dbPath, { bigint: true, throwIfNoEntry: false });
    if (!stat?.isFile() || stat.nlink !== 1n) throw new Error('The existing database must be a regular file in this installation.');
    if (fs.lstatSync(path.join(path.dirname(dbPath), '.recovery-retired'), { throwIfNoEntry: false })) {
        throw new Error('This installation was retired.');
    }
    return stat;
}

async function run(args) {
    const [operation, rawId, username] = args;
    const id = Number(rawId);
    if (args.length !== 3 || !['grant', 'revoke'].includes(operation) || !/^[1-9]\d*$/.test(rawId) ||
        !Number.isSafeInteger(id) || !username || username.length > 64 || /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u.test(username)) {
        throw new Error('Usage: --clinical-access grant|revoke <admin-id> "<exact-username>"');
    }
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
        throw new Error('Clinical access changes require a trusted interactive OS console.');
    }

    const root = isSea() ? path.join(path.dirname(process.execPath), 'data') : path.resolve(__dirname, '..');
    const dbPath = path.join(root, 'db', 'lab.db');
    const stat = installedDatabase(dbPath);

    // Verify the installation and identity read-only before opening the normal
    // application connection. The command does not initialize or upgrade data.
    const reader = new DatabaseSync(dbPath, { readOnly: true });
    try {
        const { currentVersion, validateHistory } = require('../db/migrations');
        if (validateHistory(reader) !== currentVersion) throw new Error('Start this build normally to finish the database upgrade first.');
        if (!reader.prepare('SELECT 1 FROM users WHERE id = ? AND username = ? COLLATE BINARY').get(id, username)) {
            throw new Error('No admin account matches both the ID and exact username.');
        }
    } finally { reader.close(); }

    const confirmation = `${operation.toUpperCase()} ${id}`;
    const terminal = createInterface({ input: process.stdin, output: process.stdout });
    let answer;
    try {
        process.stdout.write(`Installation: ${dbPath}\nNamed administrator: ${JSON.stringify(username)} (ID ${id})\n`);
        process.stdout.write('Proceed only as the laboratory-authorized operator of this OS installation.\n');
        answer = await terminal.question(`Type ${confirmation} to confirm: `);
    } finally { terminal.close(); }
    if (answer !== confirmation) throw new Error('Clinical access change cancelled.');

    const confirmed = installedDatabase(dbPath);
    if (confirmed.dev !== stat.dev || confirmed.ino !== stat.ino) throw new Error('The installation database changed during confirmation. Start again and verify the target.');
    const db = require('../db');
    try {
        const changed = setClinicalPermission(id, username, operation === 'grant');
        process.stdout.write(changed ? 'Clinical access changed and audited.\n' : 'Clinical access already matches this request.\n');
    } finally { db.close(); }
}

module.exports = { authorized, requireClinical, setClinicalPermission, run };
