import { strict as assert } from "node:assert";
import test from "node:test";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stage, verifyBundle, validateChecks } from "../src/artifact.mjs";
import { target } from "../src/contract.mjs";
import { build } from "../src/build.mjs";

const env = {
  DIRECTORY: "domains/one.example.org",
  PROFILE: "root",
  HOSTNAME_INPUT: "one.example.org",
  WORKER: "fixture-one",
  GITHUB_REPOSITORY: "demo/fixture",
  GITHUB_SHA: "a".repeat(40),
  WORKFLOW_SHA: "b".repeat(40),
  GITHUB_RUN_ID: "123",
  GITHUB_RUN_ATTEMPT: "2",
};
const site = target(env);
const run = {
  repository: "demo/fixture",
  source: env.GITHUB_SHA,
  workflow: env.WORKFLOW_SHA,
  run: "123",
  attempt: "2",
};

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), "workflow-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const source = join(dir, "source");
  const bundle = join(dir, "bundle");
  cpSync(resolve("fixtures/roots"), source, {
    recursive: true,
    filter: (path) => !path.includes("node_modules") && !path.includes(".wrangler"),
  });
  return { source, bundle, prepare: (target = site) => stage(source, bundle, target, run) };
}

test("refuse unsafe inputs and nonlocal checks", () => {
  for (const invalid of [
    { WORKER: "--env" },
    { HOSTNAME_INPUT: "*.example.org" },
    { HOSTNAME_INPUT: "127.0.0.1" },
    { DIRECTORY: "/etc" },
    { DIRECTORY: "../bad" },
    { DIRECTORY: "a\\b" },
    { DIRECTORY: "domains/two.example.org" },
    { PROFILE: "shell" },
  ]) {
    assert.throws(() => target({ ...env, ...invalid }));
  }
  for (const bad of [
    { path: "//example.org", status: 200 },
    { path: "/../", status: 200 },
    { path: "/", status: 200, script: "bad" },
  ])
    assert.throws(() => validateChecks([bad]));
});

test("deterministic manifests are tied to commit, run, target and exact file bytes", (t) => {
  const { source, bundle, prepare } = fixture(t);
  const value = prepare();
  assert.equal(value, stage(source, bundle + "-again", site, run));
  verifyBundle(bundle, site, run, value);
  for (const mismatch of [
    { run: "99" },
    { attempt: "1" },
    { source: "c".repeat(40) },
    { workflow: "d".repeat(40) },
  ]) {
    assert.throws(() => verifyBundle(bundle, site, { ...run, ...mismatch }, value));
  }
  assert.throws(() => verifyBundle(bundle, { ...site, worker: "other" }, run, value));
  writeFileSync(join(bundle, "empty.mjs"), "edited");
  assert.throws(() => verifyBundle(bundle, site, run, value));
});

test("a shared source edit changes both roots, a config edit only its own", (t) => {
  const { source, bundle } = fixture(t);
  const second = target({
    ...env,
    HOSTNAME_INPUT: "two.example.org",
    DIRECTORY: "domains/two.example.org",
    WORKER: "fixture-two",
  });
  const compare = (n) => [site, second].map((s) => stage(source, bundle + n + s.worker, s, run));
  const baseline = compare(0);
  const file = join(source, site.directory, "wrangler.json");
  const config = JSON.parse(readFileSync(file));
  writeFileSync(file, JSON.stringify({ ...config, compatibility_date: "2026-12-02" }));
  const local = compare(1);
  assert.notEqual(local[0], baseline[0]);
  assert.equal(local[1], baseline[1]);
  writeFileSync(
    join(source, "shared/empty.mjs"),
    "// revised\n" + readFileSync(join(source, "shared/empty.mjs")),
  );
  const shared = compare(2);
  assert(shared.every((hash, i) => hash !== local[i]));
});

test("reject path escapes and caller deployment commands", (t) => {
  const { source, prepare } = fixture(t);
  const config = join(source, site.directory, "wrangler.json");
  const original = JSON.parse(readFileSync(config));
  for (const extra of [
    { build: { command: "untrusted" } },
    { routes: ["example.org/*"] },
    { main: "../../../outside.mjs" },
    { preview_urls: true },
  ]) {
    writeFileSync(config, JSON.stringify({ ...original, ...extra }));
    assert.throws(() => prepare());
  }
  writeFileSync(config, JSON.stringify(original));
  rmSync(join(source, "shared"), { recursive: true });
  symlinkSync(tmpdir(), join(source, "shared"));
  assert.throws(() => prepare(), /Symlink/);
});

test("a failing build with files left behind never creates the artifact", async (t) => {
  const { source, bundle } = fixture(t);
  const pkg = join(source, "package.json");
  const data = JSON.parse(readFileSync(pkg));
  data.scripts.validate = 'node -e "process.exit(1)"';
  writeFileSync(pkg, JSON.stringify(data));
  await assert.rejects(build(source, bundle, env), /npm run validate/);
  assert(!existsSync(bundle));
});
