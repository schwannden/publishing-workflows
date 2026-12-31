import { strict as assert } from "node:assert";
import { hash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { configFor, project, safePath } from "./contract.mjs";
import { inspectSite } from "./html.mjs";

export const digest = (bytes) => hash("sha256", bytes);
const maxFile = 25 * 1024 * 1024;
const maxFiles = 20_000;
const marker = "_release.json";
const readJSON = (path) => JSON.parse(readFileSync(path, "utf8"));

// Only static assets are copied out of the build workspace. Metadata for the
// release stays one level above the assets and is never served to readers.
function inventory(root, prefix = "", files = []) {
  for (const name of readdirSync(join(root, prefix)).sort()) {
    assert(
      !name.startsWith(".") && !/[\0-\x1f\\:*?"<>|]/.test(name),
      "Unsafe artifact path " + name,
    );
    const path = prefix + name;
    const file = join(root, path);
    const stat = lstatSync(file);
    if (stat.isDirectory()) {
      assert(
        !/^(?:node_modules|knowledge|vault|private|secrets)$/i.test(name),
        "Unexpected directory " + path,
      );
      inventory(root, path + "/", files);
      continue;
    }
    assert(stat.isFile() && stat.nlink === 1, "Links and special files are prohibited");
    assert(stat.size <= maxFile && files.length < maxFiles, "Worker asset limit exceeded");
    assert(
      !/^(?:_worker\.js|wrangler\..+|package(?:-lock)?\.json|sites\.ya?ml|(?:AGENTS|CLAUDE|SKILL)\.md)$/i.test(
        name,
      ) && !/\.(?:pem|key|p12|pfx|env|map|ya?ml|sqlite|bak|log|ts|tsx)$/i.test(name),
      "Unexpected build file " + path,
    );
    files.push({ path, bytes: stat.size, sha256: digest(readFileSync(file)) });
  }
  return files;
}

export function validateChecks(checks) {
  assert(Array.isArray(checks) && checks.length <= 32, "Bad route checks");
  for (const entry of checks) {
    const { path, status, mime, location, ...other } = entry;
    assert.equal(Object.keys(other).length, 0, "Unexpected route check fields");
    assert.match(path, /^\/(?!\/)[A-Za-z0-9_./~-]*$/);
    assert(!path.includes(".."), "Unsafe route");
    assert([200, 301, 302, 307, 308, 404].includes(status), "Bad status");
    if (mime !== undefined) assert.match(mime, /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/);
    if (status >= 300 && status < 400) assert.match(location, /^\/(?!\/)[A-Za-z0-9_./~-]*$/);
    else assert.equal(location, undefined);
  }
  return checks;
}

export function stage(source, bundle, site, run) {
  const { dir, cwd, config } = project(source, site);
  mkdirSync(bundle);
  let files;
  if (site.profile === "root") {
    const handler = safePath(cwd, "shared/empty.mjs");
    assert(lstatSync(handler).isFile(), "Missing root handler");
    copyFileSync(handler, join(bundle, "empty.mjs"));
    files = inventory(bundle);
  } else {
    const tree = safePath(dir, config.assets.directory);
    const assets = join(bundle, "assets");
    const original = inventory(tree);
    assert(!original.some(({ path }) => path === marker), "Reserved release marker");
    const asset = inspectSite(tree, original, site.hostname, site.profile);
    const sha = (file) => original.find((f) => f.path === file).sha256;
    const checks = existsSync(join(dir, "checks.json"))
      ? validateChecks(readJSON(safePath(dir, "checks.json")))
      : [];
    const proof = {
      source: run.source,
      home: sha("index.html"),
      asset,
      hash: sha(decodeURIComponent(asset.slice(1))),
      checks,
    };
    for (const { path } of original) {
      mkdirSync(dirname(join(assets, path)), { recursive: true });
      copyFileSync(join(tree, path), join(assets, path));
    }
    writeFileSync(join(assets, marker), JSON.stringify(proof));
    files = inventory(assets);
  }
  const staged = configFor(site, config.compatibility_date, true);
  writeFileSync(join(bundle, "wrangler.json"), JSON.stringify(staged));
  const manifest = JSON.stringify({ schema: 1, site, run, config: staged, files });
  writeFileSync(join(bundle, "manifest.json"), manifest);
  return digest(manifest);
}

// Called again in a fresh job that has no checkout of the caller repository.
export function verifyBundle(bundle, site, run, expected) {
  assert.match(expected, /^[0-9a-f]{64}$/);
  const raw = readFileSync(safePath(bundle, "manifest.json"));
  assert.equal(digest(raw), expected, "Manifest digest mismatch");
  const manifest = JSON.parse(raw);
  const config = configFor(site, manifest.config.compatibility_date, true);
  assert.deepEqual(readJSON(safePath(bundle, "wrangler.json")), config, "Modified configuration");
  const root = site.profile === "root";
  const entry = root ? "empty.mjs" : "assets";
  assert.deepEqual(
    readdirSync(bundle).sort(),
    [entry, "manifest.json", "wrangler.json"].sort(),
    "Unexpected bundle files",
  );
  const path = safePath(bundle, entry);
  const files = root
    ? [{ path: entry, bytes: lstatSync(path).size, sha256: digest(readFileSync(path)) }]
    : inventory(path);
  assert.deepEqual(
    manifest,
    { schema: 1, site, run, config, files },
    "Artifact does not match this run, commit or target",
  );
  const fingerprint = root ? files[0].sha256 : files.find((f) => f.path === marker).sha256;
  return { source: run.source, fingerprint };
}
