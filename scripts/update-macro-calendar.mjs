import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const outputPath = process.env.MACRO_CALENDAR_OUTPUT || "data/macro-calendar.json";
const monthsAhead = Number.parseInt(process.env.MACRO_CALENDAR_MONTHS || "6", 10);
const lookbackDays = Number.parseInt(process.env.MACRO_CALENDAR_LOOKBACK_DAYS || "7", 10);
const userAgent = "MarketPulseMacroCalendar/0.1 personal research dashboard";

const blsEmploymentUrl = "https://www.bls.gov/schedule/news_release/empsit.htm";
// Published BLS schedule, checked December 12, 2026. Do not guess later dates.
// If live BLS access fails, reverify this copy before reusing it after March 12.
const blsEmploymentSnapshotExpires = "2027-03-12";
const blsEmploymentSnapshot = [
  ["2026-11-01", "2026-12-04"], ["2026-12-01", "2027-01-08"],
  ["2027-01-01", "2027-02-05"], ["2027-02-01", "2027-03-05"],
  ["2027-03-01", "2027-04-02"], ["2027-04-01", "2027-05-07"],
  ["2027-05-01", "2027-06-04"]
];

const blsCpiSchedule = {
  event: "Consumer Price Index",
  url: "https://www.bls.gov/schedule/news_release/cpi.htm",
  checked: "December 18, 2026",
  expires: "2027-03-12",
  snapshot: [
    ["2026-12-01", "2027-01-13"], ["2027-01-01", "2027-02-11"],
    ["2027-02-01", "2027-03-10"], ["2027-03-01", "2027-04-13"],
    ["2027-04-01", "2027-05-12"], ["2027-05-01", "2027-06-10"]
  ]
};
// Official BLS PPI schedule, checked December 25, 2026. Reverify this
// dated copy after March 12; never infer releases beyond published rows.
const blsPpiSchedule = {
  event: "Producer Price Index",
  url: "https://www.bls.gov/schedule/news_release/ppi.htm",
  checked: "December 25, 2026",
  expires: "2027-03-12",
  snapshot: [
    ["2026-11-01", "2026-12-15"], ["2026-12-01", "2027-01-14"],
    ["2027-01-01", "2027-02-12"], ["2027-02-01", "2027-03-12"],
    ["2027-03-01", "2027-04-14"], ["2027-04-01", "2027-05-13"],
    ["2027-05-01", "2027-06-11"]
  ]
};
const blsEmploymentSchedule = {
  event: "Employment Situation", url: blsEmploymentUrl,
  checked: "December 12, 2026", expires: blsEmploymentSnapshotExpires, snapshot: blsEmploymentSnapshot
};

const monthIndex = new Map([
  ["january", 0],
  ["february", 1],
  ["march", 2],
  ["april", 3],
  ["may", 4],
  ["june", 5],
  ["july", 6],
  ["august", 7],
  ["september", 8],
  ["october", 9],
  ["november", 10],
  ["december", 11]
]);

const fredBlsReleases = [
  {
    rid: 50,
    event: "Employment Situation",
    source: "BLS",
    importance: "High",
    sourceUrl: "https://fred.stlouisfed.org/releases/calendar?rid=50",
    note: "FRED calendar for the BLS Employment Situation release. Direct BLS schedule pages can block automated requests."
  },
  {
    rid: 10,
    event: "Consumer Price Index",
    source: "BLS",
    importance: "High",
    sourceUrl: "https://fred.stlouisfed.org/releases/calendar?rid=10",
    note: "FRED calendar for the BLS CPI release. Direct BLS schedule pages can block automated requests."
  },
  {
    rid: 46,
    event: "Producer Price Index",
    source: "BLS",
    importance: "High",
    sourceUrl: "https://fred.stlouisfed.org/releases/calendar?rid=46",
    note: "FRED calendar for the BLS PPI release. Direct BLS schedule pages can block automated requests."
  }
];

function dateKeyInZone(date = new Date(), timeZone = "America/New_York") {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(date);
  const byType = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${byType.year}-${byType.month}-${byType.day}`;
}

function dateFromKey(dateKey) {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

function addDays(date, days) {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function addMonths(date, months) {
  const next = new Date(date);
  next.setUTCMonth(next.getUTCMonth() + months);
  return next;
}

function toDateKey(date) {
  return date.toISOString().slice(0, 10);
}

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&")
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, "\"")
    .replace(/&nbsp;/g, " ")
    .replace(/&ndash;/g, "-")
    .replace(/&mdash;/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(value) {
  return decodeHtml(String(value || "").replace(/<[^>]+>/g, " "));
}

function parseMonthDayYear(value, fallbackYear = null) {
  const clean = decodeHtml(value).replace(/\b(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)\b,?\s*/i, "");
  const match = clean.match(/\b([A-Za-z]+)\s+(\d{1,2})(?:,\s*(\d{4}))?\b/);
  if (!match) return null;
  const month = monthIndex.get(match[1].toLowerCase());
  const day = Number.parseInt(match[2], 10);
  const year = Number.parseInt(match[3] || fallbackYear, 10);
  if (month == null || !Number.isInteger(day) || !Number.isInteger(year)) return null;
  return toDateKey(new Date(Date.UTC(year, month, day)));
}

function displayEasternFromCentral(timeText) {
  const match = String(timeText || "").trim().match(/^(\d{1,2}):(\d{2})\s*([ap])m$/i);
  if (!match) return "8:30 AM ET";
  let hour = Number.parseInt(match[1], 10);
  const minute = match[2];
  const period = match[3].toUpperCase();
  if (period === "P" && hour !== 12) hour += 12;
  if (period === "A" && hour === 12) hour = 0;
  hour = (hour + 1) % 24;
  const displayPeriod = hour >= 12 ? "PM" : "AM";
  const displayHour = hour % 12 || 12;
  return `${displayHour}:${minute} ${displayPeriod} ET`;
}

function dateWithinWindow(dateKey, windowStartKey, windowEndKey) {
  return dateKey >= windowStartKey && dateKey <= windowEndKey;
}

async function fetchText(url, timeoutMs) {
  const response = await fetch(url, {
    ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    headers: {
      "user-agent": userAgent,
      accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.8"
    }
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  return response.text();
}

function dedupeAndSort(events) {
  const seen = new Set();
  return events
    .filter((event) => event.date && event.event && event.source)
    .filter((event) => {
      const key = `${event.date}|${event.time}|${event.source}|${event.event}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => {
      if (a.date !== b.date) return a.date.localeCompare(b.date);
      if (a.time !== b.time) return a.time.localeCompare(b.time);
      return a.event.localeCompare(b.event);
    });
}

async function scrapeFredBlsCalendar(release, windowStartKey, windowEndKey) {
  const startYear = Number.parseInt(windowStartKey.slice(0, 4), 10);
  const endYear = Number.parseInt(windowEndKey.slice(0, 4), 10);
  const events = [];

  for (let year = startYear; year <= endYear; year += 1) {
    const url = `https://fred.stlouisfed.org/releases/calendar?od=asc&rid=${release.rid}&ve=${year}-12-31&view=year&vs=${year}-01-01`;
    const html = await fetchText(url);
    const pattern = /<span style="font-weight:\s*bold;">([^<]+)<\/span>[\s\S]*?<td[^>]*>\s*([0-9]{1,2}:[0-9]{2}\s*[ap]m)\s*<\/td>[\s\S]*?<a href="\/release\?rid=\d+">([^<]+)<\/a>/gi;
    for (const match of html.matchAll(pattern)) {
      const date = parseMonthDayYear(match[1], year);
      if (!date || !dateWithinWindow(date, windowStartKey, windowEndKey)) continue;
      events.push({
        date,
        time: displayEasternFromCentral(match[2]),
        event: release.event,
        title: stripTags(match[3]),
        source: release.source,
        importance: release.importance,
        sourceUrl: url,
        sourceName: "FRED release calendar",
        upstreamSource: "BLS",
        scraper: "fred-release-calendar",
        note: release.note
      });
    }
  }

  return events;
}

function blsScheduleEvent(schedule, referenceMonth, date, time, scraper) {
  return {
    date, time, event: schedule.event, title: schedule.event,
    referenceMonth: referenceMonth.slice(0, 7), source: "BLS", importance: "High",
    sourceUrl: schedule.url, sourceName: "BLS release schedule", scraper,
    ...(scraper === "bls-schedule-snapshot" ? {
      note: `Stored BLS schedule checked ${schedule.checked}; live sources unavailable.`
    } : {})
  };
}

function parseBlsCalendar(schedule, html, start, end) {
  const events = [];
  const months = [...monthIndex.keys()];
  for (const [, row] of html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
    const cells = [...row.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map(m => stripTags(m[1]));
    if (cells.length !== 3) continue;
    const ref = cells[0].match(/^([a-z]+) (\d{4})$/i);
    const release = cells[1].match(/^([a-z]+)\.? (\d{1,2}), (\d{4})$/i);
    const time = cells[2].match(/^(0?[1-9]|1[0-2]):([0-5]\d) ([AP]M)$/);
    if (!ref || !release || !time || !monthIndex.has(ref[1].toLowerCase())) continue;
    const monthText = release[1].toLowerCase();
    const month = months.find(x => x === monthText || (monthText.length === 3 && x.startsWith(monthText)));
    if (!month) continue;
    const date = parseMonthDayYear(`${month} ${release[2]}, ${release[3]}`);
    if (Number(date?.slice(8, 10)) !== Number(release[2]) || !dateWithinWindow(date, start, end)) continue;
    const referenceMonth = `${ref[2]}-${String(monthIndex.get(ref[1].toLowerCase()) + 1).padStart(2, "0")}`;
    events.push(blsScheduleEvent(schedule, referenceMonth, date, `${Number(time[1])}:${time[2]} ${time[3]} ET`, "bls-release-schedule"));
  }
  return dedupeAndSort(events);
}

export function parseBlsEmploymentCalendar(html, start, end) {
  return parseBlsCalendar(blsEmploymentSchedule, html, start, end);
}
export function employmentFallback(...args) {
  return blsCalendarFallback(blsEmploymentSchedule, ...args);
}
export function cpiFallback(...args) {
  return blsCalendarFallback(blsCpiSchedule, ...args);
}

export function ppiFallback(...args) {
  return blsCalendarFallback(blsPpiSchedule, ...args);
}

async function blsCalendarFallback(schedule, fredEvents, start, end, today, loadBls = fetchText) {
  const hasUpcoming = events => events.some(event => event.date >= today);
  if (hasUpcoming(fredEvents)) return null;
  let official = [];
  try {
    official = parseBlsCalendar(schedule, await loadBls(schedule.url, 8000), start, end);
  } catch {
    // BLS may block some runner IPs. Use the bounded, verified copy below.
  }
  const useLive = hasUpcoming(official);
  const fallback = useLive ? official : today <= schedule.expires
    ? schedule.snapshot.filter(([, date]) => dateWithinWindow(date, start, end))
      .map(([month, date]) => blsScheduleEvent(schedule, month, date, "8:30 AM ET", "bls-schedule-snapshot"))
    : [];
  if (!hasUpcoming(fallback)) return null;
  const dates = new Set(fallback.map(event => event.date));
  return {
    events: dedupeAndSort([...fredEvents.filter(event => !dates.has(event.date)), ...fallback]),
    scraper: useLive ? "bls-release-schedule" : "bls-schedule-snapshot"
  };
}

function normalizeBeaEvent(title) {
  if (/Personal Income and Outlays/i.test(title)) return "Personal Income and Outlays";
  if (/GDP \(Advance Estimate\)/i.test(title)) return "GDP Advance Estimate";
  if (/GDP \(Second Estimate\)/i.test(title)) return "GDP Second Estimate";
  if (/GDP \(Third Estimate\)/i.test(title)) return "GDP Third Estimate";
  if (/GDP/i.test(title)) return "Gross Domestic Product";
  return title;
}

async function scrapeBeaCalendar(windowStartKey, windowEndKey) {
  const url = "https://www.bea.gov/news/schedule";
  const html = await fetchText(url);
  const year = html.match(/<th[^>]*>\s*Year\s+(\d{4})\s*<\/th>/i)?.[1] || windowStartKey.slice(0, 4);
  const events = [];
  const rowPattern = /<tr[^>]*>[\s\S]*?<div class="release-date">([^<]+)<\/div>\s*<small class="text-muted">([^<]+)<\/small>[\s\S]*?<td class="release-title[^"]*"[^>]*>([\s\S]*?)<\/td>[\s\S]*?<\/tr>/gi;

  for (const match of html.matchAll(rowPattern)) {
    const title = stripTags(match[3]);
    if (!/(GDP|Personal Income and Outlays)/i.test(title)) continue;
    const date = parseMonthDayYear(match[1], year);
    if (!date || !dateWithinWindow(date, windowStartKey, windowEndKey)) continue;
    events.push({
      date,
      time: `${stripTags(match[2]).replace(/\s+/g, " ")} ET`,
      event: normalizeBeaEvent(title),
      title,
      source: "BEA",
      importance: "High",
      sourceUrl: url,
      sourceName: "BEA release schedule",
      scraper: "bea-release-schedule"
    });
  }

  return events;
}

const fedFomcUrl = "https://www.federalreserve.gov/monetarypolicy/fomccalendars.htm";

export function parseFedFomcCalendar(html, windowStartKey, windowEndKey) {
  // Bind each meeting to the nearest year heading, not the formatting of its panel.
  const headings = [...html.matchAll(/<h4\b[^>]*>([\s\S]*?)<\/h4>/gi)]
    .map((match) => ({ match, year: /^(\d{4})\s+FOMC Meetings$/i.exec(stripTags(match[1]))?.[1] }))
    .filter(({ year }) => year);
  if (!headings.length) throw new Error("No FOMC year headings found");

  const events = [];
  let validRows = 0;
  for (const [index, { match, year }] of headings.entries()) {
    const next = headings[index + 1];
    const section = html.slice(match.index + match[0].length, next?.match.index);
    const rows = [...section.matchAll(/<div\b[^>]*\bclass=["'][^"']*\bfomc-meeting__month\b[^"']*["'][^>]*>/gi)];
    for (const [i, row] of rows.entries()) {
      const meeting = section.slice(row.index + row[0].length, rows[i + 1]?.index);
      // The strategy-only meeting is not a rate decision.
      if (/<p\b[^>]*>\s*Monetary Policy Strategy Meeting\s*<\/p>/i.test(meeting)) continue;
      const monthLabel = stripTags(meeting.match(/<strong\b[^>]*>([\s\S]*?)<\/strong>/i)?.[1] ?? "");
      const dateLabel = stripTags(meeting.match(/<div\b[^>]*\bclass=["'][^"']*\bfomc-meeting__date\b[^"']*["'][^>]*>([\s\S]*?)<\/div>/i)?.[1] ?? "");
      const monthName = monthLabel.toLowerCase().split("/").at(-1).trim();
      const month = monthIndex.get(monthName) ?? [...monthIndex].find(([name]) => name.slice(0, 3) === monthName)?.[1];
      const day = Number(dateLabel.match(/^(?:\d{1,2}\s*[-–]\s*)?(\d{1,2})\s*\*?$/)?.[1]);
      if (month == null || !day) continue;
      const meetingDate = new Date(Date.UTC(Number(year), month, day));
      if (meetingDate.getUTCMonth() !== month) continue;
      validRows++;
      const date = toDateKey(meetingDate);
      if (!dateWithinWindow(date, windowStartKey, windowEndKey)) continue;
      events.push({
        date,
        time: "2:00 PM ET",
        event: "FOMC Rate Decision",
        title: "FOMC meeting decision (" + monthLabel + " " + dateLabel + ", " + year + ")",
        source: "Federal Reserve",
        importance: "High",
        sourceUrl: fedFomcUrl,
        sourceName: "Federal Reserve FOMC calendar",
        scraper: "federal-reserve-fomc-calendar",
        projectionMaterialsExpected: dateLabel.includes("*")
      });
    }
  }
  if (!validRows) throw new Error("No FOMC meeting dates found");
  return dedupeAndSort(events);
}

async function scrapeFedFomcCalendar(windowStartKey, windowEndKey) {
  return parseFedFomcCalendar(await fetchText(fedFomcUrl), windowStartKey, windowEndKey);
}

async function main() {
  const todayKey = process.env.MACRO_CALENDAR_TODAY || dateKeyInZone(new Date(), "America/New_York");
  const today = dateFromKey(todayKey);
  const windowStart = addDays(today, -Math.max(0, lookbackDays));
  const windowEnd = addMonths(today, monthsAhead);
  const windowStartKey = toDateKey(windowStart);
  const windowEndKey = toDateKey(windowEnd);

  const sourceResults = [];
  const allEvents = [];

  for (const release of fredBlsReleases) {
    let events = [];
    let error;
    let scraper = "fred-release-calendar";
    try {
      events = await scrapeFredBlsCalendar(release, windowStartKey, windowEndKey);
    } catch (err) {
      error = err.message;
    }
    const fallback = release.rid === 50
      ? await employmentFallback(events, windowStartKey, windowEndKey, todayKey)
      : release.rid === 10 ? await cpiFallback(events, windowStartKey, windowEndKey, todayKey)
      : release.rid === 46 ? await ppiFallback(events, windowStartKey, windowEndKey, todayKey)
      : null;
    if (fallback) ({events, scraper} = fallback);
    allEvents.push(...events);
    const status = fallback ? "fallback" : error ? "error" : events.length ? "ready" : "empty";
    sourceResults.push({
      source: `${release.source} ${release.event}`, status, eventCount: events.length, scraper,
      ...(error ? { error } : {})
    });
  }

  try {
    const events = await scrapeBeaCalendar(windowStartKey, windowEndKey);
    allEvents.push(...events);
    sourceResults.push({ source: "BEA release schedule", status: "ready", eventCount: events.length, scraper: "bea-release-schedule" });
  } catch (error) {
    sourceResults.push({ source: "BEA release schedule", status: "error", error: error.message, scraper: "bea-release-schedule" });
  }

  try {
    const events = await scrapeFedFomcCalendar(windowStartKey, windowEndKey);
    allEvents.push(...events);
    sourceResults.push({ source: "Federal Reserve FOMC calendar", status: "ready", eventCount: events.length, scraper: "federal-reserve-fomc-calendar" });
  } catch (error) {
    sourceResults.push({ source: "Federal Reserve FOMC calendar", status: "error", error: error.message, scraper: "federal-reserve-fomc-calendar" });
  }

  const events = dedupeAndSort(allEvents);
  if (!events.length) {
    throw new Error("No macro release dates were scraped; refusing to overwrite the macro calendar.");
  }

  const payload = {
    generatedAt: new Date().toISOString(),
    window: {
      today: todayKey,
      lookbackDays,
      monthsAhead,
      startDate: windowStartKey,
      endDate: windowEndKey
    },
    sources: sourceResults,
    events
  };

  await mkdir(dirname(join(root, outputPath)), { recursive: true });
  await writeFile(join(root, outputPath), `${JSON.stringify(payload, null, 2)}\n`);
  console.log(`Wrote ${outputPath} with ${events.length} macro release dates through ${windowEndKey}.`);
  sourceResults.forEach((source) => {
    const detail = source.status === "error" ? source.error : `${source.eventCount} events`;
    console.log(`${source.status.toUpperCase()}: ${source.source} (${detail})`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
