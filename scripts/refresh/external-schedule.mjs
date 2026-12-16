// Shared by the Cloudflare Worker and GitHub Actions. The original event time,
// not either machine's wall clock, defines the intended Pacific window.
export const REFRESH_TIMEZONE = "America/Los_Angeles";
const pacific = new Intl.DateTimeFormat("en-US", {
  timeZone: REFRESH_TIMEZONE, year: "numeric", month: "2-digit",
  day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
});

function readUtcMinute(timestamp) {
  if (typeof timestamp !== "string" ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(timestamp)) return null;
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) && date.toISOString() === timestamp ? date : null;
}

export function externalRefreshSlot(timestamp) {
  const date = readUtcMinute(timestamp);
  if (!date) return null;
  const {year, month, day, hour, minute} = Object.fromEntries(
    pacific.formatToParts(date).map(({type, value}) => [type, value]));
  const window = {"05": "morning", "16": "evening"}[hour];
  if (!window || minute !== "17") return null;
  const localDate = `${year}-${month}-${day}`;
  return {
    scheduledUtc: timestamp,
    scheduledPacific: `${localDate}T${hour}:${minute}:00[${REFRESH_TIMEZONE}]`,
    targetKey: `${localDate}-${window}`,
    window
  };
}

export function onDemandProbeSlot(timestamp) {
  return readUtcMinute(timestamp) ? {
    scheduledUtc: timestamp,
    scheduledPacific: "",
    targetKey: "on-demand",
    window: "probe"
  } : null;
}

export function checkExternalRefresh({timestamp, expectedKey, mode, now = new Date()}) {
  const slot = mode === "probe" && expectedKey === "on-demand"
    ? onDemandProbeSlot(timestamp) : externalRefreshSlot(timestamp);
  const age = slot ? now.getTime() - Date.parse(slot.scheduledUtc) : NaN;
  if (!slot || slot.targetKey !== expectedKey) throw new Error("Invalid external refresh slot or target key");
  // Do not replay a stale dispatch long after the cutoff, or accept a future slot.
  if (!Number.isFinite(age) || age < 0 || age > 3 * 60 * 60 * 1000) {
    throw new Error("External refresh slot is not in the three-hour acceptance window");
  }
  return slot;
}

// A cutover starts after an explicit Pacific date, never from a missing or
// malformed setting. Both systems independently verify this same boundary.
export function recurringTargetEligible(targetKey, fromDate) {
  if (typeof targetKey !== "string" || !/^\d{4}-\d{2}-\d{2}-(morning|evening)$/.test(targetKey)) return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(fromDate || "")) return false;
  const start = readUtcMinute(`${fromDate}T00:00:00.000Z`);
  return Boolean(start && targetKey.slice(0, 10) >= fromDate);
}
