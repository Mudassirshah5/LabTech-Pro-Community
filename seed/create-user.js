const readline = require('readline');
const bcrypt = require('bcryptjs');
const db = require('../db');
const audit = require('../utils/audit');

async function prompt(question) {
    const rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout,
    });
    return new Promise((resolve) => {
        rl.question(question, (answer) => {
            rl.close();
            resolve(answer.trim());
        });
    });
}

async function main() {
    let username = process.argv[2];
    let password = process.argv[3];

    if (!username) {
        username = await prompt('Enter admin username: ');
    }

    if (!password) {
        password = await prompt('Enter password: ');
    }

    if (!username || !password) {
        console.error('Error: Both username and password are required.');
        process.exit(1);
    }

    const saltRounds = 10;
    const hash = await bcrypt.hash(password, saltRounds);

    const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(username);

    if (existing) {
        db.transaction(() => {
            const current = db.prepare('SELECT id, can_verify FROM users WHERE id = ? AND username = ?').get(existing.id, username);
            if (!current) throw new Error('Administrator account changed. Retry with the intended username.');
            db.prepare('UPDATE users SET password_hash = ?, can_verify = 0 WHERE id = ?').run(hash, current.id);
            audit.append({}, 'admin.password_changed', current.id);
            if (current.can_verify === 1) audit.append({}, 'clinical.permission_revoked', current.id);
        })();
        console.log(`Password updated successfully for existing user "${username}".`);
    } else {
        audit.mutate({}, 'admin.created', null, () => db.prepare('INSERT INTO users (username, password_hash) VALUES (?, ?)').run(username, hash));
        console.log(`Admin user "${username}" created successfully.`);
    }

    process.exit(0);
}

main().catch((err) => {
    console.error('Failed to create/update user:', err);
    process.exit(1);
});
