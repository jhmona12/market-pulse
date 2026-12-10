import { externalRefreshSlot, onDemandProbeSlot } from "../../scripts/refresh/external-schedule.mjs";

const endpoint = "https://api.github.com/repos/jhmona12/market-pulse/actions/workflows/refresh-data.yml/dispatches";

export async function dispatchScheduledRefresh(scheduledTime, env, {
  fetchImpl = fetch, now = Date.now, log = console.log
} = {}) {
  if (!Number.isSafeInteger(scheduledTime) || Math.abs(scheduledTime) > 8.64e15) {
    throw new Error("Invalid scheduler event time");
  }
  const scheduledUtc = new Date(scheduledTime).toISOString();
  const mode = env.SCHEDULER_MODE ?? "probe";
  // An optional, exact UTC minute permits a one-off probe only, never live.
  const slot = mode === "probe" && env.ON_DEMAND_PROBE_UTC === scheduledUtc
    ? onDemandProbeSlot(scheduledUtc) : externalRefreshSlot(scheduledUtc);
  // Both DST offsets are scheduled in UTC; exactly one per local window matches.
  if (!slot) return {skipped: "outside Pacific primary slots"};
  const sentAt = now();
  if (sentAt < scheduledTime || sentAt - scheduledTime > 29 * 60 * 1000) {
    log(JSON.stringify({event: "expired", targetKey: slot.targetKey, scheduledUtc}));
    return {skipped: "outside dispatch window; native fallback retained"};
  }
  if (mode !== "probe" && mode !== "live") throw new Error("Invalid SCHEDULER_MODE");
  if (!env.GITHUB_DISPATCH_TOKEN) throw new Error("Missing Cloudflare GitHub dispatch secret");
  const timing = { targetKey: slot.targetKey, mode, scheduledUtc, dispatchUtc: new Date(sentAt).toISOString() };
  log(JSON.stringify({event: "dispatch_start", ...timing}));
  // A timeout does not prove GitHub rejected the dispatch. Don't blindly resend.
  // The existing :47 native safety net is the recovery path.
  const response = await fetchImpl(endpoint, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(8000),
    headers: {
      "Authorization": `Bearer ${env.GITHUB_DISPATCH_TOKEN}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
      "User-Agent": "market-pulse-refresh-scheduler",
      "X-GitHub-Api-Version": "2026-03-10"
    },
    body: JSON.stringify({ref: "main", inputs: {
      scheduler_mode: mode, scheduled_utc: scheduledUtc, target_key: slot.targetKey
    }})
  });
  if (!response.ok) {
    log(JSON.stringify({event: "dispatch_rejected", ...timing, status: response.status}));
    throw new Error(`GitHub rejected scheduler dispatch (HTTP ${response.status})`);
  }
  let runId = null;
  if (response.status === 200) {
    try {
      const body = await response.json();
      if (Number.isSafeInteger(body.workflow_run_id)) runId = body.workflow_run_id;
    } catch { /* Acceptance is still known; correlate by target and timestamp. */ }
  }
  const result = {event: "dispatch_accepted", ...timing, acceptedUtc: new Date(now()).toISOString(), runId};
  log(JSON.stringify(result));
  return result;
}

export default {
  async scheduled(controller, env) {
    await dispatchScheduledRefresh(controller.scheduledTime, env);
  }
};
