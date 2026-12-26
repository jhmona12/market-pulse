import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import test from "node:test";
import { describeFailure, latestPriceReadiness } from "../scripts/refresh/failure-summary.mjs";

test("reports the exact price coverage without treating it as a model or deployment error", () => {
  const result = describeFailure({ SCORING_OUTCOME: "failure", SCORING_EXIT: "75" }, {
    ready: false, expectedSession: "2026-12-17", readyReferenceCount: 432, referenceCount: 503,
    minimumCoverage: 0.9, missingContext: ["XLC", "XLRE", "untrusted\nline"]
  });
  assert.equal(result, "Yahoo closing-price check failed for 2026-12-17: 432/503 stocks (85.9%; minimum 90%). Missing required market data: XLC, XLRE.");
});

test("does not assume Yahoo caused a non-readiness failure", () => {
  assert.match(describeFailure({ SCORING_OUTCOME: "failure", SCORING_PHASE: "strategic" }), /Long-horizon/);
  assert.match(describeFailure({ SNAPSHOT_OUTCOME: "failure", SNAPSHOT_PHASE: "verify" }), /validation/);
  assert.match(describeFailure({ LIVE_OUTCOME: "failure", DEPLOY_OUTCOME: "success" }), /verified live/);
  assert.match(describeFailure({ DEPLOY_OUTCOME: "failure", DEPLOY_RETRY_OUTCOME: "failure" }), /deployment failed/);
  assert.match(describeFailure({}), /could be classified/);
});

test("selects the latest evidence for this run and attempt only", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "market-pulse-failure-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const records = [["42", "1", "01"], ["42", "1", "02"], ["42", "2", "03"], ["43", "1", "04"]];
  records.forEach(([runId, runAttempt, second], i) => writeFileSync(join(directory, `price-readiness-1-${i}.json`),
    JSON.stringify({ runId, runAttempt, generatedAt: `2026-12-18T01:02:${second}Z`, readiness: { second } })));
  writeFileSync(join(directory, "price-readiness-1-5.json"), "invalid");
  assert.deepEqual(latestPriceReadiness(directory, { GITHUB_RUN_ID: "42", GITHUB_RUN_ATTEMPT: "1" }), { second: "02" });
  assert.equal(latestPriceReadiness(directory, {}), null);
});
