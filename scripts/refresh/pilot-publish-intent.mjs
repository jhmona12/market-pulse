import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const liveStatusUrl = "https://jhmona12.github.io/market-pulse/data/refresh-status.json";

function checkedTarget(key) {
  if (!/^\d{4}-\d{2}-\d{2}-(morning|evening)$/.test(key || "")) throw new Error("Invalid pilot target");
  return `refs/tags/market-pulse-publish-intent/${key}`;
}

function defaultGit(args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 20_000 });
}

function readIntent(ref, git) {
  try {
    git(["ls-remote", "--exit-code", "--refs", "origin", ref]);
  } catch (error) {
    if (error.status === 2) return null; // Git verified that no such ref exists.
    throw new Error("Unable to verify the remote publish intent; refusing to publish.", {cause: error});
  }
  git(["fetch", "--no-tags", "origin", `${ref}:${ref}`]);
  const tag = git(["cat-file", "tag", ref]);
  const runId = tag.split("\n\n").at(-1).trim();
  if (!/^\d+$/.test(runId)) throw new Error("Invalid publish intent; refusing to publish.");
  return runId;
}

// Run check and claim while the job holds the shared Pages concurrency group.
// The intent is written only after upload, and before any deploy attempt.
// A missing Git ledger is not proof that a prior deploy did not go live.
export async function checkPublishIntent(key, {git = defaultGit, fetchImpl = fetch} = {}) {
  const runId = readIntent(checkedTarget(key), git);
  if (runId === null) return {alreadyLive: false};
  const url = new URL(liveStatusUrl);
  url.searchParams.set("verify", `${runId}-${Date.now()}`);
  let status;
  try {
    const response = await fetchImpl(url, {cache: "no-store", redirect: "error", signal: AbortSignal.timeout(10_000)});
    if (response.ok) status = await response.json();
  } catch {
    // An unavailable or stale dashboard is not negative proof.
  }
  if (status?.refreshTargetKey === key && String(status.runId) === runId &&
      status.status === "success" && status.publishStatus === "published") {
    return {alreadyLive: true, runId};
  }
  throw new Error(`Pilot publish outcome is indeterminate for ${key} (run ${runId}); refusing a second deployment.`);
}

export function claimPublishIntent(key, runId, {git = defaultGit} = {}) {
  const ref = checkedTarget(key);
  if (!/^\d+$/.test(runId || "")) throw new Error("Invalid run ID");
  if (readIntent(ref, git) !== null) throw new Error("Target already has a publish intent; refusing a second deployment.");
  const tag = ref.slice("refs/tags/".length);
  git(["-c", "user.name=github-actions[bot]", "-c", "user.email=41898282+github-actions[bot]@users.noreply.github.com",
    "tag", "-a", tag, "-m", runId]);
  git(["push", "origin", `${ref}:${ref}`]); // Never force or delete a claim automatically.
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const key = process.env.PILOT_TARGET_KEY;
  if (process.argv[2] === "claim") {
    claimPublishIntent(key, process.env.GITHUB_RUN_ID);
  } else if (process.argv[2] === "check") {
    const result = await checkPublishIntent(key);
    if (result.alreadyLive) console.log(`Pilot target ${key} is already live from run ${result.runId}; skipping.`);
    appendFileSync(process.env.GITHUB_OUTPUT, `already_live=${result.alreadyLive}\n`);
  } else {
    throw new Error("Expected check or claim");
  }
}
