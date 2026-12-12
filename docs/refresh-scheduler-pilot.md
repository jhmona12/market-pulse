# External refresh scheduler pilot

The Worker calls GitHub Actions. Scoring, verification, the last-good snapshot,
and Pages hosting remain on GitHub. The Worker uses the original event timestamp to derive the Pacific target.
Native Actions infer the date from the job clock and the configured Pacific cron; no publish is credited merely
because the dispatch was accepted.

## Launch in probe mode

1. Merge the workflow inputs to the default branch. Leave the GitHub repository
   variable `EXTERNAL_REFRESH_PILOT_TARGET` unset.
2. Use a Cloudflare Workers account. Create a short-lived fine-grained GitHub
   token restricted to this repository with **Actions: write** (no Contents or
   Pages write). The workflow itself retains its existing publication privileges.
   Enter it directly as the encrypted Worker secret `GITHUB_DISPATCH_TOKEN`;
   never commit it or pass it on a command line.
3. From the repo root, use `npx wrangler deploy --config infra/refresh-scheduler/wrangler.toml`
   and `npx wrangler secret put GITHUB_DISPATCH_TOKEN --config infra/refresh-scheduler/wrangler.toml`.
   Alternatively set the secret through the Cloudflare dashboard. This Worker
   exposes no HTTP route. The UTC triggers cover both offsets; the shared
   Pacific conversion ignores the extra events. Cron changes can take up to
   15 minutes to propagate.
4. Verify a scheduled **probe** in Worker logs and GitHub Actions. Record the
   Worker scheduled, dispatch and acceptance timestamps, the GitHub run ID
   (or correlate by target, mode and time), GitHub run creation and runner
   start. The probe has read-only contents access, no Pages environment, and
   no market-data or OpenAI requests. The native schedule still owns publishing.

## Run one live pilot after approval

1. Choose one future Pacific target, for example `2027-01-04-morning`. Deploy
   the Worker with `SCHEDULER_MODE=live` and `LIVE_PILOT_TARGET` set to that key.
   Set `EXTERNAL_REFRESH_PILOT_TARGET` to the same key in GitHub only once
   the Worker is ready. Only that target's native :17 job skips. Its :47
   fallback remains. The Worker probes future targets even if the setting is
   left in place. No other target changes.
2. Both publishing paths share the Pages queue. Immediately before deploying
   the pilot, the job reserves the target by pushing a non-overwritable,
   run-ID-tagged Git ref. A failure before that point leaves fallback eligible.
   If the ledger is missing but the reservation exists, the job checks for
   the exact run and target on live Pages. It skips if confirmed, and stops
   rather than guessing if Pages is stale or unavailable. Pilot deploy
   retries and failure-status deploys are disabled once publication may be
   ambiguous. Do not delete the reservation without determining the outcome.
3. Verify the GitHub run, the public target and run ID, live artifact freshness,
   and whether native fallback skipped. Record each timestamp. Morning cutoff
   is 07:30 and evening cutoff is 18:30 Pacific. Keep price and macro coverage
   separate from scheduler timing. Do not infer recurring reliability from
   one live run; recurring primary needs a separate decision.
4. To disarm, unset the GitHub key first and return the Worker to probe.
   This does not stop a job already in progress. Revoke the pilot token when
   retired; never log credentials or upstream response bodies.

## Roll recurring scheduling forward after a verified pilot

1. Review the pilot's real dispatch, refresh, and public dashboard, including
   its fallback outcome. Do not enable recurring while pilot evidence is unresolved.
2. Pick a **future Pacific date**. Keep GitHub's recurring enable switch off
   while deploying the Worker. Configure Worker `LIVE_RECURRING_FROM` and GitHub
   `EXTERNAL_REFRESH_RECURRING_FROM` with that same date. Verify the dispatch
   credential will remain valid through rollout. Use `SCHEDULER_MODE=recurring`
   only when deploying the new Worker code. Other UTC clock-offset invocations
   still skip. Leave one-off probe settings untouched.
3. After confirming the Worker deployment and dates, set GitHub Actions variable
   `EXTERNAL_REFRESH_RECURRING=true`. At or after the date, Cloudflare owns the
   :17 primary and GitHub :47 is still the fallback. The native :17 ownership
   preflight is read-only and outside Pages concurrency, so its no-op cannot
   displace a pending Cloudflare job. A failed preflight leaves :47 available.
   Ledger and reservation checks still run inside Pages concurrency. Keep the existing workflow,
   scoring, Pages, and cutoff monitor. Record the first morning and evening
   public run IDs and timing; do not silently interpret delayed/absent data as success.
4. To pause, set GitHub's recurring switch to false first, then return the
   Worker to probe. **Leave the start date**: it keeps the check for existing
   publish reservations in effect while native primaries resume. No new
   reservation is written by a rolled-back native refresh. Never remove or
   overwrite an unresolved reservation. Alert if a deployment was attempted
   but live Pages cannot identify its outcome. GitHub can replace pending work
   in a shared concurrency group, so avoid unrelated deployments near cutover.
