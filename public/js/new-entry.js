// ---- Wizard state ----
const state = {
    step: 1,
    selectedTests: [],       // [{id, name, price, parameters:[{id,name,unit,normal_range}]}]
    selectedPatientId: null, // existing patient id, if chosen from search
    patientIdentity: null,
    duplicateReview: null,
    confirmedIdentity: null,
    checkingPatient: false,
    discount: 0,
    paidAmount: 0,
    visitId: null,
    pin: null,
    visitRequestId: null,
    visitRequestBody: null,
    saving: false,
    resultValues: {},        // parameter_id -> value
};

const TOTAL_STEPS = 5;
const interruptedVisitKey = 'labtech.new-entry.visit-request';

function escapeHtml(str) {
    const div = document.createElement('div');
    div.textContent = str ?? '';
    return div.innerHTML;
}

function goToStep(n) {
    const previousStep = state.step;
    const isForward = n > previousStep;
    state.step = n;
    
    for (let i = 1; i <= TOTAL_STEPS; i++) {
        const el = document.getElementById(`step-${i}`);
        if (i === n) {
            el.style.display = '';
            el.className = isForward ? 'slide-in-right' : 'slide-in-left';
        } else {
            el.style.display = 'none';
            el.className = '';
        }
    }
    
    document.querySelectorAll('#stepper .step').forEach((el) => {
        const s = Number(el.dataset.step);
        el.classList.toggle('active', s === n);
        el.classList.toggle('done', s < n);
        if (s === n) el.setAttribute('aria-current', 'step');
        else el.removeAttribute('aria-current');
    });
    
    const currentStep = document.querySelector('#stepper [aria-current="step"] .step-name');
    document.getElementById('wizard-progress').textContent = `Step ${n} of ${TOTAL_STEPS} · ${currentStep.textContent}`;

    const backBtn = document.getElementById('back-btn');
    const nextBtn = document.getElementById('next-btn');
    backBtn.style.visibility = n === 1 ? 'hidden' : 'visible';

    if (n === 2) {
        updateSpecimenAutoDetection();
        if (profilePatientId && !state.selectedPatientId) {
            patientSearchInput.value = `LAB-${profilePatientId}`;
            patientSearchInput.dispatchEvent(new Event('input', { bubbles: true }));
            profilePatientId = null;
        }
    }
    if (n === 3) renderBilling();
    if (n === 5) {
        nextBtn.style.display = 'none';
    } else {
        nextBtn.style.display = '';
        nextBtn.textContent = n === 4 ? 'Save visit' : 'Next';
    }
    if (n === 4) renderResultsForm();
    updateWizardSummary();
    if (previousStep !== n) {
        const heading = document.querySelector(`#step-${n} h2`);
        if (heading) {
            heading.tabIndex = -1;
            heading.focus();
        }
    }
}

// ---------------- STEP 1: Tests ----------------

const testSearchInput = document.getElementById('test-search');
const testResultsBox = document.getElementById('test-results');
const quickPickList = document.getElementById('quick-pick-list');
const quickPickStatus = document.getElementById('quick-pick-status');
const quickPickRetry = document.getElementById('quick-pick-retry');
let frequentTests = [];

async function loadFrequentTests() {
    quickPickRetry.disabled = true;
    quickPickStatus.textContent = 'Loading frequent tests…';
    try {
        frequentTests = await api.get('/api/tests/frequent?limit=10');
        renderQuickPickButtons();
        quickPickStatus.textContent = frequentTests.length ? '' : 'No frequent tests yet. Use test search.';
        if (!quickPickRetry.hidden && state.step === 1 && document.activeElement === document.body) testSearchInput.focus();
        quickPickRetry.hidden = true;
    } catch {
        quickPickStatus.textContent = 'Frequent tests could not load. Test search is still available.';
        quickPickRetry.hidden = false;
    } finally {
        quickPickRetry.disabled = false;
    }
}
quickPickRetry.addEventListener('click', loadFrequentTests);

function renderQuickPickButtons() {
    const focused = quickPickList.contains(document.activeElement) ? document.activeElement.dataset.id : null;
    quickPickList.innerHTML = frequentTests
        .map((t) => {
            const isSelected = state.selectedTests.some((st) => st.id === t.id);

            return `
            <button type="button" class="btn btn-ghost quick-pick-btn" data-id="${t.id}" aria-pressed="${isSelected}">
                <span aria-hidden="true">${isSelected ? '✓' : '+'}</span><span>${escapeHtml(t.name)}</span>
                <span class="mono quick-pick-price">${formatMoney(t.price)}</span>
            </button>
        `;
        })
        .join('');

    quickPickList.querySelectorAll('.quick-pick-btn').forEach((btn) => {
        if (btn.dataset.id === focused) btn.focus({ preventScroll: true });
        btn.addEventListener('click', () => {
            const testId = Number(btn.dataset.id);
            const test = frequentTests.find((t) => t.id === testId);
            if (!test) return;

            if (state.selectedTests.some((st) => st.id === test.id)) {
                removeTest(test.id);
            } else {
                addTest(test);
            }
        });
    });
}

function lookupList({ input, box, path, label, option, onInput, keyboard = false }) {
    const items = document.createElement('div');
    const controls = document.createElement('nav');
    controls.setAttribute('aria-label', `${label} search pages`);
    items.setAttribute('aria-live', 'polite');
    box.append(items, controls);
    let open = false;
    const stages = RecordPages.create(controls, cursor =>
        api.get(RecordPages.url(path, { search: input.value.trim() }, cursor, 10)), {
        loading: () => { items.textContent = `Searching ${label}…`; },
        received: data => {
            items.replaceChildren(...data.items.map(option));
            if (!data.items.length) items.textContent = `No matching ${label}.`;
        },
        failed: err => {
            items.textContent = `Could not search ${label}: ${err.message}`;
            if (keyboard) {
                const retry = document.createElement('button');
                retry.type = 'button';
                retry.className = 'btn btn-ghost';
                retry.textContent = 'Retry test search';
                retry.addEventListener('click', () => { input.focus(); stages.reset(); });
                items.append(retry);
            }
        },
    });
    const search = debounce(() => { if (open) stages.reset(); }, 220);
    const close = () => { open = false; stages.invalidate(); box.style.display = 'none'; };
    input.addEventListener('input', () => {
        onInput?.();
        close();
        if (!input.value.trim()) return;
        open = true;
        items.textContent = `Searching ${label}…`;
        box.style.display = '';
        search();
    });
    document.addEventListener('click', event => {
        if (!event.composedPath().includes(input.parentElement)) close();
    });
    if (keyboard) input.parentElement.addEventListener('keydown', event => {
        if (!open) return;
        if (event.key === 'Escape') {
            event.preventDefault();
            close();
            input.focus();
            return;
        }
        if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
        const choices = [...items.querySelectorAll('button:not(:disabled)')];
        if (!choices.length) return;
        event.preventDefault();
        const index = choices.indexOf(document.activeElement);
        const next = event.key === 'ArrowDown' ? choices[index + 1] : choices[index - 1] || (index < 0 && choices.at(-1));
        (next || input).focus();
    });
    return { close };
}

const testLookup = lookupList({
    input: testSearchInput, box: testResultsBox, path: '/api/tests', label: 'tests', keyboard: true,
    option: test => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'item btn btn-ghost';
        button.dataset.id = test.id;
        const selected = state.selectedTests.some(item => item.id === test.id);
        for (const [className, value] of [['test-choice-name', test.name], ['mono test-choice-price', formatMoney(test.price)]]) {
            const span = document.createElement('span');
            span.className = className;
            span.textContent = value;
            button.append(span);
        }
        if (selected) button.append(' · Selected');
        button.addEventListener('click', () => {
            addTest(test);
            testSearchInput.value = '';
            testLookup.close();
            testSearchInput.focus();
        });
        return button;
    },
});

function addTest(test) {
    if (state.selectedTests.some((t) => t.id === test.id)) return;
    state.selectedTests.push(test);
    document.getElementById('test-selection-error').textContent = '';
    renderTestChips();
    updateSpecimenAutoDetection();
}

function removeTest(id) {
    state.selectedTests = state.selectedTests.filter((t) => t.id !== id);
    renderTestChips();
    updateSpecimenAutoDetection();
}

function renderTestChips() {
    const list = document.getElementById('test-chip-list');
    const subtotal = document.getElementById('selected-test-subtotal');
    const hasTests = state.selectedTests.length > 0;
    document.getElementById('test-empty-hint').hidden = hasTests;
    subtotal.hidden = !hasTests;
    try {
        subtotal.textContent = hasTests ? `Subtotal ${formatMoney(subtotalMinor(state.selectedTests.map(test => test.price)) / 100)}` : '';
    } catch {
        subtotal.textContent = 'Review test prices';
    }
    list.innerHTML = state.selectedTests
        .map(
            (t) => `<li class="chip"><span class="test-choice-name">${escapeHtml(t.name)}</span><span class="mono test-choice-price">${formatMoney(t.price)}</span>
                <button type="button" data-id="${t.id}" aria-label="Remove ${escapeHtml(t.name).replace(/"/g, '&quot;')}">×</button></li>`
        )
        .join('');
    list.querySelectorAll('button[data-id]').forEach((btn, index) => {
        btn.addEventListener('click', () => {
            removeTest(Number(btn.dataset.id));
            (list.querySelectorAll('button')[Math.min(index, state.selectedTests.length - 1)] || testSearchInput).focus();
        });
    });
    renderQuickPickButtons();
    updateWizardSummary();
}

function updateWizardSummary() {
    const pill = document.getElementById('wizard-summary-pill');
    const countEl = document.getElementById('wizard-summary-count');
    const totalEl = document.getElementById('wizard-summary-total');
    if (!pill || !countEl || !totalEl) return;

    const count = state.selectedTests.length;
    if (!count || state.step >= 5) {
        pill.style.display = 'none';
        return;
    }
    countEl.textContent = count === 1 ? '1 test selected' : `${count} tests selected`;
    try {
        totalEl.textContent = formatMoney(discountedTotal(state.selectedTests.map(test => test.price), state.discount));
    } catch {
        totalEl.textContent = 'Review billing';
    }
    pill.style.display = '';
}

// ---------------- STEP 2: Patient ----------------

const patientSearchInput = document.getElementById('patient-search');
const patientResultsBox = document.getElementById('patient-results');
const patientNote = document.getElementById('selected-patient-note');
const patientFields = ['p-name', 'p-age', 'p-gender', 'p-contact'].map(id => document.getElementById(id));
const identityCheckbox = document.getElementById('patient-identity-confirmed');
const identityError = document.getElementById('patient-identity-error');
const clearPatientButton = document.getElementById('clear-patient-selection');
const duplicatePanel = document.getElementById('patient-duplicate-panel');
const duplicateSeparateButton = document.getElementById('patient-duplicate-separate');
let displayedDuplicateReview = null;

function patientDetails() {
    const [name, age, gender, contact] = patientFields.map(input => input.value.trim());
    return { name, age: age === '' ? null : Number(age), gender: gender || null, contact: contact || null };
}

function patientSelectionKey() {
    return JSON.stringify([state.selectedPatientId, state.patientIdentity, patientDetails()]);
}

function clearIdentityConfirmation() {
    state.confirmedIdentity = null;
    state.duplicateReview = null;
    displayedDuplicateReview = null;
    duplicatePanel.hidden = true;
    identityCheckbox.checked = false;
    identityError.textContent = '';
}

function setPatientFieldsLocked(locked) {
    for (const field of patientFields) {
        if (field.tagName === 'SELECT') field.disabled = locked;
        else field.readOnly = locked;
    }
    clearPatientButton.hidden = !locked;
}

function patientOption(patient) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'item btn btn-ghost';
    button.style.cssText = 'display:block; width:100%; min-height:44px; text-align:left; white-space:normal;';
    button.dataset.id = patient.id;
    const contact = patient.contact ? ` · ${patient.contact}` : '';
    const age = patient.age == null ? 'Age unknown' : `Age ${patient.age} years`;
    button.textContent = `${patient.identifier} · ${patient.name} · ${age} · ${patient.gender || 'Gender unknown'}${contact}`;
    button.addEventListener('click', () => selectExistingPatient(patient));
    return button;
}

const patientLookup = lookupList({
    input: patientSearchInput, box: patientResultsBox, path: '/api/patients', label: 'patients',
    option: patientOption,
    onInput: () => { if (state.selectedPatientId) clearIdentityConfirmation(); },
});

function selectExistingPatient(patient) {
    patientLookup.close();
    clearIdentityConfirmation();
    state.selectedPatientId = patient.id;
    document.getElementById('patient-name-error').textContent = '';
    state.patientIdentity = patient.identity_version;
    patientSearchInput.value = patient.identifier;
    document.getElementById('p-name').value = patient.name;
    document.getElementById('p-age').value = patient.age ?? '';
    document.getElementById('p-gender').value = patient.gender ?? '';
    document.getElementById('p-contact').value = patient.contact ?? '';
    patientNote.textContent = `Selected patient ${patient.identifier}. Check their details before continuing.`;
    setPatientFieldsLocked(true);
    loadPatientHistory(patient.id);
    identityCheckbox.focus();
}

clearPatientButton.addEventListener('click', () => {
    patientLookup.close();
    patientHistoryPages.invalidate();
    state.selectedPatientId = null;
    state.patientIdentity = null;
    setPatientFieldsLocked(false);
    for (const field of patientFields) field.value = '';
    patientNote.textContent = '';
    patientSearchInput.value = '';
    document.getElementById('patient-history-box').style.display = 'none';
    clearIdentityConfirmation();
    patientSearchInput.focus();
});

identityCheckbox.addEventListener('change', () => {
    state.confirmedIdentity = null;
    identityError.textContent = '';
});

duplicateSeparateButton.addEventListener('click', () => {
    if (!displayedDuplicateReview) return;
    state.duplicateReview = displayedDuplicateReview;
    duplicatePanel.hidden = true;
    patientNote.textContent = 'A separate patient record will be created. Check the details before continuing.';
    identityCheckbox.focus();
});

function showDuplicateReview(result) {
    displayedDuplicateReview = result.review;
    state.duplicateReview = null;
    state.confirmedIdentity = null;
    identityCheckbox.checked = false;
    const summary = document.getElementById('patient-duplicate-summary');
    summary.textContent = result.more
        ? 'More patients may match. Search by patient ID or review the records below before creating another patient.'
        : 'Select an existing record if it identifies this patient. Keep a separate record only if these matches are different people.';
    document.getElementById('patient-duplicate-list').replaceChildren(...result.matches.map(patientOption));
    duplicatePanel.hidden = false;
    document.getElementById('patient-duplicate-title').focus();
}

const patientHistoryPages = RecordPages.create(document.getElementById('patient-history-pages'), cursor =>
    api.get(RecordPages.url(`/api/patients/${state.selectedPatientId}/history`, {}, cursor)), {
    loading: () => { document.getElementById('patient-history-content').textContent = 'Loading history…'; },
    received: renderPatientHistory,
    failed: err => {
        document.getElementById('patient-history-content').textContent = `Could not load history: ${err.message}`;
    },
});

function loadPatientHistory() {
    const historyBox = document.getElementById('patient-history-box');
    historyBox.style.display = '';
    patientHistoryPages.reset();
}

function renderPatientHistory({ visits, next_cursor }) {
    const contentEl = document.getElementById('patient-history-content');
    const countEl = document.getElementById('patient-history-count');
        countEl.textContent = next_cursor ? '' : `${visits.length} on this page`;

        if (!visits.length) {
            contentEl.innerHTML = '<p class="hint-text">No past visits recorded for this patient.</p>';
            return;
        }

        contentEl.innerHTML = `
            <table style="font-size: 0.9rem;">
                <thead>
                    <tr>
                        <th>Date</th>
                        <th>PIN</th>
                        <th>Tests Done</th>
                        <th class="num">Total</th>
                        <th>Status</th>
                        <th></th>
                    </tr>
                </thead>
                <tbody>
                    ${visits
                        .map(
                            (v) => {
                                const safeStatus = ['pending', 'completed', 'voided'].includes(v.status) ? v.status : 'unknown';
                                return `
                        <tr>
                            <td>${formatDate(v.created_at, v.recorded_timezone)}</td>
                            <td class="mono">${escapeHtml(v.pin)}</td>
                            <td>${escapeHtml((v.tests || []).join(', '))}</td>
                            <td class="num">${formatMoney(v.total_amount)}</td>
                            <td><span class="badge badge-${safeStatus}">${escapeHtml(safeStatus)}</span></td>
                            <td>
                                ${(v.can_issue_final_report ?? (v.status === 'completed' && ['approved','legacy'].includes(v.review_state))) ? `<a class="btn btn-ghost" href="/print/report.html?visit=${v.id}" target="_blank" style="padding:4px 8px; font-size:0.82rem;">Report</a>` : ''}
                            </td>
                        </tr>`;
                            }
                        )
                        .join('')}
                </tbody>
            </table>
        `;
}

patientFields.forEach(field => {
    field.addEventListener('input', () => {
        clearIdentityConfirmation();
        patientNote.textContent = '';
    });
});

// ---------------- STEP 2 Dropdowns: Referred By & Specimen ----------------

const selReferredBy = document.getElementById('v-referred-by-select');
const customReferredBy = document.getElementById('v-referred-by-custom');
const selSpecimen = document.getElementById('v-specimen-select');
const customSpecimen = document.getElementById('v-specimen-custom');
const specimenGuidance = document.getElementById('specimen-guidance');
const specimenFeedback = document.getElementById('specimen-options-feedback');
const specimenRetry = document.getElementById('specimen-retry');
const specimenAuto = document.getElementById('specimen-auto');
const customSpecimenField = document.getElementById('specimen-custom-field');
let specimenMode = 'automatic';
let specimenList = 'loading';

function updateSpecimenAutoDetection() {
    if (specimenMode === 'manual') return;

    selSpecimen.value = '';
    const ids = new Set(state.selectedTests.map(test => test.default_specimen_id));
    const assigned = [...ids].filter(Boolean);
    if (assigned.length > 1) {
        specimenGuidance.textContent = 'Selected tests have different specimen defaults. Choose a specimen if appropriate.';
    } else if (ids.size !== 1 || !assigned.length) {
        specimenGuidance.textContent = state.selectedTests.length ? 'Some selected tests have no specimen default. Choose a specimen if appropriate.' : '';
    } else {
        const value = String(assigned[0]);
        if (Array.from(selSpecimen.options).some(option => option.value === value)) {
            selSpecimen.value = value;
            specimenGuidance.textContent = 'Selected from the test defaults. You can change it.';
        } else {
            specimenGuidance.textContent = specimenList === 'ready' ? 'The test default is unavailable in the specimen list.' : '';
        }
    }
}

async function loadSpecimenOptions() {
    specimenList = 'loading';
    specimenRetry.disabled = true;
    specimenFeedback.textContent = 'Loading specimen options…';
    try {
        const specimens = await api.get('/api/specimen-types');
        const current = selSpecimen.value;
        const options = specimens.map(specimen => new Option(specimen.name, String(specimen.id)));
        selSpecimen.lastElementChild.before(...options);
        selSpecimen.value = current;
        specimenList = 'ready';
        specimenFeedback.textContent = specimens.length ? '' : 'No saved specimen types. You can enter a custom specimen.';
        if (!specimenRetry.hidden && state.step === 2 && document.activeElement === document.body) selSpecimen.focus();
        specimenRetry.hidden = true;
    } catch {
        specimenList = 'unavailable';
        specimenFeedback.textContent = 'Specimen options could not load. You can retry or enter a custom specimen.';
        specimenRetry.hidden = false;
    } finally {
        specimenRetry.disabled = false;
        updateSpecimenAutoDetection();
    }
}

async function loadReferralOptions() {
    const referrals = await api.get('/api/referral-sources').catch(() => []);
    selReferredBy.append(...referrals.map(referral => new Option(referral.name, referral.name)), new Option('Other (specify)', '__other__'));
}

if (selReferredBy && customReferredBy) {
    selReferredBy.addEventListener('change', () => {
        if (selReferredBy.value === '__other__') {
            customReferredBy.style.display = 'block';
            customReferredBy.focus();
        } else {
            customReferredBy.style.display = 'none';
            customReferredBy.value = '';
        }
    });
}

selSpecimen.addEventListener('change', () => {
    specimenMode = 'manual';
    specimenAuto.hidden = false;
    customSpecimenField.hidden = selSpecimen.value !== '__other__';
    specimenGuidance.textContent = selSpecimen.value ? 'Manual specimen selection. Test changes keep this choice.' : 'Specimen left blank manually.';
    if (!customSpecimenField.hidden) customSpecimen.focus();
});
specimenAuto.addEventListener('click', () => {
    specimenMode = 'automatic';
    customSpecimenField.hidden = true;
    customSpecimen.value = '';
    updateSpecimenAutoDetection();
    selSpecimen.focus();
    specimenAuto.hidden = true;
});
specimenRetry.addEventListener('click', loadSpecimenOptions);

loadReferralOptions();
loadSpecimenOptions();
loadFrequentTests();

// ---------------- STEP 3: Billing ----------------

function renderBilling() {
    const body = document.getElementById('billing-body');
    body.innerHTML = state.selectedTests
        .map((t) => `<tr><td>${escapeHtml(t.name)}</td><td class="num">${formatMoney(t.price)}</td></tr>`)
        .join('');

    const subtotal = state.selectedTests.reduce((sum, t) => sum + t.price, 0);
    document.getElementById('bill-subtotal').textContent = formatMoney(subtotal);

    const discountInput = document.getElementById('bill-discount');
    const paidInput = document.getElementById('bill-paid');
    discountInput.value = state.discount ? state.discount : '';
    paidInput.value = state.paidAmount ? state.paidAmount : '';

    function recalcTotal() {
        state.discount = Number(discountInput.value);
        state.paidAmount = Number(paidInput.value);
        discountInput.setCustomValidity('');
        paidInput.setCustomValidity('');
        updateWizardSummary();
        try {
            const total = discountedTotal(state.selectedTests.map(test => test.price), state.discount);
            document.getElementById('bill-total').textContent = formatMoney(total);
            try {
                if (minorUnits(state.paidAmount, 'Initial payment') > minorUnits(total)) throw new Error('Initial payment exceeds the visit total.');
            } catch (err) { paidInput.setCustomValidity(err.message); }
        } catch (err) {
            document.getElementById('bill-total').textContent = 'Review billing';
            discountInput.setCustomValidity(err.message);
        }
        for (const input of [discountInput, paidInput]) {
            const invalid = !input.validity.valid;
            input.setAttribute('aria-invalid', String(invalid));
            document.getElementById(`${input.id}-error`).textContent = invalid ? input.validationMessage : '';
        }
    }
    discountInput.oninput = recalcTotal;
    paidInput.oninput = recalcTotal;
    recalcTotal();
}

// ---------------- STEP 4: Results ----------------

function draftResultControl(test, parameter, value) {
    const attr = text => escapeHtml(text).replace(/"/g, '&quot;');
    const attrs = `data-param-id="${parameter.id}" aria-label="${attr(`${test.name}: ${parameter.name}`)}"`;
    if (parameter.result_type === 'qualitative') {
        const options = (parameter.allowed_values ?? []).map(label =>
            `<option value="${attr(label)}"${label === value ? ' selected' : ''}>${escapeHtml(label)}</option>`).join('');
        return `<div class="field"><select ${attrs}><option value="">Select result</option>${options}</select></div>`;
    }
    const inputMode = parameter.result_type === 'numeric' ? ' inputmode="decimal"' : '';
    return `<input ${attrs} type="text"${inputMode} value="${attr(value)}" placeholder="Required result" maxlength="500">`;
}

function renderResultsForm() {
    const container = document.getElementById('results-form');
    container.innerHTML = state.selectedTests
        .map((t) => {
            const rows = (t.parameters || [])
                .map((p) => {
                    const val = state.resultValues[p.id] ?? '';
                    return `
                    <div class="result-param-row">
                        <span class="pname">${escapeHtml(p.name)}</span>
                        ${draftResultControl(t, p, val)}
                        <span class="unit-cell">${escapeHtml(p.unit || '')}</span>
                        <span class="range">${p.demographic_ranges?.length ? 'Selected at ordering' : escapeHtml(p.normal_range || '')}</span>
                    </div>`;
                })
                .join('');
            return `
                <div class="result-section">
                    <div class="result-section-title">${escapeHtml(t.name)}</div>
                    ${rows || '<p class="hint-text" style="padding:12px 16px;margin:0;">No parameters configured for this test.</p>'}
                </div>`;
        })
        .join('');

    const controls = Array.from(container.querySelectorAll('[data-param-id]'));
    function updateResultProgress() {
        const remaining = controls.filter(control => !control.value.trim()).length;
        document.getElementById('result-progress').textContent = remaining
            ? `${remaining} required ${remaining === 1 ? 'result' : 'results'} remaining. Save now to continue later from Pending Tests.`
            : 'All configured results entered. Save to submit for clinical verification.';
        document.getElementById('next-btn').textContent = remaining ? 'Save pending visit' : 'Save for verification';
    }
    updateResultProgress();
    controls.forEach((control, index) => {
        control.addEventListener('input', () => {
            state.resultValues[control.dataset.paramId] = control.value;
            updateResultProgress();
        });
        if (control.tagName === 'SELECT') return;
        control.addEventListener('keydown', event => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            (controls[index + 1] || document.getElementById('next-btn')).focus();
        });
    });
}


// ---------------- STEP 5: Finish ----------------

async function finishVisit() {
    if (state.saving) return;
    if (!state.visitId && !state.visitRequestBody && state.confirmedIdentity !== patientSelectionKey()) {
        goToStep(2);
        identityError.textContent = 'Review and confirm the patient before saving.';
        identityCheckbox.focus();
        return;
    }
    state.saving = true;
    const progress = document.getElementById('finish-progress');
    progress.textContent = 'Saving visit…';
    const errorEl = document.getElementById('finish-error');
    errorEl.textContent = '';
    const nextBtn = document.getElementById('next-btn');
    const backBtn = document.getElementById('back-btn');
    nextBtn.disabled = true;
    backBtn.disabled = true;

    try {
        let patientId = state.selectedPatientId;

        if (!patientId) {
            const patient = await api.post('/api/patients', {
                ...patientDetails(),
                check_duplicates: true,
                ...(state.duplicateReview && { duplicate_review: state.duplicateReview }),
            });
            patientId = patient.id;
            state.selectedPatientId = patientId;
            state.patientIdentity = patient.identity_version;
            patientSearchInput.value = patient.identifier;
            patientNote.textContent = `Registered patient ${patient.identifier}.`;
            setPatientFieldsLocked(true);
            state.confirmedIdentity = patientSelectionKey();
        }

        let referredBy = null;
        if (selReferredBy) {
            if (selReferredBy.value === '__other__') {
                referredBy = customReferredBy?.value?.trim() || null;
            } else if (selReferredBy.value) {
                referredBy = selReferredBy.value.trim();
            }
        } else {
            referredBy = document.getElementById('v-referred-by')?.value?.trim() || null;
        }

        let specimen = null;
        if (selSpecimen) {
            if (selSpecimen.value === '__other__') {
                specimen = customSpecimen?.value?.trim() || null;
            } else if (selSpecimen.value) {
                specimen = selSpecimen.selectedOptions[0]?.textContent.trim() || null;
            }
        } else {
            specimen = document.getElementById('v-specimen')?.value?.trim() || null;
        }

        if (!state.visitId) {
            state.visitRequestId ??= crypto.randomUUID();
            state.visitRequestBody ??= {
                request_id: state.visitRequestId,
                patient_id: patientId,
                patient_confirmation: state.patientIdentity,
                test_ids: state.selectedTests.map((t) => t.id),
                discount: state.discount,
                paid_amount: state.paidAmount,
                referred_by: referredBy,
                specimen: specimen,
            };
            sessionStorage.setItem(interruptedVisitKey, state.visitRequestId);
            const visit = await api.post('/api/visits', state.visitRequestBody);
            state.visitId = visit.visitId;
            state.pin = visit.pin;
        }

        const results = [];
        state.selectedTests.forEach((t) => {
            (t.parameters || []).forEach((p) => {
                const value = state.resultValues[p.id]?.trim();
                if (value) {
                    results.push({ parameter_id: p.id, value });
                }
            });
        });

        const saved = await api.post(`/api/visits/${state.visitId}/results`, { results });
        showSavedVisit(saved.status, saved.missing_parameter_ids.length);
        openPrintWindow('invoice', state.visitId);
        const current = await api.get(`/api/visits/${state.visitId}`).catch(() => null);
        const flags = current?.tests.flatMap(test => test.parameters
            .filter(parameter => parameter.critical)
            .map(parameter => `${test.name} / ${parameter.name}: ${parameter.critical}`)) ?? [];
        document.getElementById('finish-critical').textContent = flags.join(' ? ');
    } catch (err) {
        progress.textContent = 'Check the message below before continuing.';
        errorEl.textContent = err.message;
        if (!state.visitId && err.status === 409 && (!state.visitRequestBody || err.code === 'patient_confirmation_stale' ||
            err.message === 'Patient details changed. Review and confirm the patient before resubmitting.')) {
            const currentId = state.selectedPatientId;
            state.visitRequestId = null;
            state.visitRequestBody = null;
            sessionStorage.removeItem(interruptedVisitKey);
            clearIdentityConfirmation();
            goToStep(2);
            try {
                if (currentId) selectExistingPatient(await api.get(`/api/patients/${currentId}`));
                else {
                    const duplicates = await api.post('/api/patients/duplicates', patientDetails());
                    if (duplicates.matches.length) showDuplicateReview(duplicates);
                }
                identityError.textContent = err.message;
            } catch (refreshErr) {
                identityError.textContent = `Could not refresh patient details: ${refreshErr.message}`;
                if (currentId) state.patientIdentity = null;
            }
            nextBtn.disabled = false;
            backBtn.disabled = false;
            return;
        }
        if (state.visitId) {
            const current = await api.get(`/api/visits/${state.visitId}`).catch(() => null);
            const finished = current?.status === 'completed' || current?.status === 'voided';
            showSavedVisit(current?.status, null, finished);
            if (finished) return;
        } else if ([400, 404].includes(err.status)) {
            state.visitRequestId = null;
            state.visitRequestBody = null;
            sessionStorage.removeItem(interruptedVisitKey);
            backBtn.disabled = false;
        } else if (!state.visitRequestId) {
            backBtn.disabled = false;
        }
        nextBtn.textContent = 'Retry Save';
        nextBtn.style.display = '';
        nextBtn.disabled = false;
        errorEl.focus();
    } finally {
        state.saving = false;
    }
}

function showSavedVisit(status, missingCount, clearRequest = true) {
    if (clearRequest) sessionStorage.removeItem(interruptedVisitKey);
    document.getElementById('finish-before').style.display = 'none';
    document.getElementById('finish-after').style.display = '';
    document.getElementById('finish-pin').textContent = state.pin;
    document.getElementById('next-btn').style.display = 'none';
    document.getElementById('back-btn').disabled = true;
    document.getElementById('finish-status').textContent = status === 'pending'
        ? (missingCount ? `Pending · ${missingCount} required ${missingCount === 1 ? 'result' : 'results'} missing.` : 'Pending · Open results to finish this visit.')
        : status === 'completed' ? 'Submitted for clinical verification' : status === 'voided' ? 'Voided' : 'Visit saved. Open results to check its status.';
    document.getElementById('print-report-btn').style.display = 'none';
    document.getElementById('print-invoice-btn').style.display = status === 'voided' ? 'none' : '';
    const continueLink = document.getElementById('continue-results');
    continueLink.style.display = !status || status === 'pending' ? '' : 'none';
    continueLink.href = `/enter-results.html?visit=${state.visitId}&from=pending-tests`;
    document.getElementById('finish-saved-heading').focus();
}

function openPrintWindow(kind, visitId) {
    const win = window.open(`/print/${kind}.html?visit=${visitId}`, '_blank');
    if (!win) {
        console.warn(`Pop-up blocked for ${kind}. Use the buttons to print manually.`);
    }
}

document.getElementById('print-report-btn').addEventListener('click', () => openPrintWindow('report', state.visitId));
document.getElementById('print-invoice-btn').addEventListener('click', () => openPrintWindow('invoice', state.visitId));

// ---------------- Navigation ----------------

async function validateStep(n) {
    if (n === 3) {
        const invalidAmount = document.querySelector('#step-3 .amount-input:invalid');
        if (!invalidAmount) return true;
        invalidAmount.focus();
        return false;
    }
    if (n === 1 && state.selectedTests.length === 0) {
        document.getElementById('test-selection-error').textContent = 'Select at least one test to continue.';
        testSearchInput.focus();
        return false;
    }
    if (n === 2) {
        const details = patientDetails();
        const key = patientSelectionKey();
        identityError.textContent = '';
        if (!details.name) {
            document.getElementById('patient-name-error').textContent = 'Enter or select a patient before continuing.';
            patientFields[0].focus();
            return false;
        }
        if (!patientFields.every(field => field.reportValidity())) return false;
        if (!identityCheckbox.checked) {
            identityError.textContent = 'Confirm the patient identity before continuing.';
            identityCheckbox.focus();
            return false;
        }
        if (state.selectedPatientId && !state.patientIdentity) {
            identityError.textContent = 'Select this patient again to refresh their details.';
            patientSearchInput.focus();
            return false;
        }
        if (!state.selectedPatientId && !state.duplicateReview) {
            try {
                const result = await api.post('/api/patients/duplicates', details);
                if (state.step !== n || patientSelectionKey() !== key || !identityCheckbox.checked) return false;
                if (result.matches.length) {
                    showDuplicateReview(result);
                    return false;
                }
            } catch (err) {
                identityError.textContent = `Could not check for duplicates: ${err.message}`;
                return false;
            }
        }
        state.confirmedIdentity = key;
    }
    return true;
}

patientFields[0].addEventListener('input', () => {
    document.getElementById('patient-name-error').textContent = '';
});

document.getElementById('next-btn').addEventListener('click', async event => {
    if (state.saving || state.checkingPatient) return;
    const step = state.step;
    if (step === 2) {
        state.checkingPatient = true;
        event.currentTarget.disabled = true;
    }
    const button = event.currentTarget;
    let valid;
    try { valid = await validateStep(step); }
    finally {
        if (step === 2) {
            state.checkingPatient = false;
            button.disabled = false;
        }
    }
    if (!valid || state.step !== step) return;

    const target = Math.min(TOTAL_STEPS, step + 1);
    goToStep(target);
    if (target === TOTAL_STEPS) finishVisit();
});

document.getElementById('back-btn').addEventListener('click', () => {
    goToStep(Math.max(1, state.step - 1));
});

const urlParams = new URLSearchParams(window.location.search);
const profileId = urlParams.get('patient');
let profilePatientId = /^[1-9]\d*$/.test(profileId ?? '') && Number.isSafeInteger(Number(profileId)) ? profileId : null;
const startStep = parseInt(urlParams.get('step'), 10);
const interruptedRequest = sessionStorage.getItem(interruptedVisitKey);
if (interruptedRequest) {
    goToStep(5);
    document.getElementById('back-btn').disabled = true;
    api.get(`/api/visits/creation/${encodeURIComponent(interruptedRequest)}`).then(visit => {
        state.visitId = visit.visitId;
        state.pin = visit.pin;
        showSavedVisit(visit.status);
    }).catch(err => {
        if (err.status === 404 || err.status === 400) {
            sessionStorage.removeItem(interruptedVisitKey);
            document.getElementById('back-btn').disabled = false;
            goToStep(1);
        } else {
            document.getElementById('finish-error').textContent = 'Could not check the previous save. Reload this page to try again.';
        }
    });
} else if (startStep && startStep >= 1 && startStep <= 5) {
    if (startStep >= 3 && state.selectedTests.length === 0) {
        state.selectedTests = [{ id: 1, name: 'Complete Blood Count (CBC)', price: 500 }];
    }
    goToStep(startStep);
} else {
    goToStep(1);
}
