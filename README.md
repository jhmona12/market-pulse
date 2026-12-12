# Market Pulse

Market Pulse is a static market research dashboard for scheduled personal market reviews. It combines macro data, public market commentary, sector performance, and momentum screens into a hedge-fund-style research note, with redundant refresh attempts shortly after 5 AM and 4 PM Pacific plus live-site monitoring for stale publishes.

The project is built to run cheaply with free data sources. It is not an intraday trading terminal and it is not financial advice.

## How It Works

```mermaid
flowchart TD
  schedule[".github/workflows/refresh-data.yml<br/>Redundant 5 AM + 4 PM PT attempts"] --> gate["scripts/check-refresh-window.mjs<br/>Pacific window gate + idempotency check"]
  ledger["data/refresh-ledger.json<br/>Successful morning/evening refresh ledger"] --> gate
  gate --> preflight["Node + Python unit tests<br/>Fail before external data/AI requests"]
  preflight --> calendar["scripts/update-macro-calendar.mjs<br/>Official release calendar"]
  calendar --> scorerRetry["scripts/refresh/run-model-scoring.mjs<br/>Retries only the failed scoring phase"]
  scorerRetry --> scorer["scripts/modeling/score_live_rank_model.py<br/>Validates EOD readiness, then scores both models"]

  modelFiles["models/rank/* + models/long-horizon/*<br/>Committed models, metadata, explainability"] --> scorer
  universe["config/universe.json<br/>ETF universe and fallback stocks"] --> scorer
  scorer --> modelScores["data/model-rank-scores*.json<br/>Tactical + strategic rankings, ignored by git"]
  scorer --> referenceCache["data/cache/model-reference-cache.json<br/>Daily S&P 500 reference cache, ignored by git"]

  scorer --> refresh["scripts/update-data.mjs<br/>Builds the market briefing after both scorers pass"]
  sourceParser["scripts/ingest/sources.mjs<br/>Markdown, RSS, HTML article extraction"] --> refresh
  redditParser["scripts/ingest/reddit.mjs<br/>Reddit JSON/RSS normalization"] --> refresh
  aiMemoBuilder["scripts/snapshot/ai-memo.mjs<br/>AI memo payload + response schema"] --> refresh
  schemas["schemas/*.schema.json<br/>Dashboard JSON contracts"] --> refresh
  newsSources["config/news-sources.md<br/>Research and news source registry"] --> refresh
  aiPrompt["config/ai-recommendation-prompt.md<br/>AI memo instructions"] --> refresh
  universe --> refresh
  modelScores --> refresh
  referenceCache --> refresh
  freeData["Free public data<br/>Yahoo Finance charts, FRED CSVs, source landing pages"] --> refresh

  refresh --> snapshot["data/snapshot.json<br/>Briefing, tactical book, market intelligence, macro, source tape"]
  refresh --> scorebook["data/model-scorebook.json<br/>Tactical Book full S&P 500 scoreboard"]
  refresh --> monitoring["data/model-monitoring.json<br/>Lab top-decile monitor"]
  refresh --> longResearch["data/long-horizon-research.json<br/>Strategic Book one-year model lens"]
  refresh --> runtimeCache["data/cache/*<br/>Runtime caches, ignored by git"]
  gate --> refreshStatus["data/refresh-status.json<br/>Last run status, publish state, delay, model date, row counts"]
  pages --> publishCheck["Refresh workflow<br/>Deploy + required live status and artifact checks"]
  publishCheck --> ledger
  monitor[".github/workflows/monitor-refresh.yml<br/>Missed-run + stale-site dead-man check"] --> ledger
  monitor --> pages

  snapshot --> command["Browser decision layer<br/>Command Center, action queue, contradictions"]
  command --> pages["GitHub Pages static site"]
  scorebook --> pages
  monitoring --> pages
  longResearch --> pages
  refreshStatus --> pages
  ledger --> pages
  appFiles["index.html + app.js + src/dashboard/* + styles.css<br/>Browser dashboard UI"] --> pages
  runtime["config/runtime.json<br/>Optional private Ticker Lab backend URL"] --> pages
  pages --> browser["Laptop or mobile browser<br/>Today, Tactical, Strategic, Research, Lab"]

  browser -. optional private scoring .-> tickerUi["Lab<br/>Ticker Lab"]
  tickerUi -. POST /api/ticker-lab/score .-> backend["scripts/local-dashboard-server.mjs<br/>Local or hosted private API"]
  backend --> scorer
  referenceCache --> backend
  backend --> tickerOutput["data/ticker-lab/*<br/>Private ticker scoring output, ignored by git"]
  tickerOutput --> tickerUi
```

## What It Does

- Summarizes the current market setup in a Command Center built around stance, action queue, what changed, risk radar, contradictions, portfolio shape, and retail sentiment.
- Screens S&P 500 constituents and a curated ETF universe for momentum setups.
- Scores current S&P 500 stocks with a production XGBoost learning-to-rank model.
- Organizes the web UI into five primary views: Today, Tactical, Strategic, Research, and Lab. The Today view stays concise; detailed AI calls and model diagnostics live with the book they support.
- Publishes a full S&P 500 Model Scoreboard inside the Tactical Book with every scored company ranked from highest model score to lowest.
- Tags top-ranked names by setup type, separating clean momentum from model-ranked rebound watches that are not yet momentum-confirmed.
- Shows a volatility-adjusted rebound activation price for high-ranked broken-trend names when the model likes the setup but price action still needs confirmation.
- Tracks sector performance using major sector ETF proxies.
- Pulls macro indicators from public FRED CSV endpoints.
- Scrapes a rolling macro calendar for market-moving events such as CPI, payrolls, PPI, GDP, PCE, and FOMC dates.
- After a scheduled official macro release has occurred, pulls the primary release page directly when a parser is configured. Employment Situation, CPI, PPI, GDP, and Personal Income/PCE pages are seeded, with targeted BLS parsers extracting jobs, inflation, internals, revisions, and market-relevant details.
- Ingests public research and commentary sources listed in `config/news-sources.md`.
- Discovers recent articles from source landing pages and RSS feeds, prioritizes newer dated articles, and builds a top-of-report market intelligence tape.
- Tracks professional market drivers, earnings calendars, earnings-linked daily movers, Yahoo Finance mover screens, and Reddit ticker attention as separate inputs.
- Optionally generates an AI Strategy Memo that combines article commentary, macro context, sector behavior, model rankings, and momentum data. Deterministic code then restores exact model mechanics, conviction tiers, macro evidence, and risk fields before publication.
- Adds a Deeper Read section that uses AI to surface differentiated source analysis from the last 7 days. Candidates must include substantive source text; RSS headlines alone are excluded so the AI cannot manufacture a thesis from a title.
- Keeps the Today view decision-first: Command Center first, Market Read second, evidence tape below it, and detailed scoreboards/diagnostics in their own tabs.
- Enriches model candidates with company descriptions, market caps, investor relations links, earnings context, and recent ticker-specific news where free sources are available.
- Uses AI to draft a two-sentence Daily Read narrative when it clears local quality checks; source-grounded market bullets, catalysts, breadth, and model evidence remain deterministic.
- Shows a Stay Away section based on the lowest-ranked model names and weakest sector clusters, framed as risk control rather than short-sale advice.
- Refuses to silently reuse stale model rankings or stale technical tape; the dashboard reads `refresh-status.json` and shows a visible header/banner warning when the latest scheduled run failed.
- Recomputes the header health badge whenever either the snapshot or refresh-status request completes, so asynchronous fetch order cannot create a false `Snapshot mismatch` warning.

## Live Site

The dashboard is designed to be published as a static GitHub Pages site:

```text
https://jhmona12.github.io/market-pulse/
```

The site reads from `data/snapshot.json` for the Today briefing, tactical cards, AI memo, market intelligence, macro, and source tape; `data/model-scorebook.json` for the Tactical scoreboard; `data/long-horizon-research.json` for the Strategic book; and `data/model-monitoring.json` for the Lab monitor. When those files change, the public page reflects the latest generated market snapshot after GitHub Pages redeploys.

Ticker Lab lives in the Lab view. Scoring requires a separate private model API because GitHub Pages can only serve static files. The browser reads the API base URL from `config/runtime.json`.

## Freshness Guardrails

Market Pulse is designed to fail visibly rather than publish stale data as if it were current.

- The model scorer checks the latest price date before writing live ranks. It expects the latest completed U.S. market session under its calendar rules (with a 2 PM Pacific availability buffer on trading days). It requires every market/sector context ETF and at least 90% of current S&P 500 histories on that session before feature assembly. Remaining stale stocks are retried even after meeting that minimum. Only current, unique symbol rows with complete finite model features are scored, and at least 90% of the reference universe must remain scorable. Set `EXPECTED_MARKET_DATA_DATE=YYYY-MM-DD` only for an intentional diagnostic override, not to bypass a failed refresh.
- A partially settled Yahoo session is never selected merely because it is the maximum date. The scorer retries only stale context or stock histories, then emits exact context and coverage diagnostics if the expected cross-section is still unavailable. Incomplete tactical prices/features exit with code `75`; the workflow waits 15 minutes before its second and final model attempt. Other failures retain the 90-second retry, and a successful tactical phase is not repeated for a strategic-only failure. The model step remains capped at 35 minutes. A longer wait mitigates delayed data; it cannot guarantee provider availability.
- Daily bars use Yahoo's exchange timezone. Adjusted prices must be present and finite; a raw quote is not substituted for a missing adjusted close. Stale-history retries alternate the two Yahoo chart endpoints within the existing retry budget. They are the same provider, not independent data sources. Each readiness check retains timestamp/price/rejection evidence in ignored `data/diagnostics/` files; Actions uploads them as `price-readiness-<run>-<attempt>` artifacts for 14 days, including on failure. See [refresh operations](docs/refresh-operations.md).
- The model scorer also writes the dashboard technical tape: scoreboard trailing returns, 60-day beta, momentum stop-sell levels, market-strip ETFs, and sector ETF performance. The dashboard reuses that same fresh price pass instead of making a second large Yahoo request that can be rate-limited.
- Strategic and tactical views reuse the tactical scorebook's beta and calendar-lookback return fields. The long-horizon artifact contributes its rank, score, percentile, reasons, and risk flags, so a shared return label cannot show two different calculations.
- `scripts/update-data.mjs` rejects stale `data/model-rank-scores.json` unless `ALLOW_STALE_MODEL_DATA=1` is explicitly set. If model data is stale or missing, model-ranked single-name recommendations are not generated from it.
- Fresh Yahoo chart history must be available through the expected close date before technical metrics are shown. If Yahoo is rate-limited or returns an old close, the dashboard does not reuse the prior snapshot's technical tape.
- The scheduled workflow stops before briefing assembly if either required model phase fails. It does not publish a news-only refresh as a successful full run. When the builder is run independently, its degraded output omits unavailable technical fields; that is not equivalent to passing the scheduled publication gates.
- The public dashboard includes a warning banner when price/technical data or model rankings are stale, missing, or unavailable.
- The private Ticker Lab refuses stale S&P 500 reference caches and rejects external tickers whose fetched price history is older than the current reference date.

## Local Use

This project has no required npm install step.

Start a local static server from the project root:

```bash
python3 -m http.server 4173
```

Then open:

```text
http://localhost:4173
```

For the private Ticker Lab, start the local API server instead:

```bash
npm run dev:local
```

Equivalent direct command:

```bash
node scripts/local-dashboard-server.mjs
```

Then open:

```text
http://localhost:4173
```

The Ticker Lab section is available in the Lab view. It can score tickers when it can reach either the same-origin local API from `npm run dev:local` or a hosted backend configured in `config/runtime.json`.

If port `4173` is already in use for the static server, choose another port:

```bash
python3 -m http.server 4174
```

For the local Ticker Lab API, set `PORT`:

```bash
PORT=4174 npm run dev:local
```

## Refreshing Data

GitHub Actions runs the full refresh from `.github/workflows/refresh-data.yml`. Because GitHub's scheduled runner is best-effort and can delay or drop individual scheduled runs, the workflow uses two attempts for each target window: shortly after 5 AM Pacific and shortly after 4 PM Pacific, with a 30-minute backup attempt for each. `scripts/check-refresh-window.mjs` checks `data/refresh-ledger.json` first and only treats `data/refresh-status.json` as a fallback when it explicitly says `publishStatus: "published"`, so a data-generation success cannot block a backup retry if GitHub Pages publication failed.

For briefing assembly only, using already-generated model inputs:

```bash
node scripts/update-data.mjs
```

This command does not run either model or update the release calendar. `npm run refresh` updates the calendar and briefing, but also does not score the models. For a complete local refresh, use the sequence below. Neither local path publishes to GitHub Pages by itself.

The full refresh pipeline:

- Reads source URLs from `config/news-sources.md`
- Fetches source landing pages and discovers likely research/commentary articles
- Extracts article titles, summaries, excerpts, and publication dates when available
- Parses RSS feeds when a source exposes cleaner structured headlines than a static landing page
- Requires source articles to have a publication date within the freshness window, 30 days by default, before they can appear in the Source Tape or feed the AI/source briefing
- Builds `marketIntelligence` with rolling 24-hour professional drivers, important older context, earnings movers, market movers, and Reddit sentiment
- Treats Reddit / WallStreetBets as attention and sentiment only, separated from professional commentary
- Pulls Reddit through the OAuth API when `REDDIT_CLIENT_ID` and `REDDIT_CLIENT_SECRET` are configured; otherwise it uses the WallStreetBets `hot` RSS feed with an alternate-host fallback. Live posts must fall within the trailing 24 hours. Actual transport determines the metric label: any RSS content makes the sample unranked recent mentions, without vote/comment metrics, even if credentials were configured.
- Writes `data/cache/reddit-tape-cache.json` only when a clean Reddit ticker sample is extracted, then uses that last-good sample for up to 24 hours if the next refresh is blocked; cached sentiment is explicitly labeled as cached in the briefing
- Filters low-signal source items such as media-industry meta stories, publisher staffing announcements, and earnings-only single-company headlines before they can influence the market-driver stack or Daily Read
- Builds a deterministic decision layer in the browser that turns the snapshot into stance, action queue, contradiction flags, sector/portfolio concentration, and retail-overlap checks
- Reuses the fresh technical tape exported by `scripts/modeling/score_live_rank_model.py`; the builder leaves unavailable technical values empty rather than reusing stale data. The scheduled workflow requires successful model scoring before running this stage.
- Pulls S&P 500 constituents from Wikipedia when available
- Adds ETFs from `config/universe.json`
- Lets the Python scorer fetch delayed/end-of-day chart history from Yahoo Finance's public chart endpoint
- Pulls selected macro series from FRED
- Refreshes `data/macro-calendar.json` with the next six months of macro release dates from FRED release calendars, BEA's release schedule, and the Fed's FOMC calendar
- Pulls same-day or recent official macro releases from primary-source pages once scheduled releases have occurred
- Computes momentum, trend, breadth, RSI, volume, relative-strength metrics, stop prices, activation prices, and sector/market technical rows in Python
- Reads `data/model-rank-scores.json` when available and promotes the XGBoost model rank as the primary single-name score
- Adds setup tags from the model scorer, including `Momentum Confirmed`, `Model Rebound Watch`, and `Not Momentum Confirmed`
- Adds a rebound activation price for qualifying rebound-watch names, calculated as `current close x (1 + 0.75 x 20-day realized daily volatility)`, with volatility expressed as a decimal daily return
- Adds a stop-sell price for all current top-decile model names, plus other surfaced non-confirmed model candidates, during the model scorer's fresh price-history pass so the briefing builder does not make a second Yahoo request for the same names
- Writes `data/cache/model-reference-cache.json` during the model scoring step so ad hoc Ticker Lab requests can reuse the daily S&P 500 reference universe
- Re-scores the same fresh S&P 500 feature cache with the tuned 252-day model so `data/long-horizon-research.json` can show a full searchable Strategic Book without making a second Yahoo history pass
- Writes fresh market-strip and sector-performance rows during the model scoring step so the dashboard has complete technical sections even when the later briefing builder avoids another large price-history fetch
- Writes `data/model-scorebook.json` with every model-scored S&P 500 company, including rank, company metadata, market cap, model score, percentile, 60-day beta to SPY, trailing 7D, 14D, 30D, 60D, 90D calendar-lookback returns, and YTD return when fresh price history is available
- Updates `data/cache/market-cap-cache.json` from free public quote data and reuses recent values to keep the daily job reliable
- Enriches the top model candidates with company context from Nasdaq, company investor relations pages, and Yahoo Finance news RSS
- Builds a lowest-ranked model book for the Stay Away section
- Writes the dashboard snapshot to `data/snapshot.json`

For a complete local refresh after [Python environment setup](#modeling-pipeline), run these commands in order and stop if any command fails. Node 24 and the activated model environment must be on `PATH`:

```bash
source .venv-model/bin/activate
npm test
python -m unittest discover -s tests -p 'test_*.py'
npm run refresh:calendar
node scripts/refresh/run-model-scoring.mjs
node scripts/refresh/run-snapshot-refresh.mjs
```

The scoring wrapper uses the same phase-aware retries as Actions. The snapshot wrapper assembles the briefing and runs full project verification. These commands update local outputs only; successful refresh status, deployment confirmation, and publication-ledger updates belong to the hosted workflow.

To run only the two model scorers without the outer retry wrapper:

```bash
npm run score:models
```

`data/model-rank-scores.json` and `data/model-rank-scores-long-horizon.json` are intermediate files and are ignored by git. The generated `data/snapshot.json` contains the briefing, tactical-card, market-intelligence, macro, and source-tape data needed by the static site. The generated `data/model-scorebook.json` powers the Tactical scoreboard. The generated `data/long-horizon-research.json` powers the Strategic book. The generated `data/model-monitoring.json` powers the Lab monitor. Runtime caches now live under ignored `data/cache/` and are restored/saved by GitHub Actions cache rather than committed as dashboard artifacts.

Some current constituents may be fetched but not scored if they do not have enough clean trailing data to populate every required feature. The scorer records those symbols in the snapshot model metadata.

For a faster test run:

```bash
SKIP_AI=1 MAX_TICKERS=80 SNAPSHOT_OUTPUT=data/snapshot.dev.json node scripts/update-data.mjs
```

Useful source-ingestion knobs:

```bash
SOURCE_ARTICLES_PER_SOURCE=3
SOURCE_ARTICLE_CANDIDATES=10
COMPANY_CONTEXT_COUNT=12
```

## Verification And Tests

The main verification command is:

```bash
npm run verify
```

It runs JavaScript syntax checks, Python compile checks, Node fixture tests, Python model-readiness unit tests, dashboard JSON schema validation, freshness/rank/stop/activation assertions, and workflow contract checks. The fast Node fixture tests can also be run directly:

```bash
npm test
```

Fixture coverage includes source extraction, Reddit RSS/JSON normalization and freshness, AI memo input construction, nonempty Deeper Read fallback after rejected/failed AI output, refresh retries, captured null-price rejection, delayed monitors across midnight/DST, live artifact hash checks, failure recovery against temporary Git repositories, and Python dependency setup in both publication workflows. These tests fail quickly without requiring a full market refresh or a paid AI call. Scheduled refreshes run the unit suites before fetching data/scoring, then run full output verification after generation.

Verification requires the Python packages in `scripts/modeling/requirements.txt`, even for a static-only deployment. Both GitHub publication workflows install them. Locally, the verifier uses `PYTHON` when set, otherwise `.venv-model/bin/python` when present, falling back to `python3`; compilation and tests use the same interpreter.

## AI Strategy Memo

The AI layer is optional. If `OPENAI_API_KEY` is available, the refresh script calls the OpenAI Responses API and writes structured AI output into `data/snapshot.json`.

The intended division of labor is:

- The XGBoost rank model is the deterministic stock-selection engine.
- The Python model scorer owns price history, technical features, ETF confirmation, stop levels, activation levels, and scorebook rows.
- The AI Strategy Memo supplies narrative synthesis and Deeper Read selection. The published strategy headline, macro summary, recommendation mechanics, conviction tier, current macro evidence, and avoid list are rebuilt from deterministic source/model inputs.
- Same-day official macro releases are fed into the AI context separately from the future calendar, so a released payrolls/CPI/PPI/GDP/PCE report can drive the Daily Read before research publications have reacted.
- The Daily Read uses an AI-written two-sentence narrative only when local fact-language and quality guardrails pass. Its evidence bullets and watch list are deterministic and ordered market-first; the whole narrative falls back to sourced deterministic text if the AI output is vague, malformed, model-dominated, or unsupported.
- The Deeper Read section asks the AI to choose the most interesting non-obvious source analysis from the last 7 days and avoid recently used sources when enough alternatives exist. Cards require substantive article text, factual theses, observable `Monitor:` checks, and explicitly labeled `Inference:` conclusions; failed cards fall back to source-grounded deterministic analysis. Rotation memory is stored in `data/cache/deeper-read-history.json`.
- The Stay Away section is generated deterministically from the lowest-ranked model names and weakest bottom-book sector clusters.

Create a local `.env` file:

```bash
OPENAI_API_KEY=your_api_key_here
OPENAI_MODEL=gpt-6.2-sol
```

The default model is `gpt-6.2-sol`. If narrative synthesis fails, the refresh can still publish verified market data and deterministic research. The prompt can be edited in:

```text
config/ai-recommendation-prompt.md
```

The AI recommendation schema is intentionally constrained:

- When model candidates are available, recommendations must use symbols from the model-ranked candidate list.
- Ticker spelling must match the supplied data.
- Each recommendation includes model evidence such as rank, percentile, and model reasons.
- Each recommendation includes a short company overview, market cap, earnings context, and a recent-news/catalyst read when company context is available.
- The AI prompt tells the model to prefer investor relations pages as the primary company source, use Nasdaq for earnings data when dates are machine-readable, and avoid overstating news causality.
- The prompt tells the model to surface source-mentioned current events such as geopolitical conflict, oil shocks, sanctions, shipping disruption, elections, policy shifts, credit stress, and central-bank communication when those events are relevant to market behavior.
- The prompt tells the model to prioritize primary-source macro releases over commentary when the official release has already occurred, including the actual result, revisions, internals, and market implication.
- Each recommendation must connect macro/publication evidence with technical momentum evidence.
- Recommendations include setup, why-now, macro evidence, technical evidence, risk, and invalidation.
- The Stay Away output must use only supplied lowest-ranked model names, preserve metric-specific model evidence, and explain what would need to improve before those names deserve fresh long exposure.
- Source references use source IDs from the ingested article tape when article data is available.

If no API key is configured, the dashboard still works with the model-ranked Daily Read, Desk Calls, Momentum Book, Sector Performance, Macro Pulse, and Source Tape.

AI usage estimates are written into `data/snapshot.json`; local usage logs are written to `data/usage-log.jsonl`, which is ignored by git.

## Reddit Sentiment

Reddit is optional and should be treated as retail attention, not verified news. The refresh script first uses the official Reddit OAuth API when these environment variables or GitHub Actions secrets exist:

```bash
REDDIT_CLIENT_ID=your_reddit_app_client_id
REDDIT_CLIENT_SECRET=your_reddit_app_secret
REDDIT_USER_AGENT="linux:market-pulse:v0.1 (by /u/your-reddit-username)"
```

After saving the three repository secrets, run **Check Reddit OAuth** from GitHub Actions. This small workflow also runs on pushes to its diagnostic/auth files on `main`. It tests the diagnostic, obtains an app-only token, and reads five WallStreetBets posts through the authenticated API. Only aggregate counts or sanitized errors are logged; it does not refresh the dashboard, run models/AI, or store post content. A passing check confirms access at that moment, not guaranteed ticker coverage on every refresh. Changing a secret does not itself trigger a workflow; use **Run workflow** to recheck after credential changes.

For local checks with the variables already exported, use `npm run check:reddit` (Node 24). GitHub secrets are not automatically available on your laptop. Reddit app registration alone does not establish approved API access; consult the [Reddit Data API guidance](https://support.reddithelp.com/hc/en-us/articles/16160319875092-Reddit-Data-API-Wiki) for access requirements.

If OAuth is not configured, the script uses the WallStreetBets `hot` RSS feed, with an alternate-host fallback on failure. It does not chain public JSON endpoints and additional subreddit feeds in this mode. RSS remains best-effort; OAuth is the supported path for the broader multi-subreddit hot/new/top-day sample, not a guarantee of access. Live posts require valid timestamps within the trailing 24 hours. RSS and mixed OAuth/RSS samples are unranked mentions rather than popularity rankings. When a live pull fails, the dashboard can show `data/cache/reddit-tape-cache.json` for up to 24 hours, clearly labeled as cached; otherwise the UI shows one concise unavailable message and retains diagnostic errors in JSON.

## Source Registry

Add or edit research sources in:

```text
config/news-sources.md
```

The file is a markdown table with this shape:

```text
| Name | URL | Category | Cadence | Trust | Notes |
```

Good source candidates include:

- Public market commentaries
- Research landing pages
- Institution blogs
- Official economic release calendars
- Stable pages with dated article metadata

Some sites block automated requests or hide publication data. In those cases, the source may appear as failed or may show an article without a date. That is expected behavior for free, public web sources.

## Momentum Screen

The Python scorer ranks S&P 500 stocks and selected ETFs using end-of-day technical metrics, including:

- Price versus 20-day, 50-day, 100-day, and 200-day moving averages
- Recent moving-average crossovers
- 20-day and 60-day returns
- Relative strength versus SPY
- RSI
- Volume versus 20-day average
- Proximity to recent highs

The dashboard displays the top model-ranked and rules-confirmed momentum names directly. Screening thresholds live in the refresh code/model pipeline rather than in a floating UI control.

### Rebound Watch Tags

The XGBoost model can rank a company highly even when its chart is not a clean momentum setup. For example, a stock may be deeply oversold, volatile, and below major moving averages, but still show an attractive short-term sector-relative rebound profile.

To avoid confusing those names with true momentum, the scorer classifies setups:

- `Momentum Confirmed`: top-decile model rank, above the 50D and 200D moving averages, and positive 20D and 60D returns. RSI is retained as a risk/extension signal, but it does not disqualify an otherwise confirmed momentum setup.
- `Model Rebound Watch`: top-decile model rank, below the 50D and 200D moving averages, and negative 20D and 60D returns.
- `Not Momentum Confirmed`: high model rank with mixed or weak trend confirmation.

For `Model Rebound Watch` names, the dashboard shows an activation level:

```text
activation price = current close x (1 + 0.75 x 20D realized daily volatility)
activation window = 5 trading days
confirmation = close above the activation price
```

This is an activation price, not a guaranteed buy price. If the stock does not close above that level within the window, the setup should be refreshed and reassessed.

The supporting research and backtest are documented in:

```text
docs/rebound-activation-research.md
```

### Stop-Sell Discipline

For current top-decile model names, `Momentum Confirmed` names, and surfaced `Not Momentum Confirmed` candidates, the dashboard can show one compact stop label:

```text
Stop: $123.45
```

The rule is close-based: exit on an end-of-day close below the stop. The level is calculated during the daily refresh from fresh adjusted daily price history using a balanced ATR/chandelier method:

```text
raw stop = max(
  22D highest high - 3.0 x ATR(22),
  50D moving average - 0.5 x ATR(20),
  20D lowest low - 0.25 x ATR(20)
)

final stop = raw stop clamped between 1.5x and 4.0x ATR(20) below the latest close
```

This is meant to keep the UI action-oriented while keeping the rationale outside the main dashboard. The methodology is documented in:

```text
docs/stop-sell-methodology.md
```

The stop calculation is generated by the Python model scorer during the same fresh price-history pass used for model ranks, trailing returns, beta, market-strip rows, and sector performance. The static dashboard only renders the exported stop value.

## Private Ticker Lab

Ticker Lab scores pasted tickers against the current S&P 500 reference universe.

The dashboard accepts symbols separated by spaces, commas, semicolons, tabs, or new lines. The browser sends the cleaned symbols to:

```text
POST /api/ticker-lab/score
```

The local server runs:

```bash
.venv-model/bin/python scripts/modeling/score_live_rank_model.py --focus-symbols "AAPL,TSM"
```

The scorer:

- Uses `data/cache/model-reference-cache.json` when available for the daily S&P 500 reference scores
- Fetches pasted non-reference tickers plus SPY and sector ETFs for live focus-ticker context
- Falls back to rebuilding the full S&P 500 reference universe if the cache is unavailable or invalid
- Scores the focus tickers with the same production XGBoost rank model
- Compares each focus ticker's model score against the S&P 500 reference scores
- Returns S&P rank, percentile, model score, trend, RSI, relative return versus SPY, sector context, model reasons, and risk flags
- Infers a sector proxy for non-S&P tickers using trailing return correlation to SPDR sector ETFs

Ticker Lab output is written under `data/ticker-lab/`, which is ignored by git and blocked from static web serving by the local/backend server.

For public-site use, deploy the backend from this repo with the included `Dockerfile` or `render.yaml`, then put the backend origin in:

```json
{
  "tickerLabApiBaseUrl": "https://your-private-backend.example.com"
}
```

If `TICKER_LAB_ACCESS_CODE` is set on the backend, the site shows an access-code field and sends that value in the `x-ticker-lab-token` header. This keeps the public page viewable while keeping model scoring private. Without an access code, the local server only allows scoring from localhost; hosted/non-local requests fail closed unless `TICKER_LAB_ALLOW_OPEN=1` is intentionally set.

Suggested backend deployment flow:

1. Deploy the repo as a Docker web service using `render.yaml` or the `Dockerfile`.
2. Set `TICKER_LAB_ACCESS_CODE` as a private environment variable in the hosting dashboard.
3. After the host gives you a URL, update the public runtime config:

```bash
node scripts/configure-ticker-backend.mjs https://your-backend.example.com
git add config/runtime.json
git commit -m "Configure Ticker Lab backend"
git push
```

Do not put the access code in `config/runtime.json`; that file is public because the browser has to read it.

Important caveat: non-U.S. and exchange-suffix tickers may be less comparable to S&P 500 stocks because currency, trading calendar, market hours, and volume conventions can differ.

## Scheduled Refresh

The repository includes a GitHub Actions workflow at:

```text
.github/workflows/refresh-data.yml
```

It is configured to refresh twice daily shortly after 5 AM Pacific and 4 PM Pacific. Each window has a second attempt 30 minutes later:

- 5:17 AM Pacific
- 5:47 AM Pacific backup
- 4:17 PM Pacific
- 4:47 PM Pacific backup

The workflow uses GitHub Actions timezone-aware schedules with `timezone: "America/Los_Angeles"`, so the cron entries stay tied to Pacific time across daylight saving changes. The schedule intentionally avoids minute `0`. GitHub documents that scheduled workflows may be delayed during high-load periods, especially at the start of every hour, and that queued scheduled jobs can be dropped. Running at minutes `17` and `47` gives each target window a backup attempt while keeping the schedule easier to audit.

`scripts/check-refresh-window.mjs` evaluates the scheduled slot, not the delayed runner start time, and writes the target key into the workflow environment. The refresh workflow packages its success status with the Pages artifact, deploys it, then requires live status to match the run and SHA-256 hashes of all four dashboard JSON files to match the verified local outputs. Probe requests are time-bounded and vary their query parameters between attempts. Model scoring retries only the failed phase; snapshot assembly and verification use a separate retry wrapper. `actions/deploy-pages` also gets one retry. The target enters the committed ledger only after live confirmation, so failed or unconfirmed publication remains eligible for a backup.

`.github/workflows/monitor-refresh.yml` runs later in the morning and evening and fast-forwards to the latest default branch before checking. `scripts/monitor-refreshes.mjs` checks the latest due morning and evening targets independently against repository and live-site records. Before a window's cutoff it checks the previous Pacific calendar day, so a delay past midnight cannot erase yesterday's missed evening. Missing targets fail the monitor. It remains dependent on GitHub's best-effort scheduler and is not an independent uptime guarantee.

A human-authored push to `main` runs `Deploy GitHub Pages`: it verifies and publishes the committed static files, but does not fetch market data or score either model. The updated refresh code takes effect on the next `Refresh Market Data` run. To refresh immediately, start a new run of that workflow from Actions on `main`. An old rerun retains its original workflow definition, while this project's initial `git pull --ff-only` can advance the checked-out scripts to newer `main`; that combination is not a clean test of the complete deployed fix. Manual refreshes use a `manual` target, so they do not complete a scheduled morning/evening ledger entry.

When the refresh runs successfully, it:

- Runs both unit suites before external data fetching and paid AI calls
- Regenerates `data/macro-calendar.json` before the dashboard snapshot so macro dates are not hand-keyed
- Scores the current S&P 500 universe with the committed XGBoost rank model when dependencies and free data endpoints are available
- Restores ignored runtime caches under `data/cache/` and saves them after successful model scoring; cache-save errors are nonfatal. Caches include model reference data, market caps, Reddit fallback samples, and Deeper Read rotation memory.
- Rejects a partial Yahoo EOD cross-section, retries affected histories, and reports current-history coverage plus missing context symbols if readiness still fails
- Regenerates `data/snapshot.json`
- Regenerates `data/model-scorebook.json`
- Updates ignored cache files under `data/cache/` when reusable runtime state changes
- Retries the snapshot build plus verification once if a transient source, AI, or quality-gate failure occurs
- Retries the failed model-scoring phase without rerunning a tactical pass that has already completed successfully
- Writes `data/refresh-status.json` with the scheduled time, actual runner start time, delay, run URL, status, publish status, model date, and row counts
- Deploys GitHub Pages directly from the refresh workflow so dashboard updates do not depend on a second workflow being triggered by a bot commit
- Retries the GitHub Pages deploy action once if the first deploy fails
- Probes for the expected successful refresh-status run id and matching hashes of all four dashboard JSON artifacts; only then can the target be marked complete
- Updates and commits `data/refresh-ledger.json` only after live publication is confirmed, so delayed backup attempts can retry true failed publishes but skip already-completed morning/evening windows
- Commits only the static-site JSON artifacts and scheduler state back to `main` after successful Pages deployment
- Skips its own commit/deploy cleanly if `main` advanced while a delayed refresh was running, which prevents an older scheduled run from overwriting a newer manual refresh

Failure recovery restores the checked-in dashboard artifacts only if the remote branch has not advanced and the new dashboard has not already been confirmed live. It records failure without completing the target. When neither normal deploy succeeded, it also attempts to republish the restored data with a failure status through a distinct Pages artifact. A successful deploy with failed live confirmation is reported as unconfirmed without redeploying older data over it. A Git commit failure after confirmed publication does not roll back the live dashboard. Failure-status publication itself remains best-effort; see Actions when Pages is unavailable.

GitHub scheduled workflows may start late; GitHub does not guarantee exact cron start time. Manual refreshes can also be triggered from the Actions tab with `workflow_dispatch`.

Diagnostic status is published at:

```text
https://jhmona12.github.io/market-pulse/data/refresh-status.json
```

Detailed stage ownership, Yahoo EOD readiness rules, Reddit diagnostics, and failure triage are documented in [`docs/refresh-operations.md`](docs/refresh-operations.md). The [September 10 pre-commit audit](docs/refresh-precommit-audit-2026-09-10.md) records reproduced failures, regression tests, and isolated live model/Reddit checks.

The [October 18 incident review](docs/refresh-incident-2026-10-18.md) separates confirmed application bugs, provider null prices, and GitHub runner-acquisition failures. Repository tests cannot guarantee scheduler punctuality or external-service availability; the review compares the infrastructure options without treating extra retries as a complete reliability solution.

Important implementation note: pushes made by GitHub's default `GITHUB_TOKEN` do not trigger other workflows. The refresh workflow therefore performs its own Pages deployment after writing data. The separate Pages workflow remains useful for normal human-authored pushes.

## Modeling Pipeline

The repo includes a separate Python modeling workflow for researching S&P 500 momentum signals. Raw history, research models, predictions, and reports are ignored by git. The production rank model and compact explainability artifact are exported separately into `models/rank/` so GitHub Actions and the static dashboard can use them.

There are two intentionally separate model families:

- **14-day tactical rank model:** production dashboard model for short-term model-ranked momentum and rebound setups.
- **252-day long-horizon rank model:** dashboard research model for one-year holding candidates. It reuses shared feature engineering, but has separate labels, datasets, reports, and model names.

**Current release, November 18, 2026:** both targeted-quarantine candidates replace the old weights by explicit user request instead of shadow rollout. Data controls improve; better investment performance is **not established**. See [release methodology, identities and rollback](docs/model-promotion-2026-11-18.md). The earlier audit corrected early-stopping and temporal purging. Historical results below are provenance, not validated expected returns. Original hold decisions are superseded by the user's deployment choice, not a newly proven economic advantage. The drawdown-label experiment still needs rebuilding. [Audit](docs/model-audit-2026-11-18.md).

| Model | Intended history / sampling | Saved training signal dates | Exported |
| --- | --- | --- | --- |
| Tactical, 14 trading days | About 10 years of raw prices; daily | 2017-11-16 through 2026-10-26 | 2026-11-18 |
| Strategic, 252 trading days | About 15 years of raw prices; monthly | 2012-11-19 through 2025-11-03 | 2026-11-18 |

Both deployed artifacts have 142 version-2 price/context features, dated historical membership and reviewed corporate actions, but not SEC fundamentals. Unreliable historical liquidity features are excluded. Tactical fitting uses 1,120,350 rows / 658 securities; strategic fitting uses 76,483 monthly rows / 739 securities. Scores are ranks, not probabilities. Daily refreshes score fresh inputs with fixed weights, not retrain. The three-year live fetch supplies trailing features, not the training lookback. Annual signal dates lag prices by a year for label maturity.

The experiment chronology below records earlier decisions and candidates. The current deployed release is the quarantine pair described above; other candidates and legacy performance tables are not its performance evidence.

**Controlled comparison:** [research commands](analysis/model-audit/README.md) freeze a separate cache, run matched walk-forward comparisons, save research-only candidates and produce a local HTML report. With prices through November 17, the corrected RSI/missing-volume features produced identical predictions in both model comparisons. Correcting early-stopping evaluation reduced the measured sector-relative returns; it did not demonstrate a better trading signal. The latest tactical refit improved mean sector-relative return by 0.24 percentage points versus the frozen incumbent, but the approximate block interval was -0.25 to +0.64 points and both had negative returns. No automatic model replacement is justified. See [results and limitations](docs/model-comparison-2026-11-18.md).

**Subsequent tuning and deployment check:** six fixed recipes per horizon were tested on earlier validation windows, then the selected recipe was evaluated on a later development window and retrained on all matured labels. The selected candidates have 50 tactical / 30 strategic trees. The tactical candidate still trails simple baselines; the strategic candidate underperforms its inherited fixed recipe, with only six complete overlapping yearly test baskets. Neither is promoted. Both candidate and incumbent scoring paths pass isolated deployment replays on 500 current names. See [the readiness report](docs/model-deployment-check-2026-11-18.md) for exact samples, mean/median results, SHAP and limitations.

The scorer validates model/feature/cache identity and preserves full-precision cached features. Old low-precision or version-1 caches are rejected and rebuilt by full tactical scoring before strategic scoring. Stop metrics remain available for reference names; YTD uses the prior year's close. Both replacements use corrected version-2 features and matching SHAP. Rank-change monitoring starts a new baseline when weights change.

**Former constituents:** retain their historical records and finish existing holding-period outcomes after index removal. Do not admit future constituents before their membership date or silently erase missing terminal returns. Verified acquisition consideration and bankruptcy recoveries require security-level identity and consistent share units. The [corporate-action policy](docs/survivorship-and-corporate-actions.md) distinguishes implemented accounting/tests from the still-incomplete historical membership, sector and delisting reconstruction. This study is **not survivorship-free**.

**Historical rebuild, subsequent research:** real historical intervals, prices for 700 tactical / 804 strategic historical securities, 187 archived sector snapshots and reviewed acquisition consideration are now integrated into training matrices. Both horizons were separately retuned and retrained using 142 price/context features, excluding unavailable historical volume/liquidity inputs. These candidates use prices through November 16 and remain isolated from production. Uncertain rights retain bounds rather than fabricated point values, and all remaining missing labels and archive discrepancies have review ledgers. This replaces the earlier contracts-only implementation, but is not a claim that every corporate action or historical record is verified. See [coverage, results and promotion decision](docs/historical-model-rebuild-2026-11-18.md) and [reproduction commands](analysis/model-audit/README.md#historical-membership-rebuild).

**Data reconciliation follow-up:** a separate rebuild adds 21 verified completion records, masks omitted halt intervals, and restores a primary-confirmed Cintas special dividend. Unknown labels fall from 601 to 428 (14D) and 1,165 to 912 (252D); 54 vendor-return disagreements remain unresolved. Missingness is concentrated in former members, so blanket deletion is not considered unbiased. Corrected matrices are saved in `reconciled/`. See [the audit and exclusion recommendation](docs/historical-data-reconciliation-2026-11-18.md).

**Targeted quarantine, latest experiment and release:** both arms were separately retuned and retrained. Quarantine excludes 524 tactical / 180 strategic predictor rows, rebuilds context, and retains unknown outcomes in portfolio accounting. In matched fixed-recipe tests, tactical mean sector-relative return falls from -0.45% to -1.16%; strategic mean rises from +4.90% to +5.49%, but median stock-basket return falls from +20.88% to +14.50%, with only 24/48 common complete monthly baskets. Candidate serving/assembly checks passed on 500 frozen reference names. The original economic gate recommended holding; the user subsequently chose to replace public models with this pair. See [the experiment](docs/targeted-quarantine-experiment-2026-11-18.md). These are overlapping development baskets, not CAGR or expected returns.

The current primary dashboard model is an XGBoost learning-to-rank model. It is designed to answer a daily portfolio-selection question: which current S&P 500 stocks look most likely to outperform their sector over the next 14 trading days?

### Label

For every feature-complete stock/date row:

- Entry is assumed at the next trading day's close, not the same-day close.
- Exit is assumed 14 trading days later.
- The stock's forward return is compared with the matching sector ETF's forward return.
- A 15 bps round-trip cost is subtracted from the sector-neutral return.
- Stocks are ranked within each date by that after-cost sector-neutral return.
- The rank label is a daily `0-4` relevance grade: top decile `4`, next decile `3`, middle `2`, second-worst decile `1`, bottom decile `0`.

In plain English, the model is not trying to forecast the exact stock price. It is trying to sort the daily universe so the top-ranked basket contains stocks with better near-term sector-relative momentum setups than the bottom-ranked basket.

### Production Dashboard Artifacts

The dashboard uses these committed artifacts:

```text
models/rank/xgboost_rank_sector14_tuned.json                 Production XGBoost rank model
models/rank/xgboost_rank_sector14_tuned_metadata.json        Feature list, target, training window, and parameters
models/rank/xgboost_rank_sector14_tuned_explainability.json  Compact SHAP-style feature explanation
```

The production model is exported from the feature-complete training dataset:

```bash
.venv-model/bin/python scripts/modeling/export_production_rank_model.py --num-boost-round 25
```

The current SHAP-style explainability artifact was generated from the tuned holdout model. It stores the highest-impact features by mean absolute contribution, which can be surfaced in the dashboard and AI prompt as model context.

Legacy/research labels still exist for comparison:

- `label_outperform_spy_14d`: stock 14-day return minus SPY return `> 0`.
- `meta_label_momentum_success`: candidate-only success label using a return hurdle and drawdown floor.

### Long-Horizon Research Model

The 252-day model powers the separate `Strategic Book` dashboard view. It answers a different question from the tactical model: which current S&P 500 names look attractive enough to hold through a roughly one-year window?

The long-horizon dataset is built with:

```bash
.venv-model/bin/python scripts/modeling/build_long_horizon_dataset.py
```

It writes ignored local artifacts under `data/modeling/`:

```text
data/modeling/features/long_horizon_training_dataset.csv.gz
data/modeling/features/long_horizon_training_dataset_metadata.json
data/modeling/models/xgboost_rank_sector252_research.json
data/modeling/reports/xgboost_rank_sector252_*
models/long-horizon/xgboost_rank_sector252_research.json
models/long-horizon/xgboost_rank_sector252_research_metadata.json
models/long-horizon/xgboost_rank_sector252_research_explainability.json
models/long-horizon/xgboost_rank_sector252_15y_monthly_tuned_research.json
models/long-horizon/xgboost_rank_sector252_15y_monthly_tuned_research_metadata.json
models/long-horizon/xgboost_rank_sector252_15y_monthly_tuned_research_explainability.json
models/long-horizon/xgboost_rank_sector252_15y_monthly_tuned_baseline_comparison.json
models/long-horizon/xgboost_rank_sector252_walk_forward_baseline_comparison.json
models/long-horizon/xgboost_rank_sector252_drawdown_adjusted_walk_forward_baseline_comparison.json
models/long-horizon/long_horizon_label_comparison.json
data/long-horizon-research.json
```

The `data/modeling/` files are ignored local research outputs. The `models/long-horizon/` files are small committed research artifacts. `data/long-horizon-research.json` is the compact dashboard-facing export. These are separate from the dashboard's `models/rank/` production artifacts.

The long-horizon label is deliberately named with a `252d` suffix:

```text
target column: relevance_grade_sector_neutral_252d
return column: sector_neutral_forward_return_252d_after_cost
entry: next trading day's adjusted close
exit: 252 trading days after entry
benchmark: matching sector ETF over the same entry/exit window
```

The experimental drawdown-adjusted label is also generated:

```text
target column: relevance_grade_drawdown_adjusted_252d
return column: drawdown_adjusted_sector_neutral_return_252d_after_cost
method: sector-neutral 252D return plus 0.5x clipped relative forward max drawdown
```

Plain English: it rewards one-year outperformance that arrives with a smoother path versus the sector. Current testing says this improves drawdown modestly, but gives up too much actual return, so it remains a diagnostic label rather than the primary label.

The deployed model shares 142 version-2 price/context definitions with the tactical model, but keeps separate targets, weights, reports and artifact names. The older 156-feature studies below do not describe replacement-model performance.

Historical May method (superseded by the November release above):

```text
raw price cache: about 20 years
labeled dataset window: 2012-05-23 to 2025-05-19
exported model training window: 2012-05-23 to 2025-05-01
train/validation sampling: monthly
exported model training rows: 70,734 across 157 monthly sampled dates
exported model parameters: eta 0.025, max_depth 2, min_child_weight 80, subsample 0.90, colsample_bytree 0.85
exported boost rounds: 60
test evaluation: full daily windows, summarized with monthly and quarterly cohorts
target: relevance_grade_sector_neutral_252d
```

Why this was selected:

- The 252-trading-day label makes neighboring daily rows highly overlapping, so monthly train/validation sampling reduces duplicate training information.
- The intended 15-year raw-history window leaves roughly 13 years of labeled signal dates after feature warm-up and one-year outcome maturity. It was filtered from a longer cache; the saved dataset dates, not the cache's current length, define the fitted sample.
- The historical window/sampling comparison favored monthly training, but the November audit requires rerunning that comparison before treating it as established superiority.
- The historical targeted tuning pass favored shallower, lower-learning-rate trees. Keep that as a starting configuration, not a proven optimum; selection folds are development data, not an untouched holdout.

```text
Run                  Sample    Monthly median   Quarterly median
10y baseline         daily        +35.84%          +34.56%
15y                 daily        +27.98%          +23.50%
15y                 weekly       +27.03%          +25.97%
15y                 monthly      +36.49%          +37.24%
20y                 daily        +16.22%          +16.22%
20y                 weekly       +26.11%          +26.11%
20y                 monthly      +28.59%          +27.09%
```

Initial 10-year local research dataset:

```text
Rows:        963,047
Symbols:     501
Date range:  2017-05-04 to 2025-04-29
Features:    156
```

The labeled date range ends earlier than the raw price cache because every row needs a full 252-trading-day future path.

Initial long-horizon walk-forward command:

```bash
.venv-model/bin/python scripts/modeling/walk_forward_rank_model.py \
  --dataset long_horizon_training_dataset.csv.gz \
  --model-name xgboost_rank_sector252_walk_forward \
  --target-column relevance_grade_sector_neutral_252d \
  --return-column sector_neutral_forward_return_252d_after_cost \
  --folds 2 \
  --test-days 252 \
  --validation-days 252 \
  --embargo-days 253 \
  --min-train-days 700 \
  --num-boost-round 300 \
  --early-stopping-rounds 25
```

Initial research results were directionally strong but should be treated as research-grade because the universe uses current S&P 500 constituents and one-year labels overlap heavily inside each daily test window:

```text
Combined top-decile 252D sector-neutral return: +38.94%
Top-decile hit rate:                             58.9%
Top-minus-bottom 252D spread:                    +41.16%
Monthly cohort median top-decile return:         +37.34%
Quarterly cohort median top-decile return:       +32.24%
```

Drawdown-adjusted label comparison on the same walk-forward rows:

```text
Primary sector-neutral label:
  Daily mean actual return:       +38.94%
  Daily median actual return:     +35.42%
  Quarterly median actual return: +34.56%
  Mean forward max drawdown:      -19.82%

Drawdown-adjusted label:
  Daily mean actual return:       +21.84%
  Daily median actual return:     +16.86%
  Quarterly median actual return: +19.73%
  Mean forward max drawdown:      -17.39%
```

The historical tuning pass used the 15-year monthly dataset, two recent one-year folds for the wider preset screen, and a four-fold comparison of the winning preset versus the inherited default. These are selection/development comparisons, not independent confirmation: the folds overlap the selection history and the old predictions included early-stopping patience trees. The numbers below describe that historical run and must be regenerated before choosing a new model. Monthly sampling reduces redundancy, but monthly one-year outcomes still overlap heavily.

```text
Selected preset:                       depth2_more_rounds
Parameters:                            eta 0.025, max_depth 2, min_child_weight 80
Two-fold screen daily top-decile mean:  +39.45%
Two-fold monthly median top decile:     +37.41%
Four-fold daily top-decile mean:        +30.63%
Four-fold monthly median top decile:    +22.35%
Four-fold quarterly median top decile:  +26.66%
Four-fold top-minus-bottom spread:      +32.75%
Median best iteration, four folds:      27.5
Exported fixed boosting rounds:         60
```

SHAP-style explainability for the research model is stored in:

```text
data/modeling/reports/xgboost_rank_sector252_15y_monthly_tuned_research_shap_summary.csv
data/modeling/reports/xgboost_rank_sector252_15y_monthly_tuned_research_shap_summary.json
models/long-horizon/xgboost_rank_sector252_15y_monthly_tuned_research_explainability.json
```

The current SHAP read is important: the tuned one-year model is mostly sorting on illiquidity, volatility, and risk-regime features. The largest feature by mean absolute SHAP is `amihud_20d_pct_rank`, followed by volatility measures versus the universe, sector, and SPY. That does not mean the model is useless; it means the current model should be understood as a risk/liquidity-aware long-horizon ranker rather than a pure momentum model.

The long-horizon model is now compared against simple rule-based baselines with:

```bash
.venv-model/bin/python scripts/modeling/evaluate_rank_baselines.py \
  --dataset long_horizon_training_dataset_15y.csv.gz \
  --predictions xgboost_rank_sector252_15y_monthly_tuned_walk_forward_test_predictions.csv \
  --output-name xgboost_rank_sector252_15y_monthly_tuned_baseline_comparison \
  --artifact-output models/long-horizon/xgboost_rank_sector252_15y_monthly_tuned_baseline_comparison.json \
  --metadata-artifact models/long-horizon/xgboost_rank_sector252_15y_monthly_tuned_research_metadata.json
```

Walk-forward baseline comparison:

```text
Strategy                     Daily mean   Monthly median   Quarterly median
XGBoost rank model           +30.64%      +22.05%          +25.04%
Sector-relative momentum     +18.87%      +15.06%          +10.98%
12-1 month momentum          +18.36%      +16.12%          +15.91%
Technical composite          +10.38%       +6.39%           +6.39%
Low volatility                -1.66%       -2.23%           -1.91%
```

The tuned XGBoost ranker is beating the simple baselines in this four-fold test, but sector-relative momentum remains the key benchmark to keep watching. The dashboard presents this in the Strategic Book with full search/filter controls, 14-day tactical agreement labels, sector/cap mix context, and compact diagnostics. It is not part of the 14-day Tactical Book.

Before treating this model as production-grade portfolio advice, review point-in-time constituent bias, keep expanding monthly/quarterly cohort monitoring, and consider adding fundamentals such as valuation, profitability, leverage, and growth.

### Universe And Null Treatment

- Universe: dated historical membership for replacement training; current constituents for daily scoring. Holding outcomes continue after index removal.
- Price history: about 10 years for tactical research and a roughly 15-year filtered window for strategic research, from cached daily adjusted prices at free public endpoints.
- Short-history current constituents are kept by default once they have enough trailing data to compute every required feature and enough future data to compute the label.
- Replacement training and live scoring use corrected version-2 RSI/missing-volume handling. Required non-finite predictors are not silently imputed. Unknown future outcomes are excluded from fitting but retained in evaluation accounting after selection. Version-1 feature caches cannot serve version-2 weights.
- Macro/FRED observation-date fields are excluded by default because observation dates are not the same thing as market release dates.

The legacy current-constituent dataset had `1,082,323` rows, `502` symbols and `156` features, with zero feature null cells and label mismatches. Those counts are not the November replacement samples. Short histories remain eligible once actual observations support every required predictor; they are not backfilled.

The original 10-year annual audit started in May 2017; the legacy 15-year build started in May 2012. Neither is the November historical-membership replacement sample. The first snapshot-union audit found 314 removals / 311 tickers, with 286 missing prices in that original cache. The later rebuild recovered a larger historical universe and integrated dated intervals, classifications and verified event records. Residual gaps are documented in the [historical rebuild report](docs/historical-model-rebuild-2026-11-18.md), not represented by the obsolete 286-name count.

Fundamentals are audit-first. `scripts/modeling/audit_sec_fundamentals.py` tests official SEC Company Facts coverage and aligns future feature work around filing dates rather than fiscal period dates. A 25-name smoke test matched all 25 sampled constituents with zero request failures, but fundamentals are not wired into daily refresh until coverage and reliability are reviewed.

Minimum-history filters are available for research:

```bash
.venv-model/bin/python scripts/modeling/walk_forward_rank_model.py --min-symbol-rows 756
```

Recent sensitivity tests argued against removing short-history names by default:

```text
No minimum filter:     +2.75% top-decile return, 58.1% hit rate, +3.45% spread
Minimum ~2 years:      +2.51% top-decile return, 56.6% hit rate, +2.86% spread
Minimum ~3 years:      +2.31% top-decile return, 56.0% hit rate, +2.75% spread
Minimum ~5 years:      +2.31% top-decile return, 56.3% hit rate, +2.93% spread
Minimum ~7 years:      +2.18% top-decile return, 57.3% hit rate, +2.78% spread
```

### Features

The model intentionally excludes article/news features for now. The current feature set focuses on price-derived and cross-sectional signals:

- Momentum and trend: 20-day, 60-day, 120-day, skip-window 126-day and 252-day momentum, moving-average distance, and 52-week high/low distance.
- Risk and volatility: 20-day and 60-day volatility, downside volatility, beta to SPY, max daily return, and volatility relative to sector/SPY.
- Liquidity: volume ratios, dollar volume, and Amihud-style illiquidity.
- Relative strength: stock returns versus SPY, sector ETF, sector median, and same-day cross-sectional ranks.
- Market context: S&P breadth, SPY trend/volatility, sector ETF momentum, and sector ETF trend.

Feature and target definitions live in:

```text
scripts/modeling/schema.py          Label names, non-feature columns, and ablation groups
scripts/modeling/model_features.py  Shared train/live feature list and cross-sectional transforms
```

Keeping the shared model features in one module reduces train/live drift between the historical dataset builder and the daily scorer.

### Evaluation

The main evaluation is an embargoed walk-forward test:

- 4 recent non-overlapping test folds.
- 63 trading days per test fold.
- 126 trading days for validation.
- At least 15 excluded trading dates around tactical validation/test windows; 253 for strategic runs. These account for next-close entry plus the label horizon and keep the previous block's label exit strictly before the next block's first signal date.
- Daily top-decile basket evaluation against sector-neutral after-cost 14-day returns.

Historical tuned rank model results, before the November 2026 evaluation corrections (rerun required):

```text
Top-decile sector-neutral 14-day return: +2.75%
Top-decile hit rate:                     58.1%
Top-minus-bottom spread:                 +3.45%
```

The backtest report also includes `non_overlapping_offsets`, which evaluates every possible 14-trading-day rebalance offset separately. This helps avoid over-reading overlapping daily forward labels. For the tuned model, the non-overlapping offset top-decile returns ranged from `+2.31%` to `+3.05%`, with a mean of `+2.75%`.

### Ongoing Model Monitoring

Recent model-health checks live in `analysis/model-monitoring/` for local review.
The public dashboard also reads the compact generated `data/model-monitoring.json` file for the Lab top-decile monitor.

Run the monitor from the repo root:

```bash
.venv-model/bin/python analysis/model-monitoring/run_recent_decile_backtest.py
```

The monitor fetches fresh Yahoo daily history, rebuilds the live feature matrix,
scores eligible historical dates with the frozen production model, buckets the
S&P 500 into score deciles, and measures realized 14-trading-day performance by
decile. It writes a plain-English summary, CSV tables, JSON diagnostics, and SVG
charts to `analysis/model-monitoring/output/`.

The post-export monitoring window starts after the saved model's export date,
not merely its last training signal date (whose future outcome was part of
training). Earlier overrides are rejected. The stored `strict_post_training`
key remains for compatibility. The recent completed window is broader, but
pre-export observations are explicitly marked as retrospective diagnostics.
Neither removes current-constituent bias or overlapping outcomes.

### Ablation And Tuning

Feature-group ablation showed that risk/volatility, liquidity, and market context are doing real work:

```text
Full tuned model:      +2.75% top-decile return
No volatility/risk:    +1.60%
No liquidity:          +2.43%
No market context:     +2.53%
No long momentum:      +2.70%
No sector-relative:    +2.62%
```

The current default rank-model hyperparameters were selected from a compact walk-forward tuning pass. The winning direction was simpler and more regularized than the prior baseline:

```text
eta:                   0.04
max_depth:             3
min_child_weight:      80
subsample:             0.85
colsample_bytree:      0.80
lambda:                4.0
num_boost_round:       700
early_stopping_rounds: 40
```

`num_boost_round: 700` is the walk-forward training cap used with early stopping. The committed production model is exported separately with `25` boosting rounds, as recorded in `models/rank/xgboost_rank_sector14_tuned_metadata.json`.

The tuning objective should remain practical, not purely statistical: prioritize top-decile sector-neutral return and top-minus-bottom spread in walk-forward tests, use hit rate as a sanity check, and confirm behavior with non-overlapping rebalance offsets. Future tuning should use a wider random or Bayesian search, but only after adding transaction-cost assumptions, position sizing, and portfolio-level risk controls.

Modeling scripts:

```text
scripts/modeling/fetch_training_data.py    Cache raw price and macro data locally
scripts/modeling/build_training_dataset.py Build the labeled feature matrix
scripts/modeling/build_long_horizon_dataset.py Build the separate 252D long-horizon feature matrix
scripts/modeling/data_quality_report.py    Audit labels, nulls, outliers, and raw price alignment
scripts/modeling/model_features.py         Shared feature definitions for train/live scoring parity
scripts/modeling/train_xgboost_model.py    Train the XGBoost classifier and save reports
scripts/modeling/train_rank_model.py       Train the sector-neutral XGBoost learning-to-rank model
scripts/modeling/train_meta_label_model.py Train the candidate-only momentum meta-label model
scripts/modeling/walk_forward_rank_model.py Run embargoed walk-forward rank-model evaluation
scripts/modeling/backtest_model.py         Compare model scores against baseline ranking strategies
scripts/modeling/evaluate_rank_baselines.py Compare rank-model holdout rows with simple baseline rules
scripts/modeling/compare_long_horizon_labels.py Compare primary and drawdown-adjusted 252D labels
scripts/modeling/explain_model.py          Generate XGBoost SHAP-style contribution summaries
scripts/modeling/export_model_explainability.py Export compact SHAP metadata for the app
scripts/modeling/export_production_rank_model.py Export the committed production rank model
scripts/modeling/export_long_horizon_dashboard.py Export the long-horizon dashboard research JSON
scripts/modeling/score_live_rank_model.py  Score the latest S&P 500 universe for the dashboard
scripts/modeling/feature_ablation_rank_model.py Run rank-model feature-group ablations
scripts/modeling/tune_rank_model.py        Run compact walk-forward hyperparameter tuning presets
scripts/modeling/audit_long_horizon_history.py Audit clean long-horizon feature-history coverage
scripts/modeling/build_sp500_point_in_time_universe.py Build free-source S&P 500 membership audit files
scripts/modeling/audit_sec_fundamentals.py Audit official SEC Company Facts coverage before fundamentals are added
scripts/modeling/backtest_rebound_activation.py Backtest activation rules for model-ranked rebound watches
scripts/modeling/run_model_pipeline.py     Run the full modeling pipeline
scripts/modeling/setup_training_env.sh     Create a local training venv and install the OpenMP runtime
scripts/modeling/requirements.txt          Python package requirements for training
docs/stop-sell-methodology.md              Methodology for dashboard stop-sell labels
```

Local modeling cache and outputs:

```text
data/modeling/raw/                         Cached price and macro histories
data/modeling/features/                    Labeled training dataset
data/modeling/models/                      Saved trained model artifacts
data/modeling/reports/                     Training reports and test predictions
models/rank/                               Committed production model artifacts for the app
```

The modeling cache is ignored by git so large raw history files and research artifacts stay local by default.

Model environment setup:

```bash
bash scripts/modeling/setup_training_env.sh
```

Example workflow:

```bash
/Users/harrisonmona/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 scripts/modeling/fetch_training_data.py --years 10
/Users/harrisonmona/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 scripts/modeling/build_training_dataset.py
.venv-model/bin/python scripts/modeling/data_quality_report.py
.venv-model/bin/python scripts/modeling/train_rank_model.py
.venv-model/bin/python scripts/modeling/walk_forward_rank_model.py
.venv-model/bin/python scripts/modeling/backtest_model.py --predictions xgboost_rank_sector14_walk_forward_test_predictions.csv --output-name xgboost_rank_sector14_walk_forward_backtest
.venv-model/bin/python scripts/modeling/explain_model.py --model-name xgboost_rank_sector14
```

After the raw cache exists, the venv can run the build, train, backtest, and explanation steps together:

```bash
.venv-model/bin/python scripts/modeling/run_model_pipeline.py --skip-fetch
```

To run the newer ranking and meta-label experiments:

```bash
.venv-model/bin/python scripts/modeling/run_model_pipeline.py --skip-fetch --train-rank --train-meta --walk-forward-rank
```

To run feature ablations:

```bash
.venv-model/bin/python scripts/modeling/feature_ablation_rank_model.py --output-name xgboost_rank_sector14_feature_ablation
```

To run compact hyperparameter tuning:

```bash
.venv-model/bin/python scripts/modeling/tune_rank_model.py --output-name xgboost_rank_sector14_tuning
```

To refresh SHAP-style explainability for the tuned holdout model:

```bash
.venv-model/bin/python scripts/modeling/train_rank_model.py --model-name xgboost_rank_sector14_feature_v2_tuned_holdout
.venv-model/bin/python scripts/modeling/explain_model.py --model-name xgboost_rank_sector14_feature_v2_tuned_holdout
.venv-model/bin/python scripts/modeling/export_model_explainability.py
```

Raw FRED macro fields are excluded from the default training dataset because their observation dates are not the same thing as market release dates. They can be included for experimentation with:

```bash
/Users/harrisonmona/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 scripts/modeling/build_training_dataset.py --include-macro
```

The older SPY-relative classifier is still available for research comparisons:

```bash
.venv-model/bin/python scripts/modeling/train_xgboost_model.py --model-name xgboost_spy14_no_macro --exclude-macro
.venv-model/bin/python scripts/modeling/backtest_model.py --predictions xgboost_spy14_no_macro_test_predictions.csv --output-name xgboost_spy14_no_macro_backtest
.venv-model/bin/python scripts/modeling/train_xgboost_model.py --model-name xgboost_spy14_cap50 --train-excess-return-cap 0.50
.venv-model/bin/python scripts/modeling/backtest_model.py --predictions xgboost_spy14_cap50_test_predictions.csv --output-name xgboost_spy14_cap50_backtest
```

Backtest reports compare XGBoost predictions against simple momentum and sector-neutral baselines. The reports are intentionally local-only and are written to `data/modeling/reports/`.

## Project Structure

```text
index.html                         Static dashboard shell
styles.css                         Dashboard styling
app.js                             Browser dashboard entry point and view renderers
src/dashboard/dom.js               Browser DOM helpers
src/dashboard/fetch-json.js        Shared static JSON fetch helper
src/dashboard/formatters.js        Shared display, money, percent, and escaping helpers
src/dashboard/source-refs.js       Shared source-reference sorting and labels for UI/verify
src/dashboard/state.js             Initial browser UI state factory
src/dashboard/ticker-input.js      Ticker Lab input parsing and API URL normalization
scripts/update-data.mjs            Ingestion orchestration, snapshot assembly, and AI synthesis
scripts/update-macro-calendar.mjs  Scrapes rolling BLS/FRED, BEA, and Fed release calendars
scripts/check-refresh-window.mjs   GitHub Actions Pacific refresh gate and duplicate-run guard
scripts/monitor-refreshes.mjs      Missed-refresh dead-man monitor
scripts/refresh/run-snapshot-refresh.mjs Retry wrapper for snapshot generation plus verification
scripts/refresh/run-model-scoring.mjs Phase-aware retry wrapper for tactical and long-horizon scoring
scripts/refresh/confirm-live-pages.mjs Strict live Pages publication confirmation probe
scripts/refresh/recover-dashboard.mjs Guarded restoration after failed refreshes
scripts/ingest/sources.mjs         Markdown, RSS, and source-page article extraction helpers
scripts/ingest/reddit.mjs          Reddit JSON/RSS normalization and fallback policy helpers
scripts/ingest/http.mjs            Shared timeout/retry policy with failed-response cleanup
scripts/snapshot/ai-memo.mjs       AI memo input payload and response-schema helpers
scripts/snapshot/schemas.mjs       Local schema validator for dashboard JSON artifacts
scripts/local-dashboard-server.mjs Static server and private Ticker Lab API
config/news-sources.md             Editable public source registry
config/universe.json               ETF and fallback universe configuration
config/ai-recommendation-prompt.md AI memo prompt
config/runtime.json                Public runtime config for optional hosted Ticker Lab API URL
schemas/*.schema.json              Dashboard JSON contracts for generated page artifacts
data/snapshot.json                 Generated dashboard data
data/macro-calendar.json           Generated next-six-month macro release calendar
data/model-scorebook.json          Generated full S&P 500 model scoreboard
data/model-monitoring.json         Generated top-decile dashboard monitoring snapshot
data/long-horizon-research.json    Generated Strategic Book dashboard snapshot
data/model-rank-scores-long-horizon.json Ignored intermediate live one-year model scores
data/cache/                        Ignored runtime caches restored/saved by GitHub Actions cache
data/refresh-status.json           Generated refresh diagnostics, publish status, and last-run health status
data/refresh-ledger.json           Generated successfully published scheduled-window ledger
tests/                             Fast fixture tests for source ingestion and AI memo inputs
analysis/model-monitoring/         Local model monitoring analyses and charts
Dockerfile                         Container image for the private Ticker Lab backend
render.yaml                        Render-style backend service blueprint
.github/workflows/                 GitHub Pages and scheduled refresh workflows
```

## Limitations

- Data is free, delayed, and best-effort.
- The dashboard is designed for scheduled research, not intraday execution.
- Direct BLS schedule pages may block automated requests, so the calendar scraper uses FRED's release calendar for BLS CPI, PPI, and Employment Situation dates, then uses BLS primary release pages only after a release is due.
- Public websites may change markup, block automated requests, or omit publication dates.
- Yahoo Finance and other free endpoints are not a licensed market data feed.
- AI output should be treated as research synthesis, not trading advice.

## Disclaimer

Market Pulse is a research tool. It does not provide financial, investment, tax, or legal advice. Any trading or investment decision should be independently verified against reliable data and your own risk framework.

### Market breadth history

**Research → Market Breadth** shows one point per observed market session. It measures the share of screened stocks whose closing price is strictly above the 50-session simple moving average, the 200-session simple moving average, or both. The three series share a denominator: distinct stocks with a current-session close and both moving-average flags. ETFs and unknowns are excluded; a close exactly at its average is not above it.

`data/market-breadth.json` retains raw counts, exclusions, membership fingerprints, and snapshot/run provenance. To backfill, run `node scripts/refresh/breadth-history.mjs --backfill` in a full Git checkout. It uses archived snapshots with a matching successful refresh record, never today's constituents. Archived flags retain the scorer's methodology as recorded at the time. Hollow markers denote fewer than 450 eligible stocks; the chart does not fill dates without observations.

Production records only after snapshot verification and retains the first qualifying observation per session so retries do not overwrite history. The ledger travels with the dashboard bundle through Pages upload, live hash confirmation, and failure recovery. Historic entries include the archived snapshot commit. New entries include the source run and snapshot timestamp, which identify the generated snapshot and its published-data commit. Any historical correction should be reviewed explicitly.
