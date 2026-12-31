import { strict as assert } from "node:assert";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";

const profiles = new Map([
  ["root", null],
  ["next-export", "out"],
  ["astro", "dist"],
  ["vite", "dist"],
]);

export function workerName(value) {
  assert.match(value, /^[a-z][a-z0-9-]{0,62}$/);
  return value;
}

export function publicHostname(value) {
  assert.match(value, /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/);
  assert(value.length <= 253 && !value.endsWith(".localhost"), "Expected an exact public hostname");
  return value;
}

export function id(value) {
  assert.match(
    value,
    /^(?:[a-f0-9]{32}|[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12})$/,
    "Invalid deployment or version ID",
  );
  return value;
}

export function target(env) {
  const {
    WORKER: worker,
    HOSTNAME_INPUT: hostname,
    PROFILE: profile,
    DIRECTORY: directory = ".",
  } = env;
  workerName(worker);
  publicHostname(hostname);
  assert(profiles.has(profile), "Unknown publishing profile");
  assert(
    directory === "." || directory.split("/").every((s) => /^[a-z0-9][a-z0-9._-]*$/i.test(s)),
    "Invalid project path",
  );
  if (profile === "root") {
    assert(
      directory.split("/").slice(-2).join("/") === "domains/" + hostname,
      "Root directory must match its hostname",
    );
  }
  return { worker, hostname, profile, directory };
}

export function provenance(env) {
  const {
    GITHUB_REPOSITORY: repository,
    GITHUB_SHA: source,
    WORKFLOW_SHA: workflow,
    GITHUB_RUN_ID: run,
    GITHUB_RUN_ATTEMPT: attempt,
  } = env;
  assert.match(repository, /^[a-z0-9-]+\/[a-z0-9_.-]+$/i);
  for (const sha of [source, workflow]) assert.match(sha, /^[a-f0-9]{40}$/);
  for (const n of [run, attempt]) assert.match(n, /^[1-9][0-9]*$/);
  return { repository, source, workflow, run, attempt };
}

export function safePath(root, relative) {
  let path = resolve(root);
  assert(!lstatSync(path).isSymbolicLink(), "Symlinked root");
  for (const segment of relative.split("/")) {
    assert(segment !== ".." && segment && !segment.includes("\\"), "Invalid path component");
    path = join(path, segment);
    assert(!lstatSync(path).isSymbolicLink(), "Symlink in path " + relative);
  }
  return realpathSync(path);
}

// Accept just the fields the publisher understands. A caller cannot supply build
// commands, routes, environment files, bindings or a different destination.
export function configFor(site, date, staged = false) {
  assert.match(date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(new Date(date).toISOString().slice(0, 10), date);
  const base = {
    name: site.worker,
    compatibility_date: date,
    workers_dev: false,
    preview_urls: false,
  };
  if (site.profile === "root")
    return {
      ...base,
      main: staged ? "./empty.mjs" : "../../shared/empty.mjs",
      version_metadata: { binding: "CF_VERSION_METADATA" },
    };
  return {
    ...base,
    assets: {
      directory: staged ? "./assets" : "./" + profiles.get(site.profile),
      html_handling: "auto-trailing-slash",
      not_found_handling: "404-page",
    },
  };
}

export function project(source, site) {
  const dir = safePath(source, site.directory);
  const { $schema, ...config } = JSON.parse(readFileSync(safePath(dir, "wrangler.json"), "utf8"));
  const expected = configFor(site, config.compatibility_date);
  assert.deepEqual(config, expected, "Unexpected Wrangler settings or target");
  const cwd = site.profile === "root" ? resolve(dir, "../..") : dir;
  safePath(cwd, "package.json");
  safePath(cwd, "package-lock.json");
  return { dir, cwd, config };
}
