# Test matrix

Run `npm run validate` for formatting, credential boundaries, artifact integrity, negative cases, deployment records and release simulations. Page tests cover duplicate ids, unresolved fragment links, missing or empty language, image alt text and description metadata. Record tests check the exact release and restore payloads, refused inputs and both GitHub API calls. Run `npm run test:fixtures` for clean installs, real builds, validation and local Wrangler HTTP checks. Select a fixture with `npm run test:fixtures -- next`. The hosted matrix uses the same reusable workflow that consumers call. Hosted CI also runs actionlint and zizmor, and pull requests can enable the reusable workflow's dependency-review job when the caller repository has GitHub Dependency graph enabled; without it the job fails at the dependency comparison API with HTTP 403.

| Fixture | Behavior under test |
|---|---|
| next | Static export, index, nested page, App Router redirect shell, canonical, description and real 404 |
| vite | Static distribution, browser entry, page metadata and assets |
| astro | Generated pages, directory indexes, description metadata and 404 handling |
| one and two | Separate domain directories sharing one handler. Empty responses at root, deep path and query variant. |

The suite also changes one configuration and the shared source in temporary fixtures to verify the independent manifests. A deliberately failing build exits with files present and produces no release archive. Doubles cover the ordered promotion, temporary propagation, persistent bad response, stale queue, wrong version, uncertain write, first release, unavailable previous version, superseded deployment, failed recovery and successful automatic and manual recovery.

No account or DNS change is needed for the matrix. The production caller separately verifies real permissions, TLS, redirects, decoded content, version visibility and recovery.
