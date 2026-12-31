import { strict as assert } from "node:assert";
import test from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { evidencePath } from "../src/build.mjs";
import { inspectSite } from "../src/html.mjs";

test("upload paths normalize callers at repository root and in subdirectories", () => {
  assert.equal(evidencePath({ directory: "." }), "source/test-results");
  assert.equal(evidencePath({ directory: "demo/site" }), "source/demo/site/test-results");
});

test("only an actual local Next redirect shell can omit its page heading", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "page-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const home =
    '<link rel="canonical" href="https://next.example.org/"><h1>Example</h1><img src="/x.png">';
  writeFileSync(join(dir, "index.html"), home);
  const files = ["index.html", "alias.html", "404.html", "x.png"].map((path) => ({ path }));
  const shell =
    '<html id="__next_error__"><script>self.__next_f.push([1,"ab:E{\\"digest\\":\\"NEXT_REDIRECT;replace;/;307;\\"}"])</script></html>';
  const check = (html, profile = "next-export") => {
    writeFileSync(join(dir, "alias.html"), html);
    return inspectSite(dir, files, "next.example.org", profile);
  };
  assert.equal(check(shell), "/x.png");
  assert.throws(() => check(shell, "astro"), /Missing h1/);
  assert.throws(() => check(shell.replace("__next_error__", "regular")), /Missing h1/);
  assert.throws(() => check(shell.replace("NEXT_REDIRECT", "OTHER")), /Missing h1/);
  assert.throws(() => check(shell.replace(";/;", ";//example.org/;")), /Missing h1/);
  assert.throws(() => check(shell.replace(";/;", ";/missing/;")), /Invalid Next redirect/);
  assert.throws(() => check(shell.replace(";/;", ";/alias;")), /Invalid Next redirect/);
  writeFileSync(join(dir, "index.html"), shell);
  assert.throws(() => check(home), /Invalid Next redirect|Missing h1/);
});
