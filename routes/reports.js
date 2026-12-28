const express = require('express');
const router = express.Router();
const db = require('../db');
const clock = require('../utils/lab-clock');
const ledger = require('../utils/payment-ledger');
const { requireAuth } = require('./auth');
const { validateIdParam, validateQuery } = require('../utils/validate');
const { pageQuery, recordPage, pageResult, sendPageError, timestampKey } = require('../utils/record-pages');

const eligible = `v.status != 'voided' AND ${clock.visitRange}`;
const active = `v.status IN ('pending','completed')`;

function validMoney(column) {
    return `(typeof(${column}) IN ('real','integer') AND ${column} >= 0
        AND ROUND(${column} * 100) <= 9007199254740991 AND ROUND(${column} * 100) / 100.0 = ${column})`;
}

const billed = validMoney('v.total_amount');
const discount = validMoney('v.discount');
const paid = validMoney('v.paid_amount');
const paidMinor = 'CAST(ROUND(v.paid_amount * 100) AS INTEGER)';
const ledgerBalance = `(SELECT COALESCE(SUM(delta_minor), 0) FROM payment_ledger
    WHERE visit_id = v.id AND kind != 'discount_correction')`;
const balances = `${active} AND ${paid} AND ${billed} AND ${discount} AND v.paid_amount <= v.total_amount
    AND ${paidMinor} = ${ledgerBalance}`;
const sums = `COUNT(*) AS total_visits,
    COALESCE(SUM(CASE WHEN ${discount} THEN CAST(ROUND(v.discount * 100) AS INTEGER) END), 0) AS discounts_minor,
    COALESCE(SUM(CASE WHEN ${billed} THEN CAST(ROUND(v.total_amount * 100) AS INTEGER) END), 0) AS billed_minor,
    COALESCE(SUM(CASE WHEN ${balances} THEN CAST(ROUND(v.total_amount * 100) AS INTEGER) - ${paidMinor} END), 0) AS outstanding_minor,
    COALESCE(SUM(CASE WHEN ${balances} THEN 0 ELSE 1 END), 0) AS review_required`;
const txnSums = `COALESCE(SUM(CASE WHEN kind = 'collection' THEN delta_minor END), 0) AS collections_minor,
    COALESCE(SUM(CASE WHEN kind = 'payment_correction' THEN delta_minor END), 0) AS payment_corrections_minor,
    COALESCE(SUM(CASE WHEN kind = 'discount_correction' THEN delta_minor END), 0) AS discount_corrections_minor`;
const txnRange = `business_date >= ? AND business_date < ?`;

function summarize(start, endExclusive) {
    const totals = db.prepare(`SELECT ${sums} FROM visits v WHERE ${eligible}`).get(start, endExclusive);
    const { total_tests } = db.prepare(`SELECT COUNT(vt.id) AS total_tests
        FROM visit_tests vt JOIN visits v ON v.id = vt.visit_id WHERE ${eligible}`).get(start, endExclusive);
    const entries = db.prepare(`SELECT ${txnSums} FROM payment_ledger WHERE ${txnRange}`).get(start, endExclusive);
    return { ...totals, ...entries, total_tests, net_collected: entries.collections_minor / 100,
        total_billed: totals.billed_minor / 100, total_discounts: totals.discounts_minor / 100,
        outstanding: totals.outstanding_minor / 100 };
}

function dailyBreakdown(start, exclusive) {
    const visitRows = db.prepare(`SELECT ${clock.visitDay} AS report_date, ${sums} FROM visits v
        WHERE ${eligible} GROUP BY report_date`).all(start, exclusive);
    const testRows = db.prepare(`SELECT ${clock.visitDay} AS report_date, COUNT(vt.id) AS tests_count
        FROM visit_tests vt JOIN visits v ON v.id = vt.visit_id WHERE ${eligible} GROUP BY report_date`).all(start, exclusive);
    const txnRows = db.prepare(`SELECT business_date AS report_date, ${txnSums} FROM payment_ledger
        WHERE ${txnRange} GROUP BY business_date`).all(start, exclusive);
    const days = new Map();
    for (const row of [...visitRows, ...testRows, ...txnRows]) {
        days.set(row.report_date, { ...days.get(row.report_date), ...row });
    }
    return [...days.values()].sort((a, b) => b.report_date.localeCompare(a.report_date)).map(day => ({
        report_date: day.report_date, visits_count: day.total_visits ?? 0, tests_count: day.tests_count ?? 0,
        discounts: (day.discounts_minor ?? 0) / 100, billed: (day.billed_minor ?? 0) / 100,
        collected: (day.collections_minor ?? 0) / 100, outstanding: (day.outstanding_minor ?? 0) / 100,
        payment_corrections: (day.payment_corrections_minor ?? 0) / 100, discount_corrections: (day.discount_corrections_minor ?? 0) / 100,
    }));
}

router.get('/earnings', requireAuth, validateQuery({
    start: { type: 'string' },
    end: { type: 'string' },
    page: { type: 'string', pattern: /^[1-9]\d{0,5}$/ },
    ...pageQuery,
}, (q) => {
    if (q.page && (q.page_size || q.cursor)) return 'Choose either page number or cursor pagination.';
    for (const key of ['start', 'end']) {
        if (q[key] !== undefined && (!clock.validDay(q[key]) || q[key] > '9998-12-31')) return `Invalid ${key} date`;
    }
    return null;
}), (req, res, next) => {
    try {
        const { today, timezone } = clock.calendar();
        const tomorrow = clock.addDays(today, 1);
        const weekStart = clock.addDays(today, -6);
        const monthStart = today.slice(0, 7) + '-01';
        const yearStart = today.slice(0, 4) + '-01-01';
        const { start = monthStart, end = today } = req.query;
        const page = Number(req.query.page ?? 1);
        if (start > end) return res.status(400).json({ error: 'Start date must precede end date.' });
        const exclusive = clock.addDays(end, 1);
        const cursorPage = recordPage('financial-visits', { ...req.query, start, end });
        const range = summarize(start, exclusive);
        const pageSize = 50;
        const order = timestampKey('v.created_at');
        const seek = cursorPage?.after ? ` AND ${order} <= ?5 AND (${order}, v.id) < (?5, ?6)` : '';
        const params = [start, exclusive, cursorPage ? cursorPage.size + 1 : pageSize, cursorPage ? 0 : (page - 1) * pageSize];
        if (cursorPage?.after) params.push(...cursorPage.after);
        const visits = db.prepare(`SELECT v.id, v.pin, v.created_at, v.recorded_timezone, v.total_amount, v.paid_amount,
                v.status, v.review_state, p.name AS patient_name, p.age AS patient_age, p.gender AS patient_gender,
                ${order} AS sort_value,
                (SELECT json_group_array(name) FROM (
                    SELECT t.name FROM visit_tests vt JOIN visit_test_history t ON t.visit_test_id = vt.id
                    WHERE vt.visit_id = v.id ORDER BY vt.id
                )) AS test_names
            FROM visits v JOIN visit_patient_history p ON p.visit_id = v.id
            WHERE ${eligible}${seek} ORDER BY ${order} DESC, v.id DESC LIMIT ?3 OFFSET ?4`).all(...params);
        const pageData = cursorPage ? pageResult(cursorPage, visits, row => row.sort_value) : { items: visits };

        res.set('Cache-Control', 'no-store').json({
            timezone, today, weekStart, monthStart, yearStart,
            presets: {
                today: summarize(today, tomorrow),
                thisWeek: summarize(weekStart, tomorrow),
                thisMonth: summarize(monthStart, tomorrow),
                thisYear: summarize(yearStart, tomorrow),
            },
            range: {
                start, end, totalVisits: range.total_visits, totalTests: range.total_tests,
                totalBilled: range.total_billed, totalDiscounts: range.total_discounts, netCollected: range.net_collected,
                outstanding: range.outstanding, paymentCorrections: range.payment_corrections_minor / 100,
                discountCorrections: range.discount_corrections_minor / 100, reviewRequired: range.review_required,
            },
            dailyBreakdown: dailyBreakdown(start, exclusive),
            visits: pageData.items.map(({ test_names, sort_value, ...visit }) => ({ ...visit, tests: JSON.parse(test_names) })),
            ...(cursorPage
                ? { pagination: { pageSize: cursorPage.size, total: range.total_visits }, next_cursor: pageData.next_cursor }
                : { pagination: { page, pageSize, total: range.total_visits } }),
        });
    } catch (err) { sendPageError(err, res, next); }
});

router.get('/visits/:id/payments', requireAuth, validateIdParam('id'), (req, res, next) => {
    try {
        const visit = db.prepare('SELECT id, pin, status, paid_amount, total_amount, discount FROM visits WHERE id = ?').get(req.params.id);
        if (!visit) return res.status(404).json({ error: 'Visit not found.' });
        res.set('Cache-Control', 'no-store').json({ visit, ...ledger.history(visit) });
    } catch (err) { next(err); }
});

module.exports = router;
