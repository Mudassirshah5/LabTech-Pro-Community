'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const { spawnSync } = require('node:child_process');
const { validDay, validZone, parseInstant, dayAt, dayStart, addDays, format } = require('../public/js/lab-time');

test('Karachi calendar crosses midnight ahead of UTC and respects month, year and leap boundaries', () => {
    assert.equal(dayAt(Date.parse('2026-12-31T18:59:59Z'), 'Asia/Karachi'), '2026-12-31');
    assert.equal(dayAt(Date.parse('2026-12-31T19:00:00Z'), 'Asia/Karachi'), '2027-01-01');
    assert.equal(dayAt(Date.parse('2026-12-31T23:59:59Z'), 'UTC'), '2026-12-31');
    assert.equal(dayAt(Date.parse('2027-01-01T00:00:00Z'), 'UTC'), '2027-01-01');
    assert.equal(dayStart('2027-01-01', 'Asia/Karachi').toISOString(), '2026-12-31T19:00:00.000Z');
    assert.equal(addDays('2024-02-28', 1), '2024-02-29');
    assert.equal(addDays('2024-02-29', 1), '2024-03-01');
    assert.equal(validDay('2025-02-29'), false);
    assert.equal(validZone('Asia/Karachi'), true);
    for (const invalid of ['+05:00', 'Asia/Unknown', '', '../UTC', null]) assert.equal(validZone(invalid), false);
});

test('calendar boundaries follow DST, a shifted midnight and a skipped date', () => {
    for (const [day, hours] of [['2026-03-08', 23], ['2026-11-01', 25]]) {
        assert.equal((dayStart(addDays(day, 1), 'America/New_York') - dayStart(day, 'America/New_York')) / 3600000, hours);
    }
    assert.equal(dayStart('2018-11-04', 'America/Sao_Paulo').toISOString(), '2018-11-04T03:00:00.000Z');
    assert.equal(dayStart('2011-12-30', 'Pacific/Apia').toISOString(), dayStart('2011-12-31', 'Pacific/Apia').toISOString());
});

test('explicit zones make date formatting independent of the process timezone', () => {
    const input = '2026-12-31 19:02:03';
    assert.equal(parseInstant(input).toISOString(), '2026-12-31T19:02:03.000Z');
    assert.equal(parseInstant('2026-12-31T19:02:03'), null);
    assert.equal(parseInstant('2026-02-30 00:00:00'), null);
    assert.match(format(input, 'Asia/Karachi'), /1 Jan 2027.*00:02/);
    const path = require.resolve('../public/js/lab-time');
    for (const TZ of ['America/Los_Angeles', 'Pacific/Auckland']) {
        const child = spawnSync(process.execPath, ['-e', `process.stdout.write(require(${JSON.stringify(path)}).format('${input}', 'Asia/Karachi'))`],
            { env: { ...process.env, TZ }, encoding: 'utf8' });
        assert.equal(child.status, 0);
        assert.equal(child.stdout, format(input, 'Asia/Karachi'));
    }
});
