import assert from "node:assert/strict";
import { test } from "node:test";
import { buildMarketDriverSummary, buildNote, cleanDailyRead } from "../scripts/update-data.mjs";

const trigger = "Require a close above $74.17 for FLEX, $318.46 for WDC.";
const move = "Do not add broad tech exposure on Friday's bounce. XLK rose 1.21%.";
const ticker = "BRK.B held its trend above the long-term average. Watch the next close.";

test("keeps prices, percentage changes, and dotted symbols intact across sentence limits", () => {
  const ai = cleanDailyRead({
    keyTakeaways: [move + " Wait for a third signal.", ticker],
    watchItems: [trigger, "Look for confirmation above $74. 17 for FLEX, $318.", "Watch for confirmation above $100."],
  });
  assert.deepEqual(ai.keyTakeaways, [move, ticker]);
  assert.deepEqual(ai.watchItems, [trigger]); // Sub-35-character items are already excluded as low-signal.
  assert.deepEqual(cleanDailyRead({watchItems: ["Watch for a confirmed close above $100."]}).watchItems, ["Watch for a confirmed close above $100."]);
  const long = "Watch for a confirmed close above " + "the moving average and ".repeat(20) + "$74.17.";
  assert.deepEqual(cleanDailyRead({watchItems: [long]}).watchItems, []);
});

test("complete guarded AI takeaways survive the six-bullet cap without losing official releases or breadth", () => {
  const oil = "Oil: Crude's drop eased equity risk, but watch whether yields also fall. (M2)";
  const input = {
    opportunities: [], calendar: [], sectorPerformance: [], deskRecommendations: [],
    model: {status: "ready", scoredCount: 1},
    aiRecommendations: {status: "ready", dailyRead: {headline: "Avoid treating the latest bounce as broad.", keyTakeaways: [move, oil], watchItems: [trigger]}},
    marketIntelligence: {
      marketDataStatus: {status: "fresh"},
      officialMacro: {releases: ["M3", "M4", "M5"].map(id => ({id, status: "ready", marketRead: "The official release matters because it affects confirmation risk."}))},
      briefingBullets: ["Rates: Watch whether rising yields tighten financial conditions.", "Energy: Watch for supply risk.", "Earnings: Watch for weaker guidance.", "Retail attention: Treat retail attention as an unverified signal."],
    },
  };
  const note = buildNote(input);
  assert.equal(note.generatedBy, "ai_with_fact_guardrails");
  assert.equal(note.changed.length, 6);
  assert.equal(note.changed.filter(x => x.startsWith("Macro release:")).length, 3);
  assert.ok(note.changed.some(x => x.startsWith("Breadth:")));
  assert.ok(note.changed.includes(move));
  assert.ok(note.changed.includes(oil));
  assert.ok(note.watch.includes(trigger));
  const rejected = buildNote({...input, aiRecommendations: {status: "ready", dailyRead: {headline: "Forward return"}}});
  assert.equal(rejected.generatedBy, "deterministic_ai_daily_read_rejected");
  assert.ok(!rejected.changed.includes(move));
  assert.ok(!rejected.watch.includes(trigger));
});

test("a household rate-lock advice column cannot displace actual rates coverage", () => {
  const insurance = {
    id: "M1", themes: ["Rates and central banks"], score: 92,
    title: "Buying an SUV could break my rate lock and double my car insurance. What can I do?",
    summary: "We have been under a rate lock with a major car-insurance company for a couple of years.",
  };
  const yields = {
    id: "M2", themes: ["Rates and central banks"], score: 70,
    title: "Treasury yields rise after Fed comments",
    summary: "Treasury yields rose after the Federal Reserve warned that inflation is still above target.",
  };
  assert.ok(!buildMarketDriverSummary([insurance], {}, {}).some(x => x.startsWith("Rates:")));
  assert.ok(buildMarketDriverSummary([insurance, yields], {}, {}).some(x => x.startsWith("Rates:") && x.endsWith("(M2)")));
});
