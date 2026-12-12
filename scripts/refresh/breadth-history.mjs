import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, renameSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const breadthFile = "data/market-breadth.json";
const methodology = "screened-stocks-eod-sma-50-200-v1";
const priceSource = "model_scorer_yahoo_history";
const whole = (value) => Number.isSafeInteger(value) && value >= 0;
const digest = (symbols) => createHash("sha256").update([...symbols].sort().join("\n")).digest("hex");
const timestamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value));
function isSession(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const day = new Date(value);
  return !Number.isNaN(+day) && day.toISOString().slice(0, 10) === value && day.getUTCDay() >= 1 && day.getUTCDay() <= 5;
}
export const emptyBreadth = () => ({ version: 1, methodology, sessions: [] });

export function breadthPoint(snapshot, provenance) {
  const m = snapshot?.marketDataStatus;
  if (m?.status !== "fresh" || m.source !== priceSource || m.staleDataReused !== false || !isSession(m.asOfDate)
      || m.asOfDate !== m.expectedAsOfDate || snapshot.model?.status !== "ready" || snapshot.model.asOfDate !== m.asOfDate
      || !Array.isArray(snapshot.opportunities) || !timestamp(snapshot.generatedAt)) return null;
  const stocks = new Map();
  let duplicateRows = 0, staleOrNoClose = 0, missing50 = 0, missing200 = 0, eligible = 0, above50 = 0, above200 = 0, aboveBoth = 0;
  const eligibleSymbols = [];
  for (const stock of snapshot.opportunities.filter((row) => row.type === "stock")) {
    if (typeof stock.symbol !== "string" || !stock.symbol.trim()) throw new Error("Screened stock has no symbol");
    const symbol = stock.symbol.trim().toUpperCase();
    if (stocks.has(symbol)) {
      const first = stocks.get(symbol);
      if (["modelAsOfDate", "priceDataDate", "close", "above50", "above200"].some((field) => stock[field] !== first[field])) {
        console.warn(`Skipping market breadth for ${m.asOfDate}: conflicting duplicate stock ${symbol}.`);
        return null;
      }
      duplicateRows++;
      continue;
    }
    stocks.set(symbol, stock);
    if (stock.modelAsOfDate !== m.asOfDate || (stock.priceDataDate != null && stock.priceDataDate !== m.asOfDate) || !Number.isFinite(stock.close) || stock.close <= 0) {
      staleOrNoClose++;
      continue;
    }
    const has50 = typeof stock.above50 === "boolean";
    const has200 = typeof stock.above200 === "boolean";
    if (!has50) missing50++;
    if (!has200) missing200++;
    if (!has50 || !has200) continue;
    eligibleSymbols.push(symbol);
    eligible++;
    above50 += Number(stock.above50);
    above200 += Number(stock.above200);
    aboveBoth += Number(stock.above50 && stock.above200);
  }
  // No denominator means no observation, not 0% breadth.
  if (!eligible) return null;
  return { date: m.asOfDate, screened: stocks.size, eligible, duplicateRows, staleOrNoClose, missing50, missing200,
    above50, above200, aboveBoth, screenedHash: digest(stocks.keys()), eligibleHash: digest(eligibleSymbols),
    snapshotAt: snapshot.generatedAt, ...provenance };
}

export function verifyBreadth(history) {
  if (history?.version !== 1 || history.methodology !== methodology || !Array.isArray(history.sessions)) throw new Error("Invalid breadth history version");
  let prev = "";
  for (const p of history.sessions) {
    const fields = ["screened", "eligible", "duplicateRows", "staleOrNoClose", "missing50", "missing200", "above50", "above200", "aboveBoth"];
    if (!isSession(p.date) || p.date <= prev || !fields.every((k) => whole(p[k])) || p.eligible === 0 || p.eligible > p.screened
      || p.aboveBoth > Math.min(p.above50, p.above200) || p.above50 + p.above200 - p.aboveBoth > p.eligible
      || p.screened - p.eligible - p.staleOrNoClose < Math.max(p.missing50, p.missing200)
      || p.screened - p.eligible - p.staleOrNoClose > p.missing50 + p.missing200
      || ![p.screenedHash, p.eligibleHash].every((hash) => /^[a-f0-9]{64}$/.test(hash))
      || !timestamp(p.snapshotAt) || !/^\d+$/.test(p.runId) || !["archive", "refresh"].includes(p.origin)
      || !/^[a-f0-9]{40}$/.test(p.commit)) throw new Error(`Invalid market breadth observation: ${p.date}`);
    prev = p.date;
  }
  return history;
}

export function addBreadthPoint(history, point) {
  verifyBreadth(history);
  if (!point || history.sessions.some((item) => item.date === point.date)) return history;
  return verifyBreadth({ ...history, sessions: [...history.sessions, point].sort((a, b) => a.date.localeCompare(b.date)) });
}

function persist(history) {
  verifyBreadth(history);
  const tmp = `${breadthFile}.${process.pid}.tmp`;
  // Keep the archive compact and diffs to one line per observed session.
  const { sessions, ...meta } = history;
  const header = JSON.stringify(meta, null, 2).replace(/\n}$/, ',\n  "sessions": [\n');
  writeFileSync(tmp, header + sessions.map((p) => `    ${JSON.stringify(p)}`).join(",\n") + "\n  ]\n}\n");
  renameSync(tmp, breadthFile);
}

function readJSON(file) { return JSON.parse(readFileSync(file, "utf8")); }
function git(args) { return execFileSync("git", args, { encoding: "utf8", maxBuffer: 25 * 1024 * 1024, stdio: ["ignore","pipe","pipe"] }).trim(); }

export function backfillBreadth() {
  const shas = git(["log", "--first-parent", "--reverse", "--format=%H", "--", "data/snapshot.json"]).split("\n");
  let history = emptyBreadth();
  for (const commit of shas) {
    let status;
    try {
      status = JSON.parse(git(["show", `${commit}:data/refresh-status.json`]));
    } catch { continue; } // Early snapshots have no matching run record.
    if (status.status !== "success" || (status.publishStatus && status.publishStatus !== "published") || !/^\d+$/.test(status.runId)) continue;
    const snapshot = JSON.parse(git(["show", `${commit}:data/snapshot.json`]));
    if (snapshot.generatedAt !== status.snapshotGeneratedAt || status.marketDataAsOfDate !== snapshot.marketDataStatus?.asOfDate) continue;
    history = addBreadthPoint(history, breadthPoint(snapshot, { origin: "archive", commit, runId: String(status.runId) }));
  }
  return history;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const mode = process.argv[2];
  if (mode === "--backfill") {
    const rebuilt = backfillBreadth();
    let current = emptyBreadth();
    try { current = verifyBreadth(readJSON(breadthFile)); } catch (error) { if (error.code !== "ENOENT") throw error; }
    for (const point of rebuilt.sessions) current = addBreadthPoint(current, point);
    persist(current);
    console.log(`Market breadth: ${current.sessions.length} archived and recorded sessions.`);
  } else if (mode === "--check") {
    verifyBreadth(readJSON(breadthFile));
  } else if (mode === "--record") {
    if (!process.env.GITHUB_RUN_ID) throw new Error("Record breadth from a verified GitHub Actions refresh.");
    const current = verifyBreadth(readJSON(breadthFile));
    const point = breadthPoint(readJSON("data/snapshot.json"), {
      origin: "refresh", commit: git(["rev-parse","HEAD"]), runId: process.env.GITHUB_RUN_ID
    });
    if (!point) {
      console.warn("::warning title=Market breadth not recorded::No eligible breadth observation in the verified stock snapshot. Prior history is unchanged.");
      process.exit(0);
    }
    const next = addBreadthPoint(current, point);
    if (next !== current) persist(next);
    console.log(`Market breadth ${point.date}: ${next === current ? "already recorded" : "recorded"} (${point.eligible}/${point.screened} eligible).`);
  } else {
    throw new Error("Usage: breadth-history.mjs --check | --record | --backfill");
  }
}
