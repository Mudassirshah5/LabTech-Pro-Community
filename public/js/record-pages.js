'use strict';

const RecordPages = (() => {
    function url(path, filters, cursor, size = 25) {
        const query = new URLSearchParams({ page_size: String(size) });
        for (const [key, value] of Object.entries(filters)) {
            if (value !== '' && value != null) query.set(key, value);
        }
        if (cursor) query.set('cursor', cursor);
        return `${path}?${query}`;
    }

    function create(container, request, { loading, received, failed }) {
        const previous = document.createElement('button');
        const next = document.createElement('button');
        const page = document.createElement('span');
        previous.type = next.type = 'button';
        previous.className = next.className = 'btn btn-ghost';
        previous.textContent = 'Previous';
        next.textContent = 'Next';
        page.setAttribute('role', 'status');
        container.append(previous, page, next);
        function hide(hidden) { container.hidden = hidden; container.style.display = hidden ? 'none' : ''; }
        hide(true);

        let generation = 0;
        let cursors = [null];
        let advance = null;

        function invalidate() {
            generation++;
            previous.disabled = next.disabled = true;
            hide(true);
        }

        async function load() {
            const token = ++generation;
            previous.disabled = next.disabled = true;
            loading();
            try {
                const result = await request(cursors.at(-1));
                if (token !== generation) return;
                advance = result.next_cursor;
                previous.disabled = cursors.length === 1;
                next.disabled = !advance;
                hide(!advance && cursors.length === 1);
                page.textContent = `Page ${cursors.length}`;
                await received(result);
            } catch (err) {
                if (token !== generation) return;
                hide(cursors.length === 1);
                previous.disabled = cursors.length === 1;
                failed(err);
            }
        }

        previous.addEventListener('click', () => {
            cursors.pop();
            load();
        });
        next.addEventListener('click', () => {
            cursors.push(advance);
            load();
        });

        return { invalidate, retry: load, reset: () => { cursors = [null]; return load(); } };
    }

    return { url, create };
})();
