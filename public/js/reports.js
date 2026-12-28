function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
}

function formatDateOnly(day) {
    if (!LabTime.validDay(day)) return '';
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', dateStyle: 'medium' }).format(new Date(day));
}

const startInput = document.getElementById('date-start');
const endInput = document.getElementById('date-end');
const applyBtn = document.getElementById('apply-btn');
const presetButtons = document.querySelectorAll('.preset-btn');

let calendar;
let reportRequest = 0;
let reportPage = 1;
let reportCursors = [null];
const previousPage = document.getElementById('report-prev');
const nextPage = document.getElementById('report-next');

async function loadReports(start, end, page = 1) {
    if (page === 1) reportCursors = [null];
    if (page > 1 && !reportCursors[page - 1]) return;
    const token = ++reportRequest;
    const tbody = document.querySelector('#daily-table tbody');
    const visitsBody = document.getElementById('visits-body');
    // Skeleton loaders
    if (tbody) skeletonRows(tbody, 6, 4);
    if (visitsBody) skeletonRows(visitsBody, 7, 4);
    skeletonStat('#pre-today-collected, #pre-week-collected, #pre-month-collected');
    skeletonStat('#stat-collected, #stat-billed, #stat-discounts, #stat-tests');
    previousPage.disabled = nextPage.disabled = true;

    try {
        const query = new URLSearchParams({ page_size: '50' });
        if (start) query.set('start', start);
        if (end) query.set('end', end);
        if (reportCursors[page - 1]) query.set('cursor', reportCursors[page - 1]);
        const data = await api.get('/api/reports/earnings?' + query);
        if (token !== reportRequest) return;
        calendar = data;
        reportPage = page;
        reportCursors[page] = data.next_cursor;
        startInput.value = data.range.start;
        endInput.value = data.range.end;
        const review = data.range.reviewRequired ? ` ${data.range.reviewRequired} visit(s) require billing review and are excluded from outstanding totals.` : '';
        document.getElementById('report-calendar').textContent = `Laboratory calendar: ${data.timezone}. Visits and ledger entries keep their original business dates.${review}`;
        renderPresets(data.presets);
        renderRangeStats(data.range);
        renderDailyBreakdown(data.dailyBreakdown || []);
        renderVisitsList(data.visits || []);
        document.getElementById('report-page').textContent = `Page ${page}`;
        previousPage.disabled = page === 1;
        nextPage.disabled = !data.next_cursor;
    } catch (err) {
        if (token !== reportRequest) return;
        if (err.status === 401) {
            window.location.href = '/admin.html';
        } else {
            document.getElementById('daily-body').innerHTML =
                `<tr><td colspan="6" class="empty-state">Could not load reports: ${escapeHtml(err.message)}</td></tr>`;
            document.getElementById('visits-body').innerHTML =
                `<tr><td colspan="7" class="empty-state">Could not load visits: ${escapeHtml(err.message)}</td></tr>`;
        }
    }
}

function renderPresets(presets) {
    if (!presets) return;
    const fmt = formatMoney;

    // Today
    animateCount(document.getElementById('pre-today-collected'), presets.today.net_collected, fmt, 450);
    document.getElementById('pre-today-sub').textContent =
        `${presets.today.total_visits} visit${presets.today.total_visits === 1 ? '' : 's'} · ${presets.today.total_tests} test${presets.today.total_tests === 1 ? '' : 's'} · Billed ${formatMoney(presets.today.total_billed)}`;

    // Week
    animateCount(document.getElementById('pre-week-collected'), presets.thisWeek.net_collected, fmt, 500);
    document.getElementById('pre-week-sub').textContent =
        `${presets.thisWeek.total_visits} visit${presets.thisWeek.total_visits === 1 ? '' : 's'} · ${presets.thisWeek.total_tests} test${presets.thisWeek.total_tests === 1 ? '' : 's'} · Billed ${formatMoney(presets.thisWeek.total_billed)}`;

    // Month
    animateCount(document.getElementById('pre-month-collected'), presets.thisMonth.net_collected, fmt, 550);
    document.getElementById('pre-month-sub').textContent =
        `${presets.thisMonth.total_visits} visit${presets.thisMonth.total_visits === 1 ? '' : 's'} · ${presets.thisMonth.total_tests} test${presets.thisMonth.total_tests === 1 ? '' : 's'} · Billed ${formatMoney(presets.thisMonth.total_billed)}`;
}

function renderRangeStats(range) {
    if (!range) return;
    const fmtMoney = formatMoney;
    animateCount(document.getElementById('stat-collected'), range.netCollected, fmtMoney, 500);
    animateCount(document.getElementById('stat-billed'), range.totalBilled, fmtMoney, 500);
    animateCount(document.getElementById('stat-discounts'), range.totalDiscounts, fmtMoney, 500);
    document.getElementById('stat-outstanding').textContent = fmtMoney(range.outstanding);
    document.getElementById('stat-corrections').textContent = fmtMoney(range.paymentCorrections);
    document.getElementById('stat-discount-corrections').textContent = fmtMoney(range.discountCorrections);
    const testsEl = document.getElementById('stat-tests');
    animateCount(testsEl, range.totalTests, (n) => `${Math.round(n).toLocaleString()} tests`, 500);
    document.getElementById('stat-visits-sub').textContent =
        `Across ${Number(range.totalVisits).toLocaleString()} valid visit${range.totalVisits === 1 ? '' : 's'}`;
}

function renderDailyBreakdown(rows) {
    const body = document.getElementById('daily-body');
    if (!rows.length) {
        emptyState(body, 'No recorded activity for this period.', '📅', 6);
        return;
    }

    body.innerHTML = rows
        .map(
            (r) => `
        <tr>
            <td><strong>${formatDateOnly(r.report_date)}</strong></td>
            <td class="num">${Number(r.visits_count).toLocaleString()}</td>
            <td class="num">${Number(r.tests_count).toLocaleString()}</td>
            <td class="num">${formatMoney(r.billed)}</td>
            <td class="num" style="color:var(--amber);">${formatMoney(r.discounts)}</td>
            <td class="num" style="font-weight:600; color:var(--color-success-strong);">${formatMoney(r.collected)}</td>
        </tr>`
        )
        .join('');
    staggerList(body.querySelectorAll('tr'));
}

function renderVisitsList(visits) {
    const body = document.getElementById('visits-body');
    if (!visits.length) {
        emptyState(body, 'No visits found in this period.', '🗒️', 7);
        return;
    }

    body.innerHTML = visits
        .map(
            (v) => `
        <tr>
            <td class="mono">${escapeHtml(v.pin)}</td>
            <td>${formatDate(v.created_at, v.recorded_timezone)}</td>
            <td>${escapeHtml(v.patient_name)}</td>
            <td>${escapeHtml((v.tests || []).join(', '))}</td>
            <td class="num">${formatMoney(v.total_amount)}</td>
            <td class="num" style="font-weight:600; color:var(--color-success-strong);">${formatMoney(v.paid_amount)}</td>
            <td>
                <button type="button" class="btn btn-ghost no-print" data-payment-visit="${Number(v.id)}">Payment history</button>
                <a class="btn btn-ghost" href="/print/invoice.html?visit=${v.id}" target="_blank" style="padding:4px 8px; font-size:0.82rem;">Invoice</a>
                ${(v.can_issue_final_report ?? (v.status === 'completed' && ['approved','legacy'].includes(v.review_state))) ? `<a class="btn btn-ghost" href="/print/report.html?visit=${v.id}" target="_blank" style="padding:4px 8px; font-size:0.82rem;">Report</a>` : ''}
            </td>
        </tr>`
        )
        .join('');
    staggerList(body.querySelectorAll('tr'));
}

// Preset button handlers
presetButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
        presetButtons.forEach((b) => b.classList.remove('active'));
        btn.classList.add('active');

        if (!calendar) return;
        const starts = { today: calendar.today, week: calendar.weekStart, month: calendar.monthStart, year: calendar.yearStart };
        loadReports(starts[btn.dataset.preset], calendar.today);
    });
});

// Custom date range filter handler
applyBtn.addEventListener('click', () => {
    presetButtons.forEach((b) => b.classList.remove('active'));
    loadReports(startInput.value, endInput.value);
});

previousPage.addEventListener('click', () => loadReports(calendar.range.start, calendar.range.end, reportPage - 1));
nextPage.addEventListener('click', () => loadReports(calendar.range.start, calendar.range.end, reportPage + 1));

const paymentDialog = document.getElementById('payment-dialog');
const paymentStatus = document.getElementById('payment-history-status');
const paymentList = document.getElementById('payment-history-list');
const correctionForm = document.getElementById('billing-correction');
const saveCorrection = document.getElementById('save-correction');
const correctedPaid = document.getElementById('correct-paid');
const correctedDiscount = document.getElementById('correct-discount');
const correctionReason = document.getElementById('correction-reason');
let paymentRecord;
let paymentRequest = 0;
let paymentOpener;

async function openPaymentHistory(id, notice) {
    const token = ++paymentRequest;
    paymentRecord = null;
    paymentList.replaceChildren();
    correctionForm.reset();
    correctionForm.hidden = true;
    paymentStatus.textContent = 'Loading payment history…';
    if (!paymentDialog.open) paymentDialog.showModal();
    try {
        const record = await api.get(`/api/reports/visits/${id}/payments`);
        if (token !== paymentRequest) return;
        paymentRecord = record;
        const { visit, entries } = record;
        document.getElementById('payment-history-title').textContent = `Payments for PIN ${visit.pin}`;
        const initial = record.review_required ? 'This visit needs billing review.' : `Paid balance ${formatMoney(visit.paid_amount)} · Discount ${formatMoney(visit.discount)}.`;
        paymentStatus.textContent = [notice, initial, visit.status === 'voided' && 'Voided. Recorded payments are preserved.', !entries.length && 'No ledger entries.'].filter(Boolean).join(' ');
        for (const entry of entries) {
            const item = document.createElement('li');
            const labels = { opening_balance: 'Legacy opening balance', collection: 'Collection', payment_correction: 'Payment correction', discount_correction: 'Discount correction' };
            const timestamp = entry.occurred_at ? formatDate(entry.occurred_at, entry.recorded_timezone) : 'Date and operator unavailable';
            item.textContent = [labels[entry.kind], formatMoney(entry.delta_minor / 100), timestamp, entry.admin_name || (entry.actor_type === 'local_operator' ? 'Local operator' : ''), entry.reason].filter(Boolean).join(' · ');
            paymentList.append(item);
        }
        correctionForm.hidden = !(record.reconciled && record.discount_minor !== null && ['pending', 'completed'].includes(visit.status));
        correctedPaid.placeholder = String(visit.paid_amount);
        correctedDiscount.placeholder = String(visit.discount);
    } catch (err) {
        if (token === paymentRequest) paymentStatus.textContent = err.message;
    }
}

paymentDialog.addEventListener('close', () => {
    paymentRequest++;
    paymentRecord = null;
    const opener = paymentOpener;
    paymentOpener = null;
    if (opener && !paymentDialog.open) {
        const current = opener.isConnected
            ? opener
            : document.querySelector(`button[data-payment-visit="${Number(opener.dataset.paymentVisit)}"]`);
        (current || document.querySelector('main'))?.focus({ preventScroll: true });
    }
});

document.getElementById('visits-body').addEventListener('click', event => {
    const button = event.target.closest('button[data-payment-visit]');
    if (button) {
        paymentOpener = button;
        openPaymentHistory(Number(button.dataset.paymentVisit));
    }
});

correctionForm.addEventListener('submit', async event => {
    event.preventDefault();
    if (!paymentRecord || saveCorrection.disabled) return;
    const record = paymentRecord;
    const body = {
        reason: correctionReason.value.trim(),
        expected_paid_minor: record.paid_minor,
        expected_discount_minor: record.discount_minor,
    };
    if (correctedPaid.value) body.paid_amount = correctedPaid.valueAsNumber;
    if (correctedDiscount.value) body.discount = correctedDiscount.valueAsNumber;
    if (!body.reason || Object.keys(body).length === 3) {
        paymentStatus.textContent = 'Enter a changed amount and a correction reason.';
        return;
    }
    saveCorrection.disabled = true;
    const token = paymentRequest;
    try {
        const res = await fetch(`/api/visits/${record.visit.id}`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
        });
        if (!res.ok) throw await api._error(res);
        if (token === paymentRequest) await openPaymentHistory(record.visit.id, 'Correction recorded.');
        if (calendar) await loadReports(calendar.range.start, calendar.range.end, reportPage);
    } catch (err) {
        if (token === paymentRequest) paymentStatus.textContent = err.message;
    } finally {
        saveCorrection.disabled = false;
    }
});

// ─── Authentication ───────────────────────────────────────────────────────────
async function checkAuthStatus() {
    try {
        const res = await api.get('/api/auth/me');
        if (!res.loggedIn) {
            window.location.href = '/admin.html';
        } else {
            await loadReports();
            const id = new URLSearchParams(location.search).get('payment-visit');
            if (id && /^[1-9]\d*$/.test(id) && Number.isSafeInteger(Number(id))) await openPaymentHistory(Number(id));
        }
    } catch (err) {
        window.location.href = '/admin.html';
    }
}

let toastTimer;
function toast(msg, type = '') {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, 3000);
}

// ─── Boot ─────────────────────────────────────────────────────────────────────
checkAuthStatus();
