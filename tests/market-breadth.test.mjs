import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { addBreadthPoint, breadthPoint, emptyBreadth, verifyBreadth } from "../scripts/refresh/breadth-history.mjs";
import { breadthSegments, visibleBreadth, renderMarketBreadth } from "../src/dashboard/market-breadth.js";

const date = "2026-12-11";
const stock = (symbol, above50, above200, extras = {}) => ({
  symbol, type: "stock", close: 50, modelAsOfDate: date, above50, above200, ...extras
});
const snapshot = (opportunities) => ({
  generatedAt: "2026-12-12T13:50:30.000Z", model: { status: "ready", asOfDate: date },
  marketDataStatus: { status: "fresh", source: "model_scorer_yahoo_history", asOfDate: date, expectedAsOfDate: date, staleDataReused: false },
  opportunities
});
const provenance = { origin: "refresh", runId: "10", commit: "a".repeat(40) };
const file = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("uses a shared denominator excluding ETFs, stale closes, and unknown averages", () => {
  const rows = [
    stock("A",true,true), stock("B",false,true), stock("C",true,false), stock("D",false,false),
    stock("E",null,false), stock("F",true,undefined), stock("G",false,false,{priceDataDate:"2026-12-10"}),
    stock("H",false,false,{close:null}), stock("QQQ",true,true,{type:"etf"})
  ];
  const p = breadthPoint(snapshot(rows),provenance);
  assert.deepEqual([p.screened,p.eligible,p.staleOrNoClose,p.missing50,p.missing200,p.above50,p.above200,p.aboveBoth],[8,4,2,1,1,2,2,1]);
  assert.notEqual(p.screenedHash,p.eligibleHash);
  assert.equal(p.screenedHash,breadthPoint(snapshot(rows.reverse()),provenance).screenedHash);
});

test("repeats never overwrite history and impossible intersections fail verification", () => {
  const p = breadthPoint(snapshot([stock("A",true,true)]),provenance);
  const h = addBreadthPoint(emptyBreadth(),p);
  const repeat = breadthPoint(snapshot([stock("A",false,false)]),{...provenance,runId:"11"});
  assert.strictEqual(addBreadthPoint(h,repeat),h);
  assert.throws(() => verifyBreadth({...h,sessions:[{...p,above50:0}]}),/Invalid market breadth/);
});

test("stale snapshots, all-unknown data, and conflicting duplicates do not make points", () => {
  const a = stock("A",true,true);
  const s = snapshot([a]);
  assert.equal(breadthPoint({...s,marketDataStatus:{...s.marketDataStatus,staleDataReused:true}},provenance),null);
  assert.equal(breadthPoint(snapshot([stock("A",null,true)]),provenance),null);
  assert.equal(breadthPoint(snapshot([a,{...a,above50:false}]),provenance),null);
  assert.equal(breadthPoint(snapshot([a,{...a,symbol:"a"}]),provenance).duplicateRows,1);
});

test("skips an unobserved weekday or small screen in the line but preserves all points", () => {
  const points = ["2026-12-04","2026-12-07","2026-12-08","2026-12-09","2026-12-11"].map((date,i)=>({
    date,eligible:i===2?36:500,screened:i===2?36:500,above50:20,above200:20,aboveBoth:15
  }));
  assert.deepEqual(breadthSegments(points),[[points[0],points[1]],[points[3]],[points[4]]]);
  assert.deepEqual(visibleBreadth(points,3),points.slice(-2));
});

test("the real ledger and local renderer display 148 sessions and the latest figures", () => {
  const h=verifyBreadth(JSON.parse(file("data/market-breadth.json")));
  assert.ok(h.sessions.length>=148);
  assert.ok(h.sessions.some(p=>p.date===date && p.eligible===500 && p.aboveBoth===170));
  const parts=new Map(["[data-breadth-range]","[data-breadth-plot]","[data-breadth-legend]","tbody","[data-breadth-summary]"]
    .map(key=>[key,{innerHTML:"",textContent:"",clientWidth:368}]));
  const range=parts.get("[data-breadth-range]");
  range.value="all";
  range.addEventListener=()=>{};
  renderMarketBreadth({querySelector:key=>parts.get(key)}, h.sessions, null);
  assert.match(parts.get("[data-breadth-plot]").innerHTML,/viewBox="0 0 368 220"/);
  assert.match(parts.get("[data-breadth-plot]").innerHTML,/2026-07-27 .*small screen/);
  assert.equal((parts.get("tbody").innerHTML.match(/<tr>/g)||[]).length,h.sessions.length);
});

test("the workflow records after verification and includes the ledger in both publish paths", () => {
  const workflow=file(".github/workflows/refresh-data.yml");
  assert.ok(workflow.indexOf("Refresh and verify snapshot")<workflow.indexOf("Record verified market breadth"));
  assert.ok(workflow.indexOf("Record verified market breadth")<workflow.indexOf("Prepare static site"));
  assert.equal(workflow.match(/cp data\/market-breadth\.json public\/data\/market-breadth\.json/g)?.length,2);
  assert.match(workflow,/git add data\/snapshot\.json data\/market-breadth\.json/);
  assert.match(file(".github/workflows/pages.yml"),/cp data\/market-breadth\.json public\/data\/market-breadth\.json/);
});

test("the actual recorder appends once across repeated runs in an isolated checkout", (t) => {
  const cwd=mkdtempSync(join(tmpdir(),"breadth-workflow-"));
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>assert.equal(spawnSync("git",args,{cwd,encoding:"utf8"}).status,0);
  git("init","-q");
  git("-c","user.name=Fixture","-c","user.email=fixture@example.invalid","commit","--allow-empty","-m","fixture");
  mkdirSync(join(cwd,"data"));
  writeFileSync(join(cwd,"data","snapshot.json"),JSON.stringify(snapshot([stock("A",true,true)])));
  const path=join(cwd,"data","market-breadth.json");
  writeFileSync(path,JSON.stringify(emptyBreadth()));
  const script=fileURLToPath(new URL("../scripts/refresh/breadth-history.mjs",import.meta.url));
  const record=(run)=>spawnSync(process.execPath,[script,"--record"],{cwd,env:{...process.env,GITHUB_RUN_ID:run},encoding:"utf8"});
  assert.equal(record("101").status,0);
  const first=readFileSync(path,"utf8");
  assert.equal(verifyBreadth(JSON.parse(first)).sessions[0].runId,"101");
  assert.equal(record("102").status,0);
  assert.equal(readFileSync(path,"utf8"),first);
});
