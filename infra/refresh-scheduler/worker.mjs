import { externalRefreshSlot, onDemandProbeSlot, recurringTargetEligible } from "../../scripts/refresh/external-schedule.mjs";

const endpoint = "https://api.github.com/repos/jhmona12/market-pulse/actions/workflows/refresh-data.yml/dispatches";

const BUILD = "cron-diagnostics-v2";
const PRIMARY_CRON = "17 0,12,13,23 * * *";
const MINUTE_MS = 60_000;

function expectedProbeCron(slot) {
  const d = new Date(slot.scheduledUtc);
  return [d.getUTCMinutes(), d.getUTCHours(), d.getUTCDate(), d.getUTCMonth() + 1, "*"].join(" ");
}

export async function dispatchScheduledRefresh(scheduledTime, env, {
  cron, fetchImpl = fetch, now = Date.now, log = console.log
} = {}) {
  const configuredMode = env.SCHEDULER_MODE ?? "probe";
  const validMode = configuredMode === "probe" || configuredMode === "live" || configuredMode === "recurring";
  const probeConfigured = onDemandProbeSlot(env.ON_DEMAND_PROBE_UTC);
  const cronText = typeof cron === "string" ? cron.trim().replace(/ +/g, " ") : null;
  const context = {build: BUILD, cron: cronText, mode: validMode ? configuredMode : "invalid",
    configuredMode: validMode ? configuredMode : "invalid",
    rawScheduledMs: Number.isFinite(scheduledTime) ? scheduledTime : null,
    observedMs: now(), probeConfigured: Boolean(probeConfigured)};
  const write = (event, fields = {}) => log(JSON.stringify({event, ...context, ...fields}));
  function skip(reason, fields) {
    write("dispatch_skipped", {reason, ...fields});
    return {skipped: reason};
  }
  write("cron_enter");
  if (!Number.isSafeInteger(scheduledTime) || Math.abs(scheduledTime) > 8.64e15) {
    write("invalid_scheduled_time");
    throw new Error("Invalid scheduler event time");
  }
  if (!validMode) {
    write("invalid_mode");
    throw new Error("Invalid SCHEDULER_MODE");
  }
  // Use the provider's scheduled minute, not the execution time. A little
  // provider timestamp jitter must not change the intended GitHub slot.
  const slotMs = Math.floor(scheduledTime / MINUTE_MS) * MINUTE_MS;
  if (Math.abs(slotMs) > 8.64e15) return skip("invalid canonical minute");
  const scheduledUtc = new Date(slotMs).toISOString();
  let slot;
  if (cronText === PRIMARY_CRON) {
    slot = externalRefreshSlot(scheduledUtc);
    if (!slot) return skip("outside Pacific primary slots", {scheduledUtc});
  } else if (configuredMode === "probe" && probeConfigured &&
      cronText === expectedProbeCron(probeConfigured) && probeConfigured.scheduledUtc === scheduledUtc) {
    slot = probeConfigured;
  } else {
    return skip("unmatched cron or probe minute", {scheduledUtc});
  }
  // The exact pilot and the subsequently authorized recurring rollout are separate.
  const pilotLive = configuredMode === "live" && env.LIVE_PILOT_TARGET === slot.targetKey;
  const recurringLive = configuredMode === "recurring" &&
    recurringTargetEligible(slot.targetKey, env.LIVE_RECURRING_FROM);
  const mode = pilotLive || recurringLive ? "live" : "probe";
  const modeReason = pilotLive ? "pilot_target_matches"
    : recurringLive ? "recurring_target_eligible"
    : configuredMode === "live" ? "pilot_target_not_matched"
    : configuredMode === "recurring" ? "recurring_target_not_eligible"
    : "configured_probe";
  const sentAt = now();
  if (sentAt < slotMs || sentAt - slotMs > 29 * MINUTE_MS) {
    return skip("outside dispatch window; native fallback retained", {targetKey: slot.targetKey, scheduledUtc});
  }
  if (!env.GITHUB_DISPATCH_TOKEN) {
    write("missing_github_secret", {targetKey: slot.targetKey, scheduledUtc});
    throw new Error("Missing Cloudflare GitHub dispatch secret");
  }
  const timing = {targetKey: slot.targetKey, scheduledUtc,
    dispatchUtc: new Date(sentAt).toISOString(), effectiveMode: mode, modeReason};
  write("dispatch_start", timing);
  // A timeout does not prove GitHub rejected the dispatch. Don't blindly resend.
  // The existing :47 native safety net is the recovery path.
  let response;
  try {
    response = await fetchImpl(endpoint, {
      method: "POST",
      // Cloudflare supports manual on older compatibility dates, too.
      // Reject the 3xx below without forwarding the authorization header.
      redirect: "manual",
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
  } catch (error) {
    write("dispatch_transport_error", timing);
    throw error;
  }
  if (!response.ok) {
    write("dispatch_rejected", {...timing, status: response.status});
    throw new Error(`GitHub rejected scheduler dispatch (HTTP ${response.status})`);
  }
  let runId = null;
  if (response.status === 200) {
    try {
      const body = await response.json();
      if (Number.isSafeInteger(body.workflow_run_id)) runId = body.workflow_run_id;
    } catch { /* Acceptance is still known; correlate by target and timestamp. */ }
  }
  const result = {event: "dispatch_accepted", mode, ...timing, acceptedUtc: new Date(now()).toISOString(), runId};
  write("dispatch_accepted", result);
  return result;
}

export default {
  async scheduled(controller, env) {
    await dispatchScheduledRefresh(controller.scheduledTime, env, {cron: controller.cron});
  }
};
