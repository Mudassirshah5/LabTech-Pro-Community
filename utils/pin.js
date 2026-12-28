const db = require('../db');

// Called inside the visit-creation transaction. The unique visit PIN remains
// the final guard, including old counters created in a different timezone.
function generatePin(day) {
    const dayKey = day.slice(2).replaceAll('-', '');
    const advance = db.prepare(`
        INSERT INTO pin_counters(day_key, counter) VALUES (?, 1)
        ON CONFLICT(day_key) DO UPDATE SET counter = counter + 1
        RETURNING counter
    `);
    const exists = db.prepare('SELECT 1 FROM visits WHERE pin = ?');
    for (;;) {
        const { counter } = advance.get(dayKey);
        const pin = `${dayKey}-${String(counter).padStart(4, '0')}`;
        if (!exists.get(pin)) return pin;
    }
}

module.exports = { generatePin };
