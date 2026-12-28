# Community Edition development rules

Work on one focused, explicitly authorized change. Inspect the existing source and tests before editing. Keep the public Community Edition separate from proprietary LabTech Pro and its private infrastructure.

- Preserve local-only access, server-side authorization, clinical review, financial integrity, audit and migration safeguards.
- Use synthetic data only; never commit patient files, secrets, customer assets, keys or proprietary materials.
- Follow the existing Node.js/Express/SQLite/vanilla browser stack and lockfile. Avoid unnecessary dependencies and unrelated rewrites.
- Keep user instructions truthful, beginner-friendly and consistent with implemented behavior. Do not claim certification, production readiness, clinical validation or unsupported releases.
- Verify changed behavior, syntax and documentation. Record actual results and gaps; don't weaken tests to make them pass.
- Review the complete diff. Do not force-push, publish a release or change visibility or the commercial product without separate owner authorization.

See [contribution guidelines](CONTRIBUTING.md) and [test commands](test/README.md).
