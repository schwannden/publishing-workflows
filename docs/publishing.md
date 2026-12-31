# Release and recovery

## First binding

Create the selected Worker with owner authorization, disable workers.dev and version previews, and check for custom aliases. Use a tested commit and keep the old origin recoverable. Confirm DNS, routes, TLS, redirects, response transformations and verification records. Provision and verify the intended assets before separately authorizing the exact hostname switch. Verify the first public response, including a missing path and the current release fingerprint. Leave other hostnames alone. A version rollback cannot repair a binding.

Bootstrap from a staged release with the same configuration and marker as validation. Pass `publish-v1 <source-sha> <fingerprint>` as the Wrangler version message. The fingerprint is the SHA-256 of the exact marker bytes or root handler. The first main deployment checks this baseline live and records it for recovery if healthy. Do not rely on automatic restoration until that check passes.

## Credentials and reviews

Map `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` explicitly in the caller. Use one account-owned [Editor token](https://developers.cloudflare.com/workers/authorization/workers/) scoped to one existing Worker. Give each root its own token. Do not grant DNS or route privileges. Protect the caller's main branch and review workflow changes. PRs receive read-only access and never call a credentialed job. Require owner review under the repository's merge settings. If a permission is denied, inspect the exact operation before changing access.

## Main release

The deployment lock covers promotion, HTTPS verification and recovery. Stale builds stop before promotion. Wrangler uploads an immutable version and the Workers API activates it without changing triggers. Cloudflare's active deployment ID and version must match. An uncertain response is reconciled by reading back the operation. Never repeat a traffic change blindly.

HTTPS checks retry over five minutes. A new connection with a fresh query confirms persistent critical failures. A rollback requires a healthy preflight, an available previous version and the same still-current deployment. DNS, TLS and transport failures require investigation. An automatic recovery is verified once and the failed release stays red. Stop and escalate when recovery fails. Preserve the Actions summary and avoid new merges during an incident.

## Operator recovery

Use the caller's manual dispatch on `main`. Supply the exact Worker, current deployment ID, previous version ID and the successful main run ID containing the matching `verified-` receipt. Check that the run shows a healthy version before dispatching. A recovery job has Actions read permission to check the receipt's source and expiry. A valid restore creates a new deployment under the same Worker lock. Verify the response and correct main via a reviewed revert or fix.

Receipts are retained up to 90 days. Release archives expire after three days. If the verified receipt or deployable version is unavailable, use a reviewed source revert. If a workflow upgrade itself failed, restore the last compatible caller pin. For a compromised token, revoke it, freeze deployments, review activity and replace it with the same minimal scope.

## Deployment records

The example callers record a verified release or restore in a separate job with `contents: read` and `deployments: write` and no Cloudflare secrets. Pass the exact Worker, hostname, version, Cloudflare deployment ID, `kind` (`release` or `restore`) and `outcome`. The job revalidates each input, requires `main` and a `push` or `workflow_dispatch` event, and accepts only a verified outcome. It creates a production deployment on the run commit and a success status with the site and run links. A failed record does not change traffic.
