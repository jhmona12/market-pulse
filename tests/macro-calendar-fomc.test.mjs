import assert from "node:assert/strict";
import test from "node:test";
import { parseFedFomcCalendar } from "../scripts/update-macro-calendar.mjs";

const row = (month, dates, note = "") => `
  <div class="row fomc-meeting">
    <div class="fomc-meeting__month col-sm-3"><strong>${month}</strong></div>
    <div class="fomc-meeting__date col-sm-9">${dates}</div>
    <div class="col-sm-4">${note}</div>
  </div>`;
const panel = (heading, rows) => `<div class="panel panel-default">
  <div class="panel-heading">${heading}</div>
  ${rows}
</div>`;
const dates = (events) => events.map(({ date }) => date);

test("keeps historical and future meetings in their own years across the December rollover", () => {
  const html = panel('<h4><a id="current">2026 FOMC Meetings</a></h4>', row("December", "8-9*"))
    + panel('<h4><a id="historical">2025 FOMC Meetings</a></h4>', row("December", "9-10*"))
    + panel('<h4 id="future">2027 FOMC Meetings</h4>', [
      row("January", "26-27"), row("March", "16-17"), row("April", "27-28"), row("June", "8-9")
    ].join(""));
  const events = parseFedFomcCalendar(html, "2026-12-01", "2027-06-08");
  assert.deepEqual(dates(events), ["2026-12-09", "2027-01-27", "2027-03-17", "2027-04-28"]);
  assert.equal(events[0].projectionMaterialsExpected, true);
  assert.equal(events[0].time, "2:00 PM ET");
});

test("uses the final month of a cross-month meeting and excludes strategy-only meetings", () => {
  const html = panel("<h4>2027 FOMC Meetings</h4>", row("Oct/Nov", "31-1*")
    + row("October", "26-27", "<p>Monetary Policy Strategy Meeting</p>"));
  assert.deepEqual(dates(parseFedFomcCalendar(html, "2027-10-01", "2027-11-08")), ["2027-11-01"]);
});

test("does not mark an unrecognized Fed page as parsed", () => {
  assert.throws(() => parseFedFomcCalendar("<h4>Unrelated page</h4>", "2026-12-01", "2027-06-08"), /No FOMC year/);
  assert.throws(() => parseFedFomcCalendar("<h4>2026 FOMC Meetings</h4>", "2026-12-01", "2027-06-08"), /No FOMC meeting dates/);
});
