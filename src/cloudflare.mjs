import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { wrangler } from "./build.mjs";
import { probe } from "./smoke.mjs";

export function id(value) {
  assert.match(
    value,
    /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/,
    "Invalid deployment or version ID",
  );
  return value;
}

export function singleVersion(deployment) {
  if (!deployment) return null;
  const { versions } = deployment;
  assert(
    versions.length === 1 && versions[0].percentage === 100,
    "Refusing to replace a traffic split",
  );
  return {
    id: id(deployment.id),
    version: id(versions[0].version_id),
    message: deployment.annotations?.["workers/message"],
  };
}

export function annotation({ source, fingerprint }) {
  return `publish-v1 ${source} ${fingerprint}`;
}

export function uploadedVersion(output, worker) {
  const records = output
    .trim()
    .split("\n")
    .map((row) => JSON.parse(row))
    .filter((r) => r.type === "version-upload");
  assert.equal(records.length, 1, "Expected one upload receipt");
  const [entry] = records;
  assert(
    entry.worker_name === worker && !entry.preview_url && !entry.preview_alias_url,
    "Unexpected upload target or preview exposure",
  );
  return id(entry.version_id);
}

function upload(site, bundle, proof, account, token) {
  const temp = mkdtempSync(join(tmpdir(), "worker-release-"));
  try {
    const output = join(temp, "result.ndjson");
    // No source checkout, project package scripts, env files or shell. All
    // uploads use the isolated configuration produced by verifyBundle.
    const args = [
      wrangler,
      "versions",
      "upload",
      "--config",
      join(bundle, "wrangler.json"),
      "--message",
      annotation(proof),
    ];
    if (site.profile === "root") args.push("--no-bundle");
    const result = spawnSync(process.execPath, args, {
      cwd: temp,
      timeout: 300000,
      stdio: "pipe",
      env: {
        PATH: process.env.PATH,
        HOME: temp,
        CI: "true",
        WRANGLER_OUTPUT_FILE_PATH: output,
        WRANGLER_SEND_METRICS: "false",
        WRANGLER_HIDE_BANNER: "true",
        CLOUDFLARE_ACCOUNT_ID: account,
        CLOUDFLARE_API_TOKEN: token,
      },
    });
    assert(result.status === 0, "Version upload failed. Inspect versions before retrying.");
    return uploadedVersion(readFileSync(output, "utf8"), site.worker);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function provider(site, run, bundle, env, request = fetch) {
  const { CLOUDFLARE_ACCOUNT_ID: account, CLOUDFLARE_API_TOKEN: token, GH_TOKEN: github } = env;
  assert(
    account && /^[a-f0-9]{32}$/.test(account) && token && github,
    "Missing release credentials",
  );
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/workers/scripts/${site.worker}`;
  async function api(path, body) {
    const response = await request(base + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.timeout(30000),
      headers: { authorization: "Bearer " + token, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await response.json();
    if (!response.ok || !data.success)
      throw new Error(`Worker API ${path} failed (${response.status})`);
    return data.result;
  }
  async function git(path) {
    const response = await request(`https://api.github.com/repos/${run.repository}${path}`, {
      redirect: "error",
      headers: { authorization: "Bearer " + github, accept: "application/vnd.github+json" },
      signal: AbortSignal.timeout(15000),
    });
    assert(response.ok, "Cannot verify GitHub release information");
    return response.json();
  }
  return {
    async desired() {
      return (await git("/commits/main")).sha === run.source;
    },
    async verifiedBefore(runId, version, proof) {
      const path = "/actions/runs/" + runId;
      const workflow = await git(path);
      if (
        workflow.head_repository?.full_name !== run.repository ||
        workflow.head_branch !== "main" ||
        workflow.event !== "push" ||
        workflow.conclusion !== "success"
      )
        return false;
      const name = `verified-${site.worker}-${version}-${proof.fingerprint}`;
      const { artifacts } = await git(path + "/artifacts?name=" + name);
      return artifacts.some((a) => a.name === name && !a.expired);
    },
    async checkEndpoints() {
      const settings = await api("/subdomain");
      assert(
        settings.enabled === false && settings.previews_enabled === false,
        "Disable workers.dev and previews before release",
      );
    },
    async current() {
      const { deployments } = await api("/deployments");
      return singleVersion(deployments[0]);
    },
    async proof(version) {
      const info = await api("/versions/" + id(version));
      assert.equal(info.id, version);
      const match = /^publish-v1 ([0-9a-f]{40}) ([0-9a-f]{64})$/.exec(
        info.annotations?.["workers/message"],
      );
      assert(match, "Version has no verifiable release annotation");
      return { source: match[1], fingerprint: match[2] };
    },
    async restorable(version) {
      const { items } = await api("/versions?deployable=true");
      return items.some((item) => item.id === version);
    },
    async upload(proof) {
      return upload(site, bundle, proof, account, token);
    },
    async activate(version, message) {
      const receipt = await api("/deployments", {
        strategy: "percentage",
        versions: [{ version_id: id(version), percentage: 100 }],
        annotations: { "workers/message": message },
      });
      return { id: id(receipt.id) };
    },
    probe: (proof, fresh, version) => probe(site, { ...proof, version }, { fresh, request }),
  };
}
