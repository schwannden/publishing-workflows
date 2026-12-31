import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { build } from "../src/build.mjs";

const source = resolve(import.meta.dirname, "..");
const fixtures = [
  ["one", "root", "fixtures/roots/domains/one.example.org"],
  ["two", "root", "fixtures/roots/domains/two.example.org"],
  ["next", "next-export", "fixtures/next"],
  ["vite", "vite", "fixtures/vite"],
  ["astro", "astro", "fixtures/astro"],
];
for (const [name, profile, directory] of fixtures) {
  if (process.argv[2] && process.argv[2] !== name) continue;
  const temp = mkdtempSync(join(tmpdir(), "fixture-"));
  try {
    const manifest = await build(source, join(temp, "bundle"), {
      WORKER: "fixture-" + name,
      HOSTNAME_INPUT: name + ".example.org",
      PROFILE: profile,
      DIRECTORY: directory,
      GITHUB_REPOSITORY: "demo/fixture",
      GITHUB_SHA: "a".repeat(40),
      WORKFLOW_SHA: "b".repeat(40),
      GITHUB_RUN_ID: "1",
      GITHUB_RUN_ATTEMPT: "1",
    });
    console.log("PASS", directory, manifest);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}
