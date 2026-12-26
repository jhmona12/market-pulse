import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildAiMemoInputPayload } from "../scripts/snapshot/ai-memo.mjs";
import { emptyResearchMemory, updateResearchMemory, buildPriorResearchMemory, sanitizeResearchMemory,
  MEMORY_FILE_BYTES, MEMORY_PROMPT_BYTES, MEMORY_FILE_ENTRIES, MEMORY_PROMPT_ENTRIES } from "../scripts/snapshot/research-memory.mjs";

const at = "2026-12-26T15:00:00.000Z";
const article = (id, date, overrides = {}) => ({
  title: "Dated research " + id, sourceName: "Institution " + id, url: "https://example.com/" + id,
  publishedAt: date, trust: "High", summary: "The source argues credit spreads could widen if refinancing conditions worsen.", ...overrides
});
function snapshot(generatedAt, professionalDrivers = [], overrides = {}) {
  return { generatedAt, marketDataStatus: { status: "fresh", staleDataReused: false, asOfDate: "2026-12-24", expectedAsOfDate: "2026-12-24" },
    model: { status: "ready", asOfDate: "2026-12-24" }, aiRecommendations: { status: "ready" },
    marketIntelligence: { professionalDrivers, officialMacro: { releases: [] } },
    sources: [], deeperRead: { cards: [] }, ...overrides };
}
function receipt(s, overrides = {}) {
  return { status: "success", publishStatus: "published", runId: "123", snapshotGeneratedAt: s.generatedAt,
    marketDataAsOfDate: s.marketDataStatus.asOfDate, ...overrides };
}
function add(prior, s) { return updateResearchMemory(prior,s,receipt(s)); }

test("memory changes only for a new matching successful publication and a fresh snapshot", () => {
  const s = snapshot(at, [article("new","2026-12-24T10:00:00Z")]);
  const empty = emptyResearchMemory();
  for (const bad of [{status:"failure"}, {publishStatus:"pending"}, {snapshotGeneratedAt:"2026-12-20T00:00:00Z"}, {runId:""}]) {
    assert.deepEqual(updateResearchMemory(empty,s,receipt(s,bad)),empty);
  }
  const stale = { ...s, marketDataStatus: {...s.marketDataStatus, status:"stale"} };
  assert.deepEqual(updateResearchMemory(empty,stale,receipt(stale)),empty);
  const saved=add(empty,s);
  assert.equal(saved.entries.length,1);
  assert.deepEqual(add(saved,s),saved);
  assert.deepEqual(add(saved,snapshot("2026-12-25T15:00:00Z",[article("older","2026-12-24")])),saved);
});

test("repeated editions do not reset source age; newer dated same-link edition supersedes the old finding", () => {
  const old=article("same","2026-12-12T09:00:00Z");
  let memory=add(emptyResearchMemory(),snapshot("2026-12-13T15:00:00Z",[old]));
  memory=add(memory,snapshot("2026-12-14T15:00:00Z",[old]));
  assert.equal(memory.entries.length,1);
  assert.equal(memory.entries[0].firstSeenAt,"2026-12-13T15:00:00.000Z");
  const revised={...old,summary:"An updated same-date source summary retains the caveat."};
  memory=add(memory,snapshot("2026-12-15T15:00:00Z",[revised]));
  assert.equal(memory.entries[0].finding,revised.summary);
  assert.equal(memory.entries[0].firstSeenAt,"2026-12-13T15:00:00.000Z");
  const expired=add(memory,snapshot("2027-01-05T15:00:00Z",[old]));
  assert.equal(expired.entries.length,0);
  const updated=article("same","2026-12-25T09:00:00Z",{summary:"The new dated report says financing conditions have improved."});
  memory=add(memory,snapshot(at,[updated]));
  assert.equal(memory.entries.length,1);
  assert.equal(memory.entries[0].publishedAt,"2026-12-25T09:00:00.000Z");
  assert.equal(memory.entries[0].finding,updated.summary);
});

test("includes only official ready releases and trusted date-and-link-backed sources", () => {
  const s=snapshot(at, [
    article("good","2026-12-25"),
    article("mid","2026-12-25",{trust:"Medium"}),
    article("none",null),
    article("future","2027-01-01"),
    article("invalid","2026-12-25",{url:"javascript:alert(1)"}),
    article("long","2026-12-25",{summary:"Too long. ".repeat(60)})
  ]);
  const official={status:"ready",releaseAt:"2026-12-11T13:30:00Z",sourceName:"BLS",sourceUrl:"https://bls.gov/ppi",event:"PPI",marketRead:"The index rose 0.2% during the reported month."};
  s.marketIntelligence.officialMacro.releases=[official,{...official,status:"error",sourceUrl:"https://bls.gov/error"}];
  const saved=add(emptyResearchMemory(),s);
  assert.equal(saved.entries.length,2);
  assert.deepEqual(saved.entries.map(e=>e.kind),["institutional_view","official_release"]);
});

test("remembers only currently source-linked normalized Deeper Read theses, not self-generated memory or trade calls", () => {
  const raw=article("deep","2026-12-22");
  const card={sourceRef:"S1",sourceRefs:["S1"],sourceName:raw.sourceName,url:raw.url,title:raw.title,publishedAt:raw.publishedAt,
    thesis:"The report argues costs may rise if credit supply tightens.",confidence:"Medium",marketReadThrough:"Monitor: bank lending standards.",
    variantAngle:"Inference: speculative future trade."};
  const s=snapshot(at,[],{sources:[{articles:[raw]}],deeperRead:{cards:[card,{...card,url:"https://example.com/unseen"},{...card,sourceRefs:[]}]}});
  const saved=add(emptyResearchMemory(),s);
  assert.equal(saved.entries.length,1);
  assert.equal(saved.entries[0].finding,card.thesis);
  assert.equal(saved.entries[0].monitor,card.marketReadThrough);
  assert.equal(saved.entries[0].variantAngle,undefined);
  assert.equal(add(emptyResearchMemory(),{...s,aiRecommendations:{status:"ai_error"}}).entries.length,0);
});

test("newest first, file and prompt hard byte caps, current evidence wins, no memory-only citation refs", () => {
  const items=Array.from({length:80},(_,i)=>article("item"+i,new Date(Date.parse(at)-i*60_000).toISOString(),
    {summary:"Évidence preserves dates, caveats, and uncertainty. ".repeat(7)}));
  const saved=add(emptyResearchMemory(),snapshot(at,items));
  assert.ok(saved.entries.length<=MEMORY_FILE_ENTRIES);
  assert.ok(Buffer.byteLength(JSON.stringify(saved)+"\n")<=MEMORY_FILE_BYTES);
  const current=[saved.entries[0].url];
  const prior=buildPriorResearchMemory(saved,{now:at,currentSources:current});
  assert.ok(prior.entries.length<=MEMORY_PROMPT_ENTRIES);
  assert.ok(Buffer.byteLength(JSON.stringify({priorResearchMemory:prior}))+1<=MEMORY_PROMPT_BYTES);
  assert.ok(prior.entries.every(e=>e.url!==current[0]));
  assert.ok(prior.entries.every((e,i)=>!i||Date.parse(prior.entries[i-1].publishedAt)>=Date.parse(e.publishedAt)));
  assert.match(prior.note,/not current market evidence/);
  assert.match(prior.note,/not a current sourceRef/);
  assert.equal(buildPriorResearchMemory(saved,{now:"2027-04-01T00:00:00Z"}),null);
  assert.equal(buildPriorResearchMemory({version:99,entries:[]},{now:at}),null);
});

test("optional memory adds only a bounded historical field; fresh memo context is identical", () => {
  const fixture=JSON.parse(readFileSync(new URL("./fixtures/ai-memo-context.json",import.meta.url)));
  const args={...fixture,generatedAt:at,compactCandidate:x=>x};
  const base=buildAiMemoInputPayload(args);
  const saved=add(emptyResearchMemory(),snapshot(at,[article("good","2026-12-24")]));
  const prior=buildPriorResearchMemory(saved,{now:at});
  const withMemory=buildAiMemoInputPayload({...args,priorResearchMemory:prior});
  assert.deepEqual(withMemory.priorResearchMemory,prior);
  delete withMemory.priorResearchMemory;
  assert.deepEqual(withMemory,base);
  assert.deepEqual(buildAiMemoInputPayload({...args,priorResearchMemory:null}),base);
  assert.deepEqual(buildAiMemoInputPayload({...args,priorResearchMemory:{entries:[{finding:"x".repeat(MEMORY_PROMPT_BYTES)}]}}),base);
  assert.doesNotThrow(()=>sanitizeResearchMemory(JSON.parse(readFileSync(new URL("../data/research-memory.json",import.meta.url)))));
});

test("workflow persists optional memory only after confirmed live publication", () => {
  const w=readFileSync(new URL("../.github/workflows/refresh-data.yml",import.meta.url),"utf8");
  const pos=w.indexOf("name: Retain research memory after live verification"), probe=w.indexOf("name: Probe live Pages status"), commit=w.indexOf("name: Commit published refresh outputs");
  assert.ok(probe>=0 && pos>probe && commit>pos);
  const stage=w.slice(pos,commit);
  assert.match(stage,/steps\.live_pages\.outputs\.live_confirmed == 'true'/);
  assert.match(stage,/continue-on-error: true/);
  assert.match(w.slice(commit),/git add data\/research-memory\.json/);
});
