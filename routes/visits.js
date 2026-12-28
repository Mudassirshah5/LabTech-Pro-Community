const express = require('express');
const { createHash } = require('node:crypto');
const router = express.Router();
const db = require('../db');
const audit = require('../utils/audit');
const { publicParameter, readDefinition } = require('../utils/clinical-definition');
const { validateResultValue } = require('../utils/clinical-result-types');
const { selectRange } = require('../utils/demographic-ranges');
const { confirmationForPatient } = require('./patients');
const { requireClinical, authorized } = require('../utils/clinical-access');
const review = require('../utils/clinical-review');
const clock = require('../utils/lab-clock');
const ledger = require('../utils/payment-ledger');
const { generatePin } = require('../utils/pin');
const { requireAuth } = require('./auth');
const { validateBody, validateIdParam, validateQuery } = require('../utils/validate');
const { pageQuery, recordPage, pageResult, sendPageError } = require('../utils/record-pages');
const { dateRule, validateVisitFilters, listVisits, presentVisit, resultLock, reportEligible } = require('../utils/visit-list');
const requestIdPattern = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

const paymentIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function getVisitWithResultLock(id) {
    return db.prepare(`SELECT v.*, (${resultLock}) AS results_locked, (${reportEligible}) AS can_issue_final_report FROM visits v WHERE v.id = ?`).get(id);
}

const { minorUnits, subtotalMinor, discountedTotal } = require('../public/js/money');

function billingCheck(calculate) {
    try { return calculate(); }
    catch (err) {
        err.status = 400;
        err.expose = true;
        throw err;
    }
}

function storedTotal(visit, discount = visit.discount) {
    const rows = db.prepare('SELECT price_at_time FROM visit_tests WHERE visit_id = ?').all(visit.id);
    return billingCheck(() => discountedTotal(rows.map(row => row.price_at_time), discount));
}

function getResultSlots(visitId) {
    // The catalog does not distinguish optional parameters. All configured slots
    // are required and tests without parameters contribute no slots.
    const rows = db.prepare(`
        SELECT p.parameter_id AS id, p.unit, p.clinical_definition, r.id AS result_id, r.value
        FROM visit_tests vt JOIN visit_parameter_history p ON p.visit_test_id = vt.id
        LEFT JOIN results r ON r.parameter_id = p.parameter_id AND r.visit_id = vt.visit_id
        WHERE vt.visit_id = ?
        ORDER BY p.parameter_id, r.id
    `).all(visitId);
    const slots = new Map();
    for (const row of rows) {
        const value = row.value?.trim() || null;
        if (!slots.has(row.id) || (!slots.get(row.id).value && value)) {
            slots.set(row.id, { ...row, value });
        }
    }
    return slots;
}

function missingParameterIds(slots) {
    return Array.from(slots.values()).filter(slot => !slot.value).map(slot => slot.id);
}

function checkCompletion(visitId, slots) {
    const missing = missingParameterIds(slots);
    if (missing.length) {
        return { error: 'Enter all required results before completing the visit.', missing_parameter_ids: missing };
    }
    if (!slots.size && !db.prepare('SELECT 1 FROM visit_tests WHERE visit_id = ? LIMIT 1').get(visitId)) {
        return { error: 'A visit needs at least one ordered test before it can be completed.', missing_parameter_ids: [] };
    }
    return null;
}

function findCreation(requestId) {
    return db.prepare(`
        SELECT v.id AS visitId, v.pin, v.status, c.request_hash
        FROM visit_creation_requests c JOIN visits v ON v.id = c.visit_id
        WHERE c.request_id = ?
    `).get(requestId);
}

// Called inside the same transaction as validation and result or billing writes.
function completeVisit(req, visitId, manual = false) {
    const updated = db.prepare("UPDATE visits SET status = 'completed' WHERE id = ? AND status = 'pending'").run(visitId);
    if (!updated.changes) return;
    db.prepare(`
        UPDATE tests SET times_ordered = times_ordered + 1
        WHERE id IN (SELECT test_id FROM visit_tests WHERE visit_id = ?)
    `).run(visitId);
    audit.append(req, 'visit.completed', visitId);
    if (manual) audit.append(req, 'visit.status_changed', visitId);
}

function submitForVerification(req, visit, slots) {
    completeVisit(req, visit.id);
    const values = Array.from(slots.values(), ({ id, value }) => ({ parameter_id: id, value }));
    review.submit(req, visit.id, values);
}

function recordContributor(req, visitId) {
    const { id } = audit.actor(req);
    if (!id) return;
    const exists = db.prepare('SELECT 1 FROM clinical_contributors WHERE visit_id = ? AND admin_id = ?').get(visitId, id);
    if (!exists) db.prepare('INSERT INTO clinical_contributors VALUES (?, ?)').run(visitId, id);
}

function voidVisit(req, visit) {
    if (visit.status === 'voided') return { status: 200, body: visit };
    if (!['pending', 'completed'].includes(visit.status)) {
        return { status: 409, body: { error: 'Unrecognized visit status. Review the record before changing it.' } };
    }
    db.prepare("UPDATE visits SET status = 'voided' WHERE id = ?").run(visit.id);
    audit.append(req, 'visit.voided', visit.id);
    audit.append(req, 'visit.status_changed', visit.id);
    return { status: 200, body: { ...visit, status: 'voided' } };
}

// GET /api/visits?status=pending|completed|voided&patient_id= â€” list visits
router.get('/', validateQuery({
    ...pageQuery,
    status: { type: 'string', enum: ['pending', 'completed', 'voided'] },
    active: { type: 'string', enum: ['true'] },
    patient_id: { type: 'string', pattern: /^[1-9]\d*$/ },
    search: { type: 'string', trim: true, maxLength: 120 },
    start: dateRule,
    end: dateRule,
    sort: { type: 'string', enum: ['newest', 'oldest'] },
    payment: { type: 'string', enum: ['due', 'paid'] },
}, validateVisitFilters), (req, res, next) => {
    try {
        const page = recordPage('visits', req.query);
        const rows = listVisits(req.query, page);
        res.set('Cache-Control', 'no-store');
        if (!page) return res.json(rows.map(presentVisit));
        const { items, next_cursor } = pageResult(page, rows, visit => visit.page_time);
        res.json({ items: items.map(presentVisit), next_cursor });
    } catch (err) {
        sendPageError(err, res, next);
    }
});

// Recover a visit when the New Entry tab was reloaded during a save.
router.get('/creation/:requestId', (req, res, next) => {
    try {
        if (!requestIdPattern.test(req.params.requestId)) return res.status(400).json({ error: 'Invalid visit request ID.' });
        const visit = findCreation(req.params.requestId);
        if (!visit) return res.status(404).json({ error: 'No visit was saved for this request.' });
        const { visitId, pin, status } = visit;
        res.json({ visitId, pin, status });
    } catch (err) {
        next(err);
    }
});

function visitDetails(visit, snapshot, decision) {
    const patient = db.prepare('SELECT v.patient_id AS id, p.name, p.age, p.gender, p.contact, p.reconstructed FROM visit_patient_history p JOIN visits v ON v.id = p.visit_id WHERE p.visit_id = ?').get(visit.id);

    const visitTests = db
        .prepare(
            `SELECT vt.id AS visit_test_id, vt.test_id, t.name, vt.price_at_time
             FROM visit_tests vt JOIN visit_test_history t ON t.visit_test_id = vt.id
             WHERE vt.visit_id = ? ORDER BY vt.id`
        )
        .all(visit.id);

    const paramStmt = db.prepare('SELECT parameter_id AS id, name, unit, normal_range, clinical_definition FROM visit_parameter_history WHERE visit_test_id = ? ORDER BY parameter_id');
    const resultStmt = db.prepare('SELECT value FROM results WHERE visit_id = ? AND parameter_id = ?');
    const revisionValues = snapshot ? new Map(JSON.parse(snapshot.values_json).map(row => [row.parameter_id, row.value])) : null;
    const pendingSlots = visit.status === 'pending' ? getResultSlots(visit.id) : null;

    const tests = visitTests.map((vt) => {
        const parameters = paramStmt.all(vt.visit_test_id).map((param) => {
            const resultRow = pendingSlots ? pendingSlots.get(param.id) : resultStmt.get(visit.id, param.id);
            return publicParameter({ ...param, value: revisionValues ? revisionValues.get(param.id) ?? null : resultRow?.value ?? null });
        });
        return {
            test_id: vt.test_id,
            name: vt.name,
            price_at_time: vt.price_at_time,
            parameters,
        };
    });
    return {
        ...visit, patient, tests, revision: snapshot?.revision ?? 0,
        verification: decision?.decision === 'approved' ? { name: decision.verifier_name, at: decision.decided_at } : null,
        amended: Boolean(snapshot && db.prepare(`SELECT 1 FROM clinical_decisions
            WHERE visit_id = ? AND revision < ? AND decision = 'approved' LIMIT 1`).get(visit.id, snapshot.revision)),
        historical_metadata_reconstructed: Boolean(patient.reconstructed),
    };
}

function currentRevision(visit) {
    return db.prepare('SELECT * FROM clinical_revisions WHERE visit_id = ? AND revision = ?').get(visit.id, visit.review_revision);
}

function decisionFor(visitId, revision) {
    return db.prepare('SELECT * FROM clinical_decisions WHERE visit_id = ? AND revision = ?').get(visitId, revision);
}

router.get('/clinical-queue', requireClinical, validateQuery(pageQuery), (req, res, next) => {
    try {
        const page = recordPage('clinical-queue', req.query);
        const visits = db.prepare(`SELECT v.id, v.pin, p.name AS patient_name, v.review_state, v.review_revision AS revision
            FROM visits v JOIN visit_patient_history p ON p.visit_id = v.id
            WHERE v.status = 'completed' AND v.review_state IN ('pending_verification','rejected') AND v.id > ?
            ORDER BY v.id LIMIT ?`).all(page?.after?.[1] ?? 0, page ? page.size + 1 : -1);
        if (!page) return res.set('Cache-Control', 'no-store').json({ visits });
        const { items, next_cursor } = pageResult(page, visits, () => '');
        res.set('Cache-Control', 'no-store').json({ visits: items, next_cursor });
    } catch (err) {
        sendPageError(err, res, next);
    }
});

router.get('/:id/final-report', validateIdParam('id'), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
        const visit = getVisitWithResultLock(req.params.id);
        if (!visit) return res.status(404).json({ error: 'Visit not found.' });
        if (visit.status === 'voided') return res.status(409).json({ code: 'VISIT_VOIDED', error: 'This visit was voided.' });
        const requested = req.query.revision;
        if (requested !== undefined && (typeof requested !== 'string' || !/^[1-9]\d{0,8}$/.test(requested))) {
            return res.status(400).json({ error: 'Invalid report revision.' });
        }
        if (requested === undefined && !visit.can_issue_final_report) {
            return res.status(409).json({ code: 'REPORT_NOT_FINAL', error: 'This visit is pending entry or clinical verification.' });
        }
        if (visit.review_state === 'legacy' && visit.status === 'completed' && requested === undefined) {
            return res.json({ ...visitDetails(visit), historical_version: false });
        }
        const revision = requested === undefined ? visit.review_revision : Number(requested);
        const decision = decisionFor(visit.id, revision);
        const snapshot = db.prepare('SELECT * FROM clinical_revisions WHERE visit_id = ? AND revision = ?').get(visit.id, revision);
        if (visit.status !== 'completed' || !snapshot || decision?.decision !== 'approved') {
            return res.status(409).json({ code: 'REPORT_NOT_FINAL', error: 'This version has no verified final report.' });
        }
        res.json({ ...visitDetails(visit, snapshot, decision),
            historical_version: visit.review_state !== 'approved' || revision !== visit.review_revision });
    } catch (err) { next(err); }
});

router.get('/:id', validateIdParam('id'), (req, res, next) => {
    try {
        const visit = getVisitWithResultLock(req.params.id);
        if (!visit) return res.status(404).json({ error: 'Visit not found' });
        const snapshot = currentRevision(visit);
        res.set('Cache-Control', 'no-store').json(visitDetails(visit, snapshot, decisionFor(visit.id, visit.review_revision)));
    } catch (err) { next(err); }
});

router.post('/:id/review', requireClinical, validateIdParam('id'), validateBody({
    decision: { type: 'string', required: true, enum: ['approved', 'rejected'] },
    reason: { type: 'string', trim: true, minLength: 1, maxLength: 500 },
    revision: { type: 'integer', required: true, min: 1 },
    independent: { type: 'boolean', required: true },
}), (req, res, next) => {
    try {
        const decision = db.transaction(() => review.decide(req, getVisitWithResultLock(req.params.id), req.body))();
        res.json(decision);
    } catch (err) {
        if (err.expose) return res.status(err.status).json({ error: err.message });
        next(err);
    }
});

router.get('/:id/clinical-history', requireClinical, validateIdParam('id'), (req, res) => {
    if (!getVisitWithResultLock(req.params.id)) return res.status(404).json({ error: 'Visit not found.' });
    const versions = db.prepare(`SELECT r.revision, r.submitted_at, r.author_name, r.reason, r.values_json,
        d.decision, d.reason AS decision_reason, d.decided_at, d.verifier_name
        FROM clinical_revisions r LEFT JOIN clinical_decisions d USING (visit_id, revision)
        WHERE r.visit_id = ? ORDER BY r.revision DESC`).all(req.params.id);
    res.set('Cache-Control', 'no-store').json({
        versions: versions.map(({ values_json, ...record }) => ({ ...record, values: JSON.parse(values_json) })),
    });
});

router.post('/:id/revise', requireClinical, validateIdParam('id'), validateBody({
    revision: { type: 'integer', required: true, min: 1 },
    reason: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 500 },
    results: { type: 'array', required: true, minItems: 1, maxItems: 500, items: { type: 'object', fields: {
        parameter_id: { type: 'integer', required: true, min: 1 },
        value: { type: 'string', required: true, trim: true, minLength: 1, maxLength: 500, allowFiniteNumber: true, preserveFiniteNumber: true },
    } } },
}), (req, res, next) => {
    try {
        const revised = db.transaction(() => {
            const visit = getVisitWithResultLock(req.params.id);
            const slots = visit ? getResultSlots(visit.id) : new Map();
            return review.revise(req, visit, req.body, (id, value) => {
                const slot = slots.get(id);
                if (!slot) throw new Error('Result parameter was not ordered for this visit.');
                return validateResultValue(readDefinition(slot.clinical_definition, slot.unit), value);
            });
        })();
        res.status(201).json(revised);
    } catch (err) {
        if (err.expose) return res.status(err.status).json({ error: err.message });
        next(err);
    }
});

// POST /api/visits â€” create visit
// body: { patient_id, test_ids: [...], discount, paid_amount, referred_by, specimen }
router.post('/', validateBody({
    request_id: { type: 'string', pattern: requestIdPattern },
    patient_confirmation: { type: 'string', pattern: /^[0-9a-f]{64}$/ },
    patient_id: { type: 'integer', required: true, min: 1 },
    test_ids: {
        type: 'array',
        required: true,
        minItems: 1,
        maxItems: 100,
        items: { type: 'integer', min: 1 },
    },
    discount: { type: 'number', money: true, min: 0, max: 1000000 },
    paid_amount: { type: 'number', money: true, min: 0, max: 1000000 },
    referred_by: { type: 'string', nullable: true, trim: true, maxLength: 120 },
    specimen: { type: 'string', nullable: true, trim: true, maxLength: 120 },
}), (req, res) => {
    const { request_id, patient_id, test_ids, discount, paid_amount, referred_by, specimen } = req.body;

    try {
        const refBy = typeof referred_by === 'string' && referred_by.trim() ? referred_by.trim() : null;
        const spec = typeof specimen === 'string' && specimen.trim() ? specimen.trim() : null;

        const result = db.transaction(() => {
            const requestHash = request_id ? createHash('sha256').update(JSON.stringify(req.body)).digest('hex') : null;
            const previous = request_id ? findCreation(request_id) : null;
            if (previous) {
                if (previous.request_hash !== requestHash) {
                    const err = new Error('This visit request was already used with other details.');
                    err.expose = true;
                    err.status = 409;
                    throw err;
                }
                return { visitId: previous.visitId, pin: previous.pin, status: previous.status, replayed: true };
            }
            if (new Set(test_ids).size !== test_ids.length) {
                throw Object.assign(new Error('Select each laboratory test only once per visit.'), { expose: true, status: 400 });
            }
            const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(patient_id);
            if (!patient) throw Object.assign(new Error('Patient not found'), { expose: true, status: 404 });
            if (req.body.patient_confirmation && confirmationForPatient(patient) !== req.body.patient_confirmation) {
                throw Object.assign(new Error('Patient details changed. Review and confirm the patient before resubmitting.'), { expose: true, status: 409 });
            }
            if (paid_amount > 0) {
                if (!paymentIdPattern.test(request_id ?? '')) {
                    throw Object.assign(new Error('A valid UUID request_id is required for an initial payment.'), { expose: true, status: 400 });
                }
                if (db.prepare('SELECT 1 FROM payment_requests WHERE request_id = ?').get(request_id)) {
                    throw Object.assign(new Error('Payment request ID already used.'), { expose: true, status: 409 });
                }
            }
            const testStmt = db.prepare('SELECT * FROM tests WHERE id = ? AND retired = 0');
            const items = test_ids.map((tid) => {
                const t = testStmt.get(tid);
                if (!t) {
                    const err = new Error(`Test id ${tid} not found`);
                    err.expose = true;
                    err.status = 400;
                    throw err;
                }
                return t;
            });

            const prices = items.map(test => test.price);
            const subtotal = billingCheck(() => subtotalMinor(prices)) / 100;
            const discountAmount = discount ?? 0;
            const total = billingCheck(() => discountedTotal(prices, discountAmount));
            const initialPayment = paid_amount ?? 0;
            if (initialPayment > total) {
                const err = new Error('Initial payment exceeds the visit total.');
                err.expose = true;
                err.status = 400;
                throw err;
            }
            const now = new Date(Date.now());
            const calendar = clock.calendar(now);
            const pin = generatePin(calendar.today);

            const visitInfo = db
                .prepare(
                    `INSERT INTO visits (patient_id, pin, discount, total_amount, paid_amount, status, referred_by, specimen, created_at, business_date, recorded_timezone)
                     VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?)`
                )
                .run(patient_id, pin, discountAmount, total, initialPayment, refBy, spec,
                    now.toISOString().slice(0, 19).replace('T', ' '), calendar.today, calendar.timezone);

            const visitId = visitInfo.lastInsertRowid;
            audit.append(req, 'visit.created', visitId);

            const insertVisitTest = db.prepare(
                'INSERT INTO visit_tests (visit_id, test_id, price_at_time) VALUES (?, ?, ?)'
            );
            const orderedParameters = db.prepare('SELECT parameter_id, unit, clinical_definition FROM visit_parameter_history WHERE visit_test_id = ?');
            const freezeRange = db.prepare('UPDATE visit_parameter_history SET normal_range = ? WHERE visit_test_id = ? AND parameter_id = ?');
            for (const test of items) {
                const orderId = insertVisitTest.run(visitId, test.id, test.price).lastInsertRowid;
                for (const param of orderedParameters.all(orderId)) {
                    const { demographic_ranges: ranges } = readDefinition(param.clinical_definition, param.unit);
                    if (ranges.length) freezeRange.run(selectRange(ranges, patient), orderId, param.parameter_id);
                }
            }
            if (initialPayment > 0) {
                ledger.collect(req, visitId, request_id, minorUnits(initialPayment), now);
            }
            if (request_id) {
                db.prepare('INSERT INTO visit_creation_requests (request_id, request_hash, visit_id) VALUES (?, ?, ?)')
                    .run(request_id, requestHash, visitId);
            }

            return {
                visitId,
                pin,
                subtotal,
                discount: discountAmount,
                total,
                referred_by: refBy,
                specimen: spec,
                items: items.map((t) => ({ test_id: t.id, name: t.name, price: t.price })),
            };
        })();

        res.status(result.replayed ? 200 : 201).json(result);
    } catch (err) {
        if (err.expose) {
            return res.status(err.status || 400).json({ error: err.message });
        }
        console.error('Failed to create visit:', err.message);
        res.status(500).json({ error: 'Failed to create visit.' });
    }
});

// PATCH /api/visits/:id â€” update paid_amount / discount (recalculates total)
router.patch('/:id', requireAuth, validateIdParam('id'), validateBody({
    paid_amount: { type: 'number', money: true, min: 0, max: 1000000 },
    discount: { type: 'number', money: true, min: 0, max: 1000000 },
    reason: { type: 'string', trim: true, minLength: 1, maxLength: 500 },
    expected_paid_minor: { type: 'integer' },
    expected_discount_minor: { type: 'integer' },
    status: { type: 'string', enum: ['pending', 'completed', 'voided'] },
}), (req, res, next) => {
    try {
        const outcome = db.transaction(() => {
            const visit = db.prepare('SELECT * FROM visits WHERE id = ?').get(req.params.id);
            if (!visit) return { status: 404, body: { error: 'Visit not found' } };

            const { paid_amount, discount, status, reason, expected_paid_minor, expected_discount_minor } = req.body;
            const editsBilling = paid_amount !== undefined || discount !== undefined;
            if (editsBilling && (status === 'voided' || visit.status === 'voided')) {
                return { status: 409, body: { error: 'Voiding preserves the recorded payment and discount.' } };
            }
            if (status === 'voided') return voidVisit(req, visit);
            if (!['pending', 'completed', 'voided'].includes(visit.status)) {
                return { status: 409, body: { error: 'Unrecognized visit status. Review the record before changing it.' } };
            }
            if (status === visit.status && !editsBilling) return { status: 200, body: visit };
            if ((status === 'pending' && visit.status !== 'pending') || (status === 'completed' && visit.status === 'voided')) {
                return { status: 409, body: { error: 'Completed and voided visits cannot be reopened.' } };
            }
            let completionSlots;
            if (status === 'completed' && visit.status !== 'completed') {
                completionSlots = getResultSlots(visit.id);
                const error = checkCompletion(visit.id, completionSlots);
                if (error) return { status: 409, body: error };
            }

            const newDiscount = discount ?? visit.discount;
            const discountChanged = discount !== undefined && newDiscount !== visit.discount;
            let newTotal = visit.total_amount;
            if (editsBilling) {
                newTotal = storedTotal(visit, newDiscount);
                if (!discountChanged && newTotal !== visit.total_amount) {
                    return { status: 409, body: { error: 'Recorded total differs from the stored prices and discount. Review billing before editing.' } };
                }
            }
            const newPaid = paid_amount ?? visit.paid_amount;
            if (editsBilling && billingCheck(() => minorUnits(newPaid, 'Recorded payment') > minorUnits(newTotal, 'Visit total'))) {
                return { status: 400, body: { error: 'Recorded payment exceeds the visit total.' } };
            }

            if (editsBilling) {
                const beforePaid = ledger.requireReconciliation(visit);
                const beforeDiscount = ledger.exactMinor(visit.discount);
                if ((expected_paid_minor !== undefined && expected_paid_minor !== beforePaid) ||
                    (expected_discount_minor !== undefined && expected_discount_minor !== beforeDiscount)) {
                    return { status: 409, body: { error: 'Billing changed after this record was opened. Reload it before correcting a balance.' } };
                }
                const now = new Date(Date.now());
                const paymentChanged = paid_amount !== undefined && newPaid !== visit.paid_amount;
                if (paymentChanged) {
                    ledger.correct(req, visit, 'payment_correction', beforePaid, minorUnits(newPaid), reason, now);
                }
                if (discountChanged) {
                    ledger.correct(req, visit, 'discount_correction', beforeDiscount, minorUnits(newDiscount), reason, now);
                }
                if (paymentChanged || discountChanged) {
                    db.prepare('UPDATE visits SET discount = ?, total_amount = ?, paid_amount = ? WHERE id = ?')
                        .run(newDiscount, newTotal, newPaid, visit.id);
                }
            }
            if (completionSlots) {
                submitForVerification(req, visit, completionSlots);
                audit.append(req, 'visit.status_changed', visit.id);
            }

            return { status: 200, body: db.prepare('SELECT * FROM visits WHERE id = ?').get(visit.id) };
        })();
        res.status(outcome.status).json(outcome.body);
    } catch (err) {
        next(err);
    }
});

// POST /api/visits/:id/pay â€” record a payment towards the visit balance
// Each collection has a UUID. Uncertain retries must reuse it.
router.post('/:id/pay', validateIdParam('id'), validateBody({
    request_id: { type: 'string', required: true, maxLength: 36, pattern: paymentIdPattern },
    amount: { type: 'number', money: true, required: true, min: 0.01, max: 1000000 },
}), (req, res, next) => {
    try {
        const outcome = db.transaction(() => {
            const { amount, request_id } = req.body;
            const payment = minorUnits(amount);
            const receipt = db.prepare('SELECT visit_id, amount_minor FROM payment_requests WHERE request_id = ?').get(request_id);
            if (receipt && (receipt.visit_id !== req.params.id || receipt.amount_minor !== payment)) {
                return { status: 409, body: { error: 'Payment request ID already used for a different visit or amount.' } };
            }
            const visit = db.prepare('SELECT * FROM visits WHERE id = ?').get(req.params.id);
            if (!visit) return { status: 404, body: { error: 'Visit not found' } };
            if (receipt) {
                return { status: 200, body: {
                    success: true, replayed: true, visit, amount_paid: amount, new_paid_total: visit.paid_amount,
                    remaining_balance: Math.round((visit.total_amount - visit.paid_amount) * 100) / 100,
                } };
            }
            if (!['pending', 'completed'].includes(visit.status)) {
                return { status: 400, body: { error: 'Payments require a pending or completed visit.' } };
            }
            const total = billingCheck(() => minorUnits(visit.total_amount, 'Recorded total'));
            const paid = ledger.requireReconciliation(visit);
            if (paid < 0) return { status: 409, body: { error: 'Recorded payments require an administrator correction before collecting payment.' } };
            if (storedTotal(visit) !== visit.total_amount || paid > total) {
                return { status: 409, body: { error: 'Recorded billing is inconsistent. Review this visit before collecting payment.' } };
            }
            if (payment > total - paid) {
                return { status: 400, body: { error: 'Payment exceeds the remaining balance.' } };
            }
            const newPaid = (paid + payment) / 100;
            db.prepare('UPDATE visits SET paid_amount = ? WHERE id = ?').run(newPaid, visit.id);
            ledger.collect(req, visit.id, request_id, payment);
            return { status: 200, body: {
                success: true, replayed: false, visit: { ...visit, paid_amount: newPaid }, amount_paid: amount,
                new_paid_total: newPaid, remaining_balance: (total - paid - payment) / 100,
            } };
        })();
        res.status(outcome.status).json(outcome.body);
    } catch (err) {
        next(err);
    }
});

// POST /api/visits/:id/void â€” mark a visit as voided
router.post('/:id/void', requireAuth, validateIdParam('id'), (req, res, next) => {
    try {
        const outcome = db.transaction(() => {
            const visit = db.prepare('SELECT * FROM visits WHERE id = ?').get(req.params.id);
            return visit ? voidVisit(req, visit) : { status: 404, body: { error: 'Visit not found' } };
        })();
        res.status(outcome.status).json(outcome.body);
    } catch (err) {
        next(err);
    }
});

// POST /api/visits/:id/results â€” save result values for a visit
// body: { results: [{ parameter_id, value }, ...] }
router.post('/:id/results', validateIdParam('id'), validateBody({
    results: {
        type: 'array',
        required: true,
        maxItems: 500,
        items: {
            type: 'object',
            fields: {
                parameter_id: { type: 'integer', required: true, min: 1 },
                value: { type: 'string', allowFiniteNumber: true, preserveFiniteNumber: true, required: true, trim: true, minLength: 1, maxLength: 500 },
            },
        },
    },
}), (req, res) => {
    try {
        const outcome = db.transaction(() => {
            const visit = getVisitWithResultLock(req.params.id);
            if (!visit) return { status: 404, body: { error: 'Visit not found' } };
            if (visit.status === 'voided') {
                return { status: 409, body: { error: 'Cannot save results for a voided visit.' } };
            }

            if (!['pending', 'completed'].includes(visit.status)) {
                return { status: 409, body: { error: 'Unrecognized visit status. Results are read-only.' } };
            }
            const slots = getResultSlots(visit.id);
            const submitted = new Set();
            const newResults = [];
            for (const { parameter_id, value: submittedValue } of req.body.results) {
                const slot = slots.get(parameter_id);
                if (!slot || submitted.has(parameter_id)) {
                    return { status: 400, body: { error: 'A result parameter is duplicated or does not belong to this visit.' } };
                }
                submitted.add(parameter_id);
                let value;
                try { value = validateResultValue(readDefinition(slot.clinical_definition, slot.unit), submittedValue); }
                catch (err) { return { status: 400, body: { error: err.message } }; }
                if (slot.value === value) continue; // Safe retry after a lost response.
                if (slot.value || visit.results_locked) {
                    return { status: 409, body: { error: 'Recorded results are read-only. Reload the visit to see saved values.' } };
                }
                newResults.push({ slot, value });
            }

            if (visit.status === 'completed') {
                return { status: 200, body: { success: true, status: 'completed', missing_parameter_ids: [] } };
            }

            const insertResult = db.prepare('INSERT INTO results (visit_id, parameter_id, value) VALUES (?, ?, ?)');
            const fillBlankResult = db.prepare('UPDATE results SET value = ? WHERE id = ?');
            for (const { slot, value } of newResults) {
                if (slot.result_id === null) {
                    insertResult.run(visit.id, slot.id, value);
                } else {
                    fillBlankResult.run(value, slot.result_id);
                }
                slot.value = value;
            }

            if (newResults.length) {
                recordContributor(req, visit.id);
                audit.append(req, 'results.entered', visit.id, { count: newResults.length });
            }
            const error = checkCompletion(visit.id, slots);
            if (!error) {
                submitForVerification(req, visit, slots);
            }
            return {
                status: 200,
                body: { success: true, status: error ? 'pending' : 'completed', missing_parameter_ids: error?.missing_parameter_ids ?? [] },
            };
        })();
        res.status(outcome.status).json(outcome.body);
    } catch (err) {
        console.error('Failed to save results:', err.message);
        res.status(500).json({ error: 'Failed to save results.' });
    }
});

module.exports = router;
