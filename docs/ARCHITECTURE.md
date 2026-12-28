# Architecture

[Home](../README.md) · [Developer testing](../test/README.md)

This is a local-first Node.js application, not a hosted multi-tenant platform. The browser is the interface to a trusted workstation's local application process.

```mermaid
flowchart LR
    U["Local browser"] -->|"loopback HTTP"| M["Request and session controls"]
    M --> A["Express routes"]
    A --> S["Validation, audit and workflow utilities"]
    S --> D[("Local SQLite database")]
    D --> B["Verified local snapshot worker"]
    A --> P["HTML, CSS and JavaScript"]
```

## Project structure

| Path | Responsibility |
| --- | --- |
| [server.js](../server.js) | Local listener, sessions, router configuration, page access and static assets |
| [public/](../public/) | Application pages, browser controllers, design tokens, print templates and brand assets |
| [routes/](../routes/) | Authentication, patient records, visits, catalogue, billing and admin operations |
| [middleware/](../middleware/) | Loopback validation, same-origin checks and request limits |
| [db/](../db/) | SQLite connection, schema and migration logic |
| [utils/](../utils/) | Validation, financial ledger, clinical review, backup worker and shared helpers |
| [seed/](../seed/) | Owner-operated maintenance and test catalogue tools; not public API endpoints |
| [test/](../test/) | Automated synthetic unit and integration checks |
| [.github/workflows/](../.github/workflows/) | Continuous integration |

## Important boundaries

- Local operating-system users and processes are within the trust boundary. Local workflow access is not individual staff authentication.
- Administrative actions require the server-side admin session. Explicit clinical permission is separate from ordinary admin access.
- Stored visit definitions, ledger entries and approved report history are preserved by transaction and migration logic. Do not assume direct database editing is safe.
- SQLite snapshots are local, not cloud backups. They share the workstation's storage failure and compromise risks.
- Historical schema components remain in the source to preserve migration logic; commercial inventory routes and UI are not exposed or included.

## Development entry points

Install with `npm ci`, start with `npm start` and run the checks described in [Testing](../test/README.md). Use a separate synthetic database and never change a customer's installation. For contribution rules see [CONTRIBUTING.md](../CONTRIBUTING.md).
