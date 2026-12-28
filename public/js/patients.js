'use strict';

(() => {
    const search = document.getElementById('directory-search');
    const list = document.getElementById('patient-list');
    const status = document.getElementById('directory-status');
    const retry = document.getElementById('directory-retry');
    const heading = document.getElementById('patient-results-heading');
    const pagination = document.getElementById('directory-pages');
    const template = document.getElementById('patient-list-row');
    const term = () => search.value.trim();
    function renderRow(patient) {
        const row = template.content.firstElementChild.cloneNode(true);
        row.querySelector('a').href = `/patient-profile.html?id=${encodeURIComponent(patient.id)}`;
        row.querySelector('[data-name]').textContent = patient.name;
        row.querySelector('[data-id]').textContent = patient.identifier;
        const age = patient.age == null ? 'Age not recorded' : `${patient.age} years`;
        row.querySelector('[data-demographics]').textContent = `${age} · ${patient.gender || 'Gender not recorded'}`;
        return row;
    }

    function loading() {
        if (pagination.contains(document.activeElement) || document.activeElement === retry) heading.focus();
        retry.hidden = true;
        list.replaceChildren();
        status.textContent = 'Loading patients…';
    }

    const pages = RecordPages.create(pagination, cursor =>
        api.get(RecordPages.url('/api/patients', { search: term() }, cursor)), {
        loading,
        received: ({ items }) => {
            list.replaceChildren(...items.map(renderRow));
            status.textContent = items.length
                ? `${items.length} ${items.length === 1 ? 'patient' : 'patients'} on this page.`
                : term() ? 'No patients match your search.' : 'No patients have been registered.';
        },
        failed: () => {
            status.textContent = 'Could not load patients. Try again.';
            retry.hidden = false;
        },
    });
    const queueSearch = debounce(pages.reset, 220);
    search.addEventListener('input', () => {
        pages.invalidate();
        loading();
        queueSearch();
    });
    pagination.addEventListener('click', event => {
        if (event.target.matches('button') && document.activeElement === document.body) heading.focus();
    });
    retry.addEventListener('click', pages.retry);
    pages.reset();
})();
