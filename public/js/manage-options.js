/* manage-options.js — Specimen types and referral sources CRUD */

let specimens = [];
let referrals = [];
let editingTarget = null; // { type: 'specimen' | 'referral', id: number, currentName: string }
let toastTimer;

// DOM Elements
const specimenList = document.getElementById('specimen-list');
const specimenCount = document.getElementById('specimen-count');
const addSpecimenInput = document.getElementById('add-specimen-input');
const formAddSpecimen = document.getElementById('form-add-specimen');

const referralList = document.getElementById('referral-list');
const referralCount = document.getElementById('referral-count');
const addReferralInput = document.getElementById('add-referral-input');
const formAddReferral = document.getElementById('form-add-referral');

// Modal Elements
const editModal = document.getElementById('edit-modal');
const modalTitle = document.getElementById('modal-title');
const modalLabel = document.getElementById('modal-label');
const modalInput = document.getElementById('modal-input');
const btnModalCancel = document.getElementById('btn-modal-cancel');
const btnModalSave = document.getElementById('btn-modal-save');

// Boot
checkAuthStatus();

// ─── Authentication Check ─────────────────────────────────────────────────────
async function checkAuthStatus() {
    try {
        const res = await api.get('/api/auth/me');
        if (!res.loggedIn) {
            window.location.href = '/admin.html';
            return;
        }
        await Promise.all([loadSpecimens(), loadReferrals()]);
    } catch (err) {
        window.location.href = '/admin.html';
    }
}

// ─── Load Data ────────────────────────────────────────────────────────────────
async function loadSpecimens() {
    try {
        specimens = await api.get('/api/specimen-types');
        renderSpecimens();
    } catch (err) {
        specimenList.innerHTML = `<div class="empty-state" style="color:var(--crimson);">Failed to load: ${escHtml(err.message)}</div>`;
    }
}

async function loadReferrals() {
    try {
        referrals = await api.get('/api/referral-sources');
        renderReferrals();
    } catch (err) {
        referralList.innerHTML = `<div class="empty-state" style="color:var(--crimson);">Failed to load: ${escHtml(err.message)}</div>`;
    }
}

// ─── Render Lists ─────────────────────────────────────────────────────────────
function renderSpecimens() {
    specimenCount.textContent = `${specimens.length} type${specimens.length !== 1 ? 's' : ''}`;
    if (specimens.length === 0) {
        specimenList.innerHTML = `<div class="animated-empty-state"><span class="empty-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:0.55;"><circle cx="12" cy="12" r="9"/><line x1="9" y1="12" x2="15" y2="12"/></svg></span><span>No specimen types added yet.</span></div>`;
        return;
    }

    specimenList.innerHTML = specimens.map(item => `
        <div class="option-item" data-id="${item.id}">
            <span class="option-item-name">${escHtml(item.name)}</span>
            <div class="option-actions">
                <button type="button" class="btn btn-ghost option-btn btn-edit" data-id="${item.id}" data-name="${escAttr(item.name)}">Edit</button>
                <button type="button" class="btn btn-ghost option-btn btn-delete" data-id="${item.id}" data-name="${escAttr(item.name)}" style="color:var(--crimson);">Delete</button>
            </div>
        </div>
    `).join('');

    specimenList.querySelectorAll('.btn-edit').forEach(btn => {
        btn.addEventListener('click', () => {
            openEditModal('specimen', Number(btn.dataset.id), btn.dataset.name);
        });
    });

    specimenList.querySelectorAll('.btn-delete').forEach(btn => {
        btn.addEventListener('click', () => {
            deleteItem('specimen', Number(btn.dataset.id), btn.dataset.name);
        });
    });
}

function renderReferrals() {
    referralCount.textContent = `${referrals.length} source${referrals.length !== 1 ? 's' : ''}`;
    if (referrals.length === 0) {
        referralList.innerHTML = `<div class="animated-empty-state"><span class="empty-icon"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" style="opacity:0.55;"><circle cx="12" cy="12" r="9"/><line x1="9" y1="12" x2="15" y2="12"/></svg></span><span>No referral sources added yet.</span></div>`;
        return;
    }

    referralList.innerHTML = referrals.map(item => `
        <div class="option-item" data-id="${item.id}">
            <span class="option-item-name">${escHtml(item.name)}</span>
            <div class="option-actions">
                <button type="button" class="btn btn-ghost option-btn btn-edit" data-id="${item.id}" data-name="${escAttr(item.name)}">Edit</button>
                <button type="button" class="btn btn-ghost option-btn btn-delete" data-id="${item.id}" data-name="${escAttr(item.name)}" style="color:var(--crimson);">Delete</button>
            </div>
        </div>
    `).join('');

    referralList.querySelectorAll('.btn-edit').forEach(btn => {
        btn.addEventListener('click', () => {
            openEditModal('referral', Number(btn.dataset.id), btn.dataset.name);
        });
    });

    referralList.querySelectorAll('.btn-delete').forEach(btn => {
        btn.addEventListener('click', () => {
            deleteItem('referral', Number(btn.dataset.id), btn.dataset.name);
        });
    });
}

// ─── Add Handlers ─────────────────────────────────────────────────────────────
formAddSpecimen.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = addSpecimenInput.value.trim();
    if (!name) return;

    try {
        const res = await api.post('/api/specimen-types', { name });
        addSpecimenInput.value = '';
        toast(`"${res.name}" added ✓`, 'success');
        await loadSpecimens();
    } catch (err) {
        toast(err.message, 'error');
    }
});

formAddReferral.addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = addReferralInput.value.trim();
    if (!name) return;

    try {
        const res = await api.post('/api/referral-sources', { name });
        addReferralInput.value = '';
        toast(`"${res.name}" added ✓`, 'success');
        await loadReferrals();
    } catch (err) {
        toast(err.message, 'error');
    }
});

// ─── Edit Modal ───────────────────────────────────────────────────────────────
function openEditModal(type, id, currentName) {
    editingTarget = { type, id, currentName };
    modalTitle.textContent = type === 'specimen' ? 'Edit Specimen Type' : 'Edit Referral Source';
    modalLabel.textContent = type === 'specimen' ? 'Specimen Name' : 'Doctor / Source Name';
    modalInput.value = currentName;
    editModal.classList.add('open');
    modalInput.focus();
}

function closeEditModal() {
    editingTarget = null;
    editModal.classList.remove('open');
}

btnModalCancel.addEventListener('click', closeEditModal);

editModal.addEventListener('click', (e) => {
    if (e.target === editModal) closeEditModal();
});

document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && editModal.classList.contains('open')) {
        closeEditModal();
    }
});

btnModalSave.addEventListener('click', async () => {
    if (!editingTarget) return;
    const name = modalInput.value.trim();
    if (!name) {
        toast('Name cannot be empty', 'error');
        return;
    }

    const { type, id } = editingTarget;
    const url = type === 'specimen' ? `/api/specimen-types/${id}` : `/api/referral-sources/${id}`;

    try {
        btnModalSave.disabled = true;
        btnModalSave.textContent = 'Saving...';
        await api.put(url, { name });
        toast(`Updated to "${name}" ✓`, 'success');
        closeEditModal();
        if (type === 'specimen') await loadSpecimens();
        else await loadReferrals();
    } catch (err) {
        toast(err.message, 'error');
    } finally {
        btnModalSave.disabled = false;
        btnModalSave.textContent = 'Save Changes';
    }
});

modalInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
        e.preventDefault();
        btnModalSave.click();
    }
});

// ─── Delete Handler ───────────────────────────────────────────────────────────
async function deleteItem(type, id, name) {
    const label = type === 'specimen' ? 'specimen type' : 'referral source';
    if (!confirm(`Are you sure you want to delete ${label} "${name}"?`)) {
        return;
    }

    const url = type === 'specimen' ? `/api/specimen-types/${id}` : `/api/referral-sources/${id}`;
    try {
        await api.del(url);
        toast(`"${name}" deleted ✓`, 'success');
        if (type === 'specimen') await loadSpecimens();
        else await loadReferrals();
    } catch (err) {
        toast(err.message, 'error');
    }
}

// ─── Toast Helper ─────────────────────────────────────────────────────────────
function toast(msg, type = '') {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, 3000);
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function escHtml(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}

function escAttr(str) {
    if (!str) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;');
}
