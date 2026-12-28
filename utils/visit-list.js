'use strict';

const db = require('../db');
const { timestampKey } = require('./record-pages');
const { visitDay } = require('./lab-clock');

const resultLock = `v.status <> 'pending' OR v.review_state <> 'draft'`;
const reportEligible = `v.status = 'completed' AND v.review_state IN ('legacy','approved')`;
const recordedTime = timestampKey('v.created_at');
const dateRule = { type: 'string', pattern: /^\d{4}-\d{2}-\d{2}$/ };
const outstanding = 'ROUND(v.total_amount * 100) > ROUND(v.paid_amount * 100)';
const currentVisit = "v.status IN ('pending','completed')";

function validateVisitFilters({ start, end, patient_id }) {
    for (const value of [start, end]) {
        if (value && (isNaN(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)) {
            return 'Use valid calendar dates for the date range.';
        }
    }
    if (start && end && start > end) return 'Start date must be before or equal to the end date.';
    if (patient_id && !Number.isSafeInteger(Number(patient_id))) return 'Invalid patient ID.';
}

function condition({ status, patient_id, start, end, search, payment, active, historicalTest }, page, ascending) {
    const clauses = [];
    const params = [];
    const add = (clause, ...values) => { clauses.push(clause); params.push(...values); };
    if (status) add('v.status = ?', status);
    if (active) add("v.status <> 'voided'");
    if (patient_id) add('v.patient_id = ?', patient_id);
    if (start) add(`${visitDay} >= ?`, start);
    if (end) add(`${visitDay} <= ?`, end);
    if (historicalTest) add(`EXISTS (
        SELECT 1 FROM visit_tests vt JOIN visit_test_history h ON h.visit_test_id = vt.id
        WHERE vt.visit_id = v.id AND instr(lower(h.name), lower(?)) > 0)`, historicalTest);
    if (search) {
        const matchingId = /^(?:LAB-|#)([1-9]\d*)$/i.exec(search);
        if (matchingId && Number.isSafeInteger(Number(matchingId[1]))) {
            add('v.patient_id = ?', Number(matchingId[1]));
        } else if (/^\d{6}-\d{4,}$/.test(search)) {
            add('v.pin = ?', search);
        } else {
            add(`(instr(lower(v.pin), lower(?)) > 0 OR instr(lower(p.name), lower(?)) > 0 OR EXISTS (
                SELECT 1 FROM visit_tests vt JOIN visit_test_history h ON h.visit_test_id = vt.id
                WHERE vt.visit_id = v.id AND instr(lower(h.name), lower(?)) > 0))`, search, search, search);
        }
    }
    if (payment === 'due') add(`${currentVisit} AND ${outstanding}`);
    if (payment === 'paid') add(`${currentVisit} AND NOT (${outstanding})`);
    if (page?.after) {
        // SQLite does not seek an expression index using the tuple alone.
        const comparison = ascending ? '>' : '<';
        add(`${recordedTime} ${comparison}= ? AND (${recordedTime}, v.id) ${comparison} (?, ?)`,
            page.after[0], ...page.after);
    }
    return { where: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params };
}

function listVisits(query, page, legacyLimit = 100) {
    const ascending = query.sort === 'oldest';
    const order = ascending ? 'ASC' : 'DESC';
    const { where, params } = condition(query, page, ascending);
    const records = db.prepare(`SELECT v.*, (${resultLock}) AS results_locked, (${reportEligible}) AS can_issue_final_report,
            ${recordedTime} AS page_time,
            p.name AS patient_name, p.age AS patient_age, p.gender AS patient_gender
        FROM visits v JOIN visit_patient_history p ON p.visit_id = v.id ${where}
        ORDER BY ${recordedTime} ${order}, v.id ${order} LIMIT ?`).all(...params, page ? page.size + 1 : legacyLimit);
    return attachVisitTestNames(records);
}

function attachVisitTestNames(records) {
    if (!records.length) return records;
    const byId = new Map(records.map(record => [record.id, { ...record, tests: [] }]));
    const names = db.prepare(`SELECT vt.visit_id, h.name
        FROM visit_tests vt JOIN visit_test_history h ON h.visit_test_id = vt.id
        WHERE vt.visit_id IN (${records.map(() => '?').join(',')}) ORDER BY vt.visit_id, vt.id`).all(...byId.keys());
    for (const { visit_id, name } of names) byId.get(visit_id).tests.push(name);
    return [...byId.values()];
}

function presentVisit({ page_time, ...visit }) {
    return visit;
}

module.exports = { dateRule, validateVisitFilters, listVisits, presentVisit, resultLock, reportEligible };
