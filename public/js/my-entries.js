let canVoidVisits = false;
let allVisits = [];
let currentPaymentFilter = 'all'; // 'all' | 'due' | 'paid'
let activeSettleVisit = null;
let savingPayment = false;
const paymentKeyPrefix = 'labtech.pendingPayment.';
let pendingPayment = null;

function visitStatusLabel(visit) {
    if (visit.status !== 'completed') return visit.status;
    return {
        pending_verification: 'Awaiting verification', rejected: 'Correction required',
        approved: 'Verified', legacy: 'Legacy completed',
    }[visit.review_state] || 'Completed';
}

function restorePendingPayment() {
    const key = Object.keys(localStorage).find(key => key.startsWith(paymentKeyPrefix));
    return key ? JSON.parse(localStorage.getItem(key)) : null;
}

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
}

async function loadEntries() {
    await entryPages.reset();
}

const entrySession = api.get('/api/auth/me').catch(() => null);
const entryPages = RecordPages.create(document.getElementById('entry-pages'), async cursor => {
    const filters = {
        search: document.getElementById('entry-search').value.trim(),
        status: document.getElementById('status-filter').value,
        start: document.getElementById('entry-start').value,
        end: document.getElementById('entry-end').value,
        payment: currentPaymentFilter === 'all' ? '' : currentPaymentFilter,
    };
    const [result, session] = await Promise.all([api.get(RecordPages.url('/api/visits', filters, cursor)), entrySession]);
    return { ...result, canVoid: Boolean(session?.loggedIn) };
}, {
    loading: () => skeletonRows(document.getElementById('entries-body'), 8, 5),
    received: ({ items, canVoid }) => { allVisits = items; canVoidVisits = canVoid; render(); },
    failed: err => {
        document.getElementById('entries-body').innerHTML =
            `<tr><td colspan="8" class="empty-state">Could not load entries: ${escapeHtml(err.message)}</td></tr>`;
    },
});

function render() {
    const rows = allVisits;
    const body = document.getElementById('entries-body');
    if (!rows.length) {
        emptyState(body, 'No matching entries.', '📋', 8);
        return;
    }

    body.innerHTML = rows
        .map((v) => {
            const isVoided = v.status === 'voided';
            const total = Number(v.total_amount) || 0;
            const paid = Number(v.paid_amount) || 0;
            const due = Math.max(0, Math.round((total - paid) * 100) / 100);
            const isDue = due > 0 && ['pending', 'completed'].includes(v.status);

            let paidHtml = '';
            if (isVoided) {
                paidHtml = `<span class="mono">${formatMoney(v.paid_amount)}</span>`;
            } else if (isDue) {
                paidHtml = `
                    <div class="cell-paid-due">
                        <span class="mono font-semibold">${formatMoney(v.paid_amount)}</span>
                        <span class="balance-tag balance-tag-due">Due ${formatMoney(due)}</span>
                    </div>
                `;
            } else {
                paidHtml = `
                    <div class="cell-paid-settled">
                        <span class="mono">${formatMoney(v.paid_amount)}</span>
                        <span class="balance-tag balance-tag-settled">✓ Settled</span>
                    </div>
                `;
            }

            let actionsHtml = '';
            if (isVoided) {
                actionsHtml = `<a class="btn btn-ghost" href="/enter-results.html?visit=${v.id}&from=my-entries">Historical results</a>
                    <a class="btn btn-ghost" href="/print/invoice.html?visit=${v.id}" target="_blank">Historical invoice</a>
                    ${canVoidVisits ? `<a class="btn btn-ghost" href="/reports.html?payment-visit=${v.id}">Payment history</a>` : ''}`;
            } else {
                const settleBtn = isDue
                    ? `<button type="button" class="btn btn-sm btn-settle" onclick="openSettleModal(${v.id})" title="Collect balance payment">Collect Due</button>`
                    : '';

                actionsHtml = `
                    ${settleBtn}
                    <a class="btn btn-ghost" href="/enter-results.html?visit=${v.id}&from=my-entries">${v.results_locked ? 'View results' : 'Enter results'}</a>
                    ${(v.can_issue_final_report ?? (v.status === 'completed' && ['approved','legacy'].includes(v.review_state))) ? `<a class="btn btn-ghost" href="/print/report.html?visit=${v.id}" target="_blank">Report</a>` : ''}
                    <a class="btn btn-ghost" href="/print/invoice.html?visit=${v.id}" target="_blank">Invoice</a>
                    ${v.review_revision > 0 ? `<a class="btn btn-ghost" href="/admin.html?clinical-visit=${v.id}">Clinical review history</a>` : ''}
                    ${canVoidVisits && ['pending', 'completed'].includes(v.status) ? `<button type="button" class="btn btn-ghost-danger btn-void-visit" data-void-id="${Number(v.id)}" data-void-pin="${escapeHtml(v.pin).replace(/"/g, '&quot;').replace(/'/g, '&#39;')}" title="Void visit">Void</button>` : ''}
                `;
            }

            const VALID_STATUSES = ['pending', 'completed', 'voided'];
            const safeStatus = VALID_STATUSES.includes(v.status) ? v.status : 'unknown';

            return `
            <tr class="${isVoided ? 'row-voided' : ''}">
                <td class="mono table-pin">${escapeHtml(v.pin)}</td>
                <td class="patient-cell">
                    <a href="javascript:void(0)" class="patient-history-link" onclick="openPatientHistory(${v.patient_id})" title="Click to view patient history">
                        ${escapeHtml(v.patient_name)}
                    </a>
                </td>
                <td class="table-tests">${renderTestNames(v.tests)}</td>
                <td class="table-date">${formatDate(v.created_at, v.recorded_timezone)}</td>
                <td class="num"><span class="mono">${formatMoney(v.total_amount)}</span></td>
                <td class="num">${paidHtml}</td>
                <td><span class="badge badge-${safeStatus}">${escapeHtml(visitStatusLabel(v))}</span></td>
                <td class="actions-cell">${actionsHtml}</td>
            </tr>`;
        })
        .join('');

    // Stagger rows in after render
    staggerList(body.querySelectorAll('tr'));
}

/* ==========================================================================
   Quick Settlement Modal
   ========================================================================== */

window.openSettleModal = async function (visitId) {
    pendingPayment ??= restorePendingPayment();
    if (pendingPayment) visitId = pendingPayment.visitId;
    let visit = allVisits.find((v) => v.id === visitId);
    if (!visit) {
        try {
            visit = await api.get(`/api/visits/${visitId}`);
        } catch (err) {
            api.showToast('Could not load visit details: ' + err.message, true);
            return;
        }
    }

    activeSettleVisit = visit;

    const total = Number(visit.total_amount) || 0;
    const paid = Number(visit.paid_amount) || 0;
    const due = Math.max(0, Math.round((total - paid) * 100) / 100);

    const bannerEl = document.getElementById('settle-patient-banner');
    const totalEl = document.getElementById('settle-total-display');
    const paidEl = document.getElementById('settle-paid-display');
    const dueEl = document.getElementById('settle-due-display');
    const amountInput = document.getElementById('settle-amount-input');
    const modalOverlay = document.getElementById('settle-modal-overlay');

    if (bannerEl) {
        const pName = visit.patient_name || (visit.patient ? visit.patient.name : 'Patient');
        bannerEl.innerHTML = `<strong>${escapeHtml(pName)}</strong> · PIN: <span class="mono font-semibold">${escapeHtml(visit.pin)}</span> · Date: ${formatDate(visit.created_at, visit.recorded_timezone)}`;
    }

    if (totalEl) totalEl.textContent = formatMoney(total);
    if (paidEl) paidEl.textContent = formatMoney(paid);
    if (dueEl) dueEl.textContent = formatMoney(due);

    if (amountInput) {
        amountInput.value = pendingPayment ? pendingPayment.amount : (due > 0 ? due : '');
        amountInput.readOnly = Boolean(pendingPayment);
        amountInput.max = due;
        updateSettleCalc(due, due);
    }

    if (modalOverlay) {
        modalOverlay.classList.add('open');
        setTimeout(() => {
            if (amountInput) {
                amountInput.focus();
                amountInput.select();
            }
        }, 60);
    }
};

function updateSettleCalc(due, enteredAmount) {
    const feedbackEl = document.getElementById('settle-calc-feedback');
    const amountInput = document.getElementById('settle-amount-input');
    const saveBtn = document.getElementById('save-settle-btn');
    const savePrintBtn = document.getElementById('save-settle-print-btn');

    if (!feedbackEl) return;
    amountInput.removeAttribute('aria-invalid');

    if (pendingPayment) {
        feedbackEl.className = 'hint-text';
        feedbackEl.textContent = 'Payment outcome unconfirmed. Retry the original amount to confirm collection.';
        saveBtn.disabled = savingPayment;
        savePrintBtn.disabled = savingPayment;
        return;
    }

    if (isNaN(enteredAmount) || enteredAmount <= 0) {
        amountInput.setAttribute('aria-invalid', 'true');
        feedbackEl.className = 'hint-text error-text';
        feedbackEl.textContent = 'Please enter an amount greater than 0.';
        if (saveBtn) saveBtn.disabled = true;
        if (savePrintBtn) savePrintBtn.disabled = true;
        return;
    }

    try { minorUnits(enteredAmount, 'Payment'); }
    catch (err) {
        amountInput.setAttribute('aria-invalid', 'true');
        feedbackEl.className = 'hint-text error-text';
        feedbackEl.textContent = err.message;
        if (saveBtn) saveBtn.disabled = true;
        if (savePrintBtn) savePrintBtn.disabled = true;
        return;
    }
    if (enteredAmount > due) {
        amountInput.setAttribute('aria-invalid', 'true');
        feedbackEl.className = 'hint-text error-text';
        feedbackEl.textContent = `Amount exceeds remaining balance of ${formatMoney(due)}.`;
        if (saveBtn) saveBtn.disabled = true;
        if (savePrintBtn) savePrintBtn.disabled = true;
        return;
    }

    if (saveBtn) saveBtn.disabled = false;
    if (savePrintBtn) savePrintBtn.disabled = false;

    const remaining = Math.max(0, Math.round((due - enteredAmount) * 100) / 100);
    if (remaining === 0) {
        feedbackEl.className = 'hint-text text-pine';
        feedbackEl.textContent = '✓ Balance will be fully settled (Remaining: Rs 0)';
    } else {
        feedbackEl.className = 'hint-text';
        feedbackEl.textContent = `Partial payment: Remaining balance will be ${formatMoney(remaining)}.`;
    }
}

function closeSettleModal() {
    if (pendingPayment) return;
    const modalOverlay = document.getElementById('settle-modal-overlay');
    if (modalOverlay) modalOverlay.classList.remove('open');
    activeSettleVisit = null;
}

async function handleSettleSubmit(printInvoice = false) {
    if (!activeSettleVisit || savingPayment) return;

    const amountInput = document.getElementById('settle-amount-input');
    const amount = pendingPayment ? pendingPayment.amount : Number(amountInput.value);

    const total = Number(activeSettleVisit.total_amount) || 0;
    const paid = Number(activeSettleVisit.paid_amount) || 0;
    const due = Math.max(0, Math.round((total - paid) * 100) / 100);

    if (!pendingPayment && (!amountInput.reportValidity() || amount <= 0 || amount > due)) {
        updateSettleCalc(due, amount);
        return;
    }

    const saveBtn = document.getElementById('save-settle-btn');
    const savePrintBtn = document.getElementById('save-settle-print-btn');
    const submittedButton = printInvoice ? savePrintBtn : saveBtn;
    if (saveBtn) saveBtn.disabled = true;
    if (savePrintBtn) savePrintBtn.disabled = true;
    submittedButton?.setAttribute('aria-busy', 'true');

    const feedbackEl = document.getElementById('settle-calc-feedback');
    feedbackEl.className = 'hint-text';
    feedbackEl.textContent = 'Recording payment…';

    savingPayment = true;
    amountInput.disabled = true;
    const visitId = activeSettleVisit.id;
    const pin = activeSettleVisit.pin;

    try {
        if (!pendingPayment) {
            const intent = { request_id: crypto.randomUUID(), visitId, amount };
            localStorage.setItem(paymentKeyPrefix + intent.request_id, JSON.stringify(intent));
            pendingPayment = intent;
        }
        await api.post(`/api/visits/${visitId}/pay`, { amount, request_id: pendingPayment.request_id });
        localStorage.removeItem(paymentKeyPrefix + pendingPayment.request_id);
        pendingPayment = null;
        closeSettleModal();
        api.showToast(`Recorded payment of ${formatMoney(amount)} for PIN ${pin} ✓`);
        await loadEntries();

        if (printInvoice) {
            window.open(`/print/invoice.html?visit=${visitId}`, '_blank');
        }
    } catch (err) {
        if (pendingPayment && [400, 404, 409].includes(err.status)) {
            localStorage.removeItem(paymentKeyPrefix + pendingPayment.request_id);
            pendingPayment = null;
        }
        api.showToast(`Could not record payment: ${err.message}`, true);
        if (saveBtn) saveBtn.disabled = false;
        if (savePrintBtn) savePrintBtn.disabled = false;
    } finally {
        submittedButton?.removeAttribute('aria-busy');
        savingPayment = false;
        amountInput.disabled = false;
        amountInput.readOnly = Boolean(pendingPayment);
        updateSettleCalc(due, amount);
    }
}

// Settlement Modal Event Listeners
const settleAmountInput = document.getElementById('settle-amount-input');
if (settleAmountInput) {
    settleAmountInput.addEventListener('input', () => {
        if (!activeSettleVisit) return;
        const total = Number(activeSettleVisit.total_amount) || 0;
        const paid = Number(activeSettleVisit.paid_amount) || 0;
        const due = Math.max(0, Math.round((total - paid) * 100) / 100);
        updateSettleCalc(due, Number(settleAmountInput.value));
    });
}

const payFullBtn = document.getElementById('settle-pay-full-btn');
if (payFullBtn) {
    payFullBtn.addEventListener('click', () => {
        if (!activeSettleVisit || pendingPayment || savingPayment) return;
        const total = Number(activeSettleVisit.total_amount) || 0;
        const paid = Number(activeSettleVisit.paid_amount) || 0;
        const due = Math.max(0, Math.round((total - paid) * 100) / 100);
        if (settleAmountInput) {
            settleAmountInput.value = due;
            updateSettleCalc(due, due);
            settleAmountInput.focus();
        }
    });
}

const settleForm = document.getElementById('settle-form');
if (settleForm) {
    settleForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleSettleSubmit(false);
    });
}

const saveSettlePrintBtn = document.getElementById('save-settle-print-btn');
if (saveSettlePrintBtn) {
    saveSettlePrintBtn.addEventListener('click', () => {
        handleSettleSubmit(true);
    });
}

const closeSettleBtn = document.getElementById('close-settle-btn');
if (closeSettleBtn) closeSettleBtn.addEventListener('click', closeSettleModal);

const cancelSettleBtn = document.getElementById('cancel-settle-btn');
if (cancelSettleBtn) cancelSettleBtn.addEventListener('click', closeSettleModal);

const settleModalOverlay = document.getElementById('settle-modal-overlay');
if (settleModalOverlay) {
    settleModalOverlay.addEventListener('click', (e) => {
        if (e.target === settleModalOverlay) closeSettleModal();
    });
}

/* ==========================================================================
   Patient History Modal & Void
   ========================================================================== */

const entriesBodyEl = document.getElementById('entries-body');
if (entriesBodyEl) {
    entriesBodyEl.addEventListener('click', (e) => {
        const voidBtn = e.target.closest('.btn-void-visit');
        if (!voidBtn) return;
        const id = Number(voidBtn.dataset.voidId);
        const pin = voidBtn.dataset.voidPin || '';
        if (id) window.confirmVoid(id, pin);
    });
}

window.confirmVoid = async function (id, pin) {
    const ok = confirm(`Void visit PIN ${pin}?\n\nThis removes it from active billing. Recorded collections are preserved. Voiding does not issue a refund.`);
    if (!ok) return;

    try {
        await api.post(`/api/visits/${id}/void`);
        api.showToast(`Visit PIN ${pin} marked as voided.`);
        await loadEntries();
    } catch (err) {
        if (err.status === 401) {
            api.showToast('Sign in through the Admin Portal before voiding a visit.', true);
            return;
        }
        alert('Could not void visit: ' + err.message);
    }
};

let historyPatientId = null;
const historyPages = RecordPages.create(document.getElementById('history-modal-pages'), cursor =>
    api.get(RecordPages.url(`/api/patients/${historyPatientId}/history`, {}, cursor)), {
    loading: () => { document.getElementById('history-modal-content').textContent = 'Loading history…'; },
    received: renderPatientHistory,
    failed: err => {
        document.getElementById('history-modal-content').innerHTML = `<div class="error-text">Could not load history: ${escapeHtml(err.message)}</div>`;
    },
});

window.openPatientHistory = function (patientId) {
    historyPatientId = patientId;
    const modalOverlay = document.getElementById('history-modal-overlay');
    modalOverlay.querySelector('.modal-body').scrollTop = 0;
    modalOverlay.classList.add('open');
    document.getElementById('history-modal-title').textContent = 'Patient History';
    document.getElementById('history-patient-meta').textContent = 'Loading patient details…';
    historyPages.reset();
};

function renderTestNames(tests) {
    if (!tests?.length) return '';
    if (tests.length <= 3) return escapeHtml(tests.join(', '));
    const items = tests.map(test => `<li>${escapeHtml(test)}</li>`).join('');
    return `<details><summary>${tests.length} tests</summary><ul>${items}</ul></details>`;
}

function renderPatientHistory({ patient: p, visits }) {
    const contentEl = document.getElementById('history-modal-content');
    document.getElementById('history-modal-title').textContent = `Patient History — ${p.name}`;
    document.getElementById('history-patient-meta').textContent = `${p.identifier} · Age: ${p.age ?? '—'} · Gender: ${p.gender || '—'} · Phone: ${p.contact || '—'} · Registered: ${formatDate(p.created_at)}`;

        if (!visits.length) {
            contentEl.innerHTML = '<div class="empty-state">No past visits recorded for this patient.</div>';
            return;
        }

        contentEl.innerHTML = `
            <div class="table-scroll" role="region" aria-label="Patient visit history" tabindex="0">
            <table class="data-table data-table-wide">
                <thead>
                    <tr>
                        <th scope="col">PIN</th>
                        <th scope="col">Date</th>
                        <th scope="col">Tests Done</th>
                        <th scope="col" class="num">Total</th>
                        <th scope="col" class="num">Paid</th>
                        <th scope="col">Status</th>
                        <th scope="col">Actions</th>
                    </tr>
                </thead>
                <tbody>
                    ${visits
                        .map(
                            (v) => `
                        <tr class="${v.status === 'voided' ? 'row-voided' : ''}">
                            <td class="mono table-pin">${escapeHtml(v.pin)}</td>
                            <td class="table-date">${formatDate(v.created_at, v.recorded_timezone)}</td>
                            <td class="table-tests">${renderTestNames(v.tests)}</td>
                            <td class="num">${formatMoney(v.total_amount)}</td>
                            <td class="num">${formatMoney(v.paid_amount)}</td>
                            <td><span class="badge badge-${['pending', 'completed', 'voided'].includes(v.status) ? v.status : 'unknown'}">${escapeHtml(visitStatusLabel(v))}</span></td>
                            <td>
                                ${v.status !== 'voided' ? `
                                    ${(v.can_issue_final_report ?? (v.status === 'completed' && ['approved','legacy'].includes(v.review_state))) ? `<a class="btn btn-ghost" href="/print/report.html?visit=${v.id}" target="_blank" style="padding:4px 8px; font-size:0.82rem;">Report</a>` : ''}
                                    <a class="btn btn-ghost" href="/print/invoice.html?visit=${v.id}" target="_blank" style="padding:4px 8px; font-size:0.82rem;">Invoice</a>
                                ` : `<a class="btn btn-ghost" href="/print/invoice.html?visit=${v.id}" target="_blank">Historical invoice</a>`}
                            </td>
                        </tr>`
                        )
                        .join('')}
                </tbody>
            </table>
            </div>
        `;
}

function closePatientHistory() {
    historyPages.invalidate();
    const modalOverlay = document.getElementById('history-modal-overlay');
    if (modalOverlay) modalOverlay.classList.remove('open');
}

const closeBtn = document.getElementById('close-history-btn');
if (closeBtn) closeBtn.addEventListener('click', closePatientHistory);

const closeFooterBtn = document.getElementById('close-history-footer-btn');
if (closeFooterBtn) closeFooterBtn.addEventListener('click', closePatientHistory);

const historyModalOverlay = document.getElementById('history-modal-overlay');
if (historyModalOverlay) {
    historyModalOverlay.addEventListener('click', (e) => {
        if (e.target === historyModalOverlay) closePatientHistory();
    });
}

// Global Escape Key to close open modals
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
        if (settleModalOverlay && settleModalOverlay.classList.contains('open')) {
            closeSettleModal();
        } else if (historyModalOverlay && historyModalOverlay.classList.contains('open')) {
            closePatientHistory();
        }
    }
});

// Filter Pills Click Handlers
const filterPills = document.querySelectorAll('.filter-pill');
filterPills.forEach((pill) => {
    pill.addEventListener('click', () => {
        filterPills.forEach((p) => {
            p.classList.remove('active');
            p.setAttribute('aria-selected', 'false');
        });
        pill.classList.add('active');
        pill.setAttribute('aria-selected', 'true');
        currentPaymentFilter = pill.getAttribute('data-filter') || 'all';
        loadEntries();
    });
});

const entrySearch = document.getElementById('entry-search');
const entryParams = new URLSearchParams(location.search);
entrySearch.value = (entryParams.get('search') ?? '').slice(0, 120);
const queueEntrySearch = debounce(loadEntries, 150);
entrySearch.addEventListener('input', () => {
    entryPages.invalidate();
    skeletonRows(document.getElementById('entries-body'), 8, 5);
    queueEntrySearch();
});
for (const filter of ['status-filter', 'entry-start', 'entry-end']) {
    document.getElementById(filter).addEventListener('change', loadEntries);
}

const profileId = entryParams.get('patient');
const historyTrigger = document.getElementById('profile-history-btn');
if (/^[1-9]\d*$/.test(profileId ?? '') && Number.isSafeInteger(Number(profileId))) {
    historyTrigger.hidden = false;
    historyTrigger.addEventListener('click', () => openPatientHistory(profileId));
}
loadEntries().then(() => {
    pendingPayment = restorePendingPayment();
    if (pendingPayment) openSettleModal(pendingPayment.visitId);
    else if (!historyTrigger.hidden && document.activeElement === document.body) {
        historyModalOverlay.dataset.dialogReturn = historyTrigger.id;
        openPatientHistory(profileId);
    }
});
