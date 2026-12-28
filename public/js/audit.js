'use strict';
(() => {
    const el = id => document.getElementById('audit-' + id);
    let page = 1, loading = false;
    let filters = new URLSearchParams();
    async function load() {
        if (loading) return;
        loading = true;
        el('previous').disabled = el('next').disabled = true;
        el('rows').replaceChildren();
        el('page').textContent = '';
        el('status').textContent = 'Loading audit history…';
        try {
            const query = new URLSearchParams(filters);
            query.set('page', page);
            const data = await api.get('/api/audit?' + query);
            if (el('action').options.length === 1) {
                for (const action of data.actions) el('action').add(new Option(action, action));
            }
            for (const event of data.events) {
                const row = document.createElement('tr');
                for (const value of [formatDate(event.occurred_at, data.timezone), event.actor_type === 'admin' ? `Admin #${event.admin_user_id}` : 'Local operator', event.action, `${event.entity_type} #${event.entity_id}`]) {
                    const cell = document.createElement('td');
                    cell.textContent = value;
                    row.append(cell);
                }
                el('rows').append(row);
            }
            el('status').textContent = data.total ? `${data.total} matching events ? ${data.timezone}.` : 'No matching events.';
            el('page').textContent = `Page ${page} of ${Math.max(1, Math.ceil(data.total / data.pageSize))}`;
            el('previous').disabled = page <= 1;
            el('next').disabled = page * data.pageSize >= data.total;
        } catch (err) {
            el('status').textContent = err.status === 401 ? 'Admin session expired. Return to the Admin Portal to sign in.' : 'Could not load history: ' + err.message;
        } finally { loading = false; }
    }
    el('filters').addEventListener('submit', event => {
        event.preventDefault();
        if (loading) return;
        filters = new URLSearchParams();
        for (const key of ['action', 'from', 'to']) if (el(key).value) filters.set(key, el(key).value);
        page = 1;
        load();
    });
    el('previous').addEventListener('click', () => { if (!loading && page > 1) { page--; load(); } });
    el('next').addEventListener('click', () => { if (!loading) { page++; load(); } });
    load();
})();
