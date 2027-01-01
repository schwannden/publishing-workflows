# Publishing workflows

Publish a single Cloudflare Worker from a reviewed GitHub commit. An empty root can share source with another root. Each deployment still has its own credentials, artifact, lock and recovery history.

1. Choose the [static site](examples/site.yml) or [root](examples/root.yml) caller. Replace each `REVIEWED_SHA` with the same tested 40-character commit of this repository. Choose a Worker, exact hostname and project directory. The callers also include `record` and `record-restore` jobs after a verified release or restore.
2. Follow the [project contract](docs/architecture.md). Test locally with [the fixtures](docs/testing.md), provision the Worker separately and complete the [first binding checklist](docs/publishing.md).
3. Use the read-only validation workflow on pull requests. Only trusted pushes to `main` can promote an artifact. Use a manual dispatch from `main` for recovery.

| Workflow | Purpose | Evidence |
|---|---|---|
| [validate](.github/workflows/validate.yml) | Install, validate and run the packaged Worker on loopback. Optional dependency review on pull requests. | Caller and workflow commits, target and manifest digest. Main builds also produce an immutable artifact ID and archive digest. |
| [deploy](.github/workflows/deploy.yml) | Build once, recheck main, release and verify HTTPS | Source and workflow revisions, old and requested version, deployment, outcome, rollback, run URL and verification receipt |
| [rollback](.github/workflows/rollback.yml) | Recheck a selected Worker, deployment ID and verified recovery version | Current and restored version, new deployment ID, actor and verification outcome |
| [record](.github/workflows/record.yml) | Record a verified release or restore as a production GitHub deployment | GitHub deployment and success status with site and run links |

Optional dependency review requires GitHub Dependency graph to be enabled on the caller repository. Without it the dependency-review job fails at the dependency comparison API with HTTP 403.

Use GitHub.com, Node 24.18.0, npm 11.16.0 and the committed lockfiles. See [development](docs/development.md) and [project instructions](AGENTS.md). Code is [MIT licensed](LICENSE). See [content rights](CONTENT-LICENSE.md) and [third-party notices](THIRD-PARTY-NOTICES.md).
