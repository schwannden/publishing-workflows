import { strict as assert } from "node:assert";
import { parse } from "parse5";
import { readFileSync } from "node:fs";
import { join } from "node:path";

function* elements(node) {
  if (node.tagName)
    yield [
      node.tagName,
      Object.fromEntries(node.attrs.map(({ name, value }) => [name, value])),
      node,
    ];
  for (const child of node.childNodes ?? []) yield* elements(child);
}

function pagePath(name) {
  return "/" + name.replace(/(^|\/)index\.html$/, "$1").replace(/\.html$/, "");
}

export function inspectSite(directory, files, hostname, profile) {
  const origin = "https://" + hostname;
  const paths = new Set(files.map(({ path }) => path));
  assert(
    paths.has("index.html") && paths.has("404.html"),
    "Export must include index.html and 404.html",
  );
  const pages = new Set();
  let asset;
  for (const name of paths) {
    if (!name.endsWith(".html") || /^(404[./]|_not-found\/)/.test(name)) continue;
    const route = pagePath(name);
    assert(!pages.has(route), "Duplicate route " + route);
    pages.add(route);
    const canonicals = [];
    let redirect = false;
    let heading = false;
    let nextError = false;
    for (const [tag, attrs, node] of elements(parse(readFileSync(join(directory, name), "utf8")))) {
      // A static App Router redirect can ship as an error shell and a flight
      // record. Recognize only an exported local target, never a generic error.
      if (tag === "html" && profile === "next-export") nextError = attrs.id === "__next_error__";
      if (nextError && tag === "script" && !attrs.src) {
        const script = node.childNodes?.[0]?.value ?? "";
        if (script.startsWith("self.__next_f.push(")) {
          const match =
            /:E\{\\"digest\\":\\"NEXT_REDIRECT;(?:push|replace);(\/(?!\/)[a-zA-Z0-9_./~-]*);30[78];\\"\}/.exec(
              script,
            );
          if (match) {
            const to = match[1];
            assert(
              to !== route &&
                !to.includes("..") &&
                ((paths.has(to.slice(1) + "index.html") && to.endsWith("/")) ||
                  paths.has(to.slice(1) + ".html")),
              "Invalid Next redirect from " + route,
            );
            redirect = true;
          }
        }
      }
      if (tag === "meta" && attrs["http-equiv"]?.toLowerCase() === "refresh") redirect = true;
      if (tag === "h1") heading = true;
      if (tag === "link" && attrs.rel === "canonical") {
        canonicals.push(attrs.href);
        continue;
      }
      if (tag === "link" && !["stylesheet", "preload", "modulepreload", "icon"].includes(attrs.rel))
        continue;
      const raw = ["a", "link"].includes(tag)
        ? attrs.href
        : ["script", "img", "audio", "video", "source"].includes(tag)
          ? attrs.src
          : undefined;
      if (!raw || raw.startsWith("#")) continue;
      const url = new URL(raw, origin + route);
      if (url.origin !== origin) continue;
      const value = decodeURIComponent(url.pathname.slice(1));
      const stem = value.replace(/\/$/, "");
      assert(
        !value || paths.has(value) || paths.has(stem + ".html") || paths.has(stem + "/index.html"),
        "Broken local link in " + name + ": " + raw,
      );
      if (
        name === "index.html" &&
        !asset &&
        paths.has(value) &&
        /\.(?:css|m?js|png|webp|svg|jpe?g)$/i.test(value)
      )
        asset = url.pathname;
    }
    if (!redirect || route === "/") {
      assert(heading, "Missing h1 on " + route);
      assert.deepEqual(canonicals, [origin + route], "Invalid canonical on " + route);
    }
  }
  assert(asset, "Homepage must reference a local stylesheet, script or image");
  return asset;
}
