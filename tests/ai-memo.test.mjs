import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";

import { buildAiContextPrompt, buildAiMemoInputPayload, buildAiRecommendationResponseSchema, memoGroundingFailures } from "../scripts/snapshot/ai-memo.mjs";
import { deterministicRecommendationFallback } from "../scripts/update-data.mjs";

const fixture = (name) => new URL(`./fixtures/${name}`, import.meta.url);

test("builds a bounded AI memo input payload from deterministic dashboard inputs", async () => {
  const context = JSON.parse(await readFile(fixture("ai-memo-context.json"), "utf8"));
  const payload = buildAiMemoInputPayload({
    ...context,
    generatedAt: "2026-06-29T15:00:00Z",
    compactCandidate: (item) => ({ symbol: item.symbol, score: item.score, type: item.type }),
    macroReleaseLookbackHours: 96,
    validRecommendationSymbols: ["ABC"]
  });

  assert.equal(payload.generatedAt, "2026-06-29T15:00:00Z");
  assert.equal(payload.marketIntelligence.officialMacro.releases[0].id, "M4");
  assert.equal(payload.marketIntelligence.reddit.metricMode, "unranked_recent_mentions");
  assert.equal(payload.marketIntelligence.reddit.sampleCoverage.includesVoteAndCommentCounts, false);
  assert.deepEqual(payload.validRecommendationSymbols, ["ABC"]);
  assert.deepEqual(payload.sectorPerformance[0], {
    sector: "Technology",
    symbol: "XLK",
    change1d: 0.12,
    change5d: 1.2,
    change30d: 4.57,
    ytd: 12.34,
    relative30d: 2.22,
    above50: true,
    above200: true,
    rsi14: 61
  });
  assert.equal(payload.topMomentum.length, 2);
  const prefix = "Create the AI strategy memo from this dashboard snapshot:";
  const previousPrompt = prefix + "\n" + JSON.stringify(payload, null, 2);
  const optimizedPrompt = buildAiContextPrompt(prefix, payload);
  assert.equal(optimizedPrompt.slice(0, prefix.length + 1), prefix + "\n");
  assert.deepEqual(JSON.parse(optimizedPrompt.slice(prefix.length + 1)), JSON.parse(previousPrompt.slice(prefix.length + 1)));
  assert.ok(Buffer.byteLength(optimizedPrompt) < Buffer.byteLength(previousPrompt));
});

test("compact prompts preserve quotes, Unicode, whitespace inside evidence, nulls and duplicate references", () => {
  const article = { id: "S1", excerpt: 'Quoted "evidence" with spaces  and a newline\n; CPI ±0.2% — café.', url: "https://example.com/a?x=1&y=2" };
  const context = { sources: [article, article], unavailable: null, flags: [true, false, 0, -1, ""], nested: { validRefs: ["S1", "S1"], score: 0.123456 } };
  const prefix = "Create Deeper Read from these candidates only:";
  const prompt = buildAiContextPrompt(prefix, context);
  assert.equal(prompt, prefix + "\n" + JSON.stringify(context));
  assert.deepEqual(JSON.parse(prompt.slice(prefix.length + 1)), context);
});

test("builds dynamic AI response schema enums for symbols and source refs", async () => {
  const schema = buildAiRecommendationResponseSchema({
    validSymbols: ["ABC"],
    validAvoidSymbols: ["XYZ"],
    sourceRefIds: ["S1", "M4", "C1-IR"]
  });
  assert.deepEqual(schema.properties.recommendations.items.properties.symbol.enum, ["ABC"]);
  assert.deepEqual(schema.properties.avoidList.properties.companies.items.properties.symbol.enum, ["XYZ"]);
  assert.deepEqual(schema.properties.sourceRefs.items.enum, ["S1", "M4", "C1-IR"]);
});

test("the API-error memo fallback passes the same evidence checks as the publish gate", () => {
  const candidates = ["SNDK", "FLEX", "INTC", "LRCX"].map((symbol) => ({symbol}));
  const macro = { officialMacro: { releases: [
    { id: "M4", status: "ready", sourceName: "BLS", marketRead: "Yields rose after payroll data." }
  ] } };
  const fallback = deterministicRecommendationFallback(candidates, [], macro);
  assert.equal(fallback.length, 4);
  for (const item of fallback) {
    assert.equal(item.recentNews, "");
    assert.match(item.macroLink, /^Portfolio backdrop:/);
    assert.deepEqual(item.sourceRefs, ["M4"]);
  }
  assert.deepEqual(memoGroundingFailures(fallback), []);
  assert.deepEqual(memoGroundingFailures(deterministicRecommendationFallback(candidates)), []);
  assert.deepEqual(memoGroundingFailures([{
    symbol: "SNDK", recentNews: "No AI company-news synthesis was available during this refresh.",
    macroLink: "Yields rose after payroll data."
  }]), [
    { field: "company-news", symbols: ["SNDK"] },
    { field: "recommendation macro", symbols: ["SNDK"] }
  ]);
});
