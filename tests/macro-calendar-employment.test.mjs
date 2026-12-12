import assert from "node:assert/strict";
import test from "node:test";
import { employmentFallback, parseBlsEmploymentCalendar } from "../scripts/update-macro-calendar.mjs";

const row = (month, date, time = "08:30 AM") =>
  `<tr class="release-list-even-row"><td>${month}</td><td>${date}</td><td>${time}</td></tr>`;
const published = row("November 2026", "Dec. 04, 2026")
  + row("December 2026", "Jan. 08, 2027") + row("January 2027", "Feb. 05, 2027");
const end = "2027-06-12";

test("BLS parser keeps the December report in January and rejects invalid dates", () => {
  const events = parseBlsEmploymentCalendar(published + row("February 2027", "Feb. 30, 2027"), "2026-12-05", end);
  assert.deepEqual(events.map(e => [e.date, e.referenceMonth, e.time]), [
    ["2027-01-08", "2026-12", "8:30 AM ET"], ["2027-02-05", "2027-01", "8:30 AM ET"]
  ]);
});

test("an old FRED row does not suppress upcoming releases or duplicate the December 4 row", async () => {
  const old = {date:"2026-12-04", time:"8:30 AM ET", source:"BLS", event:"Employment Situation"};
  for (const [today, start, fredEvents] of [["2026-12-11","2026-12-04",[old]], ["2026-12-12","2026-12-05",[]]]) {
    const result = await employmentFallback(fredEvents, start, end, today, async () => published);
    assert.equal(result.scraper, "bls-release-schedule");
    assert.ok(result.events.some(e => e.date === "2027-01-08"));
    assert.equal(result.events.filter(e => e.date === "2026-12-04").length, fredEvents.length);
  }
});

test("blocked live BLS uses sourced snapshot only before it expires", async () => {
  const blocked = async () => { throw new Error("403"); };
  const result = await employmentFallback([], "2026-12-05", end, "2026-12-12", blocked);
  assert.equal(result.scraper, "bls-schedule-snapshot");
  assert.equal(result.events[0].date, "2027-01-08");
  assert.equal(await employmentFallback([], "2027-03-06", end, "2027-03-13", blocked), null);
});

test("upcoming FRED data leaves the official fallback unused", async () => {
  let called = false;
  const result = await employmentFallback([{date:"2027-01-08"}], "2026-12-05", end,
    "2026-12-12", async () => { called = true; });
  assert.equal(result, null);
  assert.equal(called, false);
});
