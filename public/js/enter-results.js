function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
}

function escapeAttr(value) {
    return escapeHtml(value).replace(/"/g, '&quot;');
}

function resultControl(parameter, fieldId, recorded) {
    const attrs = `id="${fieldId}" data-param-id="${parameter.id}" aria-describedby="${fieldId}-unit ${fieldId}-range ${fieldId}-flag"`;
    const value = escapeAttr(parameter.value ?? '');
    if (recorded) return `<input ${attrs} type="text" value="${value}" readonly>`;
    if (parameter.result_type === 'qualitative') {
        const options = (parameter.allowed_values || []).map(label =>
            `<option value="${escapeAttr(label)}">${escapeHtml(label)}</option>`).join('');
        return `<div class="field"><select ${attrs}><option value="">Select result</option>${options}</select></div>`;
    }
    const inputMode = parameter.result_type === 'numeric' ? ' inputmode="decimal"' : '';
    return `<input ${attrs} type="text"${inputMode} placeholder="Required result" maxlength="500">`;
}

function editableResults() {
    return Array.from(document.querySelectorAll('#results-form [data-param-id]:not([readonly])'));
}

const params = new URLSearchParams(window.location.search);
const visitId = params.get('visit');
const fromPage = params.get('from');
let visit = null;
let savingResults = false;
const saveBtn = document.getElementById('save-btn');
const progress = document.getElementById('results-progress');

if (fromPage === 'my-entries') {
    const cancelBtn = document.getElementById('cancel-btn');
    if (cancelBtn) cancelBtn.href = '/my-entries.html';
    const heading = document.getElementById('page-heading');
    if (heading) heading.textContent = 'Enter results';
}

function updateProgress() {
    if (!visit || visit.results_locked) return;
    const missing = editableResults().filter(input => !input.value.trim()).length;
    progress.hidden = false;
    progress.textContent = missing
        ? `${missing} required ${missing === 1 ? 'result' : 'results'} missing. You can save results now and continue later.`
        : 'All required results are ready. Saving submits them for clinical verification.';
    saveBtn.textContent = missing ? 'Save Partial Results' : 'Submit for verification';
}

async function load() {
    if (!visitId) {
        document.getElementById('visit-subtitle').textContent = 'No visit specified.';
        return;
    }
    try {
        visit = await api.get(`/api/visits/${visitId}`);
        document.getElementById('visit-subtitle').textContent =
            `${visit.patient.name} — PIN ${visit.pin} — ${formatDate(visit.created_at, visit.recorded_timezone)}${visit.historical_metadata_reconstructed ? ' — Patient and test details reconstructed at upgrade' : ''}`;

        const reviewLabel = visit.status === 'voided' ? 'Voided' : ({
            draft: 'Pending results',
            pending_verification: 'Awaiting verification',
            rejected: 'Rejected, correction required',
            approved: visit.amended ? 'Verified amendment' : 'Verified',
            legacy: 'Legacy completed',
        })[visit.review_state];
        if (reviewLabel) document.getElementById('visit-subtitle').append(` ? ${reviewLabel}`);
        const isReadOnly = Boolean(visit.results_locked);
        if (isReadOnly) {
            const heading = document.getElementById('page-heading');
            if (heading) heading.textContent = visit.status === 'voided' ? 'Historical results (voided visit)' : 'View results';
            document.getElementById('results-lock-notice').hidden = false;
            document.getElementById('save-btn').style.display = 'none';
            document.getElementById('cancel-btn').textContent = 'Back';
        }

        const uniqueTests = new Map(visit.tests.map(test => [test.test_id, test]));
        document.getElementById('results-form').innerHTML = Array.from(uniqueTests.values())
            .map((t) => {
                const rows = t.parameters
                    .map(
                        (p) => {
                            const recorded = isReadOnly || p.value !== null;
                            const fieldId = `result-${p.id}`;
                            const critical = recorded && p.critical;
                            return `
                    <div class="result-param-row${critical ? ' flag-critical' : ''}">
                        <label class="pname" for="${fieldId}">${escapeHtml(p.name)}</label>
                        ${resultControl(p, fieldId, recorded)}
                        <span id="${fieldId}-unit" class="unit-cell">${escapeHtml(p.unit || '')}</span>
                        <span id="${fieldId}-range" class="range">${p.normal_range ? `Range: ${escapeHtml(p.normal_range)}` : ''}</span>
                        <span id="${fieldId}-flag" class="flag-badge${critical ? ' badge-critical' : ''}">${critical ? escapeHtml(p.critical) : ''}</span>
                    </div>`;
                        }
                    )
                    .join('');
                return `<div class="result-section" style="margin-bottom:14px;"><div class="result-section-title">${escapeHtml(t.name)}</div>${rows || '<p class="hint-text" style="padding:12px 16px;margin:0;">No parameters configured for this test.</p>'}</div>`;
            })
            .join('');

        const controls = editableResults();
        controls.forEach((input, index) => {
            input.addEventListener('input', updateProgress);
            // Native selects retain their standard keyboard interaction.
            if (input.tagName === 'SELECT') return;
            input.addEventListener('keydown', (e) => {
                if (e.key === 'Enter') {
                    e.preventDefault();
                    const next = controls[index + 1];
                    if (next) {
                        next.focus();
                        next.select?.();
                    } else {
                        saveBtn.focus();
                    }
                }
            });
        });
        updateProgress();
        if (!isReadOnly) saveBtn.disabled = false;
    } catch (err) {
        document.getElementById('visit-subtitle').textContent = `Could not load visit: ${err.message}`;
    }
}

saveBtn.addEventListener('click', async () => {
    if (!visit || visit.results_locked || savingResults) return;
    const errorEl = document.getElementById('save-error');
    errorEl.textContent = '';
    const inputs = editableResults();
    const results = inputs
        .map((i) => ({ parameter_id: Number(i.dataset.paramId), value: i.value.trim() }))
        .filter((r) => r.value !== '');
    if (!results.length && inputs.length) {
        errorEl.textContent = 'Enter at least one result before saving.';
        return;
    }

    savingResults = true;
    saveBtn.disabled = true;
    try {
        const saved = await api.post(`/api/visits/${visitId}/results`, { results });
        if (saved.status === 'pending') {
            await load();
            if (!visit.results_locked) progress.textContent = `Partial results saved. ${progress.textContent}`;
            return;
        }
        visit.results_locked = true;
        if (fromPage === 'my-entries') {
            window.location.href = '/my-entries.html';
        } else {
            window.open(`/print/invoice.html?visit=${visitId}`, '_blank');
            window.location.href = '/pending-tests.html';
        }
    } catch (err) {
        errorEl.textContent = err.message;
    } finally {
        savingResults = false;
        saveBtn.disabled = Boolean(visit.results_locked);
    }
});

load();
