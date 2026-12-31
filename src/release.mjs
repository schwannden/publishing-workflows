import { strict as assert } from "node:assert";
import { setTimeout as sleep } from "node:timers/promises";
import { Critical } from "./smoke.mjs";

export async function observe(api, proof, version, delays = [0, 10, 20, 30, 60, 90, 90]) {
  let last;
  for (const seconds of delays) {
    if (seconds) await sleep(seconds * 1000);
    try {
      await api.probe(proof, false, version);
      return;
    } catch (error) {
      last = error;
    }
  }
  if (!(last instanceof Critical)) throw last;
  // Confirm with a separate connection and a cache-busting URL before a
  // critical application failure can trigger a change to serving traffic.
  await api.probe(proof, true, version);
}

function same(a, b) {
  return a?.id === b?.id && a?.version === b?.version;
}

async function activate(api, version, reason, report, delays = [0, 1, 3, 6]) {
  const message = `${reason} · ${report.url} · ${crypto.randomUUID()}`;
  let receipt;
  try {
    receipt = await api.activate(version, message);
  } catch {
    // A lost response does not prove failure. Only reconcile reads, never
    // replay a change to traffic. A unique annotation correlates a lost POST.
    report.receipt = "lost";
  }
  for (const delay of delays) {
    if (delay) await sleep(delay * 1000);
    const active = await api.current().catch(() => null);
    if (!active) continue;
    report.observed = active.id;
    if (
      active.version !== version ||
      (receipt ? receipt.id !== active.id : active.message !== message)
    )
      continue;
    report.deployment = active.id;
    await api.checkEndpoints();
    return active;
  }
  report.outcome = "unconfirmed";
  throw new Error("Traffic change could not be confirmed. Read deployment state before retrying.");
}

export async function release(api, plan, report, delays) {
  const manual = plan.mode === "rollback";
  if (!(await api.desired())) {
    assert(!manual, "Stale recovery request");
    report.outcome = "stale";
    return;
  }
  await api.checkEndpoints();
  const previous = await api.current();
  report.previous = previous?.version ?? "none";
  let version;
  let proof = plan.proof;
  let healthy;
  if (manual) {
    assert(
      previous && previous.id === plan.expected && plan.version !== previous.version,
      "Recovery target or current deployment changed",
    );
    assert(await api.restorable(plan.version), "Requested version unavailable");
    proof = await api.proof(plan.version);
    assert(
      await api.verifiedBefore(plan.verifiedRun, plan.version, proof),
      "Missing successful verification receipt",
    );
    version = plan.version;
  } else {
    if (previous) {
      try {
        const baseline = await api.proof(previous.version);
        await api.probe(baseline, true, previous.version);
        report.baseline = baseline.fingerprint;
        healthy = baseline;
      } catch {
        report.baseline = "";
      }
    }
    version = await api.upload(proof);
    assert.deepEqual(await api.proof(version), proof, "Upload verification failed");
  }
  report.version = version;
  report.fingerprint = proof.fingerprint;
  if (!(await api.desired())) {
    assert(!manual, "Stale recovery request");
    report.outcome = "stale";
    return;
  }
  assert(same(previous, await api.current()), "Superseded before promotion");
  const deployed = await activate(
    api,
    version,
    manual ? "manual recovery" : "release",
    report,
    delays,
  );
  if (manual) report.rollback = "pending";
  try {
    await observe(api, proof, version, delays);
    assert(same(deployed, await api.current()), "Superseded during verification");
    report.outcome = "verified";
    if (manual) report.rollback = "verified";
    return;
  } catch (error) {
    if (manual) report.rollback = "failed";
    if (manual || !(error instanceof Critical)) throw error;
    if (!healthy || !previous || !(await api.restorable(previous.version))) {
      report.rollback = "unavailable";
      throw error;
    }
    // Re-read both IDs immediately before restoration. A different deployment
    // of even the same version belongs to another operation.
    if (!same(deployed, await api.current())) {
      report.rollback = "superseded";
      throw error;
    }
    report.failedDeployment = deployed.id;
    report.rollback = "failed";
    const restored = await activate(api, previous.version, "automatic recovery", report, delays);
    await observe(api, healthy, previous.version, delays);
    assert(same(restored, await api.current()), "Superseded during recovery");
    report.rollback = "verified";
    throw error; // The attempted release still failed.
  }
}
