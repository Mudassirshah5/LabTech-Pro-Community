'use strict';

const db = require('../db');
const audit = require('./audit');
const clock = require('./lab-clock');

function ledgerError(message, status = 409) {
    return Object.assign(new Error(message), { status, expose: true });
}

function exactMinor(amount) {
    const minor = Math.round(amount * 100);
    return typeof amount === 'number' && Number.isSafeInteger(minor) && minor / 100 === amount ? minor : null;
}

function recordedPayment(visit) {
    const paid = exactMinor(visit.paid_amount);
    const { balance } = db.prepare(`SELECT COALESCE(SUM(delta_minor), 0) AS balance
        FROM payment_ledger WHERE visit_id = ? AND kind != 'discount_correction'`).get(visit.id);
    return { paid, balance, reconciled: paid !== null && paid === balance };
}

function requireReconciliation(visit) {
    const state = recordedPayment(visit);
    if (!state.reconciled) throw ledgerError('Recorded payments do not reconcile with the ledger. This visit requires manual billing review.');
    return state.paid;
}

function append(req, visitId, kind, delta, details = {}, now = new Date(Date.now())) {
    if (!db.auditTransactionActive) throw new Error('A ledger entry requires a billing transaction.');
    if (!Number.isSafeInteger(delta) || delta === 0) throw ledgerError('Ledger change exceeds the supported monetary precision.', 400);
    const actor = audit.actor(req);
    const person = actor.id === null ? null : db.prepare('SELECT username FROM users WHERE id = ?').get(actor.id);
    const { today, timezone } = clock.calendar(now);
    db.prepare(`INSERT INTO payment_ledger
        (visit_id, kind, delta_minor, previous_minor, occurred_at, business_date, recorded_timezone, actor_type, admin_id, admin_name, request_id, reason)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(visitId, kind, delta, details.previous ?? null, now.toISOString(), today, timezone,
            actor.type, actor.id, person?.username ?? null, details.requestId ?? null, details.reason ?? null);
}

function collect(req, visitId, requestId, amountMinor, now) {
    db.prepare('INSERT INTO payment_requests (request_id, visit_id, amount_minor) VALUES (?, ?, ?)').run(requestId, visitId, amountMinor);
    append(req, visitId, 'collection', amountMinor, { requestId }, now);
    audit.append(req, 'payment.collected', visitId, { amount_minor: amountMinor });
}

function correct(req, visit, kind, before, after, reason, now) {
    if (!reason) throw ledgerError('Enter a reason for the financial correction.', 400);
    if (before === null) throw ledgerError('The stored amount cannot be represented in minor units and requires manual billing review.');
    append(req, visit.id, kind, after - before, { previous: before, reason }, now);
    audit.append(req, kind === 'payment_correction' ? 'payment.adjusted' : 'discount.adjusted', visit.id, { new_minor: after });
}

function history(visit) {
    const entries = db.prepare(`SELECT id, kind, delta_minor, previous_minor, occurred_at, business_date, recorded_timezone,
            actor_type, admin_name, reason FROM payment_ledger WHERE visit_id = ? ORDER BY id`).all(visit.id);
    const { paid, balance, reconciled } = recordedPayment(visit);
    const billed = exactMinor(visit.total_amount);
    const discount = exactMinor(visit.discount);
    const active = ['pending', 'completed'].includes(visit.status);
    const reviewRequired = !reconciled || paid < 0 || billed === null || billed < paid ||
        discount === null || discount < 0 || (!active && visit.status !== 'voided');
    return {
        entries, reconciled, ledger_balance_minor: balance, paid_minor: paid, billed_minor: billed, discount_minor: discount,
        review_required: reviewRequired,
        outstanding_minor: !reviewRequired && active ? billed - paid : null,
    };
}

module.exports = { exactMinor, history, requireReconciliation, collect, correct };
