'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
test('late dashboard failure does not overwrite active lookup results', async () => {
    let rejectStats;
    const stats = new Promise((_, reject) => { rejectStats = reject; });
    const listeners = {};
    const lookup = { value: '', addEventListener: (name, fn) => { listeners[name] = fn; } };
    const body = { innerHTML: '', replaceChildren() { this.innerHTML = ''; }, addEventListener() {}, querySelectorAll: () => [] };
    const feedback = { textContent: '', hidden: true, setAttribute() {}, classList: { toggle() {} } };
    const queue = { textContent: '', dataset: {} };
    const elements = { 'recent-body': body, 'dash-pin-lookup': lookup, 'recent-feedback': feedback, 'dashboard-status': queue };
    const context = {
        document: { getElementById: id => elements[id] || null,
            querySelectorAll: () => [], createElement: () => ({ textContent: '', get innerHTML() { return this.textContent; } }) },
        window: { addEventListener: (name, fn) => { listeners[name] = fn; } },
        api: { getDashboardStats: () => stats, get: () => Promise.resolve({ items: [], next_cursor: null }) },
        RecordPages: { url: () => '/api/visits' }, debounce: fn => fn,
        skeletonStat() {}, skeletonRows() {},
        formatMoney: String, staggerList() {},
    };
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../public/js/dashboard.js'), 'utf8'), context);
    lookup.value = 'synthetic';
    listeners.input();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(feedback.textContent, 'No matching active visits.');
    rejectStats(new Error('synthetic stats failure'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(feedback.textContent, 'No matching active visits.');
    assert.equal(queue.dataset.state, 'error');
    assert.match(queue.textContent, /could not load/);
    lookup.value = '';
    listeners.input();
    assert.equal(feedback.textContent, 'Could not load recent visits.');
    listeners.pageshow({ persisted: true });
    assert.equal(queue.dataset.state, 'stale');
    assert.match(queue.textContent, /out of date/);
});
