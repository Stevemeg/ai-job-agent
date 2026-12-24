# Changelog

All notable changes to this project. Format follows [Keep a Changelog](https://keepachangelog.com/); versions follow [SemVer](https://semver.org/) once releases begin.

## [Unreleased] — v2.1, to be released as 3.0.0

The backend and the screens of the web app of
[ADR-002](docs/adr/ADR-002-web-frontend.md) ([plan](docs/V2_1_PLAN.md), phases
U1 to U4). It replaces Streamlit, except for the demo without a database.

### Breaking
- **Reads need credentials.** Every operation except `GET /healthz` and `POST /v1/auth/login` needs `Authorization: Bearer <API_TOKEN>` or a login session, on localhost too. That includes `GET /readyz` and `GET /metrics`: give your Prometheus scrape job the token.
- **An unset `API_TOKEN` no longer means an open API.** With neither a token nor a password configured, every other operation is a 401.
- **Errors are `application/problem+json`** (`type`, `title`, `status`, `detail`), and `detail` is always a string. The flags of a rejected edit moved from `detail.flags` to `flags`; a malformed request's list moved from `detail` to `errors` and no longer repeats the values sent; a 503 from `/readyz` carries `ready` and `checks` next to the problem's members.
- An `apply_link` that isn't `http(s)` is returned as `null`.
- **Compose has no `ui` service any more**, and nothing listens on port 8501. The web app on `https://localhost` has everything it had ([the list](docs/STREAMLIT_PARITY.md)). After the update, `docker compose up -d --build --remove-orphans` takes the old container away. The image has no Streamlit.
- **The Streamlit app has no Inbox any more**, with a database either: it has no login, and could approve. Without a database it is unchanged.
- The operation ids in the OpenAPI document changed (they are the endpoint functions' names now).

### Added
- **Login:** `POST /v1/auth/login`, `POST /v1/auth/logout`, `GET /v1/auth/session`, and `python -m backend.api.set_password`. Sessions are kept in Postgres (only a hash of the id), end after 12 idle hours or 7 days, and need a CSRF token for every change. Wrong passwords slow down further attempts and never lock the account.
- **Jobs:** `GET /v1/jobs` (ranked jobs with ids, dates, filters and their application), `GET /v1/jobs/{id}` (description, postings, the full explanation of the score), and `POST /v1/jobs/{id}/application`, which starts an application for a job the agent did not pick, with the same checks and the same approval.
- `POST /v1/applications/{id}/retry` drafts a failed application again from its last checkpoint; finished LLM calls are not repeated (kill-tested).
- `GET /v1/decisions/failed`, `GET /v1/follow-ups/due` and `GET /v1/overview`.
- **What the inbox needs:** `open_points`, `last_decision` and `applied_at` on every application, `points` (what the profile doesn't back up, and where) and `follow_up_days` in the detail, `GET /v1/applications?open=true`, `waiting_for_you` in the overview, and `POST /v1/applications/{id}/applied`, which logs that you applied and schedules the follow-up as the tracker does.
- Response schemas for the claims, the validators' reports, the resume projects, the match, the packet and the parser's confidence, which were free-form objects. The values are the same.
- `X-Background-Refresh`: a request with this header is checked against the session but doesn't keep it alive, so a page that updates itself doesn't stay logged in forever.
- **Live updates:** `GET /v1/events` streams which tasks and applications changed (Server-Sent Events), from Postgres triggers.
- `docs/openapi.json`, the committed OpenAPI document: every operation has a response schema, error schema, security requirement and short operation id. CI fails when it is out of date (`python -m backend.api.openapi --check`).
- Settings: `APP_ORIGINS`, `TRUSTED_PROXIES`, `SESSION_IDLE_HOURS`, `SESSION_MAX_DAYS`.
- `ranking` in `GET /v1/jobs` and `GET /v1/overview`: whether the scores belong to the current profile (`current`, `outdated`, `none`). After a profile change the list keeps showing the most recent ranking, marked as outdated, instead of nothing. A new table, `rankings`, records completed rankings.
- `python -m backend.api.set_password --stdin`, for scripts and CI.
- **The web app** (`frontend/`): React 19 in strict TypeScript, on types generated from `docs/openapi.json`, with a login, light and dark themes, phone and desktop layouts, and live updates.
  - **Inbox:** the letter with the checker's marks in place, the resume's changes and why the job matched; approve, decline or edit, then both files and "I have applied". An edit that says something your profile doesn't is shown at its paragraph and saved only if you keep it.
  - **Jobs:** search, filters and pages in the address; for one job the parts of its score, your skills and the description; and a draft for a job the agent did not pick. An outdated ranking says so, and ranking again is always your click.
  - **Profile:** upload a resume, see what was read with low confidence, and correct education, experience, projects and skills.
  - **Tracker:** what you applied for, what happened and when to follow up; log the next step with a note, or add a job yourself. The Inbox has the group "Time to follow up".
  - **Agent:** the last drafting run as a sum, the last job board reading, what runs and waits now, and buttons that start either after asking. **What it learned** shows every memory with the decisions behind it; add, edit, switch off or delete them.
  - **How you compare:** the resume check and how it is scored, what would help most, the skills jobs ask for, and the roles that fit.
  - **Profile > Contact:** name, email, phone and links. Text you have not saved is merged field by field with a version saved elsewhere; where both changed, you choose.
- **`followed_up`**, a tracker event for "I wrote to them". It ends the reminder and nothing else.
- **`Idempotency-Key`** for `POST /v1/tracker/events`, and an optional note for `POST /v1/applications/{id}/applied`.
- **`ETag` and `If-Match`** for the profile: a save of an outdated version is a 412.
- `considered` and `over_cap` in an agent run's result, `next_scan_at` in the scheduler's health, `company` in a scan's failed sources, `display_value` in a memory, `reason` in an open point, `how`, `domains` and `total_jobs` in the profile's analysis, and the application, follow-up and dates of each tracked job.
- Live updates for tracker events and memories.
- **Compose service `web`:** Caddy serves the web app on `https://localhost` and passes only `/api/v1/*` and `/api/healthz` to the API, with a strict Content-Security-Policy. `WEB_PORT` moves it to another port.
- CI jobs `frontend` (types, lint, unit tests, build) and `web-smoke` (the Compose stack in Chromium, Firefox and WebKit: an application from draft to files, and every screen checked by axe).

### Changed
- **Compose no longer requires `API_TOKEN`:** a login password will do. On a first run set it before `docker compose up`: `docker compose run --rm --build api python -m backend.api.set_password`.
- Compose sets `TRUSTED_PROXIES` to the address of its own Caddy.
- `GET /v1/events` sends a comment line as soon as it opens. Firefox and Safari reported the stream as open only after the first ping, 15 seconds later.
- Saving a profile that says the same as the stored one no longer rewrites the file, which outdated every score and replaced the backup.
- The API listens beyond localhost with a token **or** a password. If neither can be confirmed (for example the database is down and there is no token), it refuses.
- An uploaded resume must start like a PDF; a renamed file of another kind is a 422 before anything parses it.
- Request bodies over 11 MB are refused with a 413 before they are read.
- On SIGTERM the API ends its open event streams at once and gives other requests 4 seconds.
- `pydantic`, `pydantic-core`, `argon2-cffi` and `argon2-cffi-bindings` are pinned exactly.
- PyMuPDF is pinned to 1.27.2.3 and imported by its own name instead of `fitz`.
- The daily maintenance also deletes expired login sessions and old throttle counters.

### Fixed
- **Another email in the profile opened an empty tracker,** without memories, and let the agent draft the same jobs again: the user was looked up by it. The app's user is one row now, whatever the profile says ([CONFIGURATION.md](CONFIGURATION.md#the-apps-user)). The first start adopts the row of the current email or, if there is none, the one with the most history. No other row is changed.
- **A scanned resume replaced the profile with an empty one.** It is refused now.
- A company in a memory or a tracker event, typed as the jobs show it ("DoorDash"), was not the one the agent knows by its board's name ("doordashusa"), so the memory had no effect and the event belonged to another job.
- **Every 30 seconds a request or a task could be ended as a deadlock** (2.0.0 too). Each new process checks the database's schema, and the health checks of the worker and the scheduler start one every 30 seconds. The check locked every table, even with nothing to change. It looks first now, and locks nothing in a current database.
- The first request could deadlock with a worker or scheduler that was just starting.
- **A resume without a phone, college or grade made the profile unreadable:** the upload saved it but answered 500, and so did every `GET /v1/profile` after it. What the parser doesn't find is an empty text now.
- Parsing an uploaded resume blocked every other request to the API; it runs in a worker thread now.
- Two first requests at the same time could fail with a 503 while both created the user's row.
- Compose did not pass `AGENT_DAILY_TOKEN_BUDGET` to the worker, so the budget set in `.env` had no effect there.

### Security
- Session ids, CSRF tokens, password hashes and `password` fields are masked in every log line.

## [2.0.0] — 2026-12-22 · Always-On Agent

v2 turns the request-driven v1 pipeline into a durable, scheduled agent that
stops for your approval before anything leaves the system. It never submits
an application and never sends an email. Architecture: [ADR-001](docs/adr/ADR-001-v2-always-on-architecture.md);
phases and acceptance criteria: [V2_PLAN.md](docs/V2_PLAN.md); self-audit:
[RELEASE_AUDIT_V2.md](docs/RELEASE_AUDIT_V2.md).

### Added
- **Data layer (Phase 1):** collectors upsert into `canonical_jobs` (posting ids, content hashes, first/last seen); ranking reads the corpus from Postgres with the JSON fallback intact; idempotent migrations for every schema change.
- **Durable worker (Phase 2):** a Postgres task queue (`SKIP LOCKED` claims, leases with heartbeats, retries with backoff, idempotency and concurrency keys) and `python -m backend.worker`; ranking runs as a task, the single writer of `ranked_jobs.json`. Kill-tested.
- **Scheduled incremental scans (Phase 3):** `python -m backend.scheduler` (APScheduler, `Asia/Kolkata`, leader by advisory lock) queues one scan per slot; only new or changed jobs are re-scored (`job_scores` cache keyed on a scoring fingerprint).
- **Agent graphs (Phase 4):** LangGraph with a Postgres checkpointer: a run graph (refresh ranking, triage, dispatch) and one application graph per job (requirements, tailored resume, cover letter, validation, rendering). A crash resumes at the node it died in.
- **Approval gate and execution (Phase 5):** `interrupt()` after drafting; approve, edit (re-validated) or decline from the Streamlit Inbox or `POST /v1/applications/{id}/decision`; approval builds a packet and at most one Gmail **draft**, exactly once (deterministic Message-ID, kill-tested); decisions log events; undecided drafts expire.
- **Memory and follow-ups (Phase 6):** preferences learned from decisions steer triage only; an `applied` event schedules a follow-up draft; one cover-letter validator for every letter; seven verified India ATS boards; the learning-to-rank export.
- **Draft quality (Phase 7):** Groq `openai/gpt-oss-120b` with reasoning effort low; rate limits defer instead of failing, under a shared tokens-per-minute limiter; normalized validators that compare numbers by value; the claim verifier with its deterministic quote guard; prompts that state education and experience; company display names.
- **Hardening (Phase 8):**
  - The claim guard also checks the claim's own names (a real quote no longer saves "sub-second latency with Kafka"), and an elided quote must come from one evidence item.
  - The letter prompt forbids unsupported adjectives and superlatives (on the same five jobs: unsupported letter claims 32 → 19, adjective claims 15 → 0).
  - Ordinary action verbs ("Provided", "Attained" and 213 others: 215 audited verbs) are no longer flagged as tools; letter flags the job description names are categorized `jd_term` and listed apart in the Inbox.
  - The resume parser extracts work experience and internships; the profile editor (Review & Edit, `PUT /v1/profile/education`, `PUT /v1/profile/experience`) adds or corrects education and experience; prompts, validators, the verifier and the rendered resume use them.
  - `GET /readyz` (database, a worker heartbeat, a scheduler leader, queue lag) next to the `GET /healthz` liveness probe; worker and scheduler heartbeats; compose healthchecks for every service.
  - JSON logs carrying `task_id` / `application_id` / `thread_id`; `GET /metrics` in Prometheus text (queue depth and lag, task durations, LLM tokens by step and provider, deferrals, the needs_review rate); every LLM call's tokens in `llm_usage`.
  - `AGENT_DAILY_TOKEN_BUDGET`: over budget, agent work is deferred to the next day, not failed.
  - A daily `maintenance` task (and `python -m backend.ops.retention --dry-run`) prunes old tasks, finished threads' checkpoints (keeping the latest), stale job scores, usage rows and heartbeats.
  - `POST /v1/applications/{id}/decision/retry` and the Inbox's Retry re-drive a decision that died after it was applied, exactly once (kill-tested).

### Changed
- The API runs through `python -m backend.api` (the image's and compose's command); logs are JSON by default (`LOG_FORMAT=text` for the old format).
- Docker Compose runs the worker and the scheduler too, requires `API_TOKEN`, and publishes the API, the UI and the database on `127.0.0.1` only.
- `PUT /v1/profile` keeps `experience`; the Review & Edit form edits every education entry and keeps profile keys it doesn't show.
- `resume_parser.api` loads PyMuPDF and pandas only to parse a PDF.

### Fixed
- An INTERNSHIPS / WORK EXPERIENCE section after PROJECTS was read as one more project.
- Saving Review & Edit dropped every education entry but the first.
- The claim verifier flagged statements of intent ("I will apply...", "I look forward to...") as unsupported claims. Its prompt now leaves them out; a fact, an availability or a start date inside one is still checked.
- An en or em dash between words was read as a hyphen, so "KPIs—including" became one unverified term. It is punctuation now; "2022–2026" and hyphenated words are unchanged.
- "Attained" and 35 similar verbs flagged true resume bullets. Verbs that claim a credential, an honor or a position ("Awarded", "Certified", "Founded") are still flagged.
- The resume parser kept a line-break hyphen inside a word ("gen- erated"), so the verifier rejected true claims quoted from it. Such words are joined; hyphenated compounds keep their hyphen. A profile parsed before this fix keeps the broken words until you upload the resume again or correct them in Review & Edit.

### Security
- The API refuses to listen beyond localhost without `API_TOKEN` (the launcher exits 2; a direct `uvicorn --host` run fails at startup).
- Logs and stored task errors mask `GROQ_API_KEY`, `API_TOKEN`, the database password, the Gmail access and refresh tokens and the OAuth client secret, plus bearer tokens and Groq / Google token shapes.
- `API_TOKEN` guards every mutating endpoint (Phase 5); the Gmail wrapper cannot send.

### Not changed
- Scoring and ranking outputs (`FORMULA_VERSION` 1), every existing API contract (all changes are additive), and the DB-less Streamlit demo.

## [1.0.0] — 2026-07-13

First stable release. Everything below shipped between 0.4.0 and 1.0.0.

### Added
- v1.0 release-readiness audit ([docs/RELEASE_AUDIT_V1.md](docs/RELEASE_AUDIT_V1.md)): 0 critical, 4 high (3 fixed), 8 medium (3 fixed) findings

### Fixed
- **Parser: projects without duration lines extracted zero projects** (live failure on a real resume). Segmentation is now title-driven when no dates exist: a title-like line followed by bullets starts a project. Checkmark (✓/✔) and arrow bullets recognized. Bullet separators (•) now preserved in descriptions so downstream bullet counting works.
- **Parser: education grabbed arbitrary nearby prose as the institution** (live failure: institution = "Docker command."). Institution now requires an institution keyword (institute/university/college/…), same-line "College — Degree" layouts are split correctly, and section-header lines are never candidates. Honest `None` when nothing matches. 8 new regression tests (68 total).
- White-on-white text for users whose Streamlit defaulted to the dark theme: the palette now lives in `.streamlit/config.toml` (`base = "light"`) so all native widgets follow it; theme.py no longer forces background/text colors via CSS. Upload size capped at 10 MB in the UI to match the API.

### Fixed (audit pass)
- Impressions and outcomes now share one user identity (was split across a demo user and the profile user — would have poisoned learning-to-rank labels)
- `requirements.txt` re-encoded UTF-16 → UTF-8 (fresh-clone blocker on Linux/macOS)
- `call_ollama` raises `OllamaUnavailableError` instead of `sys.exit(1)` in library code
- `init_db()` memoized per process; API caches the job corpus on file mtime; 10 MB upload cap on `POST /v1/resumes`
- **Dockerized full stack**: root `docker-compose.yml` starts Postgres + FastAPI + Streamlit with one command; shared image (`Dockerfile`), curated `requirements-docker.txt` (not the dev freeze), bind-mounted `data/`/`uploads/`, named volume for the embedding-model cache, healthcheck-gated startup ordering. `.dockerignore` keeps personal data and dev artifacts out of the image.
- **FastAPI service layer** (`backend/api/`): 13 endpoints under `/v1` over the existing engines — resume upload/parse, profile CRUD, health/gaps/careers/suggestions, background ranking runs with status polling, tracker read/write. Routers contain zero business logic; heavy imports (torch, PyMuPDF, SQLAlchemy) are deferred so the API boots instantly and degrades per-route when Postgres/ML deps are absent. Auto-docs at `/docs`; `/healthz` exposes `formula_version`. 11 contract tests (60 total).
- **LLM provider abstraction (`backend/llm/`)**: engines call `generate(prompt)` and never know the backend. Groq (`llama-3.3-70b-versatile`, production tier, JSON mode) auto-selected when `GROQ_API_KEY` exists in Streamlit Secrets or env; Ollama (mistral) otherwise. Prompts, hallucination validator, validation reports, and exports unchanged. Missing key + no Ollama → friendly in-app message, never a crash. New `CONFIGURATION.md`; `.streamlit/secrets.toml` gitignored; compose passes `GROQ_API_KEY` through.
- **In-app document generation**: "Optimize resume" and "Cover letter" buttons on job cards now run the full pipeline inside the app (JD analysis → LLM rewrite → hallucination validation → .docx) with a spinner, a per-project truthfulness report, and a download button — no more copy-paste CLI commands. New callable entry points `resume_tailor.tailor_to_job()` and `cover_letter.generate_for_job()` are also ready for future API document endpoints.
- **Test suite: 49 pytest cases** across resume health, skill gaps (incl. the Go-regex regression test and the ≥30-job honesty-guard test), career recommender, parse confidence, suggestions, hallucination validator, tracker status derivation, and skill-taxonomy consistency. CI now runs the suite on every push with a deliberately light dependency install.

### Fixed
- Validator false positive on inflections: "Indexed" now validates against an original saying "indexing" (minimal suffix stemming — deliberately not a full stemmer, which would over-merge and let fabrications through). Found by the new test suite.
- **Application Tracker** (dashboard tab): pipeline funnel (saved/applied/interview/offer/rejected), event logging with job picker from the ranked list, free-text notes, per-job timeline. Derived status (furthest stage reached; terminal events override) — never stored, always consistent with history. Degrades gracefully when Postgres is down.
- `note` column on events (idempotent migration in `db.py:_run_migrations()`; schema.sql updated)
- Full repository documentation: README, docs/ (architecture, engines, system design, API spec, deployment, developer guide, results, roadmap, screenshots guide), community files, CI scaffold

## [0.4.0] — 2026-07 · Product UI

### Added
- Upload-first Streamlit application: landing → parse → **Review & Edit** → dashboard
- Parse-confidence scoring per section with concrete warnings (caught a real project-boundary parser bug)
- Resume Health Score (0–100) with per-dimension formulas and findings shown in the UI
- Role-weighted skill gap analysis with a ≥30-job statistical honesty guard
- Career recommendations with evidence ("✓ You have") and missing core signals ("To strengthen")
- Personalized dashboard hero (strongest roles + biggest opportunity from real corpus data)
- Job cards with score-breakdown bars, JD viewer, apply links, tailor/cover-letter entry points

### Fixed
- `Go` market-skill regex false positive (measured 26.1% fake demand; corrected pattern measures 0.9%)
- Hardcoded `../datasets` path in resume parser (new `resume_parser/api.py` entry point)

## [0.3.0] — 2026-07 · Truthfulness & Documents

### Added
- Deterministic hallucination validator: tailored bullets verified against original resume; fabricated tools/metrics flagged; automatic fallback to original bullets
- Cover letter generator (Ollama) with per-paragraph validation, `.txt` + `.docx` output
- `run_real_ranking` now persists `data/ranked_jobs.json`; tailor/cover-letter load it instead of re-ranking (minutes → instant)

## [0.2.0] — 2026 H1 · Matching & Events

### Added
- Structured requirement extraction: required vs. preferred years, clearance, sponsorship — as hard gates
- Two-layer skill matching: exact/alias (credit 1.0) + category (credit 0.6)
- PostgreSQL events infrastructure with score snapshots at log time
- Resume tailoring via Ollama/Mistral → ATS-safe .docx (Node docx.js)

## [0.1.0] — 2026 H1 · Foundation

### Added
- Resume parser: PDF → structured candidate profile
- Legal ATS job collection (Greenhouse + Ashby), dedup — 99 → 3,875 jobs
- Weighted ranking pipeline (skill/semantic/role/seniority) with explainable output
