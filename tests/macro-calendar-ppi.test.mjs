import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { ppiFallback } from "../scripts/update-macro-calendar.mjs";

const start = "2026-12-18", end = "2027-06-25", today = "2026-12-25";
const ppiHtml = "<table><tr><td>December 2026</td><td>Jan. 14, 2027</td><td>08:30 AM</td></tr></table>";

test("empty or past-only FRED calendar uses official PPI dates", async () => {
  const result = await ppiFallback([], start, end, today, async (url) => {
    assert.match(url, /bls\.gov\/schedule\/news_release\/ppi\.htm$/);
    return ppiHtml;
  });
  const [e] = result.events;
  assert.deepEqual([e.event, e.referenceMonth, e.date, e.time],
    ["Producer Price Index", "2026-12", "2027-01-14", "8:30 AM ET"]);
  assert.equal(result.scraper, "bls-release-schedule");
  assert.equal((await ppiFallback([{ date: "2026-12-22", event: "Producer Price Index", source: "BLS", time: "8:30 AM ET"}],
    start, end, today, async () => ppiHtml)).events.length, 2);
});

test("blocked BLS has a bounded verified PPI snapshot, not invented future releases", async () => {
  const unavailable = async () => { throw new Error("403"); };
  const result = await ppiFallback([], start, end, today, unavailable);
  assert.equal(result.scraper, "bls-schedule-snapshot");
  assert.deepEqual(result.events.map(e => e.date), [
    "2027-01-14", "2027-02-12", "2027-03-12", "2027-04-14", "2027-05-13", "2027-06-11"
  ]);
  assert.ok(result.events.every(e => e.time === "8:30 AM ET" && e.note.includes("December 25, 2026")));
  assert.equal(await ppiFallback([], start, end, "2027-03-13", unavailable), null);
  assert.equal(await ppiFallback([{ date: "2027-01-14" }], start, end, today, () => assert.fail("should use FRED")), null);
});

test("calendar CLI wires both inflation fallbacks when both FRED feeds are empty", async () => {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const dir = await mkdtemp(join(tmpdir(), "market-pulse-inflation-calendar-"));
  try {
    const output = join(dir, "calendar.json");
    const fixture = fileURLToPath(new URL("./fixtures/macro-calendar-empty-fred.mjs", import.meta.url));
    for (const scenario of ["official", "snapshot", "expired"]) {
      const result = spawnSync(process.execPath, ["--import", fixture, "scripts/update-macro-calendar.mjs"], {
        cwd: root, encoding: "utf8",
        env: { ...process.env, MACRO_CALENDAR_TODAY: scenario === "expired" ? "2027-03-13" : today,
          MACRO_CALENDAR_OUTPUT: relative(root, output), MACRO_CALENDAR_TEST_SCENARIO: scenario }
      });
      assert.equal(result.status, 0, result.stderr);
      const data = JSON.parse(await readFile(output));
      const inflation = data.events.filter(e => /Price Index$/.test(e.event));
      if (scenario === "expired") {
        assert.deepEqual(inflation, [], "expired fallback must not manufacture prices calendar entries");
      } else {
        for (const [event, date] of [["Consumer Price Index", "2027-01-13"], ["Producer Price Index", "2027-01-14"]]) {
          const row = inflation.find(e => e.event === event && e.date === date);
          assert.ok(row, "missing " + event);
          assert.equal(row.time, "8:30 AM ET");
          assert.equal(row.scraper, scenario === "official" ? "bls-release-schedule" : "bls-schedule-snapshot");
        }
      }
    }
  } finally { await rm(dir, { recursive: true, force: true }); }
});
