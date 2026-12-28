'use strict';

const { addDays } = require('../public/js/lab-time');

const periodDays = 7;
const visitActivityQuery = `SELECT business_date AS day,
    SUM(status = 'pending') AS pending, SUM(status = 'completed') AS completed
    FROM visits
    WHERE business_date IN (${Array(periodDays).fill('?').join(', ')})
    GROUP BY business_date`;

function visitActivity(db, today) {
    const days = Array.from({ length: periodDays }, (_, index) => addDays(today, index + 1 - periodDays));
    const rows = new Map(db.prepare(visitActivityQuery).all(...days).map(row => [row.day, row]));
    return days.map(day => {
        const counts = rows.get(day);
        return { day, pending: counts?.pending ?? 0, completed: counts?.completed ?? 0 };
    });
}

module.exports = { visitActivity, visitActivityQuery };
