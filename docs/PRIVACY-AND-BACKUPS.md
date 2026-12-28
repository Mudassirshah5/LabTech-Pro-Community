# Privacy and backups

[Home](../README.md) · [Security policy](../SECURITY.md)

## Data stays on the workstation

The source-based application stores records in `db/lab.db`, with SQLite journal/WAL sidecars when relevant. Local backup snapshots and their catalog live in `backups/`. These files are excluded from Git.

The preview has no cloud database, commercial activation or automatic commercial updater. It assumes a trusted local OS account and a protected installation directory. It does not establish encryption at rest, regulatory compliance, individual authentication for every local operator or safe public hosting.

## Backup behavior

The automatic snapshot worker checks for a recent verified snapshot and creates one when needed, recording a digest and basic database verification. Open **Admin → Database backups** to see status. The worker runs while the application is running, and local copies do not protect against loss of the underlying storage.

- Keep local data and backups out of source-control, synchronization services and public support requests.
- Never copy a live SQLite file alone as if it were a verified backup.
- The commercial Windows recovery utility and its cutover instructions are not distributed in the Community Edition.
- A full Community Edition restore procedure and recovery acceptance exercise are not yet published. Do not rely on this preview as a production laboratory backup solution.

Use synthetic data only. Qualified reviewers must assess backup, restore, access control, retention, recovery and privacy procedures before any clinical deployment.
