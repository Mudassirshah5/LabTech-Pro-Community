const express = require('express');
const { createHash } = require('node:crypto');
const router = express.Router();
const db = require('../db');
const audit = require('../utils/audit');
const { requireAuth } = require('./auth');
const { validateBody, validateIdParam, validateQuery } = require('../utils/validate');
const { pageQuery, recordPage, pageResult, sendPageError, timestampKey } = require('../utils/record-pages');
const { listVisits, presentVisit } = require('../utils/visit-list');
const { patientTrend } = require('../utils/patient-trends');

function nameKey(value) {
    return String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

function contactKey(value) {
    const text = String(value ?? '').normalize('NFKC').trim();
    return /^[0-9+().\s-]+$/.test(text) ? text.replace(/\D/g, '') : '';
}

db.function('patient_name_key', { deterministic: true }, nameKey);
db.function('patient_contact_key', { deterministic: true }, contactKey);

function digest(value) {
    return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// This fingerprint checks whether the operator reviewed the current profile.
// It is a consistency value, never an authentication credential.
function confirmationForPatient(patient) {
    return digest([patient.id, patient.name, patient.age, patient.gender, patient.contact]);
}

function presentPatient(patient) {
    const { page_time, ...record } = patient;
    return { ...record, identifier: `LAB-${patient.id}`, identity_version: confirmationForPatient(patient) };
}

// Exact identifiers take precedence. A name or phone query can match several patients.
router.get('/', validateQuery({
    ...pageQuery,
    search: { type: 'string', trim: true, maxLength: 100 },
}), (req, res, next) => {
    try {
        const { search } = req.query;
        const page = recordPage('patients', req.query);
        const recordedTime = timestampKey('created_at');
        const conditions = [];
        const args = [];
        if (page?.after) {
            conditions.push(`${recordedTime} <= ? AND (${recordedTime}, id) < (?, ?)`);
            args.push(page.after[0], ...page.after);
        }
        let order = `${recordedTime} DESC, id DESC`;
        let patients;
        const identifier = /^(?:LAB-|#)([1-9]\d*)$/i.exec(search ?? '');
        if (identifier) {
            const id = Number(identifier[1]);
            patients = !page?.after && Number.isSafeInteger(id) ? db.prepare('SELECT * FROM patients WHERE id = ?').all(id) : [];
        } else {
            if (search) {
                const name = nameKey(search);
                const phone = contactKey(search);
                conditions.push('(instr(patient_name_key(name), ?) > 0 OR (? >= 3 AND instr(patient_contact_key(contact), ?) > 0))');
                args.push(name, phone.length, phone);
                if (!page) {
                    order = 'CASE WHEN patient_name_key(name) = ? THEN 0 ELSE 1 END, ' + order;
                    args.push(name);
                }
            }
            const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
            patients = db.prepare(`SELECT *, ${recordedTime} AS page_time FROM patients ${where} ORDER BY ${order} LIMIT ?`).all(...args, page ? page.size + 1 : 50);
        }
        res.set('Cache-Control', 'no-store');
        if (!page) return res.json(patients.map(presentPatient));
        const { items, next_cursor } = pageResult(page, patients, p => p.page_time);
        res.json({ items: items.map(presentPatient), next_cursor });
    } catch (err) {
        sendPageError(err, res, next);
    }
});

// GET /api/patients/:id
router.get('/:id', validateIdParam('id'), (req, res, next) => {
    try {
        const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
        if (!patient) return res.status(404).json({ error: 'Patient not found' });
        res.set('Cache-Control', 'no-store').json(presentPatient(patient));
    } catch (err) {
        next(err);
    }
});

// GET /api/patients/:id/history — full visit history for a patient
router.get('/:id/history', validateIdParam('id'), validateQuery(pageQuery), (req, res, next) => {
    try {
        const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
        if (!patient) return res.status(404).json({ error: 'Patient not found' });
        const page = recordPage(`patient-history:${patient.id}`, req.query);
        if (page) {
            const rows = listVisits({ patient_id: patient.id }, page);
            const { items, next_cursor } = pageResult(page, rows, v => v.page_time);
            return res.set('Cache-Control', 'no-store').json({ patient: presentPatient(patient), visits: items.map(presentVisit), next_cursor });
        }

        const visits = db
            .prepare('SELECT * FROM visits WHERE patient_id = ? ORDER BY created_at DESC, id DESC')
            .all(patient.id);

        const testStmt = db.prepare(
            `SELECT t.name FROM visit_tests vt JOIN visit_test_history t ON t.visit_test_id = vt.id WHERE vt.visit_id = ?`
        );

        const visitsWithTests = visits.map((v) => ({
            ...v,
            tests: testStmt.all(v.id).map((r) => r.name),
        }));

        res.set('Cache-Control', 'no-store').json({
            patient: presentPatient(patient),
            visits: visitsWithTests,
        });
    } catch (err) {
        sendPageError(err, res, next);
    }
});

router.get('/:id/timeline', validateIdParam('id'), validateQuery({
    ...pageQuery, test: { type: 'string', trim: true, maxLength: 120 },
}), (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
        const { id } = req.params;
        const patient = db.prepare('SELECT name FROM patients WHERE id = ?').get(id);
        if (!patient) return res.status(404).json({ error: 'Patient not found' });
        const page = recordPage(`patient-timeline:${id}`, { page_size: '25', ...req.query });
        const rows = listVisits({ patient_id: id, historicalTest: req.query.test }, page);
        const { items, next_cursor } = pageResult(page, rows, visit => visit.page_time);
        const versions = new Map(items.map(visit => [visit.id, []]));
        const completed = items.filter(visit => visit.status === 'completed').map(visit => visit.id);
        if (completed.length) {
            const approved = db.prepare(`SELECT visit_id, revision
                FROM clinical_decisions WHERE decision = 'approved' AND visit_id IN (${completed.map(() => '?').join(',')})
                ORDER BY revision DESC`).all(...completed);
            for (const { visit_id, revision } of approved) versions.get(visit_id).push(revision);
        }
        res.json({ patient: { name: patient.name, identifier: `LAB-${id}` }, next_cursor,
            items: items.map(({ id, pin, created_at, business_date, recorded_timezone, status, review_state, review_revision, tests }) => ({
                id, pin, created_at, business_date, recorded_timezone, status, review_state, review_revision, tests,
                approved_revisions: versions.get(id),
            })),
        });
    } catch (err) { sendPageError(err, res, next); }
});

router.get('/:id/trend/:visitId/:revision/:testId/:parameterId',
    ...['id', 'visitId', 'revision', 'testId', 'parameterId'].map(validateIdParam),
    (req, res, next) => {
        res.set('Cache-Control', 'no-store');
        try {
            const { id, visitId, revision, testId, parameterId } = req.params;
            const trend = patientTrend(id, visitId, revision, testId, parameterId);
            if (!trend) return res.status(404).json({ error: 'No compatible trend is available for this result.' });
            res.json(trend);
        } catch (err) { next(err); }
    });

const patientBodyBase = {
    age: { type: 'number', nullable: true, min: 0, max: 150 },
    gender: { type: 'string', nullable: true, enum: ['Male', 'Female', 'Other'] },
    contact: { type: 'string', nullable: true, trim: true, maxLength: 40 },
};
const nameRule = { type: 'string', required: true, trim: true, minLength: 1, maxLength: 120 };

function possibleDuplicates(details) {
    const name = nameKey(details.name);
    const phone = contactKey(details.contact);
    const candidates = db.prepare(`SELECT * FROM patients
        WHERE patient_name_key(name) = ? OR (? >= 7 AND patient_contact_key(contact) = ?)
        ORDER BY id LIMIT 9`).all(name, phone.length, phone);
    return {
        matches: candidates.slice(0, 8).map(presentPatient),
        more: candidates.length > 8,
        review: candidates.length ? digest([name, phone, candidates.map(confirmationForPatient)]) : null,
    };
}

router.post('/duplicates', validateBody({ name: nameRule, ...patientBodyBase }), (req, res, next) => {
    try {
        res.set('Cache-Control', 'no-store').json(possibleDuplicates(req.body));
    } catch (err) {
        next(err);
    }
});

// POST /api/patients — create new patient
router.post('/', validateBody({
    name: nameRule,
    ...patientBodyBase,
    check_duplicates: { type: 'boolean' },
    duplicate_review: { type: 'string', pattern: /^[a-f0-9]{64}$/ },
}), (req, res, next) => {
    try {
        const { name, age, gender, contact } = req.body;

        const registration = db.transaction(() => {
            if (req.body.check_duplicates) {
                const duplicates = possibleDuplicates(req.body);
                if (duplicates.review && duplicates.review !== req.body.duplicate_review) return { duplicates };
            }
            const info = db.prepare('INSERT INTO patients (name, age, gender, contact) VALUES (?, ?, ?, ?)')
                .run(name, age ?? null, gender ?? null, contact ?? null);
            audit.append(req, 'patient.created', Number(info.lastInsertRowid));
            return { patient: db.prepare('SELECT * FROM patients WHERE id = ?').get(info.lastInsertRowid) };
        })();
        res.set('Cache-Control', 'no-store');
        if (registration.duplicates) {
            return res.status(409).json({ error: 'Review possible duplicate patients before creating a new record.', ...registration.duplicates });
        }
        res.status(201).json(presentPatient(registration.patient));
    } catch (err) {
        next(err);
    }
});

// PUT /api/patients/:id — update patient details
router.put('/:id', requireAuth, validateIdParam('id'), validateBody({
    name: { type: 'string', trim: true, minLength: 1, maxLength: 120 },
    ...patientBodyBase,
}), (req, res, next) => {
    try {
        const existing = db.prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
        if (!existing) return res.status(404).json({ error: 'Patient not found' });

        const { name, age, gender, contact } = req.body;
        // Omitted fields retain their current values; explicit null clears optional details.
        audit.mutate(req, 'patient.updated', req.params.id, () => db.prepare(
            'UPDATE patients SET name = ?, age = ?, gender = ?, contact = ? WHERE id = ?'
        ).run(
            name === undefined ? existing.name : name,
            age === undefined ? existing.age : age,
            gender === undefined ? existing.gender : gender,
            contact === undefined ? existing.contact : contact,
            req.params.id
        ));

        const patient = db.prepare('SELECT * FROM patients WHERE id = ?').get(req.params.id);
        res.set('Cache-Control', 'no-store').json(presentPatient(patient));
    } catch (err) {
        next(err);
    }
});

module.exports = router;
module.exports.confirmationForPatient = confirmationForPatient;
