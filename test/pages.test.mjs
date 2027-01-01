import { strict as assert } from "node:assert";
import test from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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
    '<!doctype html><html lang="en"><head><meta name="description" content="Example"><link rel="canonical" href="https://next.example.org/"></head><body><h1>Example</h1><img src="/x.png" alt=""></body></html>';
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

test("meta refresh marks a redirect shell only with a URL target", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "page-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = ["index.html", "alias.html", "404.html", "x.png"].map((path) => ({ path }));
  const home = (head) =>
    `<!doctype html><html lang="en"><head>${head}<link rel="canonical" href="https://site.example.org/"></head><body><h1>Example</h1><img src="/x.png" alt=""></body></html>`;
  writeFileSync(join(dir, "index.html"), home('<meta name="description" content="Example">'));
  const check = (html) => {
    writeFileSync(join(dir, "alias.html"), html);
    return inspectSite(dir, files, "site.example.org", "astro");
  };
  assert.equal(check('<meta http-equiv="refresh" content="0; url=/">'), "/x.png");
  writeFileSync(join(dir, "index.html"), home('<meta http-equiv="refresh" content="60">'));
  assert.throws(
    () => inspectSite(dir, files, "site.example.org", "astro"),
    /Missing or empty meta description on \//,
  );
});

test("content pages need unique ids, fragment targets, language, image alt and description", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "page-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(join(dir, "about"));
  const files = ["index.html", "about/index.html", "404.html", "x.png"].map((path) => ({ path }));
  const page = (
    route,
    body = '<img src="/x.png" alt="">',
    {
      lang = ' lang="en"',
      description = '<meta name="description" content="Example">',
      head = "",
    } = {},
  ) =>
    `<!doctype html><html${lang}><head>${description}${head}<link rel="canonical" href="https://site.example.org${route}"></head><body><h1>Example</h1>${body}</body></html>`;
  const home = (body, options) => page("/", body, options);
  const about = (body, options) => page("/about/", body, options);
  const check = (index, nested = about()) => {
    writeFileSync(join(dir, "index.html"), index);
    writeFileSync(join(dir, "about/index.html"), nested);
    return inspectSite(dir, files, "site.example.org", "astro");
  };
  assert.equal(check(home()), "/x.png");
  assert.equal(
    check(
      home(
        '<section id="top"></section><a href="/about/#details">About</a><img src="/x.png" alt="">',
      ),
      about(
        '<section id="details"></section><a href="/#top">Home</a><a href="#details">Self</a><a href="#">Empty</a><a href="/about/#">Empty path</a><a href="https://other.example.org/#missing">External</a><a href="mailto:x@example.org">Mail</a><a href="tel:+1000">Phone</a><a href="javascript:void(0)">Script</a><span id="A"></span><a href="#A ">Trimmed</a><span id="café%"></span><a href="#caf%C3%A9%">Escaped</a><map name="m"><area href="/about/#details" alt="Details"></map><img src="/x.png" alt="">',
        { description: '<meta name="Description" content="About">' },
      ),
    ),
    "/x.png",
  );
  assert.equal(
    check(
      home('<section id="home"></section><a href="#details">Details</a><img src="/x.png" alt="">', {
        head: '<base href="about/">',
      }),
      about('<section id="details"></section>'),
    ),
    "/x.png",
  );
  assert.throws(
    () =>
      check(
        home('<section id="home"></section><a href="#home">Home</a><img src="/x.png" alt="">', {
          head: '<base href="about/">',
        }),
        about(),
      ),
    /Missing fragment target in index\.html: #home/,
  );
  assert.equal(
    check(home('<p id="shared">One</p><img src="/x.png" alt="">'), about('<p id="shared">Two</p>')),
    "/x.png",
  );
  assert.throws(
    () => check(home(), about('<p id="a">One</p><p id="a">Two</p>')),
    /Duplicate id on \/about\/: a/,
  );
  assert.throws(
    () => check(home(), about('<a href="#missing">Missing</a>')),
    /Missing fragment target in about\/index\.html: #missing/,
  );
  assert.throws(
    () => check(home(), about('<a href="/#missing">Missing</a>')),
    /Missing fragment target in about\/index\.html: \/#missing/,
  );
  assert.throws(
    () => check(home(), about('<map name="m"><area href="/about/#missing" alt="Missing"></map>')),
    /Missing fragment target in about\/index\.html: \/about\/#missing/,
  );
  for (const lang of ["", ' lang=""', ' lang="   "'])
    assert.throws(
      () => check(home(), about(undefined, { lang })),
      /Missing or empty html lang on \/about\//,
    );
  assert.throws(
    () => check(home(), about('<img src="/x.png">')),
    /Missing img alt on \/about\/: \/x\.png/,
  );
  for (const description of [
    "",
    '<meta name="description" content="">',
    '<meta name="description" content="   ">',
  ])
    assert.throws(
      () => check(home(), about(undefined, { description })),
      /Missing or empty meta description on \/about\//,
    );
});
