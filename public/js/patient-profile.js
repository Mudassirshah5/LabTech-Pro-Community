'use strict';

(() => {
    const id = new URLSearchParams(location.search).get('id');
    const status = document.getElementById('profile-status');
    const retry = document.getElementById('profile-retry');
    const profile = document.getElementById('patient-profile');
    const name = document.getElementById('profile-name');
    if (!/^[1-9]\d*$/.test(id ?? '') || !Number.isSafeInteger(Number(id))) {
        status.textContent = 'Invalid patient ID. Select a patient from the directory.';
        return;
    }

    async function load() {
        const restoreFocus = document.activeElement === retry;
        retry.hidden = true;
        status.textContent = 'Loading patient profile…';
        try {
            const patient = await api.get(`/api/patients/${id}`);
            if (patient?.id !== Number(id) || typeof patient.name !== 'string') {
                throw new Error('Unexpected patient profile response');
            }
            name.textContent = patient.name;
            document.getElementById('profile-identifier').textContent = patient.identifier;
            document.getElementById('profile-age').textContent = patient.age == null ? 'Not recorded' : `${patient.age} years`;
            document.getElementById('profile-gender').textContent = patient.gender || 'Not recorded';
            document.getElementById('profile-contact').textContent = patient.contact || 'Not recorded';
            document.getElementById('profile-registered').textContent = formatDate(patient.created_at) || 'Not recorded';
            document.getElementById('profile-new-entry').href = `/new-entry.html?patient=${id}`;
            document.getElementById('profile-history').href = `/patient-history.html?id=${id}`;
            profile.hidden = false;
            status.textContent = '';
            if (restoreFocus && [document.body, retry].includes(document.activeElement)) name.focus();
        } catch (err) {
            status.textContent = err.status === 404
                ? 'Patient record not found. Select a patient from the directory.' : 'Could not load the patient profile. Try again.';
            retry.hidden = err.status === 404;
            if (restoreFocus && !retry.hidden && document.activeElement === document.body) retry.focus();
        }
    }

    retry.addEventListener('click', load);
    load();
})();
