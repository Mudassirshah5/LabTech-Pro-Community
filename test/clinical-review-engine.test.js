'use strict';

const assert = require('node:assert/strict');
const { after, test } = require('node:test');
const { DatabaseSync } = require('node:sqlite');
const { migrate } = require('../db/migrations');

const db = new DatabaseSync(':memory:');
migrate(db, { fresh: true });
let active = false;
Object.defineProperty(db, 'auditTransactionActive', { get: () => active });
function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    active = true;
    try {
        const result = fn();
        db.exec('COMMIT');
        return result;
    } catch (err) {
        db.exec('ROLLBACK');
        throw err;
    } finally { active = false; }
}

// Install the in-memory handle before importing routes or audit helpers.
require.cache[require.resolve('../db')] = { exports: db, loaded: true };
const { submit, decide } = require('../utils/clinical-review');
const { adminSessionFields } = require('../routes/auth');
after(() => db.close());

const account = db.prepare('INSERT INTO users (username, password_hash, can_verify) VALUES (?, ?, ?)');
const addAdmin = (name, canVerify = 0) => {
    const password_hash = 'synthetic-placeholder';
    const id = Number(account.run(name, password_hash, canVerify).lastInsertRowid);
    return { session: adminSessionFields({ id, username: name, password_hash }) };
};
const patient = db.prepare('INSERT INTO patients (name) VALUES (?)').run('Synthetic review patient').lastInsertRowid;
let count = 0;
function draft() {
    return Number(db.prepare(`INSERT INTO visits (patient_id, pin, status) VALUES (?, ?, 'completed')`)
        .run(patient, `SYNTHETIC-${++count}`).lastInsertRowid);
}
const value = [{ parameter_id: 1, value: 'Synthetic result' }];
const visit = id => db.prepare('SELECT * FROM visits WHERE id = ?').get(id);
const decision = id => db.prepare('SELECT * FROM clinical_decisions WHERE visit_id = ?').get(id);
const approve = { decision: 'approved', revision: 1, independent: true };

test('authorized independent review retains the named verifier after account deletion', () => {
    const id = draft();
    const verifier = addAdmin('Synthetic verifier', 1);
    const ordinary = addAdmin('Synthetic ordinary admin');
    assert.equal(transaction(() => submit({}, id, value)), 1);
    const submitted = visit(id);
    assert.equal(submitted.review_state, 'pending_verification');
    assert.throws(() => transaction(() => decide(ordinary, submitted, approve)), { status: 403 });
    assert.throws(() => transaction(() => decide({}, submitted, approve)), { status: 403 });
    const approved = transaction(() => decide(verifier, submitted, approve));
    assert.equal(approved.review_state, 'approved');
    assert.equal(approved.verification.name, 'Synthetic verifier');
    assert.ok(Number.isFinite(Date.parse(approved.verification.at)));
    assert.equal(visit(id).status, 'completed');
    assert.throws(() => transaction(() => decide(verifier, submitted, approve)), { status: 409 });
    db.prepare('DELETE FROM users WHERE id = ?').run(verifier.session.userId);
    assert.equal(decision(id).verifier_name, 'Synthetic verifier');
    assert.throws(() => transaction(() => decide(verifier, submitted, approve)), { status: 403 });
});

test('a named contributor, revoked verifier and stale revision cannot decide', () => {
    const id = draft();
    const author = addAdmin('Synthetic author', 1);
    const contributor = addAdmin('Synthetic contributor', 1);
    const independent = addAdmin('Synthetic independent auditor', 1);
    db.prepare('INSERT INTO clinical_contributors (visit_id, admin_id) VALUES (?, ?)').run(id, contributor.session.userId);
    transaction(() => submit(author, id, value));
    const submitted = visit(id);
    for (const actor of [author, contributor]) {
        assert.throws(() => transaction(() => decide(actor, submitted, approve)), { status: 403 });
    }
    assert.throws(() => transaction(() => decide(independent, submitted, { ...approve, independent: false })), { status: 400 });
    assert.throws(() => transaction(() => decide(independent, submitted, { ...approve, revision: 2 })), { status: 409 });
    db.prepare('UPDATE users SET can_verify = 0 WHERE id = ?').run(independent.session.userId);
    assert.throws(() => transaction(() => decide(independent, submitted, approve)), { status: 403 });
    assert.equal(decision(id), undefined);
});

test('rejection requires a reason and an audit failure rolls back decision and state', () => {
    const id = draft();
    const verifier = addAdmin('Synthetic rejection verifier', 1);
    transaction(() => submit({}, id, value));
    const submitted = visit(id);
    const rejected = { decision: 'rejected', revision: 1, independent: true };
    assert.throws(() => transaction(() => decide(verifier, submitted, rejected)), { status: 400 });
    const reason = 'Synthetic reason stays in the clinical record';
    db.exec(`CREATE TRIGGER test_reject_audit BEFORE INSERT ON audit_events WHEN NEW.action='clinical.rejected'
        BEGIN SELECT RAISE(ABORT,'Synthetic audit failure'); END`);
    try {
        assert.throws(() => transaction(() => decide(verifier, submitted, { ...rejected, reason })), /Synthetic audit failure/);
        assert.equal(visit(id).review_state, 'pending_verification');
        assert.equal(decision(id), undefined);
    } finally { db.exec('DROP TRIGGER test_reject_audit'); }
    assert.equal(transaction(() => decide(verifier, submitted, { ...rejected, reason })).review_state, 'rejected');
    assert.equal(decision(id).reason, reason);
    const audit = db.prepare(`SELECT metadata_json FROM audit_events WHERE action = 'clinical.rejected' AND entity_id = ?`).get(String(id));
    assert.deepEqual(JSON.parse(audit.metadata_json), { revision: 1 });
});
