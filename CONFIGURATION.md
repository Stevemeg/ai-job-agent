# Configuration

All configuration is via Streamlit Secrets (deployment) or environment variables (local/CLI/Docker). **Nothing is ever hardcoded.**

## LLM Provider

The engines call `backend.llm.generate(prompt)` and never know which backend serves it. `LLM_PROVIDER` picks one; unset (or `auto`) keeps the automatic selection:

| `LLM_PROVIDER` | Condition | Provider | Default model |
|---|---|---|---|
| `auto` (default) | `GROQ_API_KEY` present (Streamlit Secrets or env) | **Groq** (hosted — production) | `openai/gpt-oss-120b` |
| `auto` (default) | No key | **Ollama** (localhost — development) | `mistral` |
| `groq` | Needs `GROQ_API_KEY` (error without it) | **Groq** | `openai/gpt-oss-120b` |
| `ollama` | Ignores any `GROQ_API_KEY` | **Ollama** | `mistral` |
| `fake` | Always | **Fake**: deterministic and offline, for CI and tests (`backend/llm/fake_provider.py`) | — |

The deterministic hallucination validator runs on the output of *every* provider — no provider is trusted.

The fake provider files each call under a step (`extract_requirements`, `tailor_resume`, `tailor_bullets`, `order_skills`, `cover_letter`) by a marker phrase in its prompt and answers with a deterministic function of the prompt. Tests steer it with `FAKE_LLM_SLEEP` (`step=seconds,...`), `FAKE_LLM_RAISE` (`step=unavailable|error|none,...`) and `FAKE_LLM_LOG` (a file that gets one JSON line per call, written before any sleep, so calls are countable across processes). CI runs with `LLM_PROVIDER=fake`.

### Setting the Groq key

**Streamlit Cloud:** Manage app → Settings → Secrets:

```toml
GROQ_API_KEY = "gsk_..."
```

**Local file** (gitignored): `.streamlit/secrets.toml`, same content.

**Environment** (CLI, API, Docker): `GROQ_API_KEY=gsk_...` (Docker: put it in the root `.env`; compose passes it to the UI container).

If the key is missing AND Ollama isn't running, document generation shows a friendly in-app message explaining both options — it never crashes.

## All Settings

| Variable | Where | Default | Purpose |
|---|---|---|---|
| `GROQ_API_KEY` | Secrets / env | — | Enables Groq hosted inference |
| `GROQ_MODEL` | Secrets / env | `openai/gpt-oss-120b` | Override Groq model (production-tier IDs only) |
| `GROQ_TIMEOUT` | env | `120` | Groq request timeout (s) |
| `GROQ_REASONING_EFFORT` | Secrets / env | `low` | `reasoning_effort` for Groq's reasoning models (`openai/gpt-oss-*`: `low`, `medium`, `high`; `qwen/qwen3*` also `none`). `default` leaves it out (Groq's default, `medium` for gpt-oss). Not sent to other models. Reasoning tokens count against the tokens-per-minute limit |
| `GROQ_TPM` | Secrets / env | `8000` | Tokens per minute the shared limiter keeps every process under (the free tier's limit for `openai/gpt-oss-120b`; raise it on a paid tier). Needs the database; `0` turns it off ([rate limits](#groq-rate-limits)) |
| `GROQ_LIMITER_MAX_SLEEP_S` | Secrets / env | `30` | The longest wait the limiter sleeps inside a call. A longer wait is reported like a 429 (a worker defers the task) |
| `RATE_LIMIT_MAX_WAIT_S` | env (worker) | `900` | The most one task may spend deferred by rate limits in total. Past it, a rate limit fails the attempt like any error |
| `OLLAMA_TIMEOUT` | env | `480` | Local Ollama timeout (s); first call loads the model |
| `OLLAMA_MODEL` | env | `mistral` | Override the local Ollama model (any model you have pulled, e.g. `qwen2.5:1.5b-instruct-fp16`) |
| `DB_USER` / `DB_PASSWORD` / `DB_NAME` / `DB_HOST` / `DB_PORT` | env / `.env` | dev defaults | PostgreSQL connection |
| `DATABASE_URL` | env | — | Full PostgreSQL URL (Render/Neon); takes priority over `DB_*` |
| `DB_CONNECT_TIMEOUT` | env | `3` | Seconds the corpus loader waits when probing the database |
| `SCAN_CRON` | env / `.env` | `0 9 * * *` | When the scheduler queues a scan: a 5-field crontab in **Asia/Kolkata** time (the default is 09:00 IST = 03:30 UTC) |
| `SCAN_MISFIRE_GRACE_S` | env / `.env` | `3600` | How late a missed scan may still run, in seconds. If the scheduler was down at the fire time and comes back within this window, the slot runs once; after that it is skipped. Several missed slots run once |
| `LLM_PROVIDER` | env | `auto` | `auto`, `groq`, `ollama` or `fake` (see above) |
| `AGENT_ENABLED` | env / `.env` (worker) | `false` | When `true`, every scan queues an agent run as its last step. Manual runs (`POST /v1/agent/runs`) work either way |
| `AGENT_MIN_SCORE` | env / `.env` (worker) | `20` | Triage: a job's `match_score` must be at least this ([why 20](#why-agent_min_score-is-20)) |
| `AGENT_MAX_JOB_AGE_DAYS` | env / `.env` (worker) | `14` | Triage: the job must have been seen by a scan within this many days (`last_seen_at`) |
| `AGENT_MAX_DRAFTS_PER_RUN` | env / `.env` (worker) | `5` | Triage: at most this many new applications per run (`0` drafts nothing) |
| `AGENT_LOCATIONS` | env / `.env` (worker and API) | `Bengaluru, Bangalore, Hyderabad, Pune, Chennai, Mumbai, Gurgaon, Gurugram, Noida, Delhi, NCR, India` | Triage: comma-separated. A job's location, or one of its postings', must contain one of these as whole words (case and spacing ignored). The API marks and filters jobs with it (`GET /v1/jobs`) |
| `AGENT_ACCEPT_GLOBAL_REMOTE` | env / `.env` (worker and API) | `false` | Triage: `true` also accepts remote jobs that don't mention India (plain "Remote", "Remote - USA"). Remote jobs that mention India are always accepted |
| `AGENT_EXCLUDE_TITLE_WORDS` | env / `.env` (worker) | `senior,sr,staff,principal,lead,manager,director,head,architect,vp,distinguished` | Triage: comma-separated. A job whose **title** contains one of these as a whole word (case-insensitive) is not drafted for. `none` turns the filter off. Scoring is unchanged |
| `AGENT_APPROVAL_TTL_DAYS` | env / `.env` (worker) | `7` | An application nobody approves, edits or declines within this many days of its latest draft expires |
| `AGENT_MEMORY_MAX_BOOST` | env / `.env` (worker) | `5` | Triage: the most a job's matching `*_prefer` memories can add to its triage **order** key, in score points. Never added to its score, never past `AGENT_MIN_SCORE`. `0` turns the boost off |
| `AGENT_LEARN_COMPANY_DECLINES` | env / `.env` (worker) | `2` | Memory: a company you declined this often (and never approved) is learned as `company_avoid` |
| `AGENT_LEARN_TITLE_DECLINES` | env / `.env` (worker) | `3` | Memory: a title word you declined this often (and never approved) is learned as `title_avoid` |
| `AGENT_LEARN_PREFER_APPROVALS` | env / `.env` (worker) | `2` | Memory: a company, title word or location you approved this often (more often than declined) is learned as `*_prefer` |
| `AGENT_FOLLOW_UP_DAYS` | env / `.env` (worker and API) | `7` | A follow-up is due this many days after you log `applied`, unless a reply is logged first. Read when `applied` is logged, so the API (or the Tracker UI) process needs it too |
| `GMAIL_CREDENTIALS_FILE` | env / `.env` (worker) | — | Path of a Google OAuth **Desktop app** client JSON. Gmail drafts are on only when this is set |
| `GMAIL_TOKEN_FILE` | env / `.env` (worker) | `data/secrets/gmail_token.json` | Where the OAuth token is written and read (gitignored) |
| `API_TOKEN` | env / `.env` (API) | — | The bearer token for scripts: `Authorization: Bearer <API_TOKEN>`. Every operation except `/healthz` and login needs it or a [login session](#login-and-sessions). Unset: no token is valid. Without a token or a login password the API **refuses to listen beyond localhost** (`python -m backend.api --host 0.0.0.0` exits 2) |
| `APP_ORIGINS` | env / `.env` (API) | `https://localhost,http://localhost:5173` | The origins the web app is served from, comma-separated. A login must come from one of them |
| `WEB_PORT` | `.env` (Compose) | `443` | The port of the web app on `127.0.0.1`. With another one set `APP_ORIGINS` too: `https://localhost:8443` |
| `API_URL` | env (`npm run dev`) | `http://127.0.0.1:8000` | Where the web app's dev server finds the API |
| `TRUSTED_PROXIES` | env / `.env` (API) | — (Compose: `172.30.57.10`, its Caddy) | Reverse proxies in front of the API (IP addresses or CIDR ranges, comma-separated). `X-Forwarded-For` is believed only from these |
| `SESSION_IDLE_HOURS` | env / `.env` (API, worker) | `12` | Hours after its last request a login session ends (`0.5` is 30 minutes; the least allowed is 5 minutes) |
| `SESSION_MAX_DAYS` | env / `.env` (API, worker) | `7` | Days after the login it ends whatever happens |
| `AGENT_DAILY_TOKEN_BUDGET` | env / `.env` (worker; the API shows it) | `0` (off) | Tokens per day (midnight to midnight, Asia/Kolkata) the agent may spend. Over it, an application task is deferred to the next day, not failed ([budget](#the-daily-token-budget)). UI and CLI calls count toward it but are never blocked |
| `LOG_FORMAT` | env (worker, scheduler, API) | `json` | `json`: one JSON object per line with `task_id`, `kind`, `application_id`, `thread_id`; `text`: the previous format. Secrets are masked either way |
| `HEARTBEAT_INTERVAL_S` | env (worker, scheduler) | `15` | How often each worker and scheduler process writes its heartbeat row |
| `READY_HEARTBEAT_MAX_AGE_S` | env (API) | `120` | `GET /readyz`: a worker and a scheduler leader must have beaten within this many seconds |
| `READY_MAX_QUEUE_LAG_S` | env (API) | `900` | `GET /readyz`: the oldest due task may wait at most this long |
| `MAINTENANCE_CRON` | env / `.env` (scheduler) | `30 3 * * *` | When the daily maintenance task is queued (Asia/Kolkata; 03:30 IST) |
| `MAINTENANCE_DRY_RUN` | env / `.env` (scheduler) | `false` | `true`: the scheduled maintenance runs only report what they would free |
| `RETENTION_SUCCEEDED_DAYS` / `RETENTION_DEAD_DAYS` | env (worker) | `30` / `90` | Maintenance deletes succeeded / dead tasks finished longer ago than this |
| `RETENTION_LLM_USAGE_DAYS` / `RETENTION_HEARTBEAT_DAYS` | env (worker) | `90` / `7` | Maintenance deletes `llm_usage` rows / heartbeats of processes gone this long |

## Scheduled scans

`python -m backend.scheduler` reads `SCAN_CRON` and `SCAN_MISFIRE_GRACE_S` at start-up and refuses to start (exit code `4`) if either is malformed. Changing `SCAN_CRON` replaces the stored schedule on the next start, and the next run is computed from the new expression. The scheduler needs the database (`DATABASE_URL` or `DB_HOST`), and so does the worker that runs the scans. See [DEPLOYMENT.md](docs/DEPLOYMENT.md#scan-scheduler).

```bash
SCAN_CRON="30 6 * * 1-5" SCAN_MISFIRE_GRACE_S=1800 DB_HOST=localhost python -m backend.scheduler   # 06:30 IST on weekdays
```

## The agent (Phase 4, dry run)

The agent drafts a tailored resume and cover letter for the best new jobs. It never sends, uploads or submits anything (ADR-001). The worker reads the `AGENT_*` variables at the start of each run, so a changed `.env` takes effect on the next run without a restart. A malformed value fails the run with a clear error.

Triage takes jobs that were scored for the **current** profile under the **current** scoring cache key, passed the hard gates, score at least `AGENT_MIN_SCORE`, were seen within `AGENT_MAX_JOB_AGE_DAYS`, have no application yet, have no `applied`, `dismiss` or `declined` event, are in a location the agent may draft for, and have a title the seniority filter keeps. It takes the best `AGENT_MAX_DRAFTS_PER_RUN` of them.

Seniority filter (triage only): a title is skipped when it contains one of `AGENT_EXCLUDE_TITLE_WORDS` as a whole word, case-insensitively. Punctuation and hyphens split words, so `"Senior Staff Software Engineer"`, `"Sr. ML Engineer"` and `"Tech-Lead"` are skipped, while `"Leading-edge AI Engineer"` (`leading` is not `lead`), `"Headless CMS Developer"` and `"AI Engineer"` are kept. The job's score and rank don't change; the agent just doesn't draft for it.

Location rules (triage only; scoring and ranking never look at them): a location qualifies when it contains one of `AGENT_LOCATIONS` as whole words (`"Bengaluru, India"` contains `bengaluru`; `"Indianapolis"` doesn't contain `india`). A remote location (`remote`, `anywhere`, `worldwide`, `wfh`) qualifies only if it mentions India, or with `AGENT_ACCEPT_GLOBAL_REMOTE=true`. A job qualifies if its own location or any of its postings' does. When a posting qualifies, the application uses that posting's location and `apply_link`.

Phase 6: triage also applies the agent's memories (below): `*_avoid` memories leave jobs out and `*_prefer` memories reorder the rest, without changing any score.

Drafts go to `data/applications/<application_id>/`. See [DEPLOYMENT.md](docs/DEPLOYMENT.md#agent-dry-run) and [API.md](docs/API.md#agent-phase-4-dry-run).

```bash
AGENT_ENABLED=true AGENT_MIN_SCORE=25 DB_HOST=localhost python -m backend.worker
```

### Why `AGENT_MIN_SCORE` is 20

`match_score` is not a percentage, and real scores are low. On the real corpus (3,875 jobs, one real profile, measured for the Phase 5 review), the jobs triage could ever take (in an `AGENT_LOCATIONS` location, seen within 14 days, passed the hard gates) were 41, with these scores:

| max | p99 | p95 | p90 | p75 | p50 | min |
|---|---|---|---|---|---|---|
| 30.38 | 29.15 | 26.97 | 21.62 | 17.96 | 15.09 | 2.88 |

The old default, 80, was above the best score in the corpus, so triage took nothing. 20 sits just under the 90th percentile: roughly the best tenth of the jobs the agent may draft for, which with `AGENT_MAX_DRAFTS_PER_RUN=5` is a handful of drafts per run rather than none or all of them. It only gates triage; it changes no score. Re-check it when the profile, the corpus or the scoring formula changes (the score distribution moves with all three), and raise it if the Inbox fills with weak matches.

## Approvals and Gmail drafts (Phase 5)

Every drafted application waits for you (`awaiting_approval`) in the web app's **Inbox** or via `POST /v1/applications/{id}/decision` ([API.md](docs/API.md#approval-gate-phase-5)). Approving builds the application packet. Nothing is ever sent or submitted: you apply from the apply link. A version nobody decides on within `AGENT_APPROVAL_TTL_DAYS` (7) expires.

**Gmail drafts (optional).** With `GMAIL_CREDENTIALS_FILE` set, approving an application whose job description names a contact address also creates **one Gmail draft** to it, with the resume and cover letter attached. It is a draft: the agent cannot send it (the Gmail wrapper has no send code at all; the `gmail.compose` scope alone would allow it). To set it up:

1. In Google Cloud, create an OAuth client of type **Desktop app** with the Gmail API enabled, and download its JSON (e.g. to `data/secrets/gmail_client.json`; `data/secrets/` is gitignored).
2. Authorize once, on a machine with a browser: `GMAIL_CREDENTIALS_FILE=data/secrets/gmail_client.json python -m backend.integrations.gmail_auth`. This asks for the single `gmail.compose` scope and writes `data/secrets/gmail_token.json` (or `GMAIL_TOKEN_FILE`).
3. Give the worker the same `GMAIL_CREDENTIALS_FILE` (and `GMAIL_TOKEN_FILE` if you moved it). The token refreshes itself.

Without `GMAIL_CREDENTIALS_FILE`, approval stops at the packet (`ready_to_apply`).

## Memory and follow-ups (Phase 6)

The agent keeps **memories** of your preferences ([API.md](docs/API.md#memory)): ones you state (`/v1/memories`, the Inbox's Memory section) and ones it learns from your approvals and declines with the `AGENT_LEARN_*` thresholds above. They only steer triage: avoid memories keep matching jobs out, prefer memories move matching jobs up the order by at most `AGENT_MEMORY_MAX_BOOST`. Every learned memory shows its evidence (the decisions and your decline reasons). Deactivate one to stop it, and to stop it from being learned again.

**Follow-ups** ([API.md](docs/API.md#follow-ups)): `AGENT_FOLLOW_UP_DAYS` after you log `applied` with no reply logged, the application shows under **Follow-ups due** in the Inbox, and with Gmail configured and a contact address in the posting one follow-up **draft** is created. Nothing is sent.

**The learning-to-rank export:** `python -m backend.ltr.export --out data/ltr/outcomes.csv` (gitignored) or `GET /v1/ltr/export`. It is a dataset only; training waits for 50 labelled outcomes.

## Job sources

The collector reads only the public Greenhouse, Lever and Ashby job-board APIs (ADR-001 guardrail 3), for the slugs listed in `backend/job_scraper/ats_collector.py`: `GREENHOUSE_COMPANIES`, `LEVER_COMPANIES`, `ASHBY_COMPANIES`. To add a company, probe it first:

```bash
python -m backend.job_scraper.probe_boards Razorpay "Sarvam AI" "Observe.AI"
python -m backend.job_scraper.probe_boards "Fi=epifi,fimoney" --json probe.json   # exact slugs
```

For each name it tries a few slug spellings (joined, hyphenated, first word, each with `india` / `hq`) on all three APIs, and **keeps a board only if it answers 200 and has at least one posting `AGENT_LOCATIONS` accepts**. Everything else is listed as dropped, with the reason (no board under any slug, a board with no eligible posting, a network error). It prints the lines to add; nothing is written. A short slug can be someone else's board, so check the board name and sample posting it shows.

Phase 6 added seven India boards this way (verified 2026-11-23, India-eligible / total postings): Greenhouse `groww` (7/7), `observeai` (5/10), `inmobi` (39/71); Lever `cred` (11/12), `meesho` (47/48), the first Lever boards; Ashby `atlan` (3/7), `sarvam` (40/40). Of the other 33 candidates probed, Freshworks, Navi, Slice and Fi have boards with no India posting, and the rest have no public board under any slug tried.

## Job corpus source

Every reader (API, Streamlit, CLI) loads jobs through `backend/database/corpus.py`, in this order:

1. **PostgreSQL `canonical_jobs`**, but only if a database is **explicitly configured** (`DATABASE_URL` or `DB_HOST` is set), it is reachable (probed once per process with `DB_CONNECT_TIMEOUT`), and it holds collected jobs.
2. **`data/jobs.json`**, the full local corpus (gitignored).
3. **`data/sample_jobs.json`**, the committed 120-job sample used by deployments.

The tracker still uses the `DB_*` dev defaults with nothing set, the demo's too: next to a running Compose stack it writes into that database. The corpus deliberately doesn't, so a DB-less deployment never tries to connect. For local development against the Docker database, set `DB_HOST=localhost` to have the collector and the app use Postgres:

```powershell
$env:DB_HOST = "localhost"
python -m backend.job_scraper.ats_collector            # upserts into canonical_jobs
python -m backend.database.corpus import data/jobs.json # one-time: seed the DB from an existing JSON corpus
python -m backend.database.corpus export                # DB -> data/jobs.json (refreshes the JSON fallback)
python -m backend.database.corpus status                # which source is active, and its size
```

With no database, the collector dedupes into `data/jobs.json` on (company, normalized title) instead of appending.

## Draft quality (Phase 7)

- **Claim verifier.** Every drafted application makes two extra LLM calls (`verify_resume_claims`, `verify_letter_claims`) that list the documents' factual claims about you and check each against your profile; a deterministic guard keeps a claim "supported" only with a verbatim profile quote. Unsupported claims mark the application *needs review* in the Inbox. There is no setting: it is part of the truthfulness check (guardrail 5).
- **Your profile's facts.** The drafting prompts state your degree, college and years and your experience exactly as your profile has them. The resume parser does not extract work experience yet, so `experience` is usually empty and the prompts say so; an `experience` list in `data/candidate_profile.json` (each entry: title / company / duration / description) is used as evidence when present.
- **Company names.** Letters use a company's display name (`canonical_jobs.company_display`). Greenhouse postings carry it; for Lever and Ashby boards add the slug's name to `COMPANY_DISPLAY_NAMES` in `backend/job_scraper/company_names.py` when you add the board. Without one, the slug is used.

## Groq rate limits

Groq limits tokens per minute per model (8,000 for `openai/gpt-oss-120b` on the free tier, refilled continuously). One drafted application is three calls of about 1.5–2.5K tokens each. Two things keep the agent inside the limit:

- **A shared limiter.** With a database, every Groq call first reserves its estimated tokens from one bucket per model in the `llm_rate_limits` table (`backend/llm/limiter.py`), shared by all workers and the UI. The reservation is corrected to the response's actual usage and clamped to Groq's own `x-ratelimit-remaining-tokens`. A short wait is slept (`GROQ_LIMITER_MAX_SLEEP_S`); a longer one is treated like a 429.
- **429s defer instead of failing.** A 429 (or a long limiter wait) raises `LLMRateLimitedError` with the wait Groq states (the larger of `Retry-After` and "try again in 11.1s"). The worker puts the task back in the queue for that long **without using up an attempt** (`tasks.deferrals`, `tasks.deferred_s`), and the graph resumes at the step that was waiting, so finished LLM calls are not repeated. A task deferred for more than `RATE_LIMIT_MAX_WAIT_S` in total fails the attempt normally.

Without a database (the hosted demo) there is no limiter, and a 429 shows the same "Groq rate limit reached" message as before.

## Why `openai/gpt-oss-120b`

Groq shut down v1's `llama-3.3-70b-versatile` on 2026-08-16 (calls to it now fail with 404 `model_not_found`) and names `openai/gpt-oss-120b` as the replacement in its [deprecations list](https://console.groq.com/docs/deprecations). It is on Groq's **production-tier** list (preview models "may be discontinued at short notice" per Groq's deprecation policy) and is the largest model there: the tailoring prompts demand strict JSON plus hard constraints ("do NOT add tools not in the original bullets"), and the validator rejects whatever breaks them. `openai/gpt-oss-20b` is the cheaper production alternative. It supports `response_format: json_object`, eliminating markdown-fence parsing failures. It is a reasoning model: the reasoning comes back in a separate field (the JSON answer is parsed alone), and its tokens count toward the tokens-per-minute limit. Verified against [Groq's model docs](https://console.groq.com/docs/models) on 2026-11-27; re-check that page before changing `GROQ_MODEL`.

## Operations (Phase 8)

### Health and readiness

- `GET /healthz` is **liveness**: the API process answers (no database call).
- `GET /readyz` is **readiness** of the always-on agent: 200 only when the
  database answers, a worker wrote a heartbeat within
  `READY_HEARTBEAT_MAX_AGE_S` (120 s), a scheduler holding the leader lock
  did too, and the oldest due task has waited at most `READY_MAX_QUEUE_LAG_S`
  (900 s). It returns every check either way (503 when one fails), plus the
  daily token budget as detail.
- The worker and the scheduler write their heartbeat (`process_heartbeats`)
  every `HEARTBEAT_INTERVAL_S`. The compose healthchecks run
  `python -m backend.ops.health worker|scheduler`, which wants *this
  container's* process to have beaten within the window.

### Logs and metrics

- Logs are JSON lines by default (`LOG_FORMAT=text` for the old format). A
  task's every line carries `task_id`, `kind`, `application_id` and
  `thread_id`, including the lines its LangGraph nodes write.
- `GET /metrics` serves Prometheus text, read from Postgres at scrape time
  (no metrics server, no push gateway): `aja_queue_tasks{kind,status}`,
  `aja_queue_lag_seconds`, `aja_task_duration_seconds` (histogram per
  kind), `aja_task_rate_limit_deferrals_total`,
  `aja_task_budget_deferrals_total`, `aja_llm_calls_total` and
  `aja_llm_tokens_total{provider,step,type}`, `aja_llm_tokens_today`,
  `aja_applications{status}`, `aja_applications_needs_review_ratio` and
  `aja_process_heartbeat_age_seconds`. Every LLM call's tokens are
  recorded in `llm_usage` with its step (`cover_letter`,
  `verify_letter_claims`, ...).

### The daily token budget

`AGENT_DAILY_TOKEN_BUDGET` (off by default) caps what the agent spends per
day. Before every LLM call made inside a worker task, today's usage (every
process, midnight to midnight Asia/Kolkata) plus the call's prompt
estimate is checked against it. Over budget, the task is **deferred to the
next day**: the attempt is given back, `tasks.budget_deferrals` counts it,
the wait is not capped like a rate limit, and the application resumes at
the step it stopped in. The Inbox shows today's usage and how many tasks
wait; `/readyz` and `/metrics` show it too. A call that is allowed can
still overshoot by its own completion (the check estimates the prompt).

### Maintenance and retention

The scheduler queues one `maintenance` task a day (`MAINTENANCE_CRON`).
It deletes succeeded tasks after `RETENTION_SUCCEEDED_DAYS` and dead ones
after `RETENTION_DEAD_DAYS`; the LangGraph checkpoints of finished threads
(applications declined, expired, ready to apply, email drafted or failed,
and finished agent runs), **keeping each thread's latest checkpoint** so
it can still be read and resumed; job scores of cache keys and profile
hashes other than the current and the previous one (rows an application
points at stay); old usage and heartbeat rows; and expired login sessions
and day-old login throttle counters. Run it by hand, or see what it would
free:

```bash
python -m backend.ops.retention --dry-run
```

### Retrying a decision

A decision whose task died after it was applied (for example Gmail was
down while the draft was made) is listed in the Inbox under "Decisions
that did not finish". **Retry** (or `POST
/v1/applications/{id}/decision/retry`) resumes it where it stopped:
nothing is done twice and the Gmail draft stays exactly-once.

### The app's user

The app has one user. Events, applications and memories belong to one row of
`users`, marked `is_owner`. Its email and name are labels that follow your
profile: correct your email, or upload a resume with another one, and the
tracker, the memories and the applications stay yours.

A database from before v3 has no marked row. The first time one is needed, the
app takes the row with your profile's email, or, if there is none, the row with
the most events, applications and memories. It never deletes or merges another
row. If another one holds something, the log says which, by number. To use that
one instead, stop the app and run this in the database (here for row 2):

```sql
BEGIN;
UPDATE users SET is_owner = false WHERE is_owner;
UPDATE users SET is_owner = true WHERE id = 2;
COMMIT;
```

### Login and sessions

The web app logs in with one password, set on the host with
`python -m backend.api.set_password` (in Compose, before the first
`docker compose up` too: `docker compose run --rm api python -m
backend.api.set_password`). It asks twice, without echo. A script pipes it in
with `--stdin`; it can't be an argument, which would end up in the shell
history. It is stored as an argon2id hash, and changing it ends every session. How login, cookies and CSRF tokens work:
[API.md](docs/API.md#authentication).

- `APP_ORIGINS` must list the exact origin in the browser's address bar.
  Logins from any other are refused with a 403.
- `TRUSTED_PROXIES`: behind a reverse proxy, every request reaches the API
  from the proxy's address. Name the proxy here so that the login throttle
  sees the real client in `X-Forwarded-For`. The header is ignored from
  everyone else, who could write anything into it. Without this setting all
  clients behind the proxy share one throttle. In Compose it is already the
  `web` service's Caddy: name single addresses, not whole Docker networks,
  because every container in such a network could then claim to be anyone.
- Start the API with `python -m backend.api`. A bare `uvicorn` applies its own
  proxy-header handling first (add `--no-proxy-headers`).
- A malformed value in any of these settings stops the API at startup.

### Security

- Every API operation except `/healthz` and login needs the bearer token or
  a login session, reads included. With neither configured they all answer
  401, on localhost too.
- The API refuses to listen on anything but localhost without `API_TOKEN` or
  a login password it can confirm (`python -m backend.api`, which the image
  and compose use, exits 2; a direct `uvicorn --host 0.0.0.0` run fails at
  startup).
- Compose publishes the web app, the API, the UI and the
  database on `127.0.0.1` only. The UI has no login and can approve
  decisions: publish it on another interface only behind your own auth.
- Logs never carry `GROQ_API_KEY`, `API_TOKEN`, the database password, the
  Gmail tokens, or the login's passwords, session ids and CSRF tokens: both
  log formats mask them, and the bearer token, Groq key and Google token
  shapes, wherever they appear.
