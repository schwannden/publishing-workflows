import { strict as assert } from "node:assert";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";
import { target, provenance } from "./contract.mjs";
import { verifyBundle } from "./artifact.mjs";
import { id, provider } from "./cloudflare.mjs";
import { release } from "./release.mjs";

export function authorize(env, site) {
  assert.equal(env.GITHUB_REF, "refs/heads/main", "Trusted main required");
  if (env.MODE === "rollback") {
    assert.equal(env.GITHUB_EVENT_NAME, "workflow_dispatch");
    assert.equal(env.CONFIRM_WORKER, site.worker, "Confirm the exact Worker");
    assert.match(env.VERIFIED_RUN, /^[1-9][0-9]*$/);
    return {
      mode: "rollback",
      expected: id(env.EXPECTED_DEPLOYMENT),
      version: id(env.VERSION),
      verifiedRun: env.VERIFIED_RUN,
    };
  }
  assert.equal(env.MODE, "deploy");
  assert.equal(env.GITHUB_EVENT_NAME, "push");
  return { mode: "deploy" };
}

async function publish(env) {
  const site = target(env);
  const run = provenance(env);
  const plan = authorize(env, site);
  const bundle = resolve("bundle");
  const report = {
    outcome: "failed",
    rollback: "none",
    worker: site.worker,
    workflow: run.workflow,
    source: run.source,
    url: `https://github.com/${run.repository}/actions/runs/${run.run}`,
  };
  try {
    if (plan.mode === "deploy") {
      assert.match(env.BUILD_ATTEMPT, /^[1-9][0-9]*$/);
      plan.proof = verifyBundle(
        bundle,
        site,
        { ...run, attempt: env.BUILD_ATTEMPT },
        env.MANIFEST_DIGEST,
      );
      report.manifest = env.MANIFEST_DIGEST;
    }
    await release(provider(site, run, bundle, env), plan, report);
    if (plan.mode === "deploy" && report.outcome === "verified") {
      const { writeFileSync } = await import("node:fs");
      writeFileSync("verification.json", JSON.stringify(report));
    }
  } finally {
    const rows = Object.entries(report);
    appendFileSync(env.GITHUB_OUTPUT, rows.map(([key, value]) => `${key}=${value}\n`).join(""));
    const evidence = rows.map(([key, value]) => `| ${key} | ${value} |`).join("\n");
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `### ${plan.mode} · ${site.hostname}\n\n${new Date().toISOString()} · ${env.GITHUB_ACTOR} · ${env.RUNNER_OS} · HTTPS from GitHub-hosted runner\n\n| Field | Value |\n|---|---|\n${evidence}\n`,
    );
  }
}

if (import.meta.main) await publish(process.env);
