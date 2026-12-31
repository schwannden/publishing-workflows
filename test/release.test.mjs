import { strict as assert } from "node:assert";
import test from "node:test";
import { authorize } from "../src/publish.mjs";
import { release } from "../src/release.mjs";
import { probe, Critical } from "../src/smoke.mjs";
import { provider, singleVersion, uploadedVersion } from "../src/cloudflare.mjs";

const old = { source: "a".repeat(40), fingerprint: "b".repeat(64) };
const proof = { source: "c".repeat(40), fingerprint: "d".repeat(64) };
const initial = { id: "1".repeat(32), version: "2".repeat(32) };
const next = "3".repeat(32);
const site = { worker: "fixture-one", hostname: "one.example.org", profile: "root" };

function simulation() {
  const state = { current: initial, activations: [], probes: [], uploads: 0, report: {} };
  const api = {
    async checkEndpoints() {},
    async desired() {
      return true;
    },
    async current() {
      return state.current;
    },
    async proof(v) {
      return v === initial.version ? old : proof;
    },
    async restorable() {
      return true;
    },
    async verifiedBefore() {
      return true;
    },
    async upload() {
      state.uploads++;
      return next;
    },
    async activate(version, message) {
      state.activations.push(version);
      state.current = { id: String(3 + state.activations.length).repeat(32), version, message };
      return state.current;
    },
    async probe(meta, fresh) {
      state.probes.push({ meta, fresh });
    },
  };
  return {
    api,
    state,
    go: (plan = { mode: "deploy", proof }) => release(api, plan, state.report, [0, 0]),
  };
}
function broken(api, issue = new Critical("unhealthy")) {
  const fetch = api.probe;
  api.probe = async (meta, fresh) => {
    await fetch(meta, fresh);
    if (meta === proof) throw issue;
  };
}

test("trusted main promotes once, retries a transient failure and verifies the intended version", async () => {
  const { api, state, go } = simulation();
  const check = api.probe;
  api.probe = async (meta) => {
    await check(meta);
    if (state.probes.length === 2) throw new Critical("propagation");
  };
  await go();
  assert.deepEqual(state.activations, [next]);
  assert.equal(state.report.outcome, "verified");
  assert.deepEqual(
    state.probes.map((p) => p.meta),
    [old, proof, proof],
  );
});

test("persistent critical failure is independently confirmed, rolled back and rechecked", async () => {
  const { api, state, go } = simulation();
  broken(api);
  await assert.rejects(go(), Critical);
  assert.deepEqual(state.activations, [next, initial.version]);
  assert.equal(state.probes.at(-2).fresh, true);
  assert.equal(state.probes.at(-1).meta, old);
  assert.equal(state.report.rollback, "verified");
});

for (const scenario of [
  "first deployment",
  "previous version unavailable",
  "DNS failure",
  "superseded",
  "unverified baseline",
]) {
  test(scenario + " cannot roll back", async () => {
    const { api, state, go } = simulation();
    broken(api, scenario === "DNS failure" ? new Error("TLS") : new Critical("missing asset"));
    if (scenario === "first deployment") state.current = null;
    if (scenario === "previous version unavailable") api.restorable = async () => false;
    if (scenario === "superseded")
      api.restorable = async () => {
        state.current = { id: "other", version: next };
        return true;
      };
    if (scenario === "unverified baseline")
      api.probe = async () => {
        throw new Critical("was unhealthy");
      };
    await assert.rejects(go());
    assert.deepEqual(state.activations, [next]);
    if (scenario === "superseded") assert.equal(state.report.rollback, "superseded");
  });
}

test("failed recovery is never recursively retried", async () => {
  const { api, state, go } = simulation();
  api.probe = async () => {
    if (state.activations.length) throw new Critical("broken");
  };
  await assert.rejects(go());
  assert.equal(state.report.rollback, "failed");
  assert.deepEqual(state.activations, [next, initial.version]);
});

test("a timeout reads state back without resending the promotion", async () => {
  const { api, state, go } = simulation();
  const post = api.activate;
  api.activate = async (v) => {
    await post(v);
    throw new Error("timeout");
  };
  await assert.rejects(go(), /not be confirmed/);
  assert.deepEqual(state.activations, [next]);
  assert.equal(state.report.observed, state.current.id);
});

test("a stale build before or after upload never shifts traffic", async () => {
  for (const staleAt of [1, 2]) {
    const { api, state, go } = simulation();
    let call = 0;
    api.desired = async () => ++call !== staleAt;
    await go();
    assert.equal(state.uploads, staleAt - 1);
    assert.deepEqual(state.activations, []);
    assert.equal(state.report.outcome, "stale");
  }
});

test("manual recovery is explicit, tied to the observed deployment and does not build", async () => {
  const env = {
    MODE: "rollback",
    GITHUB_EVENT_NAME: "workflow_dispatch",
    GITHUB_REF: "refs/heads/main",
    CONFIRM_WORKER: site.worker,
    VERIFIED_RUN: "123",
    EXPECTED_DEPLOYMENT: initial.id,
    VERSION: next,
  };
  const plan = authorize(env, site);
  for (const override of [
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_REF: "refs/heads/topic" },
    { CONFIRM_WORKER: "another" },
    { VERSION: "latest" },
    { EXPECTED_DEPLOYMENT: "" },
  ]) {
    assert.throws(() => authorize({ ...env, ...override }, site));
  }
  const { state, go } = simulation();
  await assert.rejects(go({ ...plan, expected: "other" }));
  assert.deepEqual(state.activations, []);
  await go(plan);
  assert.equal(state.report.rollback, "verified");
  assert.equal(state.uploads, 0);
  assert.deepEqual(state.activations, [next]);
});

test("the deployment entry point rejects PRs, tags and untrusted refs", () => {
  const env = { MODE: "deploy", GITHUB_EVENT_NAME: "push", GITHUB_REF: "refs/heads/main" };
  assert.equal(authorize(env, site).mode, "deploy");
  for (const override of [
    { GITHUB_EVENT_NAME: "pull_request" },
    { GITHUB_EVENT_NAME: "pull_request_target" },
    { GITHUB_REF: "refs/tags/main" },
    { GITHUB_REF: "refs/heads/feature" },
  ]) {
    assert.throws(() => authorize({ ...env, ...override }, site));
  }
});

test("root probes never forward credentials, follow redirects or accept a soft 404", async () => {
  const paths = [];
  const request = async (url, init) => {
    paths.push(url.pathname + url.search);
    assert.equal(init.redirect, "manual");
    assert.equal(init.headers.authorization, undefined);
    return new Response(null, { status: 404 });
  };
  await probe(site, proof, { request });
  assert.deepEqual(paths, ["/", "/deep/path", "/deep/path?q=1"]);
  for (const [status, body] of [
    [200, ""],
    [302, ""],
    [404, "page"],
    [503, ""],
  ]) {
    await assert.rejects(
      probe(site, proof, { request: async () => new Response(body, { status }) }),
      Critical,
    );
  }
});

test("scoped provider refuses traffic splits, unexpected previews and wrong upload receipts", async () => {
  assert.throws(() =>
    singleVersion({ id: initial.id, versions: [{ percentage: 50 }, { percentage: 50 }] }),
  );
  const receipt = { type: "version-upload", worker_name: site.worker, version_id: next };
  assert.equal(uploadedVersion(JSON.stringify(receipt), site.worker), next);
  for (const change of [
    { worker_name: "other" },
    { preview_url: "https://example.org" },
    { version_id: "wrong" },
  ]) {
    assert.throws(() => uploadedVersion(JSON.stringify({ ...receipt, ...change }), site.worker));
  }
  const api = provider(
    site,
    {},
    null,
    {
      GH_TOKEN: "github-test",
      CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
      CLOUDFLARE_API_TOKEN: "cf-test",
    },
    async (url, init) => {
      assert(url.endsWith("/workers/scripts/fixture-one/subdomain"));
      assert.equal(init.headers.authorization, "Bearer cf-test");
      return Response.json({ success: true, result: { enabled: false, previews_enabled: true } });
    },
  );
  await assert.rejects(api.checkEndpoints(), /previews/);
});
test("lost receipt reconciles by unique deployment annotation without replay", async () => {
  const { api, state, go } = simulation();
  const post = api.activate;
  api.activate = async (...args) => {
    await post(...args);
    throw Error("timeout");
  };
  await go();
  assert.equal(state.report.outcome, "verified");
  assert.deepEqual(state.activations, [next]);
});

test("manual recovery cannot promote a stale upload that has never been verified", async () => {
  const { api, state, go } = simulation();
  api.verifiedBefore = async () => false;
  await assert.rejects(
    go({ mode: "rollback", version: next, expected: initial.id, verifiedRun: "123" }),
    /receipt/,
  );
  assert.deepEqual(state.activations, []);
});

test("an empty 404 from an older edge version fails verification", async () => {
  const request = async () =>
    new Response(null, { status: 404, headers: { "X-Worker-Version": initial.version } });
  await assert.rejects(probe(site, { ...proof, version: next }, { request }), Critical);
  await probe(site, { ...old, version: initial.version }, { request });
});
