import assert from "node:assert/strict";
import { test } from "node:test";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { externalRefreshSlot, checkExternalRefresh } from "../scripts/refresh/external-schedule.mjs";
import { dispatchScheduledRefresh } from "../infra/refresh-scheduler/worker.mjs";

const primaryCron = "17 0,12,13,23 * * *";
const winter = "2026-12-10T13:17:00.000Z";
const cases = [
  [winter, "2026-12-10-morning"],
  ["2026-12-11T00:17:00.000Z", "2026-12-10-evening"],
  ["2027-03-13T13:17:00.000Z", "2027-03-13-morning"],
  ["2027-03-14T12:17:00.000Z", "2027-03-14-morning"],
  ["2027-03-14T23:17:00.000Z", "2027-03-14-evening"],
  ["2027-11-07T13:17:00.000Z", "2027-11-07-morning"]
];

test("each real worker event maps to the original Pacific slot across DST and UTC midnight", () => {
  for (const [instant, key] of cases) assert.equal(externalRefreshSlot(instant).targetKey, key);
  for (const instant of ["2026-12-10T12:17:00.000Z", "2027-03-14T13:17:00.000Z",
    "2027-02-30T13:17:00.000Z", "2027-03-14T12:47:00.000Z", "broken"]) {
    assert.equal(externalRefreshSlot(instant), null);
  }
});

test("rejects mismatched keys, future dispatches, and replays beyond three hours", () => {
  const args = {timestamp: winter, expectedKey: cases[0][1], now: new Date("2026-12-10T13:19:00Z")};
  assert.equal(checkExternalRefresh(args).window, "morning");
  assert.throws(() => checkExternalRefresh({...args, expectedKey: "2026-12-09-morning"}), /Invalid/);
  assert.throws(() => checkExternalRefresh({...args, now: new Date("2026-12-10T13:10:00Z")}), /acceptance window/);
  assert.throws(() => checkExternalRefresh({...args, now: new Date("2026-12-10T16:18:00Z")}), /acceptance window/);
});

function gate(env, ledger) {
  const dir = mkdtempSync(join(tmpdir(), "market-pulse-gate-"));
  try {
    mkdirSync(join(dir, "scripts", "refresh"), {recursive:true});
    mkdirSync(join(dir, "data"));
    cpSync("scripts/check-refresh-window.mjs", join(dir, "scripts", "check-refresh-window.mjs"));
    cpSync("scripts/refresh/external-schedule.mjs", join(dir, "scripts", "refresh", "external-schedule.mjs"));
    if (ledger) writeFileSync(join(dir, "data", "refresh-ledger.json"), JSON.stringify(ledger));
    return spawnSync(process.execPath, ["scripts/check-refresh-window.mjs"], {
      cwd: dir, encoding: "utf8", env: {PATH: process.env.PATH,
        ACTUAL_START_UTC_OVERRIDE: "2026-12-10T13:50:00.000Z", ...env}
    });
  } finally { rmSync(dir, {recursive: true, force: true}); }
}

test("pilot flag hands off only primary slots; existing fallback and ordinary manual runs remain", () => {
  assert.match(gate({GITHUB_EVENT_NAME: "schedule", SCHEDULE: "17 5 * * *"}).stdout, /run_refresh=true/);
  const enabled = {GITHUB_EVENT_NAME: "schedule", EXTERNAL_REFRESH_PILOT_TARGET: cases[0][1]};
  assert.match(gate({...enabled, SCHEDULE: "17 5 * * *"}).stdout, /run_refresh=false/);
  assert.match(gate({...enabled, SCHEDULE: "47 5 * * *"}).stdout, /run_refresh=true/);
  assert.match(gate({...enabled, SCHEDULE: "17 5 * * *", ACTUAL_START_UTC_OVERRIDE:"2026-12-11T13:50:00Z"}).stdout, /run_refresh=true/);
  assert.match(gate({...enabled, SCHEDULE: "47 5 * * *"}).stdout, /protected_slot=true/);
  assert.match(gate({...enabled, GITHUB_EVENT_NAME: "workflow_dispatch"}).stdout, /refresh_target_key=manual/);
});

test("probe and disabled live never publish; enabled live credits exactly the scheduled ledger key", () => {
  const args = {GITHUB_EVENT_NAME: "workflow_dispatch", EXTERNAL_REFRESH_PILOT_TARGET: cases[0][1],
    EXTERNAL_SCHEDULED_UTC: winter, EXTERNAL_TARGET_KEY: cases[0][1]};
  assert.match(gate({...args, EXTERNAL_REFRESH_MODE:"probe"}).stdout, /run_refresh=false/);
  assert.match(gate({...args, EXTERNAL_REFRESH_MODE:"live", EXTERNAL_REFRESH_PILOT_TARGET:""}).stdout, /disabled/);
  const live = {...args, EXTERNAL_REFRESH_MODE:"live"};
  const output = gate(live);
  assert.equal(output.status, 0);
  assert.match(output.stdout, /run_refresh=true/);
  assert.match(output.stdout, /refresh_target_key=2026-12-10-morning/);
  const ledger = {successfulTargets: [{targetKey: cases[0][1], publishStatus: "published"}]};
  assert.match(gate(live, ledger).stdout, /already published/);
  assert.match(gate({GITHUB_EVENT_NAME:"schedule", SCHEDULE:"47 5 * * *"}, ledger).stdout, /run_refresh=false/);
  assert.notEqual(gate({...live, EXTERNAL_TARGET_KEY:"manual"}).status, 0);
});

test("worker authenticates one fixed dispatch, defaulting to a probe, and captures the run ID", async () => {
  const instant = Date.parse(winter);
  const logs = [];
  const fetchImpl = async (url, request) => {
    assert.match(url, /api\.github\.com\/repos\/jhmona12\/market-pulse\/actions\/workflows\/refresh-data\.yml\/dispatches$/);
    assert.equal(request.headers.Authorization, "Bearer fake-test-token");
    assert.equal(request.redirect, "manual");
    assert.deepEqual(JSON.parse(request.body), {ref:"main", inputs:{
      scheduler_mode:"probe", scheduled_utc:winter, target_key:cases[0][1]}});
    return new Response('{"workflow_run_id":123}', {status:200});
  };
  const result = await dispatchScheduledRefresh(instant, {GITHUB_DISPATCH_TOKEN:"fake-test-token"},
    {cron: primaryCron, fetchImpl, now: () => instant + 1000, log: (s) => logs.push(s)});
  assert.equal(result.runId, 123);
  assert.equal(result.mode, "probe");
  assert.ok(!logs.join(" ").includes("fake-test-token"));
});

test("worker skips inactive or expired events and does not blindly retry an unsuccessful POST", async () => {
  const instant = Date.parse(winter);
  let count = 0;
  const opts = {cron: primaryCron, fetchImpl: async () => {
    count++; return new Response("do not log upstream bodies", {status:403});
  }, log: () => {}, now: () => instant + 1000};
  const env = {GITHUB_DISPATCH_TOKEN:"fake-test-token", SCHEDULER_MODE:"live", LIVE_PILOT_TARGET:cases[0][1]};
  assert.equal((await dispatchScheduledRefresh(instant - 3600000, env, opts)).skipped, "outside Pacific primary slots");
  assert.match((await dispatchScheduledRefresh(instant, env, {...opts, now: () => instant + 1800000})).skipped, /fallback/);
  assert.equal(count, 0);
  await assert.rejects(dispatchScheduledRefresh(instant, env, opts), /HTTP 403/);
  assert.equal(count, 1);
});

test("ad-hoc slots are valid only for an isolated probe and never receive a refresh key", () => {
  const at = "2026-12-10T04:40:00.000Z";
  const result = gate({GITHUB_EVENT_NAME:"workflow_dispatch", EXTERNAL_REFRESH_PILOT_TARGET:cases[0][1],
    EXTERNAL_REFRESH_MODE:"probe", EXTERNAL_SCHEDULED_UTC:at, EXTERNAL_TARGET_KEY:"on-demand",
    ACTUAL_START_UTC_OVERRIDE:"2026-12-10T04:40:03.000Z"});
  assert.equal(result.status, 0);
  assert.match(result.stdout, /run_refresh=false/);
  assert.throws(() => checkExternalRefresh({timestamp:at,expectedKey:"on-demand",mode:"live",now:new Date(at)}));
});

test("one-off Worker accepts its dedicated cron only in the configured UTC minute and probe mode", async () => {
  const at = "2026-12-10T04:40:00.000Z";
  const instant = Date.parse(at);
  const fake = {SCHEDULER_MODE:"probe", ON_DEMAND_PROBE_UTC:at, GITHUB_DISPATCH_TOKEN:"fake"};
  let calls = 0;
  const opts = {cron: "40 4 10 12 *", now:() => instant + 1000,log:()=>{},fetchImpl:async (_url, request)=>{
    calls++;
    assert.deepEqual(JSON.parse(request.body).inputs,{scheduler_mode:"probe",scheduled_utc:at,target_key:"on-demand"});
    return new Response(null,{status:204});
  }};
  await dispatchScheduledRefresh(instant-60000,fake,opts);
  await dispatchScheduledRefresh(instant,{...fake,SCHEDULER_MODE:"live"},opts);
  assert.equal(calls,0);
  await dispatchScheduledRefresh(instant, fake, {...opts, cron: primaryCron});
  await dispatchScheduledRefresh(instant + 60_000, fake, opts);
  await dispatchScheduledRefresh(instant + 999, fake, opts);
  assert.equal(calls,1);
});


test("ordinary cron dispatches its canonical scheduled minute despite provider timestamp jitter", async () => {
  const instant = Date.parse(winter);
  const events = [];
  const token = "secret-for-test";
  const opts = {cron: primaryCron, now: () => instant + 60_500,
    log: (line) => events.push(JSON.parse(line)), fetchImpl: async (_url, req) => {
      assert.equal(JSON.parse(req.body).inputs.scheduled_utc, winter);
      return new Response('{"workflow_run_id":987}', {status: 200});
    }};
  const out = await dispatchScheduledRefresh(instant + 999, {GITHUB_DISPATCH_TOKEN: token}, opts);
  assert.equal(out.runId, 987);
  assert.deepEqual(events.map(x => x.event), ["cron_enter", "dispatch_start", "dispatch_accepted"]);
  assert.equal(events[0].rawScheduledMs, instant + 999);
  assert.equal(events[1].scheduledUtc, winter);
  assert.ok(!JSON.stringify(events).includes(token));
});

test("worker reports deliberate skips, missing secrets, and transport errors distinctly", async () => {
  const instant = Date.parse(winter);
  const events = [];
  const opts = {cron: primaryCron, now: () => instant + 1000,
    log: (line) => events.push(JSON.parse(line)), fetchImpl: async () => { throw new Error("test timeout"); }};
  await dispatchScheduledRefresh(instant - 3600000, {}, opts);
  assert.equal(events.at(-1).event, "dispatch_skipped");
  await assert.rejects(dispatchScheduledRefresh(instant, {}, opts), /Missing/);
  assert.equal(events.at(-1).event, "missing_github_secret");
  await assert.rejects(dispatchScheduledRefresh(instant, {GITHUB_DISPATCH_TOKEN:"fake"}, opts), /timeout/);
  assert.equal(events.at(-1).event, "dispatch_transport_error");
});

test("worker fails closed on redirects without following or retrying", async () => {
  const instant = Date.parse(winter);
  for (const status of [301, 302, 303, 307, 308]) {
    let sends = 0;
    const events = [];
    await assert.rejects(dispatchScheduledRefresh(instant, {GITHUB_DISPATCH_TOKEN: "fake"}, {
      cron: primaryCron, now: () => instant + 1000,
      log: (line) => events.push(JSON.parse(line)),
      fetchImpl: async (url, init) => {
        assert.equal(new URL(url).origin, "https://api.github.com");
        assert.equal(init.redirect, "manual");
        sends++;
        return new Response(null, {status, headers: {Location: "https://example.invalid/not-github"}});
      }
    }), new RegExp("HTTP " + status));
    assert.equal(sends, 1);
    assert.equal(events.at(-1).event, "dispatch_rejected");
    assert.equal(events.at(-1).status, status);
  }
});

test("a forgotten live Worker setting cannot publish a second date or window", async () => {
  const sent = [];
  for (const [utc] of cases) {
    const at = Date.parse(utc);
    await dispatchScheduledRefresh(at, {
      GITHUB_DISPATCH_TOKEN: "fake", SCHEDULER_MODE: "live", LIVE_PILOT_TARGET: cases[0][1]
    }, {cron: primaryCron, now: () => at + 1000, log: () => {}, fetchImpl: async (_url, request) => {
      sent.push(JSON.parse(request.body).inputs);
      return new Response(null, {status: 204});
    }});
  }
  assert.deepEqual(sent.filter(input => input.scheduler_mode === "live"), [
    {scheduler_mode: "live", scheduled_utc: winter, target_key: cases[0][1]}
  ]);
  assert.equal(sent.filter(input => input.scheduler_mode === "probe").length, cases.length - 1);
});

test("recurring primary starts on the configured Pacific date and leaves fallback enabled", () => {
  const env = {GITHUB_EVENT_NAME:"schedule", EXTERNAL_REFRESH_RECURRING:"true", EXTERNAL_REFRESH_RECURRING_FROM:"2026-12-11"};
  assert.match(gate({...env,SCHEDULE:"17 5 * * *"}).stdout, /replaced_native_primary=false/);
  const next = {...env,ACTUAL_START_UTC_OVERRIDE:"2026-12-11T13:50:00Z"};
  assert.match(gate({...next,SCHEDULE:"17 5 * * *"}).stdout, /replaced_native_primary=true/);
  assert.match(gate({...next,SCHEDULE:"47 5 * * *"}).stdout, /run_refresh=true/);
  assert.match(gate({...next,SCHEDULE:"47 5 * * *"}).stdout, /replaced_native_primary=false/);
  const rollback = gate({...next,SCHEDULE:"17 5 * * *",EXTERNAL_REFRESH_RECURRING:"false"}).stdout;
  assert.match(rollback,/run_refresh=true/);
  assert.match(rollback,/protected_slot=false/);
  assert.match(rollback,/check_publish_intent=true/);
});

test("recurring Worker requires its own valid start date and ignores off-window cron", async () => {
  const at = Date.parse("2026-12-11T13:17:00.000Z");
  const modes = [];
  const opts = {cron:primaryCron,now:()=>at+1000,log:()=>{},fetchImpl:async (_url, req)=>{
    modes.push(JSON.parse(req.body).inputs.scheduler_mode);
    return new Response(null,{status:204});
  }};
  const env = {SCHEDULER_MODE:"recurring",GITHUB_DISPATCH_TOKEN:"fake"};
  for (const from of [undefined, "2026-12-12", "2026-02-30", "2026-12-11"]) {
    await dispatchScheduledRefresh(at,{...env,LIVE_RECURRING_FROM:from},opts);
  }
  assert.deepEqual(modes,["probe","probe","probe","live"]);
});

test("pilot diagnostics separate configured mode from the actual dispatch", async () => {
  const time = Date.parse("2026-12-12T00:17:00Z");
  const token = "do-not-log-this-token";
  for (const [target, effectiveMode, modeReason] of [
    ["2026-12-11-evening", "live", "pilot_target_matches"],
    ["2026-12-12-evening", "probe", "pilot_target_not_matched"],
    [undefined, "probe", "pilot_target_not_matched"]
  ]) {
    const events = [];
    await dispatchScheduledRefresh(time, {
      SCHEDULER_MODE: "live", LIVE_PILOT_TARGET: target, GITHUB_DISPATCH_TOKEN: token
    }, {
      cron: primaryCron, now: () => time + 15_000,
      log: line => events.push(JSON.parse(line)),
      fetchImpl: async (_url, req) => {
        assert.equal(JSON.parse(req.body).inputs.scheduler_mode, effectiveMode);
        return new Response(null, {status: 204});
      }
    });
    assert.equal(events[0].configuredMode, "live");
    for (const event of events.slice(1)) {
      assert.equal(event.configuredMode, "live");
      assert.equal(event.effectiveMode, effectiveMode);
      assert.equal(event.modeReason, modeReason);
    }
    assert.ok(!JSON.stringify(events).includes(token));
  }
});
