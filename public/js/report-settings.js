/* report-settings.js — Report Settings manager & real-time live preview */

// ─── State ────────────────────────────────────────────────────────────────────
let currentSettings = null;
let toastTimer;

// ─── DOM Elements ─────────────────────────────────────────────────────────────
const setLabName = document.getElementById('set-lab-name');
const setLabNameFontSize = document.getElementById('set-lab-name-font-size');
const setAddress = document.getElementById('set-address');

const PREVIEW_FONT_SIZES = {
    small: '0.92rem',
    medium: '1.05rem',
    standard: '1.15rem',
    large: '1.35rem',
    xlarge: '1.55rem'
};
const contactList = document.getElementById('contact-list');
const btnAddContact = document.getElementById('btn-add-contact');
const logoPreviewImg = document.getElementById('logo-preview-img');
const logoFileInput = document.getElementById('logo-file-input');
const btnChooseLogo = document.getElementById('btn-choose-logo');
const setReportTitle = document.getElementById('set-report-title');
const setAccentColor = document.getElementById('set-accent-color');
const accentHexLabel = document.getElementById('accent-hex-label');
const setToggleRef = document.getElementById('set-toggle-ref');
const setToggleSpec = document.getElementById('set-toggle-spec');
const setTogglePin = document.getElementById('set-toggle-pin');
const setToggleTime = document.getElementById('set-toggle-time');
const setToggleNote = document.getElementById('set-toggle-note');
const signaturesList = document.getElementById('signatures-list');
const btnAddSig = document.getElementById('btn-add-sig');
const setDisclaimers = document.getElementById('set-disclaimers');

const btnSave = document.getElementById('btn-save');
const btnSaveBottom = document.getElementById('btn-save-bottom');
const btnReset = document.getElementById('btn-reset');
const btnResetBottom = document.getElementById('btn-reset-bottom');

// Preview Elements
const previewCard = document.getElementById('preview-card');
const pvLetterhead = document.getElementById('pv-letterhead');
const pvLogo = document.getElementById('pv-logo');
const pvName = document.getElementById('pv-name');
const pvMeta = document.getElementById('pv-meta');
const pvContacts = document.getElementById('pv-contacts');
const pvTitle = document.getElementById('pv-title');
const pvRowRef = document.getElementById('pv-row-ref');
const pvRowSpec = document.getElementById('pv-row-spec');
const pvTestHeading = document.getElementById('pv-test-heading');
const pvSigs = document.getElementById('pv-sigs');
const pvDisc = document.getElementById('pv-disc');
const pvFooter = document.getElementById('pv-footer');
const pvFooterLeft = document.getElementById('pv-footer-left');
const pvFooterRight = document.getElementById('pv-footer-right');

// ─── Boot ─────────────────────────────────────────────────────────────────────
checkAuthStatus();

// ─── Authentication Check ─────────────────────────────────────────────────────
async function checkAuthStatus() {
    try {
        const res = await api.get('/api/auth/me');
        if (!res.loggedIn) {
            window.location.href = '/admin.html';
            return;
        }
        await loadSettings();
    } catch (err) {
        window.location.href = '/admin.html';
    }
}

// ─── Load Settings ────────────────────────────────────────────────────────────
async function loadSettings() {
    try {
        currentSettings = await api.get('/api/report-settings');
        populateForm(currentSettings);
        updateLivePreview();
    } catch (err) {
        toast('Failed to load report settings: ' + err.message, 'error');
    }
}

// ─── Populate Form ────────────────────────────────────────────────────────────
function populateForm(s) {
    if (!s) return;

    setLabName.value = s.lab_name || '';
    if (setLabNameFontSize) setLabNameFontSize.value = s.lab_name_font_size || 'standard';
    setAddress.value = s.address_line || '';
    setReportTitle.value = s.report_title || '';
    setAccentColor.value = s.accent_color || '#5738C7';
    accentHexLabel.textContent = s.accent_color || '#5738C7';

    if (s.logo_url) {
        logoPreviewImg.src = s.logo_url;
        pvLogo.src = s.logo_url;
    }

    setToggleRef.checked = s.show_referred_by !== false;
    setToggleSpec.checked = s.show_specimen !== false;
    setTogglePin.checked = s.show_pin !== false;
    setToggleTime.checked = s.show_timestamp !== false;
    setToggleNote.checked = s.show_disclaimer_note !== false;

    setDisclaimers.value = s.disclaimer_lines || '';

    // Contact numbers
    contactList.innerHTML = '';
    const contacts = Array.isArray(s.contact_numbers) && s.contact_numbers.length > 0
        ? s.contact_numbers
        : [''];
    contacts.forEach(c => addContactRow(c));

    // Signatures
    signaturesList.innerHTML = '';
    const sigs = Array.isArray(s.signatures) && s.signatures.length > 0
        ? s.signatures
        : [{ name: '', credentials: '', phone: '' }];
    sigs.forEach((sig, idx) => addSignatureCard(sig, idx + 1));
}

// ─── Contact Rows Management ──────────────────────────────────────────────────
function addContactRow(value = '') {
    const row = document.createElement('div');
    row.className = 'contact-input-row';
    row.innerHTML = `
        <input type="text" class="contact-val" placeholder="Phone number" value="${escAttr(value)}" style="flex:1;">
        <button type="button" class="btn btn-ghost btn-remove-contact" style="padding:6px 10px; color:var(--crimson); font-weight:bold;" title="Remove">&times;</button>
    `;

    const input = row.querySelector('.contact-val');
    input.addEventListener('input', updateLivePreview);

    const btnRemove = row.querySelector('.btn-remove-contact');
    btnRemove.addEventListener('click', () => {
        row.remove();
        if (contactList.children.length === 0) {
            addContactRow('');
        }
        updateLivePreview();
    });

    contactList.appendChild(row);
}

// ─── Signature Cards Management ───────────────────────────────────────────────
function addSignatureCard(sig = { name: '', credentials: '', phone: '' }) {
    const card = document.createElement('div');
    card.className = 'sig-card';
    
    card.innerHTML = `
        <div class="sig-card-head">
            <span class="sig-title-label">Signature Entry</span>
            <button type="button" class="btn btn-ghost btn-remove-sig" style="padding:2px 8px; font-size:0.78rem; color:var(--crimson);">Remove</button>
        </div>
        <div class="field" style="margin-bottom:8px;">
            <label style="font-size:0.78rem;">Full Name</label>
            <input type="text" class="sig-name" placeholder="Signatory name" value="${escAttr(sig.name || '')}">
        </div>
        <div class="field" style="margin-bottom:8px;">
            <label style="font-size:0.78rem;">Credentials / Designation (one per line)</label>
            <textarea class="sig-creds" rows="2" style="font-size:0.8rem; resize:vertical;" placeholder="Designation / credentials (one per line)">${escHtml(sig.credentials || '')}</textarea>
        </div>
        <div class="field" style="margin-bottom:0;">
            <label style="font-size:0.78rem;">Phone / Cell (Optional)</label>
            <input type="text" class="sig-phone" placeholder="Cell / phone (optional)" value="${escAttr(sig.phone || '')}">
        </div>
    `;

    const inputs = card.querySelectorAll('input, textarea');
    inputs.forEach(inp => inp.addEventListener('input', updateLivePreview));

    const btnRemove = card.querySelector('.btn-remove-sig');
    btnRemove.addEventListener('click', () => {
        card.remove();
        renumberSignatures();
        updateLivePreview();
    });

    signaturesList.appendChild(card);
    renumberSignatures();
}

function renumberSignatures() {
    const cards = signaturesList.querySelectorAll('.sig-card');
    cards.forEach((card, i) => {
        const label = card.querySelector('.sig-title-label');
        if (label) label.textContent = `Signature #${i + 1}`;
    });
}

// ─── Live Preview Updates ─────────────────────────────────────────────────────
function updateLivePreview() {
    const labName = setLabName.value.trim() || 'LabTech Pro';
    const address = setAddress.value.trim();
    const title = setReportTitle.value.trim() || 'Laboratory Report';
    const color = setAccentColor.value || '#5738C7';

    // Collect contacts
    const contacts = Array.from(contactList.querySelectorAll('.contact-val'))
        .map(i => i.value.trim())
        .filter(Boolean);

    // Update letterhead
    pvName.textContent = labName;
    const fontSizeKey = setLabNameFontSize ? setLabNameFontSize.value : 'standard';
    pvName.style.fontSize = PREVIEW_FONT_SIZES[fontSizeKey] || PREVIEW_FONT_SIZES.standard;
    pvMeta.textContent = address;
    pvContacts.textContent = contacts.join('  |  ');
    pvTitle.textContent = title;

    // Accent color styling
    previewCard.style.setProperty('--accent-preview', color);
    accentHexLabel.textContent = color.toUpperCase();
    if (pvLetterhead) pvLetterhead.style.borderBottomColor = color;
    if (pvTitle) pvTitle.style.color = color;
    if (pvTestHeading) {
        pvTestHeading.style.color = color;
        pvTestHeading.style.borderBottomColor = color;
    }

    // Toggles for header
    pvRowRef.style.display = setToggleRef.checked ? '' : 'none';
    pvRowSpec.style.display = setToggleSpec.checked ? '' : 'none';

    // Signatures
    const sigCards = signaturesList.querySelectorAll('.sig-card');
    const sigs = Array.from(sigCards).map(c => ({
        name: c.querySelector('.sig-name').value.trim(),
        credentials: c.querySelector('.sig-creds').value.trim(),
        phone: c.querySelector('.sig-phone').value.trim()
    })).filter(s => s.name.length > 0);

    if (sigs.length > 0) {
        pvSigs.style.display = 'grid';
        pvSigs.style.gridTemplateColumns = `repeat(${Math.min(sigs.length, 3)}, 1fr)`;
        pvSigs.innerHTML = sigs.map(s => `
            <div>
                <strong>${escHtml(s.name)}</strong><br>
                ${s.credentials ? s.credentials.split('\n').map(c => escHtml(c.trim())).filter(Boolean).join('<br>') + '<br>' : ''}
                ${s.phone ? `Cell: ${escHtml(s.phone)}` : ''}
            </div>
        `).join('');
    } else {
        pvSigs.style.display = 'none';
        pvSigs.innerHTML = '';
    }

    // Disclaimers
    const discLines = setDisclaimers.value
        .split('\n')
        .map(l => l.trim())
        .filter(Boolean);

    if (discLines.length > 0) {
        pvDisc.style.display = '';
        pvDisc.innerHTML = discLines.map(l => `<div>${escHtml(l)}</div>`).join('');
    } else {
        pvDisc.style.display = 'none';
        pvDisc.innerHTML = '';
    }

    // Footer note
    const showPin = setTogglePin.checked;
    const showTime = setToggleTime.checked;
    const showNote = setToggleNote.checked;

    const leftParts = [];
    if (showPin) leftParts.push('PIN: <strong class="mono" style="font-weight:700;">2609-0001</strong>');
    if (showTime) leftParts.push('Printed Sep 19, 2026, 05:45 PM');

    if (leftParts.length) {
        pvFooterLeft.innerHTML = leftParts.join(' &nbsp;|&nbsp; ');
        pvFooterLeft.style.display = '';
    } else {
        pvFooterLeft.innerHTML = '';
        pvFooterLeft.style.display = 'none';
    }

    if (showNote) {
        pvFooterRight.textContent = 'Results should be interpreted by a qualified physician.';
        pvFooterRight.style.display = '';
    } else {
        pvFooterRight.textContent = '';
        pvFooterRight.style.display = 'none';
    }

    if (!leftParts.length && !showNote) {
        pvFooter.style.display = 'none';
    } else {
        pvFooter.style.display = 'flex';
    }
}

// ─── Logo Replacement ─────────────────────────────────────────────────────────
btnChooseLogo.addEventListener('click', () => {
    logoFileInput.click();
});

logoFileInput.addEventListener('change', async () => {
    const file = logoFileInput.files[0];
    if (!file) return;

    const allowedTypes = ['image/png', 'image/jpeg', 'image/webp'];
    if (!allowedTypes.includes(file.type)) {
        toast('Invalid image format. Please choose a PNG, JPG, or WebP file.', 'error');
        logoFileInput.value = '';
        return;
    }

    if (file.size > 5 * 1024 * 1024) {
        toast('Image file too large (max 5MB)', 'error');
        logoFileInput.value = '';
        return;
    }

    const reader = new FileReader();
    reader.onload = async (e) => {
        const base64Data = e.target.result;
        try {
            btnChooseLogo.disabled = true;
            btnChooseLogo.textContent = 'Uploading...';
            
            const res = await api.post('/api/report-settings/logo', {
                imageBase64: base64Data
            });

            if (res.success && res.logo_url) {
                const updatedUrl = res.logo_url + '?t=' + Date.now();
                logoPreviewImg.src = updatedUrl;
                pvLogo.src = updatedUrl;
                if (currentSettings) currentSettings.logo_url = res.logo_url;
                toast('Logo replaced successfully ✓', 'success');
            }
        } catch (err) {
            toast('Failed to upload logo: ' + err.message, 'error');
        } finally {
            btnChooseLogo.disabled = false;
            btnChooseLogo.textContent = 'Replace Logo';
            logoFileInput.value = '';
        }
    };
    reader.readAsDataURL(file);
});

// ─── Save Settings ────────────────────────────────────────────────────────────
async function saveSettings() {
    const payload = {
        lab_name: setLabName.value.trim(),
        lab_name_font_size: setLabNameFontSize ? setLabNameFontSize.value : 'standard',
        address_line: setAddress.value.trim(),
        contact_numbers: Array.from(contactList.querySelectorAll('.contact-val'))
            .map(i => i.value.trim())
            .filter(Boolean),
        report_title: setReportTitle.value.trim(),
        accent_color: setAccentColor.value.trim(),
        signatures: Array.from(signaturesList.querySelectorAll('.sig-card')).map(card => ({
            name: card.querySelector('.sig-name').value.trim(),
            credentials: card.querySelector('.sig-creds').value.trim(),
            phone: card.querySelector('.sig-phone').value.trim(),
        })).filter(s => s.name.length > 0),
        disclaimer_lines: setDisclaimers.value,
        show_referred_by: setToggleRef.checked,
        show_specimen: setToggleSpec.checked,
        show_pin: setTogglePin.checked,
        show_timestamp: setToggleTime.checked,
        show_disclaimer_note: setToggleNote.checked,
    };

    try {
        btnSave.disabled = true;
        btnSaveBottom.disabled = true;
        btnSave.textContent = 'Saving...';
        btnSaveBottom.textContent = 'Saving...';

        const res = await api.put('/api/report-settings', payload);
        if (res.success) {
            currentSettings = res.settings;
            populateForm(currentSettings);
            updateLivePreview();
            // Bust sidebar cache so the new lab name/logo shows on next page navigation
            sessionStorage.removeItem('sidebar_lab_settings');
            toast('Report settings saved ✓', 'success');
        }
    } catch (err) {
        toast('Failed to save settings: ' + err.message, 'error');
    } finally {
        btnSave.disabled = false;
        btnSaveBottom.disabled = false;
        btnSave.textContent = 'Save Changes';
        btnSaveBottom.textContent = 'Save Changes';
    }
}

// ─── Reset to Defaults ────────────────────────────────────────────────────────
async function resetSettings() {
    if (!confirm('Are you sure you want to reset all report settings to original defaults?')) {
        return;
    }

    try {
        const res = await api.post('/api/report-settings/reset');
        if (res.success) {
            currentSettings = res.settings;
            populateForm(currentSettings);
            updateLivePreview();
            // Bust sidebar cache so defaults show on next page navigation
            sessionStorage.removeItem('sidebar_lab_settings');
            toast('Report settings reset to defaults ✓', 'success');
        }
    } catch (err) {
        toast('Failed to reset settings: ' + err.message, 'error');
    }
}

// ─── Event Listeners ──────────────────────────────────────────────────────────
setLabName.addEventListener('input', updateLivePreview);
if (setLabNameFontSize) setLabNameFontSize.addEventListener('change', updateLivePreview);
setAddress.addEventListener('input', updateLivePreview);
setReportTitle.addEventListener('input', updateLivePreview);
setAccentColor.addEventListener('input', updateLivePreview);
setToggleRef.addEventListener('change', updateLivePreview);
setToggleSpec.addEventListener('change', updateLivePreview);
setTogglePin.addEventListener('change', updateLivePreview);
setToggleTime.addEventListener('change', updateLivePreview);
setToggleNote.addEventListener('change', updateLivePreview);
setDisclaimers.addEventListener('input', updateLivePreview);

btnAddContact.addEventListener('click', () => {
    addContactRow('');
    updateLivePreview();
});

btnAddSig.addEventListener('click', () => {
    addSignatureCard({ name: '', credentials: '', phone: '' });
    updateLivePreview();
});

btnSave.addEventListener('click', saveSettings);
btnSaveBottom.addEventListener('click', saveSettings);
btnReset.addEventListener('click', resetSettings);
btnResetBottom.addEventListener('click', resetSettings);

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
