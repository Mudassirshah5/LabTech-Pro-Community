'use strict';

const LabTime = (() => {
    const calendars = new Map();
    const clocks = new Map();

    function validZone(value) {
        if (typeof value !== 'string' || !/^[A-Za-z][A-Za-z0-9_+\-/]{0,79}$/.test(value)) return false;
        try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; }
        catch { return false; }
    }

    function validDay(value) {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
        const date = new Date(`${value}T00:00:00Z`);
        return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
    }

    function parseInstant(value) {
        if (typeof value === 'number' || value instanceof Date) {
            const date = new Date(value);
            return Number.isFinite(+date) ? date : null;
        }
        if (typeof value !== 'string' || !validDay(value.slice(0, 10))) return null;
        // SQLite datetime('now') has no marker and is UTC. Other string formats
        // must include explicit offset evidence.
        const sqlite = /^\d{4}-\d\d-\d\d (?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/;
        const iso = /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,3})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;
        const date = new Date(sqlite.test(value) ? value.replace(' ', 'T') + 'Z' : iso.test(value) ? value : NaN);
        return Number.isFinite(+date) ? date : null;
    }

    function dayAt(instant, zone) {
        if (!calendars.has(zone)) calendars.set(zone, new Intl.DateTimeFormat('en', {
            timeZone: zone, calendar: 'iso8601', numberingSystem: 'latn', year: 'numeric', month: '2-digit', day: '2-digit',
        }));
        const parts = Object.fromEntries(calendars.get(zone).formatToParts(instant).map(({ type, value }) => [type, value]));
        return `${parts.year.padStart(4, '0')}-${parts.month}-${parts.day}`;
    }

    function addDays(day, count) {
        const date = new Date(`${day}T00:00:00Z`);
        date.setUTCDate(date.getUTCDate() + count);
        return date.toISOString().slice(0, 10);
    }

    function dayStart(day, zone) {
        // Resolve both occurrences when local midnight repeats. If midnight
        // does not exist, locate the first instant after the transition.
        const nominal = Date.parse(`${day}T00:00:00Z`) / 1000;
        const wall = new Intl.DateTimeFormat('en-GB', { timeZone: zone, hour: '2-digit',
            minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
        function orderedSeconds(instant) {
            const localDay = dayAt(instant * 1000, zone);
            return Date.parse(`${localDay}T${wall.format(instant * 1000)}Z`) / 1000;
        }
        const matches = new Set();
        for (let hours = -36; hours <= 36; hours += 6) {
            const sample = nominal + hours * 3600;
            const candidate = nominal - (orderedSeconds(sample) - sample);
            if (orderedSeconds(candidate) === nominal) matches.add(candidate);
        }
        if (matches.size) return new Date(Math.min(...matches) * 1000);

        let lo = nominal - 172800, hi = nominal + 172800;
        while (lo < hi) {
            const mid = Math.floor((lo + hi) / 2);
            if (dayAt(mid * 1000, zone) < day) lo = mid + 1;
            else hi = mid;
        }
        return new Date(lo * 1000);
    }

    function format(value, zone) {
        const date = parseInstant(value);
        if (!date) return value == null || value === '' ? '' : 'Unverified timestamp';
        if (!clocks.has(zone)) clocks.set(zone, new Intl.DateTimeFormat('en-GB', {
            timeZone: zone, year: 'numeric', month: 'short', day: 'numeric',
            hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short',
        }));
        return clocks.get(zone).format(date);
    }

    return { validZone, validDay, parseInstant, dayAt, addDays, dayStart, format };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = LabTime;
