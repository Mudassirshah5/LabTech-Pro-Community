/* manage-tests.js — full CRUD for test panels */

// ─── State ────────────────────────────────────────────────────────────────────
let allTests = [];           // cached from server
let editingId = null;        // null = new test, number = editing existing

// ─── DOM refs ─────────────────────────────────────────────────────────────────
const testList     = document.getElementById('test-list');
const searchInput  = document.getElementById('search-input');
const countLabel   = document.getElementById('count-label');
const modalOverlay = document.getElementById('modal-overlay');
const modalTitle   = document.getElementById('modal-title');
const fName        = document.getElementById('f-name');
const fPrice       = document.getElementById('f-price');
const fSpecimen    = document.getElementById('f-specimen');
const paramRows    = document.getElementById('param-rows');
let specimenTypes  = [];
const btnAddParam  = document.getElementById('btn-add-param');
const btnSave      = document.getElementById('btn-save');
const btnCancel    = document.getElementById('btn-cancel');
const btnAddTest   = document.getElementById('btn-add-test');
const modalError   = document.getElementById('modal-error');
const legacyParamHeader = paramRows.parentElement.querySelector('.param-header');
if (legacyParamHeader) {
    legacyParamHeader.style.display = 'none';
    legacyParamHeader.previousElementSibling.textContent = 'Choose how results should be entered for each parameter. Configuration applies to future orders.';
}
modalError.setAttribute('role', 'alert');

// ─── Event wiring ─────────────────────────────────────────────────────────────
btnAddTest.addEventListener('click', () => openModal(null));
btnAddParam.addEventListener('click', () => addParamRow().querySelector('.p-name').focus());
btnCancel.addEventListener('click', closeModal);
btnSave.addEventListener('click', saveTest);

modalOverlay.addEventListener('click', (e) => {
    if (e.target === modalOverlay) closeModal();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalOverlay.classList.contains('open')) closeModal();
});

const catalogControls = document.createElement('nav');
catalogControls.className = 'toolbar';
catalogControls.setAttribute('aria-label', 'Test catalog pages');
testList.after(catalogControls);
const catalogPages = RecordPages.create(catalogControls, cursor =>
    api.get(RecordPages.url('/api/tests', { search: searchInput.value.trim() }, cursor)), {
    loading: () => { testList.textContent = 'Loading tests…'; },
    received: ({ items }) => { allTests = items; renderList(); },
    failed: err => { testList.textContent = `Failed to load tests: ${err.message}`; },
});
const queueCatalogSearch = debounce(catalogPages.reset, 200);
searchInput.addEventListener('input', () => {
    catalogPages.invalidate();
    testList.textContent = 'Searching tests…';
    queueCatalogSearch();
});

// ─── Data loading ─────────────────────────────────────────────────────────────
async function loadTests() {
    specimenTypes = await api.get('/api/specimen-types').catch(() => []);
    await catalogPages.reset();
}

checkAuthStatus();

// ─── Render test list ─────────────────────────────────────────────────────────
function renderList() {
    const q = searchInput.value.trim();
    const filtered = allTests;

    countLabel.textContent = `${filtered.length} test${filtered.length !== 1 ? 's' : ''} on this page`;

    if (filtered.length === 0) {
        const msg = q ? 'No tests match your search.' : 'No tests yet — click <strong>+ Add Test</strong> to get started.';
        testList.innerHTML = `<div class="animated-empty-state"><span class="empty-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:0.55;"><circle cx="12" cy="12" r="9"/><line x1="9" y1="12" x2="15" y2="12"/></svg></span><span>${msg}</span></div>`;
        return;
    }

    testList.innerHTML = filtered.map(t => testCardHtml(t)).join('');

    // Wire up card-level buttons
    filtered.forEach(t => {
        // Expand/collapse on header click
        document.getElementById(`card-header-${t.id}`).addEventListener('click', (e) => {
            // Don't toggle if they clicked Edit/Delete button
            if (e.target.closest('button')) return;
            const body = document.getElementById(`card-body-${t.id}`);
            body.classList.toggle('open');
        });

        document.getElementById(`btn-edit-${t.id}`).addEventListener('click', (e) => {
            e.stopPropagation();
            openModal(t);
        });

        document.getElementById(`btn-delete-${t.id}`).addEventListener('click', (e) => {
            e.stopPropagation();
            retireTest(t);
        });
    });

    // Stagger card entrance
    staggerList(testList.querySelectorAll('.test-card'));
}

function testCardHtml(t) {
    const paramCount = t.parameters ? t.parameters.length : 0;
    const hasAnyUnit = (t.parameters || []).some(p => p.unit && p.unit.trim() !== '');
    const hasAnyRange = (t.parameters || []).some(p => p.normal_range && p.normal_range.trim() !== '');

    let gridCols = '2fr';
    if (hasAnyUnit) gridCols += ' 1fr';
    if (hasAnyRange) gridCols += ' 1.5fr';

    const paramList = (t.parameters || []).map(p => {
        let cols = `<span>${escHtml(p.name)}</span>`;
        if (hasAnyUnit) cols += `<span style="color:var(--ink-soft)">${escHtml(p.unit || '—')}</span>`;
        if (hasAnyRange) cols += `<span style="color:var(--ink-soft);font-family:var(--font-mono)">${escHtml(p.normal_range || '—')}</span>`;
        return `<div style="display:grid;grid-template-columns:${gridCols};gap:8px;padding:6px 0;border-bottom:1px solid var(--border);font-size:0.88rem">${cols}</div>`;
    }).join('');

    const paramHeader = paramCount > 0
        ? `<div style="display:grid;grid-template-columns:${gridCols};gap:8px;padding-bottom:4px;margin-bottom:2px">
               <span style="font-size:0.78rem;font-weight:600;color:var(--ink-faint)">PARAMETER</span>
               ${hasAnyUnit ? `<span style="font-size:0.78rem;font-weight:600;color:var(--ink-faint)">UNIT</span>` : ''}
               ${hasAnyRange ? `<span style="font-size:0.78rem;font-weight:600;color:var(--ink-faint)">NORMAL RANGE</span>` : ''}
           </div>`
        : '';

    const priceDisplay = t.price === 0 || t.price === null || t.price === undefined
        ? `<span style="color:var(--ink-soft); font-size: 0.85rem; font-style: italic; font-weight: normal;">Price not set</span>`
        : formatMoney(t.price);

    const specimenBadge = t.default_specimen_name
        ? `<span class="badge" style="font-size:0.75rem; background:var(--ui-accent-tint); color:var(--ui-accent); border:1px solid var(--ui-accent-glow);">Specimen: ${escHtml(t.default_specimen_name)}</span>`
        : '';

    return `
    <div class="test-card" id="card-${t.id}">
        <div class="test-card-header" id="card-header-${t.id}">
            <span class="test-card-name">${escHtml(t.name)}</span>
            ${specimenBadge}
            <span class="test-card-param-count">${paramCount} param${paramCount !== 1 ? 's' : ''}</span>
            <span class="test-card-price">${priceDisplay}</span>
            <div class="test-card-actions">
                <button class="btn" id="btn-edit-${t.id}" title="Edit test" style="padding:6px 10px;font-size:0.82rem">Edit</button>
                <button class="btn btn-danger" id="btn-delete-${t.id}" title="Retire test" style="padding:6px 10px;font-size:0.82rem">Retire</button>
            </div>
        </div>
        <div class="test-card-body" id="card-body-${t.id}">
            <div style="padding-top:12px">
                ${paramCount === 0
                    ? '<span style="color:var(--ink-faint);font-size:0.88rem">No parameters defined.</span>'
                    : paramHeader + paramList}
            </div>
        </div>
    </div>`;
}

// ─── Modal: open ──────────────────────────────────────────────────────────────
function openModal(test) {
    editingId = test ? test.id : null;
    modalTitle.textContent = test ? `Edit — ${test.name}` : 'Add Test';
    fName.value  = test ? test.name  : '';
    fPrice.value = test ? test.price : '';

    if (fSpecimen) {
        fSpecimen.innerHTML = '<option value="">None (manual)</option>' +
            specimenTypes.map(s => `<option value="${s.id}">${escHtml(s.name)}</option>`).join('');
        fSpecimen.value = (test && test.default_specimen_id) ? String(test.default_specimen_id) : '';
    }

    modalError.style.display = 'none';
    modalError.textContent   = '';

    // Rebuild parameter rows
    paramRows.innerHTML = '';
    if (test && test.parameters && test.parameters.length > 0) {
        test.parameters.forEach(p => addParamRow(p));
    } else {
        addParamRow(); // start with one blank row
    }

    modalOverlay.classList.add('open');
    fName.focus();
}

// ─── Modal: close ─────────────────────────────────────────────────────────────
function closeModal() {
    modalOverlay.classList.remove('open');
    editingId = null;
}

// ─── Parameter row builder ────────────────────────────────────────────────────
function addParamRow(param = {}) {
    const row = document.createElement('fieldset');
    row.className = 'param-row';
    row.style.cssText = 'display:block;min-width:0;border:1px solid var(--border);border-radius:var(--radius);padding:12px;margin-bottom:12px';
    row.innerHTML = `
        <legend class="p-legend">Parameter</legend>
        <label class="field" style="display:block">Parameter name <input type="text" class="p-name" maxlength="120"></label>
        <label class="field" style="display:block">Result type
            <select class="p-type">
                <option value="legacy">Free text (legacy)</option>
                <option value="numeric">Numeric</option>
                <option value="qualitative">Qualitative</option>
            </select>
        </label>
        <div class="p-quantitative">
            <label class="field" style="display:block">Unit (optional) <input type="text" class="p-unit" maxlength="40"></label>
            <label class="field" style="display:block">Reference range (optional) <input type="text" class="p-range" maxlength="120"></label>
            <details class="p-demographic" style="margin-bottom:12px">
                <summary>Age and gender reference ranges</summary>
                <p class="hint-text">The minimum age is included and the upper limit is excluded. With any rules configured, patients with unknown demographics or no match have no applicable reference range.</p>
                <div class="p-demographic-rows"></div>
                <button type="button" class="btn btn-ghost btn-sm p-demographic-add">Add reference range</button>
            </details>
        </div>
        <label class="field p-options-field">Permitted values, one per line
            <textarea class="p-options" rows="3" maxlength="50100"></textarea>
        </label>
        <details class="p-critical-config" style="margin-bottom:12px">
            <summary>Critical result settings (optional)</summary>
            <div class="p-critical-numeric">
                <p class="hint-text">Set only laboratory-approved limits. A result equal to a limit is critical. Leave unused limits blank.</p>
                <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));gap:8px">
                    <label class="field" style="display:block">Critical low <input type="number" class="p-critical-low" step="any"></label>
                    <label class="field" style="display:block">Critical high <input type="number" class="p-critical-high" step="any"></label>
                </div>
                <label class="field" style="display:block">Critical limits unit <input type="text" class="p-critical-unit" maxlength="40"></label>
                <p class="hint-text">If you set either limit, this unit must exactly match the parameter unit.</p>
            </div>
            <label class="field p-critical-qualitative">Critical values, one per line
                <textarea class="p-critical-values" rows="3" maxlength="50100"></textarea>
                <span class="hint-text">Each value must exactly match a permitted value, including capitalization.</span>
            </label>
        </details>
        <button class="btn btn-ghost btn-sm p-remove" type="button">Remove parameter</button>
    `;
    const label = row.querySelector('.p-legend');
    const name = row.querySelector('.p-name');
    const type = row.querySelector('.p-type');
    const quantitative = row.querySelector('.p-quantitative');
    const optionsField = row.querySelector('.p-options-field');
    const demographicRows = row.querySelector('.p-demographic-rows');
    const critical = row.querySelector('.p-critical-config');
    const criticalNumeric = row.querySelector('.p-critical-numeric');
    const criticalQualitative = row.querySelector('.p-critical-qualitative');
    name.value = param.name ?? '';
    type.value = param.result_type ?? 'legacy';
    row.querySelector('.p-unit').value = param.unit ?? '';
    row.querySelector('.p-range').value = param.normal_range ?? '';
    row.querySelector('.p-options').value = (param.allowed_values ?? []).join('\n');
    row.querySelector('.p-critical-low').value = param.critical_low ?? '';
    row.querySelector('.p-critical-high').value = param.critical_high ?? '';
    row.querySelector('.p-critical-unit').value = param.critical_unit ?? '';
    row.querySelector('.p-critical-values').value = (param.critical_values ?? []).join('\n');
    for (const range of param.demographic_ranges ?? []) addDemographicRow(demographicRows, range);

    const syncType = () => {
        const qualitative = type.value === 'qualitative';
        quantitative.style.display = qualitative ? 'none' : 'block';
        optionsField.style.display = qualitative ? 'block' : 'none';
        critical.style.display = type.value === 'legacy' ? 'none' : 'block';
        criticalNumeric.style.display = type.value === 'numeric' ? 'block' : 'none';
        criticalQualitative.style.display = qualitative ? 'block' : 'none';
    };
    syncType();
    type.addEventListener('change', syncType);
    const syncLabel = () => { label.textContent = name.value.trim() || 'Parameter'; };
    syncLabel();
    name.addEventListener('input', syncLabel);
    row.querySelector('.p-demographic-add').addEventListener('click', () => addDemographicRow(demographicRows).focus());
    row.querySelector('.p-remove').addEventListener('click', () => {
        const next = row.nextElementSibling?.querySelector('.p-name') ?? btnAddParam;
        row.remove();
        next.focus();
    });
    paramRows.appendChild(row);
    return row;
}

function addDemographicRow(container, range = {}) {
    const row = document.createElement('fieldset');
    row.className = 'p-demographic-row';
    row.style.cssText = 'min-width:0;border:1px solid var(--border);border-radius:var(--radius);padding:10px;margin:10px 0';
    row.innerHTML = `
        <legend>Reference range</legend>
        <label class="field" style="display:block">Gender
            <select class="p-gender">
                <option value="any">Any known gender</option><option>Male</option><option>Female</option><option>Other</option>
            </select>
        </label>
        <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,140px),1fr));gap:8px">
            <label class="field" style="display:block">Minimum age in years <input type="number" class="p-min-age" min="0" max="150" step="any"></label>
            <label class="field" style="display:block">Exclusive upper age in years <input type="number" class="p-max-age" min="0" max="151" step="any"></label>
        </div>
        <label class="field" style="display:block">Reference range text <input type="text" class="p-demographic-range" maxlength="200"></label>
        <button type="button" class="btn btn-ghost btn-sm p-demographic-remove">Remove reference range</button>
    `;
    const gender = row.querySelector('.p-gender');
    gender.value = range.gender ?? 'any';
    row.querySelector('.p-min-age').value = range.min_age ?? '';
    row.querySelector('.p-max-age').value = range.max_age ?? '';
    row.querySelector('.p-demographic-range').value = range.range ?? '';
    row.querySelector('.p-demographic-remove').addEventListener('click', () => {
        const next = row.nextElementSibling?.querySelector('.p-gender') ?? container.parentElement.querySelector('.p-demographic-add');
        row.remove();
        next.focus();
    });
    container.appendChild(row);
    return gender;
}

function invalidParameter(field, message) {
    const details = field.closest('details');
    if (details) details.open = true;
    field.focus();
    throw new Error(message);
}

function collectDemographicRanges(row, name) {
    const rules = [];
    for (const rule of row.querySelectorAll('.p-demographic-row')) {
        const minimum = rule.querySelector('.p-min-age');
        const maximum = rule.querySelector('.p-max-age');
        const text = rule.querySelector('.p-demographic-range');
        const min_age = minimum.valueAsNumber;
        const max_age = maximum.valueAsNumber;
        if (!Number.isFinite(min_age) || !minimum.validity.valid) invalidParameter(minimum, `${name}: enter a minimum age from 0 to 150 years.`);
        if (!Number.isFinite(max_age) || !maximum.validity.valid || max_age <= min_age) {
            invalidParameter(maximum, `${name}: enter an exclusive upper age greater than the minimum and no more than 151 years.`);
        }
        if (!text.value.trim()) invalidParameter(text, `${name}: enter the reference range text for this age and gender group.`);
        const gender = rule.querySelector('.p-gender').value;
        const overlap = rules.some(previous => (previous.gender === gender || previous.gender === 'any' || gender === 'any') &&
            previous.min_age < max_age && min_age < previous.max_age);
        if (overlap) invalidParameter(minimum, `${name}: reference ranges cannot overlap for the same gender.`);
        rules.push({ gender, age_unit: 'years', min_age, max_age, range: text.value.trim() });
    }
    return rules;
}

function collectParams() {
    const params = [];
    for (const row of paramRows.querySelectorAll('.param-row')) {
        const field = row.querySelector('.p-name');
        const name = field.value.trim();
        const result_type = row.querySelector('.p-type').value;
        const unit = row.querySelector('.p-unit').value.trim();
        const normal_range = row.querySelector('.p-range').value.trim();
        const options = row.querySelector('.p-options');
        const hasRanges = Boolean(row.querySelector('.p-demographic-row'));
        if (!name) {
            if (unit || normal_range || options.value.trim() || hasRanges || result_type !== 'legacy') {
                invalidParameter(field, 'Enter a name for each configured parameter.');
            }
            continue;
        }
        if (result_type === 'qualitative') {
            const allowed_values = parseValueLines(options.value);
            if (!allowed_values.length || allowed_values.length > 100 || allowed_values.some(value => value.length > 500)) {
                invalidParameter(options, `${name}: enter 1 to 100 permitted values of up to 500 characters each.`);
            }
            if (new Set(allowed_values).size !== allowed_values.length) invalidParameter(options, `${name}: permitted values must be unique.`);
            const limits = collectCriticalSettings(row, name, result_type, '', allowed_values);
            params.push({ name, result_type, unit: '', normal_range: '', allowed_values, demographic_ranges: [], ...limits });
        } else {
            const limits = collectCriticalSettings(row, name, result_type, unit);
            params.push({ name, result_type, unit, normal_range, allowed_values: null, demographic_ranges: collectDemographicRanges(row, name), ...limits });
        }
    }
    return params;
}

function parseValueLines(value) {
    return value.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
}

function collectCriticalSettings(row, name, type, unit, allowedValues = []) {
    const limits = { critical_low: null, critical_high: null, critical_unit: null, critical_values: null };
    if (type === 'qualitative') {
        const field = row.querySelector('.p-critical-values');
        const values = parseValueLines(field.value);
        if (values.some(value => !allowedValues.includes(value)) || new Set(values).size !== values.length) {
            invalidParameter(field, `${name}: enter only unique critical values that exactly match permitted values.`);
        }
        if (values.length) limits.critical_values = values;
    } else if (type === 'numeric') {
        const low = row.querySelector('.p-critical-low');
        const high = row.querySelector('.p-critical-high');
        const criticalUnit = row.querySelector('.p-critical-unit');
        for (const field of [low, high]) {
            if (!field.validity.valid || (field.value !== '' && !Number.isFinite(field.valueAsNumber))) {
                invalidParameter(field, `${name}: enter a finite number for the critical limit.`);
            }
        }
        if (low.value !== '') limits.critical_low = low.valueAsNumber;
        if (high.value !== '') limits.critical_high = high.valueAsNumber;
        if (limits.critical_low !== null && limits.critical_high !== null && limits.critical_low >= limits.critical_high) {
            invalidParameter(high, `${name}: the critical high limit must be greater than the critical low limit.`);
        }
        const hasBounds = limits.critical_low !== null || limits.critical_high !== null;
        const enteredUnit = criticalUnit.value.trim();
        if (hasBounds && (!enteredUnit || enteredUnit !== unit)) {
            invalidParameter(criticalUnit, `${name}: the critical limits unit must exactly match the parameter unit.`);
        }
        if (!hasBounds && enteredUnit) invalidParameter(criticalUnit, `${name}: specify a critical limit or clear its unit.`);
        if (hasBounds) limits.critical_unit = enteredUnit;
    }
    return limits;
}

async function saveTest() {
    const name  = fName.value.trim();
    const price = parseFloat(fPrice.value);

    // Validate
    if (!name) { showModalError('Test name is required.'); fName.focus(); return; }
    if (!fPrice.reportValidity() || isNaN(price) || price < 0) { showModalError('Enter a valid price (0 or more).'); fPrice.focus(); return; }

    let params;
    try { params = collectParams(); }
    catch (err) { showModalError(err.message); return; }
    // Check for duplicate param names within this test
    const names = params.map(p => p.name.toLowerCase());
    if (new Set(names).size !== names.length) {
        showModalError('Two parameters have the same name — please make them unique.'); return;
    }

    const defaultSpecimenId = fSpecimen && fSpecimen.value ? Number(fSpecimen.value) : null;
    const payload = { name, price, default_specimen_id: defaultSpecimenId, parameters: params };

    btnSave.disabled = true;
    btnSave.textContent = 'Saving…';
    modalError.style.display = 'none';

    try {
        if (editingId !== null) {
            await api.put(`/api/tests/${editingId}`, payload);
            toast('Test updated ✓', 'success');
        } else {
            await api.post('/api/tests', payload);
            toast('Test added ✓', 'success');
        }
        closeModal();
        await loadTests();
    } catch (err) {
        if (err.status === 401) {
            window.location.href = '/admin.html';
        } else {
            showModalError(err.message);
        }
    } finally {
        btnSave.disabled = false;
        btnSave.textContent = 'Save test';
    }
}

// ─── Delete ───────────────────────────────────────────────────────────────────
async function retireTest(t) {
    if (!confirm(`Retire "${t.name}"? It will be unavailable for new orders. Existing visits keep their ordered definitions.`)) return;

    try {
        await api.del(`/api/tests/${t.id}`);
        toast(`"${t.name}" retired`, 'success');
        await loadTests();
    } catch (err) {
        if (err.status === 401) {
            window.location.href = '/admin.html';
        } else {
            toast(err.message, 'error');
        }
    }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function showModalError(msg) {
    modalError.textContent = msg;
    modalError.style.display = 'block';
}

let toastTimer;
function toast(msg, type = '') {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.className = 'show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, 3000);
}

function escHtml(str) {
    const d = document.createElement('div');
    d.textContent = str ?? '';
    return d.innerHTML;
}

// ─── Authentication ───────────────────────────────────────────────────────────
async function checkAuthStatus() {
    try {
        const res = await api.get('/api/auth/me');
        if (!res.loggedIn) {
            window.location.href = '/admin.html';
        } else {
            loadTests();
        }
    } catch (err) {
        window.location.href = '/admin.html';
    }
}
