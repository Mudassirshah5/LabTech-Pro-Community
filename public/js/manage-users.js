document.addEventListener('DOMContentLoaded', () => {
    const changePasswordForm = document.getElementById('change-password-form');
    const addUserForm = document.getElementById('add-user-form');
    const usersListEl = document.getElementById('users-list');
    const usersPath = '/api/users';
    
    // Modal elements
    const modalDelete = document.getElementById('modal-delete');
    const btnCancelDelete = document.getElementById('btn-cancel-delete');
    const btnConfirmDelete = document.getElementById('btn-confirm-delete');
    const deleteUsernameDisplay = document.getElementById('delete-username-display');
    
    let userToDeleteId = null;

    loadUsers();

    async function loadUsers() {
        try {
            const { users } = await api.get(usersPath);
            renderUsers(users);
        } catch (err) {
            usersListEl.innerHTML = `<div class="empty-state error-text">${escapeHtml(err.message)}</div>`;
        }
    }

    function renderUsers(users) {
        if (!users || users.length === 0) {
            usersListEl.innerHTML = `<div class="empty-state">No users found.</div>`;
            return;
        }

        usersListEl.innerHTML = users.map(u => `
            <div class="user-list-item">
                <div class="user-info">
                    <span class="user-name">${escapeHtml(u.username)}</span>
                    <span class="user-date">ID ${u.id} · Created: ${formatDate(u.created_at)}</span>
                </div>
                <button class="btn btn-ghost btn-delete" data-id="${u.id}" data-username="${escapeHtml(u.username)}" style="color:var(--crimson);">Delete</button>
            </div>
        `).join('');

        // Attach delete listeners
        document.querySelectorAll('.btn-delete').forEach(btn => {
            btn.addEventListener('click', () => {
                userToDeleteId = btn.dataset.id;
                deleteUsernameDisplay.textContent = btn.dataset.username;
                modalDelete.classList.add('open');
            });
        });
    }

    // --- Delete User Modal Logic ---
    btnCancelDelete.addEventListener('click', () => {
        modalDelete.classList.remove('open');
        userToDeleteId = null;
    });

    btnConfirmDelete.addEventListener('click', async () => {
        if (!userToDeleteId) return;
        
        const originalText = btnConfirmDelete.textContent;
        btnConfirmDelete.textContent = 'Deleting...';
        btnConfirmDelete.disabled = true;

        try {
            await api.del(`${usersPath}/${userToDeleteId}`);
            api.showToast('User deleted successfully.');
            modalDelete.classList.remove('open');
            userToDeleteId = null;
            loadUsers();
        } catch (err) {
            api.showToast(err.message, true);
        } finally {
            btnConfirmDelete.textContent = originalText;
            btnConfirmDelete.disabled = false;
        }
    });

    // --- Change Password ---
    changePasswordForm.addEventListener('submit', async (e) => {
        e.preventDefault();
        
        const currentPassword = document.getElementById('cp-current').value;
        const newPassword = document.getElementById('cp-new').value;
        const confirmPassword = document.getElementById('cp-confirm').value;

        if (newPassword !== confirmPassword) {
            api.showToast('New passwords do not match.', true);
            return;
        }
        
        if (newPassword.length < 6) {
            api.showToast('New password must be at least 6 characters long.', true);
            return;
        }

        const btn = document.getElementById('btn-change-password');
        const originalText = btn.textContent;
        btn.textContent = 'Updating...';
        btn.disabled = true;

        try {
            await api.put(`${usersPath}/me/password`, { currentPassword, newPassword });
            api.showToast('Password updated successfully.');
            changePasswordForm.reset();
        } catch (err) {
            api.showToast(err.message, true);
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    });

    // --- Add User ---
    addUserForm.addEventListener('submit', async (e) => {
        e.preventDefault();

        const username = document.getElementById('au-username').value.trim();
        const password = document.getElementById('au-password').value;
        const confirmPassword = document.getElementById('au-confirm').value;

        if (!username) {
            api.showToast('Username is required.', true);
            return;
        }

        if (password !== confirmPassword) {
            api.showToast('Passwords do not match.', true);
            return;
        }
        
        if (password.length < 6) {
            api.showToast('Password must be at least 6 characters long.', true);
            return;
        }

        const btn = document.getElementById('btn-add-user');
        const originalText = btn.textContent;
        btn.textContent = 'Creating...';
        btn.disabled = true;

        try {
            await api.post(usersPath, { username, password });
            api.showToast('User created successfully.');
            addUserForm.reset();
            loadUsers();
        } catch (err) {
            api.showToast(err.message, true);
        } finally {
            btn.textContent = originalText;
            btn.disabled = false;
        }
    });

});
