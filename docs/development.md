# Development

Use Node 24.18.0, npm 11.16.0 and Wrangler 4.177.0. Run `npm ci --ignore-scripts`, `npm run validate` and `npm run test:fixtures`. For changes to workflows run actionlint 1.7.12 over `.github/workflows/*.yml` and `examples/*.yml`. This project uses GitHub.com features, including `job.workflow_sha` and queued concurrency. The local linter predates these fields. Its compatibility rules are narrowly scoped, with matching checks in `test/contracts.test.mjs` and hosted caller tests.

The source lives under `src/`. Keep configuration validation, HTTP checks, artifact assembly and traffic changes independently testable. The release tool install uses the suite lock, no hooks and no dependency cache. The temporary Miniflare override selects the patched ws release. Revisit that override and the Astro fixture's SVG dependencies on upgrades.

Review grouped routine updates weekly, review security and major updates separately, then move caller pins in their own PRs. Never auto-merge deployment changes. Use `git rev-parse HEAD` on the tested commit for the release pin. Keep old SHAs available for existing projects.
