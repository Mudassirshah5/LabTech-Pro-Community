<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="public/img/labtech-pro-horizontal-reversed.svg">
    <img src="public/img/labtech-pro-horizontal.svg" alt="LabTech Pro" width="340">
  </picture>

  <h1>LabTech Pro Community Edition</h1>

  <p><strong>Open-source laboratory workflow software for a trusted local workstation.</strong></p>

  <p>
    <a href="https://github.com/mustafa-shah-tech/LabTech-Pro-Community/actions/workflows/verify.yml"><img src="https://github.com/mustafa-shah-tech/LabTech-Pro-Community/actions/workflows/verify.yml/badge.svg?branch=main" alt="Continuous integration"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-5738C7" alt="MIT license"></a>
    <a href="docs/GETTING-STARTED.md"><img src="https://img.shields.io/badge/Node.js-24%20LTS-339933?logo=nodedotjs&logoColor=white" alt="Node.js 24 LTS"></a>
    <img src="https://img.shields.io/badge/status-development%20preview-F59E0B" alt="Development preview">
  </p>

  <p><a href="#quick-start">Quick start</a> · <a href="docs/USER-GUIDE.md">User guide</a> · <a href="docs/ARCHITECTURE.md">Architecture</a> · <a href="CONTRIBUTING.md">Contribute</a></p>
</div>

---

LabTech Pro Community helps explore the everyday workflow of a small laboratory: registering a patient, managing test orders, recording results, collecting payments and producing printable documents. The application runs locally, with no cloud account or commercial activation required.

Created by [Mustafa Shah](https://github.com/mustafa-shah-tech), a software developer with a medical laboratory background.

> [!IMPORTANT]
> **Development preview · v0.1.0.** Use synthetic data only. This project has not been independently validated for clinical use, and is not diagnostic or treatment software. Qualified clinical, privacy and security reviewers must assess any intended clinical deployment. Never expose the server to a network or the public internet.

## What you can explore

| Workflow | What is available |
| --- | --- |
| Reception | Patient registration, patient search, visit history and test selection |
| Laboratory | Configurable test catalogue, pending work, result entry and separate clinical review permissions |
| Billing | Test prices, discounts, collections, outstanding balances, revenue summaries and invoices |
| Documents | Configurable laboratory letterhead, printable reports and invoices |
| Administration | Admin sign-in, user management, entry options, audit history and backup status |
| Workspace | Responsive browser interface, light/dark appearance and local SQLite storage |

The Community Edition excludes inventory management, commercial license issuance, hardware activation, customer management, commercial automatic updates and Windows executable packaging.

## Quick start

**You need:** [Node.js 24 LTS](https://nodejs.org/), npm and Git. Use a new folder on a trusted computer, never an existing commercial installation.

```sh
git clone https://github.com/mustafa-shah-tech/LabTech-Pro-Community.git
cd LabTech-Pro-Community
npm ci
npm start
```

Open **[http://localhost:3000](http://localhost:3000)**. Create your initial administrator via **Admin**, then use a synthetic test and patient to explore the workflow.

New to Git or Node.js? Follow the [step-by-step installation guide](docs/GETTING-STARTED.md), including how to download the source ZIP without Git.

```mermaid
flowchart LR
    A["Register patient"] --> B["Select tests"]
    B --> C["Record billing"]
    C --> D["Enter results"]
    D --> E["Authorized review"]
    E --> F["Print report"]
```

An invoice can be printed before the final report is approved. Approval and printing remain subject to the application's configured workflow.

## Documentation

| For | Start here |
| --- | --- |
| New users | [Getting started](docs/GETTING-STARTED.md), [User guide](docs/USER-GUIDE.md) |
| Common questions | [FAQ & troubleshooting](docs/FAQ.md) |
| Data and privacy | [Privacy and backups](docs/PRIVACY-AND-BACKUPS.md), [Security policy](SECURITY.md) |
| Developers | [Architecture and project structure](docs/ARCHITECTURE.md), [Testing guide](test/README.md) |
| Contributors | [Contributing](CONTRIBUTING.md), [Community standards](CODE_OF_CONDUCT.md) |
| Project status | [Roadmap](ROADMAP.md), [Changelog](CHANGELOG.md) |

## Technology

Node.js · Express · SQLite (`node:sqlite`) · HTML · CSS · Vanilla JavaScript

No external database server or frontend build step is required.

## Development

```sh
npm ci
npm run check:syntax
npm run check:docs
npm test
```

Our automated checks exercise software behavior using synthetic data; they do not establish clinical accuracy, compliance or suitability for patient care.

## Get involved

Found an issue or have an idea? Read the [support guide](SUPPORT.md), then use [GitHub Issues](https://github.com/mustafa-shah-tech/LabTech-Pro-Community/issues). Contributions to documentation, accessibility, usability and testing are welcome. Do not post real patient information or security vulnerabilities publicly.

## License

[MIT](LICENSE) applies to the Community Edition source and original assets in this repository. Dependencies retain their own licenses. The commercial LabTech Pro product is separate and is not licensed by this repository.

<div align="center"><strong>Built by <a href="https://github.com/mustafa-shah-tech">Mustafa Shah</a> · Open to community contributions</strong></div>
