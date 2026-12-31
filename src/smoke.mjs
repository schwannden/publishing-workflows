import { digest, validateChecks } from "./artifact.mjs";

export class Critical extends Error {}

function requireResponse(condition, detail) {
  if (!condition) throw new Critical(detail);
}

// All requests stay on the selected origin. Never forward Cloudflare or
// GitHub credentials to a site, even on a redirect.
export async function probe(
  site,
  release,
  { origin = "https://" + site.hostname, request = fetch, fresh = false } = {},
) {
  const get = async (path, status, mime) => {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new Error("Cross-origin probe");
    if (fresh) url.searchParams.set("_probe", crypto.randomUUID());
    const response = await request(url, {
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
      headers: { "cache-control": "no-cache", ...(fresh ? { connection: "close" } : {}) },
    });
    // DNS, TLS, timeouts and rate limiting are inconclusive, not proof of a
    // defective release. Do not restore application code for those failures.
    if ([408, 429, 525, 526, 530].includes(response.status))
      throw new Error("Transport or edge failure");
    requireResponse(
      response.status === status,
      `${path} expected ${status}, got ${response.status}`,
    );
    if (mime)
      requireResponse(
        response.headers.get("content-type")?.split(";")[0].trim() === mime,
        "Wrong MIME at " + path,
      );
    const body = new Uint8Array(await response.arrayBuffer());
    return { body, headers: response.headers };
  };
  if (site.profile === "root") {
    for (const path of ["/", "/deep/path", "/deep/path?q=1"]) {
      const { body, headers } = await get(path, 404);
      requireResponse(body.length === 0, "Nonempty 404 at " + path);
      if (release.version)
        requireResponse(
          headers.get("x-worker-version") === release.version,
          "Wrong Worker version at " + path,
        );
    }
    return;
  }

  const { body: marker } = await get("/_release.json", 200, "application/json");
  requireResponse(digest(marker) === release.fingerprint, "Wrong release marker");
  const proof = JSON.parse(new TextDecoder().decode(marker));
  requireResponse(proof.source === release.source, "Unexpected source SHA");
  // Hash the decoded page including the canonical URL validated before upload.
  const { body: html } = await get("/", 200, "text/html");
  requireResponse(digest(html) === proof.home, "Homepage or canonical changed");
  const { body: asset } = await get(proof.asset, 200);
  requireResponse(asset.length > 0 && digest(asset) === proof.hash, "Wrong primary asset");
  await get("/missing-" + release.source, 404);
  for (const { path, status, mime, location } of validateChecks(proof.checks)) {
    const { headers, body } = await get(path, status, mime);
    if (status === 200) requireResponse(body.length > 0, "Empty response at " + path);
    if (location) {
      const raw = headers.get("location");
      const next = new URL(raw, origin + path);
      requireResponse(
        raw && next.origin === origin && next.pathname === location,
        "Unexpected redirect at " + path,
      );
    }
  }
}
