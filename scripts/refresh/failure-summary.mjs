import { appendFileSync, readdirSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const date = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value || "") ? value : "unknown";
const failed = (value) => value === "failure" || value === "cancelled";

export function latestPriceReadiness(directory, env) {
  if (!env.GITHUB_RUN_ID || !env.GITHUB_RUN_ATTEMPT) return null;
  try {
    return readdirSync(directory).filter((name) => /^price-readiness-\d+-\d+\.json$/.test(name))
      .flatMap((name) => {
        try {
          const row = JSON.parse(readFileSync(join(directory, name), "utf8"));
          return row.runId === env.GITHUB_RUN_ID && row.runAttempt === env.GITHUB_RUN_ATTEMPT ? [row] : [];
        } catch { return []; }
      }).sort((a, b) => String(b.generatedAt).localeCompare(String(a.generatedAt)))[0]?.readiness ?? null;
  } catch { return null; }
}

export function describeFailure(env, prices) {
  if (failed(env.SCORING_OUTCOME)) {
    const validCounts = Number.isInteger(prices?.referenceCount) && prices.referenceCount > 0 &&
      Number.isInteger(prices.readyReferenceCount) && prices.readyReferenceCount >= 0 &&
      prices.readyReferenceCount <= prices.referenceCount;
    if (env.SCORING_EXIT === "75" && prices?.ready === false && validCounts) {
      const coverage = (100 * prices.readyReferenceCount / prices.referenceCount).toFixed(1);
      const minimum = prices.minimumCoverage > 0 && prices.minimumCoverage <= 1
        ? `; minimum ${Number((100 * prices.minimumCoverage).toFixed(2))}%` : "";
      const context = Array.isArray(prices.missingContext)
        ? prices.missingContext.filter((s) => typeof s === "string" && /^[A-Z0-9.\-]{1,10}$/.test(s)).slice(0, 12) : [];
      return `Yahoo closing-price check failed for ${date(prices.expectedSession)}: ${prices.readyReferenceCount}/${prices.referenceCount} stocks (${coverage}%${minimum}).` +
        (context.length ? ` Missing required market data: ${context.join(", ")}.` : "");
    }
    if (env.SCORING_EXIT === "75") return "Expected-session prices or model inputs were incomplete. Exact coverage unavailable; see the scoring step.";
    return env.SCORING_PHASE === "strategic" ? "Long-horizon scoring failed." : "Tactical scoring failed or timed out.";
  }
  if (failed(env.SNAPSHOT_OUTCOME)) return env.SNAPSHOT_PHASE === "verify"
    ? "The new snapshot failed validation." : "Snapshot generation or validation did not finish successfully.";
  if (failed(env.LIVE_OUTCOME)) return "GitHub Pages deploy ran, but the expected refresh could not be verified live.";
  if (failed(env.PUBLISH_OUTCOME)) return "The live result could not be recorded on the repository.";
  if (failed(env.DEPLOY_RETRY_OUTCOME) ||
      (failed(env.DEPLOY_OUTCOME) && env.DEPLOY_RETRY_OUTCOME !== "success")) return "GitHub Pages deployment failed.";
  return "The workflow stopped before the cause could be classified. Open the first failed step.";
}

export function writeFailureSummary(env = process.env) {
  const prices = latestPriceReadiness("data/diagnostics", env);
  const reason = describeFailure(env, prices);
  let previous;
  try { previous = JSON.parse(execFileSync("git", ["show", "HEAD:data/refresh-status.json"], { encoding: "utf8" })); }
  catch { /* Checkout or baseline may be unavailable. */ }
  const target = /^\d{4}-\d{2}-\d{2}-(morning|evening)$/.test(env.REFRESH_TARGET_KEY || "")
    ? env.REFRESH_TARGET_KEY : "manual or unknown";
  const delay = /^-?\d+$/.test(env.SCHEDULE_DELAY_MINUTES || "") && env.SCHEDULED_UTC !== "manual"
    ? ` · runner started ${Number(env.SCHEDULE_DELAY_MINUTES)} min relative to its scheduled time` : "";
  const live = env.LIVE_CONFIRMED === "true" ? "New dashboard verified live; a later step failed."
    : "No new dashboard verified by this run.";
  const summary = `### Market Pulse refresh failed\n\n**${reason}**\n\n` +
    `- Slot: ${target}${delay}\n- ${live}\n- Last recorded price date in repository: ${date(previous?.marketDataAsOfDate)}.\n`;
  console.log(`::error title=Market Pulse refresh failed::${reason}`);
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, summary);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFailureSummary();
