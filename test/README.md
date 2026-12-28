# Verification

[Home](../README.md) · [Architecture](../docs/ARCHITECTURE.md)

Use a cloned source checkout with Git, Node.js 24 LTS and npm. The hosted CI workflow currently runs on Linux. The application and the tests use separate installations and synthetic data.

| Command | Purpose |
| --- | --- |
| `npm ci` | Install locked dependencies |
| `npm run check:syntax` | JavaScript and inline browser-script syntax |
| `npm run check:docs` | Local documentation links and repository checks |
| `npm test` | All automated test suites under `test/*.test.js` |
| `node --test test/migrations.test.js test/backups.test.js` | Focused migration and snapshot checks |
| `npm audit --omit=dev --audit-level=moderate` | Production dependency advisory check |
| `git diff --check` | Whitespace problems in changes |

Coverage includes local access controls, admin sessions, clinical review authorization, typed results, threshold logic, patient search, visit integrity, historical schema migrations, backup verification, payment replay and ledger reconciliation.

Use synthetic data only. Allocate isolated databases and loopback ports, and close processes and database handles before cleanup. Never run tests against a commercial installation.

The Community Edition does not include the commercial browser verification harness, portable Windows build, activation tests or commercial recovery utility. Automated checks are not clinical validation or a complete security, accessibility or production-readiness audit.
