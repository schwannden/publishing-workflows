import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parse } from "yaml";

const workflow = (name) => parse(readFileSync(".github/workflows/" + name + ".yml", "utf8"));

test("PR builds have no deployment credentials and release needs a successful trusted build", () => {
  const validation = workflow("validate");
  assert.deepEqual(validation.permissions, { contents: "read" });
  assert.equal(validation.on.workflow_call.secrets, undefined);
  assert.doesNotMatch(JSON.stringify(validation), /secrets\.|CLOUDFLARE|pull_request_target/);
  const { build, release } = workflow("deploy").jobs;
  assert.equal(build.uses, "./.github/workflows/validate.yml");
  assert.equal(build.secrets, undefined);
  assert.equal(release.needs, "build");
  for (const condition of [build.if, release.if]) {
    assert(
      condition.includes("github.event_name == 'push'") &&
        condition.includes("github.ref == 'refs/heads/main'"),
    );
  }
  assert.match(release.if, /success\(\)/);
  const download = release.steps.find((s) => s.uses?.startsWith("actions/download-artifact"));
  assert.equal(download.with["artifact-ids"], "${{ needs.build.outputs.artifact-id }}");
  assert.equal(download.with["run-id"], undefined);
});

test("pin all actions, isolate secrets and share only the per-Worker lock", () => {
  const deploy = workflow("deploy").jobs.release;
  const manual = workflow("rollback").jobs.restore;
  assert.deepEqual(deploy.concurrency, manual.concurrency);
  assert.deepEqual(manual.concurrency, {
    group: "publish-${{ github.repository }}-${{ inputs.worker }}",
    queue: "max",
  });
  for (const job of [deploy, manual]) {
    const exposed = job.steps.filter((step) => JSON.stringify(step).includes("secrets."));
    assert.equal(exposed.length, 1);
    assert.equal(exposed[0].run, "node tools/src/publish.mjs");
    const [checkout] = job.steps.filter((s) => s.uses?.startsWith("actions/checkout"));
    assert.deepEqual(checkout.with, {
      repository: "${{ job.workflow_repository }}",
      ref: "${{ job.workflow_sha }}",
      "persist-credentials": false,
      path: "tools",
    });
  }
  for (const name of ["ci", "validate", "deploy", "rollback", "record"]) {
    for (const job of Object.values(workflow(name).jobs)) {
      for (const step of job.steps ?? []) if (step.uses) assert.match(step.uses, /@[a-f0-9]{40}$/);
    }
  }
});

test("record runs without Cloudflare credentials and callers record only verified outcomes", () => {
  const recording = workflow("record");
  assert.deepEqual(recording.permissions, { contents: "read", deployments: "write" });
  assert.equal(recording.on.workflow_call.secrets, undefined);
  assert.doesNotMatch(JSON.stringify(recording), /secrets\.|CLOUDFLARE|npm ci/);
  const job = recording.jobs.record;
  assert.equal(job.if, undefined);
  assert.deepEqual(
    job.steps.filter((step) => step.run).map((step) => step.run),
    ['test "$(node --version)" = v24.18.0', "node tools/src/record.mjs"],
  );

  for (const name of ["site", "root"]) {
    const jobs = parse(readFileSync("examples/" + name + ".yml", "utf8")).jobs;
    for (const [key, needs, kind] of [
      ["record", "publish", "release"],
      ["record-restore", "rollback", "restore"],
    ]) {
      const call = jobs[key];
      assert.equal(call.needs, needs);
      assert.deepEqual(call.permissions, { contents: "read", deployments: "write" });
      assert.equal(call.secrets, undefined);
      assert.equal(
        call.uses,
        "schwannden/publishing-workflows/.github/workflows/record.yml@REVIEWED_SHA",
      );
      assert.equal(call.with.kind, kind);
      assert.equal(call.with.worker, jobs[needs].with.worker);
      assert.equal(call.with.hostname, jobs[needs].with.hostname);
      assert.equal(call.with.version, `\${{ needs.${needs}.outputs.version }}`);
      assert.equal(call.with.deployment, `\${{ needs.${needs}.outputs.deployment }}`);
      assert.equal(call.with.outcome, `\${{ needs.${needs}.outputs.outcome }}`);
    }
  }
});
