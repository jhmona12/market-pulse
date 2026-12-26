import assert from "node:assert/strict";
import test from "node:test";
import { cpiFallback } from "../scripts/update-macro-calendar.mjs";

const start = "2026-12-11", end = "2027-06-18", today = "2026-12-18";

test("empty FRED calendar falls back to the official CPI schedule", async () => {
  const result = await cpiFallback([], start, end, today, async (url) => {
    assert.match(url, /bls\.gov\/schedule\/news_release\/cpi\.htm$/);
    return "<table><tr><td>December 2026</td><td>Jan. 13, 2027</td><td>08:30 AM</td></tr></table>";
  });
  assert.equal(result.scraper, "bls-release-schedule");
  const [e] = result.events;
  assert.deepEqual([e.event, e.referenceMonth, e.date, e.time],
    ["Consumer Price Index", "2026-12", "2027-01-13", "8:30 AM ET"]);
});

test("blocked or malformed BLS falls back to dated facts; the copy expires", async () => {
  const unavailable = async () => "<html>Unavailable</html>";
  const result = await cpiFallback([], start, end, today, unavailable);
  assert.equal(result.scraper, "bls-schedule-snapshot");
  assert.equal(result.events[0].date, "2027-01-13");
  assert.equal(result.events.at(-1).date, "2027-06-10");
  assert.equal(await cpiFallback([], start, end, "2027-03-13", unavailable), null);
});

test("does not scrape BLS when FRED already has an upcoming CPI date", async () => {
  let called = false;
  assert.equal(await cpiFallback([{ date: "2027-01-13" }], start, end, today, async () => {
    called = true;
  }), null);
  assert.equal(called, false);
});
