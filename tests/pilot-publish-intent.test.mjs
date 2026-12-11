import assert from "node:assert/strict";
import {test} from "node:test";
import {execFileSync} from "node:child_process";
import {mkdtempSync, rmSync, readFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {checkPublishIntent, claimPublishIntent} from "../scripts/refresh/pilot-publish-intent.mjs";

const key = "2026-12-11-morning";
const live = {refreshTargetKey: key, runId: "4321", status: "success", publishStatus: "published"};

test("actual Git remote: failed predeploy leaves no claim; confirmed Pages after lost ledger skips", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pilot-publish-"));
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  const exec = (args, cwd = dir) => execFileSync("git", args, {cwd, stdio:["ignore","pipe","pipe"], encoding:"utf8"});
  exec(["init", "--bare", "origin.git"]);
  exec(["clone", "origin.git", "primary"]);
  const primary = args => exec(args, join(dir, "primary"));
  primary(["-c","user.name=Test","-c","user.email=test@example.invalid","commit","--allow-empty","-m","initial"]);
  primary(["push","origin","HEAD"]);
  exec(["clone", "origin.git", "fallback"]);
  const fallback = args => exec(args, join(dir, "fallback"));
  const unexpectedFetch = () => assert.fail("No Pages fetch should be needed without a claim");
  assert.deepEqual(await checkPublishIntent(key, {git:fallback, fetchImpl:unexpectedFetch}), {alreadyLive:false});
  claimPublishIntent(key, "4321", {git:primary});
  const fetchImpl = async (url, options) => {
    assert.match(String(url), /refresh-status\.json\?verify=4321-/);
    assert.equal(options.cache, "no-store");
    return Response.json(live);
  };
  assert.deepEqual(await checkPublishIntent(key, {git:fallback, fetchImpl}), {alreadyLive:true, runId:"4321"});
  assert.throws(() => claimPublishIntent(key, "9876", {git:fallback}), /already has a publish intent/);
  for (const status of [{...live, runId:"9876"}, {...live, refreshTargetKey:"2026-12-10-evening"},
    {...live, publishStatus:"not_published"}]) {
    await assert.rejects(checkPublishIntent(key, {git:fallback, fetchImpl:async () => Response.json(status)}), /indeterminate/);
  }
  await assert.rejects(checkPublishIntent(key, {git:fallback, fetchImpl:async () => {throw new Error("timeout");}}), /indeterminate/);
  assert.deepEqual(await checkPublishIntent("2026-12-11-evening", {git:fallback, fetchImpl:unexpectedFetch}), {alreadyLive:false});
});

test("unknown remote state and malformed targets fail closed", async () => {
  await assert.rejects(checkPublishIntent(key, {git:() => {throw Object.assign(new Error(), {status:128});}}), /refusing/);
  assert.throws(() => claimPublishIntent("main", "4321"), /Invalid pilot target/);
});

test("workflow checks and records intent inside shared Pages queue before deploy; guard covers retries and recovery", () => {
  const workflow = readFileSync(new URL("../.github/workflows/refresh-data.yml", import.meta.url), "utf8");
  const entries = ["group: pages", "Reconcile prior pilot publish intent", "Upload Pages artifact",
    "Reserve the pilot target before deploying", "name: Deploy Pages", "Record confirmed publish in refresh ledger"];
  const offsets = entries.map(entry => workflow.indexOf(entry));
  assert.ok(offsets.every((offset,index)=>offset >= 0 && (index === 0 || offset > offsets[index-1])));
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  for (const step of ["Retry Deploy Pages", "Restore last verified dashboard artifacts after failure"]) {
    const text = workflow.split(`name: ${step}\n`)[1].split("\n      - name:")[0];
    assert.match(text, /outputs\.protected_slot != 'true'/);
  }
  assert.match(workflow.split("name: Restore last verified dashboard artifacts after failure\n")[1].split("\n      - name:")[0], /pilot_guard\.outcome != 'failure'/);
  assert.match(workflow.split("name: Deploy Pages\n")[1].split("\n")[0], /already_live != 'true'/);
});

test("suppressed native primary is filtered before joining shared Pages concurrency", () => {
  const workflow = readFileSync(new URL("../.github/workflows/refresh-data.yml", import.meta.url), "utf8");
  const [preflight, refresh] = workflow.split("  native_primary_preflight:\n")[1].split("\n  refresh:\n");
  assert.match(preflight, /github\.event_name == 'schedule' && startsWith\(github\.event\.schedule, '17 '\)/);
  assert.match(preflight, /contents: read/);
  assert.doesNotMatch(preflight, /^    concurrency:/m);
  const condition = refresh.split("    concurrency:")[0];
  assert.match(condition, /needs: native_primary_preflight/);
  assert.match(condition, /!cancelled\(\)/);
  assert.match(condition, /needs\.native_primary_preflight\.result == 'skipped'/);
  assert.match(condition, /needs\.native_primary_preflight\.outputs\.replaced_native_primary == 'false'/);
  assert.match(refresh, /group: pages[\s\S]*Sync latest default branch[\s\S]*Reconcile prior pilot publish intent/);
});
