const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');

// In SEA (compiled EXE) mode: data lives in a `data/` folder beside the EXE.
// In dev mode: data lives in db/ beside server.js (original behaviour, unchanged).
const isSea = (() => { try { return require('node:sea').isSea(); } catch { return false; } })();
const DATA_ROOT = isSea
    ? path.join(path.dirname(process.execPath), 'data')
    : path.join(__dirname, '..');

const DB_PATH = isSea
    ? path.join(DATA_ROOT, 'db', 'lab.db')
    : path.join(__dirname, 'lab.db');

// Ensure db directory exists (important on first SEA run)
if (isSea) {
    fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
}

// Windows share-mode exclusion: the offline utility requires FileShare.None on this file.
const owner = fs.openSync(path.join(path.dirname(DB_PATH), '.labtech-owner'), 'a');
if (fs.lstatSync(path.join(path.dirname(DB_PATH), '.recovery-retired'), { throwIfNoEntry: false })) {
    fs.closeSync(owner);
    throw new Error('This installation was retired at recovery cutover. See RESTORE.txt.');
}
const isNewDb = !fs.existsSync(DB_PATH);

let db;
try { db = new DatabaseSync(DB_PATH); }
catch (err) { fs.closeSync(owner); throw err; }

const closeDatabase = db.close.bind(db);
db.close = () => {
    closeDatabase();
    fs.closeSync(owner);
};

// Migration failure is fatal: no routes or HTTP listener may open this database.
const DEFAULT_REPORT_SETTINGS = require('./defaults');
try {
    db.exec('PRAGMA foreign_keys = ON');
    require('./migrations').migrate(db, { file: DB_PATH, fresh: isNewDb });
    db.exec('PRAGMA journal_mode = WAL');
} catch (err) {
    db.close();
    throw err;
}

/**
 * node:sqlite has no .transaction() helper — this wraps a function
 * in a BEGIN/COMMIT block exactly like better-sqlite3's db.transaction(fn)().
 * Rolls back automatically on any thrown error.
 *
 * Usage: db.transaction(() => { ... return value; })
 *   (note: no trailing () — call the returned function yourself)
 * Or equivalently: db.transaction(() => { ... })   — direct call
 *
 * To match the original code's db.transaction(fn)() pattern,
 * this returns a callable that executes the transaction when invoked.
 */
let inTx = false;
Object.defineProperty(db, 'auditTransactionActive', { get: () => inTx });
db.transaction = function (fn) {
    return function (...args) {
        if (inTx) {
            return fn(...args);
        }
        db.exec('BEGIN');
        inTx = true;
        try {
            const result = fn(...args);
            db.exec('COMMIT');
            return result;
        } catch (err) {
            db.exec('ROLLBACK');
            throw err;
        } finally {
            inTx = false;
        }
    };
};

db.DEFAULT_REPORT_SETTINGS = DEFAULT_REPORT_SETTINGS;

module.exports = db;

