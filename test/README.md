# LabTech Pro verification

Use a source checkout with Git and a supported Node.js installation. CI uses Windows and a Node.js LTS line with the built-in SQLite module. Install the locked dependencies with `npm ci`. Application and test fixtures use distinct installations and databases.

| Command | Coverage |
| --- | --- |
| `npm test` | All `test/*.test.js` suites, including unit, API, migration, database integrity and synthetic licensing tests |
| `npm test -- --test-reporter=spec` | Same automated suites with an explicit detailed reporter |
| `node --test test/migrations.test.js test/recovery.test.js test/backups.test.js` | Focused migration, backup and recovery checks |
| `npm run check:syntax` | JavaScript and inline browser-script syntax |
| `npm run test:browser` | Isolated Chrome workflows, clinical review, interrupted-payment replay, themes, responsive layouts, report PDF and invoice PDF |
| `npm run build:windows` | Windows SEA distribution in a clean build checkout |
| `npm run test:windows -- -DistDir ./dist` | Windows ZIP and release metadata, packaged restart and license gate, historical migrations, backup, recovery and interrupted cutover |
| `npm audit --omit=dev --audit-level=moderate` | Advisory check for the installed production dependency tree |
| `git diff --check` and `git diff --cached --check` | Unstaged and staged whitespace checks |

On Windows, the browser harness defaults to the standard Chrome installation. Set `LABTECH_TEST_CHROME` to the full executable path when Chrome is installed elsewhere. The harness starts its own loopback server and browser profile and cleans them up at exit. The screenshot directory printed by the run contains only synthetic screenshots. On a redirected console, the package harness first verifies that the production recovery launcher denies the operation. It then replaces the console check in its disposable launcher copy and supplies confirmation in-process to exercise recovery. The package is left unchanged.

Use a fresh, disposable build checkout or fixture copy for building and packaging. Pass the directory containing the distribution ZIP and checklist to `test:windows`. The harness does not start the packaged installation in place. It copies selected artifacts to synthetic directories and reports their locations. Keep those directories for diagnosis if needed. Remove them after closing any processes, after checking they are the run-specific `labtech-packaged-migration-*` and `labtech-recovery-proof-*` directories under your system temporary directory. The working checkout’s databases and customer files never belong in test inputs.

## Coverage by fix

| Fixes | Primary checks |
| --- | --- |
| 01–02 | Version consistency, update asset compatibility, ZIP metadata, synthetic ECDSA signature regressions and packaged license gate |
| 03–05 | Required results, allowed status transitions, idempotent collection, exact accounting, concurrent retries and rollback |
| 06–09 | Loopback and session authorization, online backups, recovery cutover and interruption, transactional audit |
| 10–12 | Historical schema layouts, migration history and snapshot rollback, preserved clinical and financial records, stable business dates and PINs |
| 13–15 | Configurable critical thresholds, typed results and demographic rules frozen at ordering |
| 16–18 | Named verifier permissions, delayed final issuance, independent amendments, clinical history, stable patient identifiers and duplicate review |
| 19–21 | Search accuracy and pagination, synthetic load benchmarks, ledger reconciliation, browser and accessibility checks |
| 22–24 | Repeatable test entry points, actual CI jobs and isolated Windows release artifact verification |

Use synthetic records, keys and identifiers in new tests. Test the real application or shared helper when possible. Allocate run-specific temporary folders and loopback ports, and close database handles and child processes before cleanup. Browser screenshots and the packaged migration fixtures are synthetic, but only select required screenshots and sanitized logs for CI artifacts. Production-issued license signatures, clinical qualifications, hardware-independent benchmark times and all accessibility assistive technologies are outside automated verification.
