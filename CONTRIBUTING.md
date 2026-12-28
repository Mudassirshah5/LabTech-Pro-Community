# Contributing to LabTech Pro Community

[Home](README.md) · [Architecture](docs/ARCHITECTURE.md) · [Testing](test/README.md) · [Community standards](CODE_OF_CONDUCT.md)

Contributions are welcome. Small, well-tested contributions matter, including correcting setup instructions, reporting a reproducible bug and improving accessibility.

## 1. Find something useful

Review the [roadmap](ROADMAP.md) and existing [issues](https://github.com/mustafa-shah-tech/LabTech-Pro-Community/issues). Discuss large changes before implementation. Report a security issue privately as described in [SECURITY.md](SECURITY.md).

## 2. Prepare your fork

Fork the public repository, clone your fork using the URL GitHub supplies, and install the locked dependencies:

```sh
cd LabTech-Pro-Community
npm ci
git switch -c fix/short-description
```

Use an isolated installation and synthetic fixture data. Never reuse a commercial database.

## 3. Make and verify a focused change

```sh
npm run check:syntax
npm run check:docs
npm test
git diff --check
```

Add regression tests for behavioral changes. Keep changes minimal and compatible; preserve access controls, audit history, clinical review requirements, financial transactions and migration integrity. Clinical reference definitions and calculations require qualified independent review.

## 4. Open a pull request

Explain the problem, change, tests executed and any remaining limitations. Attach sanitized screenshots when useful. One focused conventional commit or pull request is easier to review than an unrelated collection of changes.

By contributing, you agree that your contribution may be distributed under the repository's [MIT license](LICENSE).

Never submit real patient records, customer information, credentials, private keys, proprietary code or deployment materials.
