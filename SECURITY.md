# Security policy

## Supported scope

The Community Edition `main` branch contains the current development preview. This is not a clinical deployment or long-term-support commitment. Run only on a trusted local workstation with synthetic data; never expose it to LAN, public internet, a reverse proxy or a tunnel.

The operating system, local filesystem and authorized local users are part of the trust boundary. Administrator authorization and clinical verification rights are separate.

## Report privately

Use GitHub's private vulnerability reporting feature on the repository's Security page if it is enabled. Otherwise contact the maintainer through their [GitHub profile](https://github.com/mustafa-shah-tech) and arrange a private channel before sharing details.

Include the Community Edition version or commit, affected component, reproduction using synthetic information and potential impact. Do not post exploitation details publicly, include patient or customer records, passwords, credentials, databases or private signing keys, or test other people's systems without permission.

## Clinical safety and deployment

Use synthetic fixtures only. Do not copy or import an existing commercial database. Before any clinical deployment, qualified professionals must independently assess clinical workflows, reference definitions, privacy, security, recovery and applicable requirements.

Read [Privacy and backups](docs/PRIVACY-AND-BACKUPS.md) for data boundaries and limitations.
