const authView = document.getElementById('admin-auth-view');
const portalView = document.getElementById('admin-portal-view');
const loginForm = document.getElementById('admin-login-form');
const authUsername = document.getElementById('auth-username');
const authPassword = document.getElementById('auth-password');
const authError = document.getElementById('auth-error');
const btnLogin = document.getElementById('btn-login');
const btnLogout = document.getElementById('btn-logout');

let isSetupMode = false;

let toastTimer;
function toast(msg, type = '') {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'show' + (type ? ' ' + type : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.className = ''; }, 3000);
}

async function checkAuthStatus() {
    try {
        const res = await api.get('/api/auth/me');
        if (res.loggedIn) {
            showPortal();
            return;
        } 
        
        // Check if any admins exist at all
        const statusRes = await api.get('/api/auth/status');
        if (!statusRes.hasAdmins) {
            isSetupMode = true;
            btnLogin.textContent = 'Create Admin Account';
            document.querySelector('#admin-auth-view h2').textContent = 'First-Time Setup';
        }
        showAuth();
    } catch (err) {
        showAuth();
    }
}

function showAuth() {
    ClinicalReview.clear();
    authView.style.display = 'block';
    portalView.style.display = 'none';
    authUsername.focus();
}

async function loadBackupStatus() {
    const summary = document.getElementById('backup-status');
    const details = document.getElementById('backup-details');
    const filename = document.getElementById('backup-filename');
    const directory = document.getElementById('backup-directory');
    const button = document.getElementById('backup-refresh');
    button.disabled = true;
    try {
        const state = await api.get('/api/backups/status');
        const display = time => formatDate(time);
        const last = state.lastSuccess ? display(state.lastSuccess) : 'None confirmed';
        let health = 'Backup current.';
        if (state.running) health = 'Checking backups.';
        else if (state.checkFailed) health = 'Backup needs attention. Check storage and keep LabTech Pro open for the retry.';
        else if (!state.lastSuccess) health = 'No verified backup yet.';
        else if (Date.now() - state.lastSuccess >= 86400000) health = 'Backup overdue. Keep LabTech Pro open.';
        else if (state.unverified) health = 'Some cataloged backups could not be verified.';
        summary.textContent = `${health} Last verified backup: ${last}. Retained: ${state.count ?? 'Unknown'}.`;
        const next = state.nextCheck && !state.running ? ` Next check while open: ${display(state.nextCheck)}.` : '';
        const failure = state.lastFailure ? ` Last failure: ${display(state.lastFailure.time)}. ${state.lastFailure.message}` : '';
        details.textContent = (state.unverified ? `Unverified catalog entries: ${state.unverified}.` : '') + failure + next;
        filename.textContent = state.lastName ? 'Snapshot: ' + state.lastName : '';
        directory.textContent = state.directory;
    } catch {
        summary.textContent = 'Backup status unavailable. Check your admin session and refresh.';
        details.textContent = filename.textContent = directory.textContent = '';
    } finally { button.disabled = false; }
}
document.getElementById('backup-refresh').addEventListener('click', loadBackupStatus);

function showPortal() {
    ClinicalReview.load();
    loadBackupStatus();
    loadTimezoneSetting();
    authView.style.display = 'none';
    portalView.style.display = 'block';
}

loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    authError.style.display = 'none';
    btnLogin.disabled = true;
    btnLogin.setAttribute('aria-busy', 'true');
    btnLogin.textContent = isSetupMode ? 'Creating...' : 'Signing in…';

    try {
        const endpoint = isSetupMode ? '/api/auth/setup' : '/api/auth/login';
        const res = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                username: authUsername.value,
                password: authPassword.value,
            }),
        });
        const data = await res.json();
        
        if (res.ok && data.success) {
            toast(isSetupMode ? 'Admin account created!' : 'Logged in successfully', 'success');
            showPortal();
            authPassword.value = '';
            
            // If we just finished setup, exit setup mode for future logouts
            if (isSetupMode) {
                isSetupMode = false;
                btnLogin.textContent = 'Sign In';
                document.querySelector('#admin-auth-view h2').textContent = 'LabTech Pro Admin';
            }
        } else {
            authError.textContent = data.error || (isSetupMode ? 'Setup failed' : 'Invalid username or password.');
            authError.style.display = 'block';
        }
    } catch (err) {
        authError.textContent = 'Network error. Is the server running?';
        authError.style.display = 'block';
    } finally {
        btnLogin.removeAttribute('aria-busy');
        btnLogin.disabled = false;
        btnLogin.textContent = isSetupMode ? 'Create Admin Account' : 'Sign In';
    }
});

btnLogout.addEventListener('click', async () => {
    try {
        await api.post('/api/auth/logout');
        toast('Logged out');
        showAuth();
    } catch (err) {
        toast('Failed to log out', 'error');
    }
});

// Password visibility toggle
const btnTogglePw = document.getElementById('btn-toggle-password');
if (btnTogglePw && authPassword) {
    btnTogglePw.addEventListener('click', () => {
        const isPw = authPassword.type === 'password';
        authPassword.type = isPw ? 'text' : 'password';
        const eyeShow = btnTogglePw.querySelector('.eye-show');
        const eyeHide = btnTogglePw.querySelector('.eye-hide');
        if (eyeShow && eyeHide) {
            eyeShow.style.display = isPw ? 'none' : 'block';
            eyeHide.style.display = isPw ? 'block' : 'none';
        }
        btnTogglePw.setAttribute('aria-label', isPw ? 'Hide password' : 'Show password');
    });
}

// Boot
checkAuthStatus();

async function loadTimezoneSetting() {
    const info = await laboratoryClock;
    if (info && !document.getElementById('lab-timezone').value) {
        document.getElementById('lab-timezone').value = info.timezone;
    }
}

document.getElementById('lab-timezone-form').addEventListener('submit', async event => {
    event.preventDefault();
    const field = document.getElementById('lab-timezone');
    const status = document.getElementById('lab-timezone-status');
    const button = event.currentTarget.querySelector('button');
    button.disabled = true;
    status.textContent = 'Saving?';
    try {
        const saved = await api.put('/api/lab-clock', { timezone: field.value.trim() });
        laboratoryTimezone = saved.timezone;
        field.value = saved.timezone;
        status.textContent = `Timezone saved. Laboratory date: ${saved.today}.`;
    } catch (err) {
        status.textContent = err.message;
    } finally { button.disabled = false; }
});
