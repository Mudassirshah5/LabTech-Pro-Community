# LabTech Pro Community Edition

An open-source, offline-first laboratory workflow application by Mustafa Shah. It is intended to help small laboratories explore accessible, locally hosted digital record and billing workflows.

**Status: development preview (0.1.0).** Not independently validated for clinical use. Use synthetic records only until qualified clinical, privacy and security reviewers have assessed the software for your specific setting. This software does not diagnose disease or recommend treatment.

## Features

- Patient registration, visit management and test catalogue
- Configurable test parameters and reports
- Result entry and explicit clinical review permissions
- Billing, collection ledger and printable invoices
- Local SQLite storage, admin authentication, audit history and verified local snapshots

The Community Edition runs on a trusted local workstation. There is no commercial activation, licensing server, telemetry or connection to the commercial update channel. Inventory management, client management, license issuance and commercial distribution are not included.

## Getting started

Requirements: Node.js 24 LTS (22.13 or newer is supported by the code), npm and Git. Use a fresh directory, not an existing laboratory installation.

```sh
git clone https://github.com/mustafa-shah-tech/LabTech-Pro-Community.git
cd LabTech-Pro-Community
npm ci
npm start
```

Open http://localhost:3000 and visit Admin to establish the initial administrator account. Use a strong, unique password. The default server is loopback-only. Never forward its port or expose it to a network or the internet. A trusted operating-system account is part of the application's security boundary.

The application creates a fresh local database in `db/lab.db`. Use only synthetic data in this preview. Do not reuse or import a commercial-edition patient database. Existing commercial installations and updates are separate and not supported by this repository.

## Development

```sh
npm run check:syntax
npm test
```

Review the [contribution guidelines](CONTRIBUTING.md) and [security policy](SECURITY.md) before contributing. Keep real patient records and other confidential information out of public issues, tests, logs, screenshots and commits.

## License

MIT, for the Community Edition source and original assets in this repository. Dependencies retain their own licenses. This does not grant a license to separate commercial products or rights to imply endorsement by the maintainer.
