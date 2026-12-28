'use strict';

const db = require('../db');
const audit = require('./audit');
const { authorized } = require('./clinical-access');

function fail(status, message) {
    throw Object.assign(new Error(message), { status, expose: true });
}

function requireTransaction() {
    if (!db.auditTransactionActive) throw new Error('Clinical review requires a business transaction.');
}

function validateSnapshot(values) {
    if (!Array.isArray(values)) throw new Error('Invalid clinical revision snapshot.');
    const ids = new Set();
    for (const row of values) {
        if (!row || !Number.isSafeInteger(row.parameter_id) || row.parameter_id < 1 || ids.has(row.parameter_id) ||
            typeof row.value !== 'string' || !row.value.trim() || row.value.length > 500) {
            throw new Error('Invalid clinical revision snapshot.');
        }
        ids.add(row.parameter_id);
    }
}

function submit(req, visitId, values) {
    requireTransaction();
    validateSnapshot(values);
    const revision = 1;
    const now = new Date().toISOString();
    const author = audit.actor(req);
    const identity = author.id == null ? null : db.prepare('SELECT id, username FROM users WHERE id = ?').get(author.id);
    const changed = db.prepare(`UPDATE visits SET review_state = 'pending_verification', review_revision = ?
        WHERE id = ? AND status = 'completed' AND review_state = 'draft' AND review_revision = 0`).run(revision, visitId);
    if (changed.changes !== 1) fail(409, 'Results have already been submitted or the visit is unavailable. Reload the visit.');
    db.prepare(`INSERT INTO clinical_revisions (visit_id, revision, values_json, submitted_at, author_id, author_name, reason)
        VALUES (?, ?, ?, ?, ?, ?, NULL)`)
        .run(visitId, revision, JSON.stringify(values), now, identity?.id ?? null, identity?.username ?? null);
    audit.append(req, 'clinical.submitted', visitId, { revision });
    return revision;
}

function decide(req, visit, body) {
    requireTransaction();
    const verifier = authorized(req);
    if (!verifier) fail(403, 'Clinical authorization is required.');
    const { decision, revision, independent } = body ?? {};
    if (!['approved', 'rejected'].includes(decision) || !Number.isSafeInteger(revision) || revision < 1) {
        fail(400, 'A decision and the current result revision are required.');
    }
    if (independent !== true) fail(400, 'Confirm that you did not enter or revise these results.');
    const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
    if ((decision === 'rejected' && !reason) || reason.length > 500 || (body.reason != null && typeof body.reason !== 'string')) {
        fail(400, 'Provide a rejection reason of up to 500 characters.');
    }
    if (!visit) fail(404, 'Visit not found.');
    if (visit.status !== 'completed' || visit.review_state !== 'pending_verification' || visit.review_revision !== revision) {
        fail(409, 'This result revision is no longer pending verification. Reload the visit.');
    }
    const record = db.prepare('SELECT author_id, values_json FROM clinical_revisions WHERE visit_id = ? AND revision = ?').get(visit.id, revision);
    if (!record) throw new Error('Pending clinical revision is missing.');
    validateSnapshot(JSON.parse(record.values_json));
    const contributor = revision === 1 && db.prepare('SELECT 1 FROM clinical_contributors WHERE visit_id = ? AND admin_id = ?').get(visit.id, verifier.id);
    if (record.author_id === verifier.id || contributor) {
        fail(403, 'An independently authorized verifier must review these results.');
    }

    const changed = db.prepare(`UPDATE visits SET review_state = ? WHERE id = ? AND status = 'completed'
        AND review_state = 'pending_verification' AND review_revision = ?`).run(decision, visit.id, revision);
    if (changed.changes !== 1) fail(409, 'This result revision is no longer pending verification. Reload the visit.');

    const now = new Date().toISOString();
    db.prepare(`INSERT INTO clinical_decisions (visit_id, revision, decision, reason, verifier_id, verifier_name, decided_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(visit.id, revision, decision, decision === 'rejected' ? reason : null, verifier.id, verifier.username, now);
    // Free-text reasons and clinical values belong in the clinical record only.
    audit.append(req, `clinical.${decision}`, visit.id, { revision });
    return { review_state: decision, review_revision: revision,
        verification: decision === 'approved' ? { name: verifier.username, at: now } : null };
}

function revise(req, visit, { revision, reason, results }, validateValue) {
    requireTransaction();
    const author = authorized(req);
    if (!author) fail(403, 'Clinical authorization is required.');
    if (!visit) fail(404, 'Visit not found.');
    if (visit.status !== 'completed' || !['approved', 'rejected'].includes(visit.review_state) || revision !== visit.review_revision) {
        fail(409, 'Only the latest approved or rejected results can be revised. Reload the visit.');
    }
    const record = db.prepare('SELECT values_json FROM clinical_revisions WHERE visit_id = ? AND revision = ?').get(visit.id, revision);
    if (!record) throw new Error('Clinical revision is missing.');
    const values = JSON.parse(record.values_json);
    validateSnapshot(values);
    const updates = new Map();
    for (const { parameter_id, value } of results) {
        if (updates.has(parameter_id)) fail(400, 'A result parameter was submitted more than once.');
        try { updates.set(parameter_id, validateValue(parameter_id, value)); }
        catch (err) { fail(400, err.message); }
    }
    const revised = values.map(row => ({ ...row, value: updates.get(row.parameter_id) ?? row.value }));
    if (revised.every((row, index) => row.value === values[index].value)) fail(400, 'Change at least one result value.');
    validateSnapshot(revised);
    const nextRevision = revision + 1;
    const changed = db.prepare(`UPDATE visits SET review_state = 'pending_verification', review_revision = ?
        WHERE id = ? AND status = 'completed' AND review_state = ? AND review_revision = ?`)
        .run(nextRevision, visit.id, visit.review_state, revision);
    if (changed.changes !== 1) fail(409, 'This result revision changed. Reload the visit.');
    db.prepare(`INSERT INTO clinical_revisions (visit_id, revision, values_json, submitted_at, author_id, author_name, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?)`)
        .run(visit.id, nextRevision, JSON.stringify(revised), new Date().toISOString(), author.id, author.username, reason);
    audit.append(req, 'clinical.revised', visit.id, { revision: nextRevision });
    return { review_state: 'pending_verification', review_revision: nextRevision };
}

module.exports = { submit, decide, revise };
