import { strict as assert } from "node:assert";
import { appendFileSync } from "node:fs";
import { id, publicHostname, workerName } from "./contract.mjs";

export function plan(env) {
  const {
    WORKER: worker,
    HOSTNAME_INPUT: hostname,
    VERSION: version,
    DEPLOYMENT: deployment,
    KIND: kind,
    OUTCOME: outcome,
    GITHUB_REPOSITORY: repository,
    GITHUB_SHA: sha,
    GITHUB_REF: ref,
    GITHUB_EVENT_NAME: event,
    GITHUB_RUN_ID: run,
  } = env;
  assert(kind === "release" || kind === "restore", "Unknown deployment kind");
  assert.equal(outcome, "verified", "Only a verified deployment can be recorded");
  assert.equal(ref, "refs/heads/main", "Trusted main required");
  assert(event === "push" || event === "workflow_dispatch", "Unexpected deployment event");
  workerName(worker);
  publicHostname(hostname);
  id(version);
  id(deployment);
  assert.match(sha, /^[a-f0-9]{40}$/);
  assert.match(repository, /^[a-z0-9-]+\/[a-z0-9_.-]+$/i);
  assert.match(run, /^[1-9][0-9]*$/);
  const verb = kind === "restore" ? "Restored " : "";
  return {
    repository,
    run,
    deployment: {
      ref: sha,
      environment: "production",
      description: `${verb}Cloudflare Worker ${worker} version ${version} deployment ${deployment}.`,
      production_environment: true,
      auto_merge: false,
      required_contexts: [],
    },
    status: {
      state: "success",
      environment_url: `https://${hostname}/`,
      log_url: `https://github.com/${repository}/actions/runs/${run}`,
      description: `${verb}Cloudflare Worker ${worker} version ${version} verified.`,
    },
  };
}

export async function record(env, request = fetch) {
  assert(env.GH_TOKEN, "Missing GitHub token");
  const { repository, deployment, status } = plan(env);
  const base = `https://api.github.com/repos/${repository}/deployments`;
  const send = (url, body) =>
    request(url, {
      method: "POST",
      headers: {
        authorization: "Bearer " + env.GH_TOKEN,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
  const created = await send(base, deployment);
  assert(created.ok, `GitHub deployment API failed (${created.status})`);
  const { id: deploymentId } = await created.json();
  assert.match(String(deploymentId), /^[1-9][0-9]*$/, "Unexpected deployment ID");
  const receipt = await send(`${base}/${deploymentId}/statuses`, status);
  assert(receipt.ok, `GitHub deployment API failed (${receipt.status})`);
  const { state } = await receipt.json();
  assert.equal(state, "success", "Unexpected deployment state");
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `- Recorded Cloudflare Worker ${env.WORKER} version ${env.VERSION} deployment ${env.DEPLOYMENT} as GitHub deployment ${deploymentId}.\n`,
    );
  }
  return String(deploymentId);
}

if (import.meta.main) await record(process.env);
