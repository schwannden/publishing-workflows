import { strict as assert } from "node:assert";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { plan, record } from "../src/record.mjs";

const sha = "a".repeat(40);
const version = "1".repeat(32);
const deployment = "2".repeat(32);
const env = {
  WORKER: "fixture-one",
  HOSTNAME_INPUT: "one.example.org",
  VERSION: version,
  DEPLOYMENT: deployment,
  KIND: "release",
  OUTCOME: "verified",
  GITHUB_REPOSITORY: "schwannden/resume",
  GITHUB_SHA: sha,
  GITHUB_REF: "refs/heads/main",
  GITHUB_EVENT_NAME: "push",
  GITHUB_RUN_ID: "123",
  GH_TOKEN: "gh-test",
};

test("plan builds the exact production deployment and success status for a release", () => {
  assert.deepEqual(plan(env), {
    repository: "schwannden/resume",
    run: "123",
    deployment: {
      ref: sha,
      environment: "production",
      description: `Cloudflare Worker fixture-one version ${version} deployment ${deployment}.`,
      production_environment: true,
      auto_merge: false,
      required_contexts: [],
    },
    status: {
      state: "success",
      environment_url: "https://one.example.org/",
      log_url: "https://github.com/schwannden/resume/actions/runs/123",
      description: `Cloudflare Worker fixture-one version ${version} verified.`,
    },
  });
});

test("plan prefixes the restore description and accepts a manual dispatch", () => {
  assert.deepEqual(plan({ ...env, KIND: "restore", GITHUB_EVENT_NAME: "workflow_dispatch" }), {
    repository: "schwannden/resume",
    run: "123",
    deployment: {
      ref: sha,
      environment: "production",
      description: `Restored Cloudflare Worker fixture-one version ${version} deployment ${deployment}.`,
      production_environment: true,
      auto_merge: false,
      required_contexts: [],
    },
    status: {
      state: "success",
      environment_url: "https://one.example.org/",
      log_url: "https://github.com/schwannden/resume/actions/runs/123",
      description: `Restored Cloudflare Worker fixture-one version ${version} verified.`,
    },
  });
});

test("plan refuses records that are not verified trusted main results", () => {
  assert.throws(() => plan({ ...env, KIND: "rollback" }), /Unknown deployment kind/);
  assert.throws(
    () => plan({ ...env, OUTCOME: "failed" }),
    /Only a verified deployment can be recorded/,
  );
  assert.throws(() => plan({ ...env, GITHUB_REF: "refs/heads/topic" }), /Trusted main required/);
  assert.throws(
    () => plan({ ...env, GITHUB_EVENT_NAME: "pull_request" }),
    /Unexpected deployment event/,
  );
});

test("plan refuses malformed targets, IDs and provenance", () => {
  for (const change of [
    { WORKER: "Fixture_One" },
    { HOSTNAME_INPUT: "*.example.org" },
    { GITHUB_SHA: "a".repeat(39) },
    { GITHUB_REPOSITORY: "not-a-repo" },
    { GITHUB_RUN_ID: "0" },
  ]) {
    assert.throws(() => plan({ ...env, ...change }));
  }
  for (const change of [{ VERSION: "latest" }, { DEPLOYMENT: "latest" }]) {
    assert.throws(() => plan({ ...env, ...change }), /Invalid deployment or version ID/);
  }
});

test("record creates the deployment and success status with the planned payloads", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "record-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const summary = join(dir, "summary.md");
  const calls = [];
  const request = async (url, init) => {
    calls.push({ url, init });
    return url.endsWith("/deployments")
      ? Response.json({ id: 987654321 })
      : Response.json({ state: "success" });
  };
  assert.equal(await record({ ...env, GITHUB_STEP_SUMMARY: summary }, request), "987654321");
  const expected = plan(env);
  assert.deepEqual(
    calls.map((call) => call.url),
    [
      "https://api.github.com/repos/schwannden/resume/deployments",
      "https://api.github.com/repos/schwannden/resume/deployments/987654321/statuses",
    ],
  );
  for (const { init } of calls) {
    assert.equal(init.method, "POST");
    assert.equal(init.headers.authorization, "Bearer gh-test");
    assert.equal(init.headers.accept, "application/vnd.github+json");
    assert.equal(init.headers["content-type"], "application/json");
    assert.equal(init.redirect, "error");
    assert(init.signal instanceof AbortSignal);
  }
  assert.deepEqual(JSON.parse(calls[0].init.body), expected.deployment);
  assert.deepEqual(JSON.parse(calls[1].init.body), expected.status);
  const line = readFileSync(summary, "utf8");
  for (const value of ["fixture-one", version, deployment, "987654321"]) {
    assert(line.includes(value));
  }
});

test("record stops before posting a status when creating the deployment fails", async () => {
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    return Response.json({ message: "forbidden" }, { status: 403 });
  };
  await assert.rejects(record(env, request), /GitHub deployment API failed \(403\)/);
  assert.deepEqual(urls, ["https://api.github.com/repos/schwannden/resume/deployments"]);
});

test("record rejects an unexpected deployment ID, failed status and non-success state", async () => {
  const created = () => Response.json({ id: 42 });
  await assert.rejects(
    record(env, async () => Response.json({ id: "unknown" })),
    /Unexpected deployment ID/,
  );
  await assert.rejects(
    record(env, async (url) =>
      url.endsWith("/deployments") ? created() : new Response("failed", { status: 500 }),
    ),
    /GitHub deployment API failed \(500\)/,
  );
  await assert.rejects(
    record(env, async (url) =>
      url.endsWith("/deployments") ? created() : Response.json({ state: "failure" }),
    ),
    /Unexpected deployment state/,
  );
});

test("record requires a GitHub token before calling the API", async () => {
  let called = false;
  await assert.rejects(
    record({ ...env, GH_TOKEN: "" }, async () => {
      called = true;
      return Response.json({});
    }),
    /Missing GitHub token/,
  );
  assert.equal(called, false);
});
