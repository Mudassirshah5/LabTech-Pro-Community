'use strict';

const db = require('../db');
const time = require('../public/js/lab-time');

function timezone() {
    return db.prepare('SELECT timezone FROM lab_clock WHERE id = 1').get().timezone;
}

function calendar(now = Date.now()) {
    const zone = timezone();
    return { timezone: zone, today: time.dayAt(now, zone) };
}

// Stored dates preserve the zone in force at ordering. The fallback supports
// pre-snapshot SQLite UTC records that have no recorded business date.
const visitDay = 'COALESCE(v.business_date, date(v.created_at))';
// Use UTC boundaries for rows without visit attribution. A stored business
// date already encodes the visit's original zone and survives future changes.
const visitRange = `((v.business_date >= ?1 AND v.business_date < ?2) OR
    (v.business_date IS NULL AND julianday(v.created_at) >= julianday(?1) AND julianday(v.created_at) < julianday(?2)))`;

module.exports = { ...time, timezone, calendar, visitDay, visitRange };
