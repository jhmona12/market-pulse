# External refresh scheduler pilot

The Worker calls GitHub Actions. Scoring, verification, the last-good snapshot,
and Pages hosting remain on GitHub. Both providers use the original trigger time
to derive the Pacific morning/evening target; no publish is credited merely
because the dispatch was accepted.

## Launch in probe mode

1. Merge the workflow inputs to the default branch. Leave the GitHub repository
   variable `EXTERNAL_REFRESH_PRIMARY` unset (or `false`).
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

## Switch primary and measure

1. Deploy with `SCHEDULER_MODE=live` (change the deployment configuration).
   Set repository variable `EXTERNAL_REFRESH_PRIMARY=true` once the live Worker
   is ready. Only the native :17 runs skip; the :47 runs retain the same target
   and remain the fallback. Live dispatches received while the variable is
   off skip safely. The existing Pages concurrency gate and ledger prevent
   a completed target from being refreshed again.
2. For 20 successive Pacific target windows, record trigger → dispatch →
   GitHub run created → runner start → verified public publish. Use the
   matching ledger entry's confirmation timestamp (`statusGeneratedAt`) and
   verify the live artifact; a skipped or probe run is not published.
   Morning cutoff is 07:30 and evening cutoff is 18:30 Pacific. Count misses
   even if a catch-up later succeeds. Track which provider supplied the
   success and price readiness and macro coverage separately. Aim for 19 of
   20 on time; investigate repeated dispatch-to-run delays before considering
   moving compute. Do not classify a late snapshot as a timely historical
   source observation.
3. To roll back, unset the repository variable first, then return the Worker
   to probe or disable its triggers. Native :17 and :47 refreshes resume.
   Changing a variable does not stop a run already in progress. Revoke the
   pilot token if the Worker is retired. Do not log credentials or upstream
   response bodies.
