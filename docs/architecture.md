# Workflow contract

Each caller passes an exact Worker name, canonical public hostname without scheme, profile and relative project directory. Static projects may supply a public `ga-id`. It is exposed as `NEXT_PUBLIC_GA_ID` only on a trusted main push. Callers may also set `dependency-review: true` to run dependency review on pull requests. The caller repository must have GitHub Dependency graph enabled for that job; without it the job fails at the dependency comparison API with HTTP 403. The input defaults to `false`, so existing callers and the deploy workflow do not need to pass it. Build inputs live in the caller. GitHub.com provides the called workflow identity through [the job context](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts#job-context). That revision supplies the tooling for both jobs.

| Profile | Directory | Artifact |
|---|---|---|
| next-export | `.` or a subdirectory | `out/` |
| astro or vite | `.` or a subdirectory | `dist/` |
| root | `domains/<hostname>` inside a project | `shared/empty.mjs` in the same project |

Put `wrangler.json` in the selected directory. See [Next](../fixtures/next/wrangler.json), [Vite](../fixtures/vite/wrangler.json), [Astro](../fixtures/astro/wrangler.json) and [root](../fixtures/roots/domains/one.example.org/wrangler.json). The handler for a root returns an empty 404 with its version ID in `X-Worker-Version`. No custom commands, routes, preview endpoints or extra bindings are accepted. Pin the compatibility date. Static projects serve `404.html` with a real 404. Every content page needs an absolute canonical, a visible h1, unique element ids, a non-empty `html[lang]` and a non-empty `meta[name=description]`. Every image needs an `alt` attribute, which may be empty. Internal fragment links must resolve to an id on the target page. Redirect shells are exempt from the content metadata rules. Use at least one local script, image or stylesheet on the home page.

Provide a lockfile and `npm run validate` at the project root. This script runs the site's read-only lint, formatting, type and unit checks, one build and applicable browser tests. The workflow installs Chromium if Playwright is present. The caller build sets `HUSKY=0` and `LEFTHOOK=0` to suppress the Husky and Lefthook hook managers; npm lifecycle scripts remain permitted by npm policy. The separate publishing tools install uses `--ignore-scripts`. It also checks output paths, size, count, local HTML links and fragment targets, canonical URLs, duplicate ids, language, image alt text, description metadata and response bodies. Include app-specific checks for slugs, content eligibility, accessibility and platform routing. Keep browser tests offline except for localhost. Only publish sanitized PNGs or traces in `test-results/`.

For extra checks place a JSON array in `checks.json` next to a static configuration. All entries become public in `/_release.json`. Avoid sensitive paths, personal data and query values.

```json
[
  {"path":"/about/","status":200,"mime":"text/html"},
  {"path":"/about","status":301,"location":"/about/"}
]
```

The marker contains the source revision, expected decoded homepage hash, primary asset path and hash, and checks. A trusted version annotation binds the marker digest to the uploaded version. A separate manifest outside the assets binds all file digests, the target, source, workflow revision, run and build attempt. Only the main run that produced the immutable bundle can deploy it. The clean release job reconstructs the expected configuration and rechecks every file. It never executes caller scripts.

Callers record verified outcomes through [record](../.github/workflows/record.yml) from a separate job with `contents: read` and `deployments: write` and no Cloudflare secrets. The record job revalidates the Worker, hostname, version, deployment ID, kind, event, `main` ref and verified outcome, then creates a production deployment on the run commit and a success status with the site and run links. The release and restore jobs never receive `deployments: write`.
