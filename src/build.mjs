import { strict as assert } from "node:assert";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { stage, verifyBundle } from "./artifact.mjs";
import { target, project, provenance } from "./contract.mjs";
import { probe } from "./smoke.mjs";

export const wrangler = resolve(import.meta.dirname, "../node_modules/wrangler/bin/wrangler.js");

export function evidencePath(site) {
  // upload-artifact rejects explicit "." components, including source/./test-results.
  return join("source", site.directory, "test-results");
}

async function localHTTP(bundle, site, release) {
  const socket = createServer();
  socket.listen(0, "127.0.0.1");
  await once(socket, "listening");
  const { port } = socket.address();
  socket.close();
  const origin = "http://127.0.0.1:" + port;
  const scratch = mkdtempSync(join(tmpdir(), "worker-probe-"));
  const server = spawn(
    process.execPath,
    [
      wrangler,
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--inspector-port",
      "0",
      "--persist-to",
      scratch,
      "--config",
      join(bundle, "wrangler.json"),
      "--log-level",
      "error",
      "--no-show-interactive-dev-session",
    ],
    {
      cwd: scratch,
      stdio: ["ignore", "inherit", "inherit"],
      env: { ...process.env, WRANGLER_SEND_METRICS: "false", WRANGLER_HIDE_BANNER: "true" },
    },
  );
  const done = once(server, "exit");
  try {
    for (let count = 0; count < 120; count++) {
      if (server.exitCode !== null) throw new Error("Local Worker exited before verification");
      const ready = await fetch(origin, {
        redirect: "manual",
        signal: AbortSignal.timeout(1500),
      }).catch(() => null);
      if (ready) {
        await ready.body?.cancel();
        return await probe(site, release, { origin });
      }
      await sleep(250);
    }
    throw new Error("Local Worker failed to start");
  } finally {
    server.kill("SIGTERM");
    await done;
    // Wrangler also creates a local project cache beside its config.
    rmSync(join(bundle, ".wrangler"), { recursive: true, force: true });
    rmSync(scratch, { recursive: true, force: true });
  }
}

export async function build(source, bundle, env = process.env) {
  const site = target(env);
  const run = provenance(env);
  const { cwd } = project(source, site);
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, "evidence=" + evidencePath(site) + "\n");
  const ga = env.GA_ID || "";
  if (ga) assert.match(ga, /^G-[A-Z0-9]{6,16}$/);
  const settings = {
    cwd,
    stdio: "inherit",
    env: {
      ...process.env,
      HUSKY: "0",
      LEFTHOOK: "0",
      NEXT_TELEMETRY_DISABLED: "1",
      WRANGLER_SEND_METRICS: "false",
      NEXT_PUBLIC_GA_ID:
        env.GITHUB_EVENT_NAME === "push" && env.GITHUB_REF === "refs/heads/main" ? ga : "",
    },
  };
  execFileSync("npm", ["ci", "--no-fund"], settings);
  const browser = join(cwd, "node_modules/.bin/playwright");
  if (existsSync(browser)) execFileSync(browser, ["install", "chromium"], settings);
  execFileSync("npm", ["run", "validate"], settings);

  const manifest = stage(source, bundle, site, run);
  const release = verifyBundle(bundle, site, run, manifest);
  await localHTTP(bundle, site, release);
  verifyBundle(bundle, site, run, manifest);
  return manifest;
}

if (import.meta.main) {
  const digest = await build(resolve("source"), resolve("bundle"));
  appendFileSync(process.env.GITHUB_OUTPUT, "digest=" + digest + "\n");
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Validated ${process.env.WORKER}\n\nSource ${process.env.GITHUB_SHA} · workflow ${process.env.WORKFLOW_SHA}\n\nManifest SHA-256 ${digest}\n\nLocal HTTP checks passed.\n`,
  );
}
