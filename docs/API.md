# API (FastAPI — implemented)

> **Status: implemented** for login, profile, analysis, rankings, jobs, scans, tracker, the agent, its memory, live updates and the learning-to-rank export (`backend/api/`). A tailored resume and cover letter for a job of your choice: [start an application for it](#jobs).

Run from project root:

```bash
python -m backend.api                      # 127.0.0.1:8000, JSON logs
# or, for development: uvicorn backend.api.app:app --reload
# interactive docs: http://localhost:8000/docs
```

`python -m backend.api --host 0.0.0.0` (what the image and compose run)
**refuses to start without credentials** (exit 2): `API_TOKEN`, or a login
password it can confirm in the database. A direct `uvicorn ... --host 0.0.0.0`
run fails at startup in the same way (`backend/api/bind.py`).

Design rules: routers contain no business logic (every endpoint is a thin adapter over a tested engine function); heavy imports (torch, PyMuPDF, SQLAlchemy) are deferred so the API boots instantly and non-dependent routes work when Postgres/Ollama are down; everything is versioned under `/v1`; `/healthz` exposes `formula_version` so clients can detect scoring-regime changes.

## Endpoints (implemented)

| Method | Path | Backing function | Description |
|---|---|---|---|
| GET | `/healthz` | — | Liveness + `formula_version` (no database call). Open |
| GET | `/readyz` | `ops.health.readiness` | Readiness of the always-on agent: 200 with the database reachable, a worker heartbeat under 2 minutes, a scheduler leader and the queue lag under `READY_MAX_QUEUE_LAG_S`; otherwise a 503 problem with the same `ready` and `checks`. Every check's detail either way, plus the daily token budget ([details](#health-metrics-and-retries-phase-8)) |
| GET | `/metrics` | `ops.metrics.render` | Prometheus text: queue depth and lag, task durations, rate-limit and budget deferrals, LLM calls and tokens by provider and step, applications and the needs_review rate, heartbeat ages |
| POST | `/v1/auth/login` | `auth.passwords`, `auth.sessions` | Start a session ([details](#authentication)). Open |
| POST | `/v1/auth/logout` | `auth.sessions.delete` | End the session (204) |
| GET | `/v1/auth/session` | `auth.sessions` | The current session and its CSRF token |
| GET | `/v1/overview` | `services.overview.overview` | The start page in one read: applications by status, how many await approval and how many of those still wait for you (`waiting_for_you`), the latest scan and agent run, the queue, worker and scheduler health with the next scan (`scheduler.next_scan_at`: what the scheduler itself says, null when unknown), today's token budget |
| GET | `/v1/events` | `api.changes` | Live updates: which tasks and applications changed, as Server-Sent Events ([details](#live-updates)) |
| POST | `/v1/resumes` | `resume_parser.api.parse_resume_pdf` | Upload PDF → parsed profile + parse confidence. A text the parser didn't find is `""`. 422 if the file isn't a PDF or has no skills, projects and experience in it (a scan): the profile stays as it was. 413 over 10 MB |
| GET | `/v1/profile` | — | Current profile, with its version as `ETag` ([details](#versions-of-the-profile)) |
| PUT | `/v1/profile` | `resume_parser.api.save_profile` | Save the corrected profile, with `experience` ({title, company, dates, location, bullets}). 412 with an `If-Match` that is out of date |
| PUT | `/v1/profile/education` | `resume_parser.api.save_profile` | Replace just the education entries. Takes `If-Match` too |
| PUT | `/v1/profile/experience` | `resume_parser.api.save_profile` | Replace just the jobs and internships; the prompts, validators and claim verifier read them, the resume renders them as written. Takes `If-Match` too |
| GET | `/v1/profile/health` | `analysis.resume_health.compute_health` | Health score + breakdown + findings, `how` each part is scored, and the `domains` seen in the profile |
| GET | `/v1/profile/gaps` | `analysis.skill_gap.compute_skill_gaps` | Role-weighted skill gaps. `demand_pct` is a share of `total_jobs` |
| GET | `/v1/profile/careers` | `analysis.career_recommender.recommend_careers` | Role fits + evidence + missing |
| GET | `/v1/profile/suggestions` | `analysis.suggestions.generate_suggestions` | Evidence-backed suggestions |
| POST | `/v1/rankings` | `services.ranking.request_ranking` → worker runs `services.ranking.execute_rank` | Queue a ranking run (202). 409 while one is active; 503 without a database ([details](#rankings-on-the-task-queue)) |
| GET | `/v1/rankings/status` | `services.ranking.status_from_task` | Poll ranking state |
| GET | `/v1/rankings` | — | Ranked results (limit/offset/min_score) |
| GET | `/v1/jobs` | `services.jobs.list_jobs` | Ranked jobs from Postgres, with ids, dates and their application; filters and pages ([details](#jobs)) |
| GET | `/v1/jobs/{id}` | `services.jobs.get_job` | One job: description, postings, the full explanation of its score |
| POST | `/v1/jobs/{id}/application` | `services.jobs.start_application` → worker runs the application graph | Start an application for a job the agent did not pick (202). 409 if it has one (`application_id`) or no current score |
| POST | `/v1/scans` | `services.scan.request_scan` → worker runs `services.scan.run_scan_task` | Queue a scan now: collect, upsert, re-rank new/changed jobs (202). 409 while one is active; 503 without a database ([details](#scans)) |
| GET | `/v1/scans/latest` | `services.scan.scan_status` | The latest scan's state and, once done, its stats |
| POST | `/v1/agent/runs` | `agent.run_graph.request_agent_run` → worker runs the agent run graph | Queue an agent run: refresh the ranking, triage, dispatch drafts (202). 409 while one is active or with no profile; 503 without a database ([details](#agent-phase-4-dry-run)) |
| GET | `/v1/agent/runs/latest` | `agent.run_graph.agent_run_status` | The latest agent run's state and, once done, what it triaged and dispatched |
| GET | `/v1/applications` | `agent.store.list_applications` | Drafted applications, newest first (`status`, `limit`, `offset`, `sort=score\|newest`). `?status=awaiting_approval` is best score first; `?open=true` is what the inbox lists ([details](#what-the-inbox-reads)) |
| GET | `/v1/applications/{id}` | `agent.store.get_application` | Status, score, validator reports, task state, artifact list; why it matched, the documents' text, the open points in it, the packet, actions and decisions ([details](#approval-gate-phase-5)) |
| GET | `/v1/applications/{id}/artifacts/{kind}` | — | Download one drafted file (or the packet) |
| POST | `/v1/applications/{id}/retry` | `agent.store.retry_application` → worker runs the application graph | Draft a `failed` application again from its last checkpoint (202). 409 for any other status |
| POST | `/v1/applications/{id}/decision` | `agent.decisions.submit_decision` → worker runs `agent.application_graph.run_decision_task` | Approve / decline / edit the version you reviewed (202). 409 if it isn't awaiting approval at that version or was already decided; 422 for a flagged edit without `acknowledge_flags`; 503 without a database ([details](#approval-gate-phase-5)) |
| POST | `/v1/applications/{id}/decision/retry` | `agent.decisions.retry_decision` → worker runs `agent.application_graph.run_decision_task` | Phase 8: re-drive the latest decision when its task died **after** it was applied (202, with `retry`). It resumes where it stopped; the packet and the Gmail draft stay exactly-once. 409 when nothing failed or it is being applied |
| POST | `/v1/applications/{id}/applied` | `agent.followups.mark_applied` | You applied yourself, with these files; optionally with a `{"note"}`. Logged as the tracker logs `applied`, with the same [follow-up](#follow-ups). Saying it again changes nothing; 409 unless it was approved |
| GET | `/v1/decisions/failed` | `agent.decisions.failed_decisions` | Decisions whose task died after they were applied: what the retry above can re-drive |
| GET | `/v1/follow-ups/due` | `agent.followups.list_follow_ups_due` | Applications whose follow-up is due, oldest first, with the follow-up draft if there is one |
| GET | `/v1/tracker` | `database.tracker.get_tracked_jobs` | Every job with something on its timeline, newest activity first, with its application and follow-up ([details](#the-tracker)) |
| POST | `/v1/tracker/events` | `database.events.log_outcome` | Log save/applied/followed_up/interview/rejected/offer/dismiss (201). It writes something down and sends nothing. With an `Idempotency-Key`, a repeated request logs one event ([details](#the-tracker)) |
| GET | `/v1/memories` | `agent.memory.list_memories` | What the agent remembers: every memory with its provenance (`stated` / `learned`) and evidence (`kind`, `active`, `provenance` filters) ([details](#memory)) |
| POST | `/v1/memories` | `agent.memory.create_stated` | State a memory (201). Stating a learned one makes it yours; one you already stated is 409; a bad kind/value/weight 422 |
| PATCH | `/v1/memories/{id}` | `agent.memory.update` | Edit `value` / `weight` / `active`. 404 / 409 / 422 |
| DELETE | `/v1/memories/{id}` | `agent.memory.delete` | Remove a memory (204, 404) |
| GET | `/v1/ltr/export` | `ltr.export.export_rows` | The learning-to-rank dataset as CSV ([details](#learning-to-rank-export)); 503 without a database |

## Authentication

Every operation except `GET /healthz` and `POST /v1/auth/login` needs credentials, reads included and on localhost too (`backend/api/auth.py`, [ADR-002](adr/ADR-002-web-frontend.md)). With neither a password nor a token configured, everything else is a 401. `/docs` and `/openapi.json` stay open on the API's own port.

**Scripts** send `Authorization: Bearer <API_TOKEN>`. A request with this header is judged by it alone: it needs no CSRF token, and a wrong token is a 401 even next to a valid cookie. With `API_TOKEN` unset no token is valid.

**A browser** logs in. Set the password on the host first (at least 12 characters, asked twice without echo; changing it ends every session):

```bash
python -m backend.api.set_password
docker compose run --rm api python -m backend.api.set_password      # with Compose
printf '%s' "$PASSWORD" | python -m backend.api.set_password --stdin  # from a script
```

| Request | Answer |
|---|---|
| `POST /v1/auth/login` `{"password": "..."}` | `200 {"csrf_token", "created_at", "expires_at", "idle_expires_at"}`, and the session id in the cookie `aja_session` (`HttpOnly; Secure; SameSite=Lax`), always a new one. `401` wrong password, or none set; `403` unless `Origin` is one of `APP_ORIGINS`; `429` with `Retry-After` after too many attempts; `503` without a database |
| `GET /v1/auth/session` | The same body for the current session: a reloaded page gets its CSRF token back. `401`: log in |
| `POST /v1/auth/logout` | `204`; the session is deleted |

- **CSRF.** With the cookie, every `POST`, `PUT`, `PATCH` and `DELETE` must send the session's `csrf_token` in `X-CSRF-Token`. Missing, wrong, or another session's: `403`.
- **Expiry.** 12 hours after the last request and 7 days after the login ([settings](../CONFIGURATION.md#login-and-sessions)). The last request is recorded once a minute, so the idle limit can come up to a minute early. What a page fetches by itself is not a request in this sense: send `X-Background-Refresh` (any value) with it, and the session is checked but not kept alive. The header can only make a session end sooner. Opening `GET /v1/events` never counts.
- **Throttle.** Five attempts are free, then each wrong one adds a pause that doubles up to a minute. Many failures from many addresses slow down everyone's attempts, but nobody is locked out: whoever waits for `Retry-After` gets a try. The counters are in Postgres and survive a restart.
- **Without a database** the bearer token still works, `login` is a 503 and a cookie is a 401. With a configured database that is down, a cookie is a 503.

The `/v1/auth/session` and `/v1/auth/logout` endpoints are about the cookie: with a bearer token they answer 404.

## Errors

Every error, from any endpoint, the router (404, 405) or an unhandled exception (500), is `application/problem+json`:

```json
{"type": "about:blank", "title": "Conflict", "status": 409,
 "detail": "This job already has application 12 (awaiting_approval).", "application_id": 12}
```

`detail` is always a sentence. Machine-readable parts are members of their own: `code` (only where errors with the same status must be told apart: `no_password`, a 401 because no login password is set yet; `csrf`, a 403 for the CSRF token), `errors` (a 422 for a malformed request: `[{"loc": ["body", "version"], "msg": "...", "type": "..."}]`, never the value that was sent), `flags` (a flagged edit), `application_id`, and `ready` / `checks` (`/readyz`). A 500 says nothing about its cause; the log does. A request body over 11 MB is a 413.

## The OpenAPI document

[`docs/openapi.json`](openapi.json) is the committed copy of `/openapi.json`; the web client is generated from it. After a change to the API, write it again. CI fails when it is stale.

```bash
python -m backend.api.openapi            # write docs/openapi.json
python -m backend.api.openapi --check    # exit 1 if it is out of date
```

## Versions of the profile

`GET /v1/profile`, every save of it and `POST /v1/resumes` answer with an `ETag`. Send it back as `If-Match` and the save is only done if nobody saved another version in the meantime; otherwise it is a `412` and nothing is written. The check and the write happen under one lock.

```http
GET /v1/profile                               -> 200, ETag: "5c1f..."
PUT /v1/profile   If-Match: "5c1f..."         -> 200, ETag: "a07e..."
PUT /v1/profile   If-Match: "5c1f..."         -> 412 {"detail": "The profile was changed since you read it. ...", ...}
```

Without the header the last save wins, as before. The web app always sends it.

## Rankings on the task queue

Ranking takes minutes, so it runs on the durable worker ([ADR-001 §2](adr/ADR-001-v2-always-on-architecture.md)), not in the API process. The contract from v1 is unchanged: `POST` returns `202`, clients poll `/status`, and `GET /v1/rankings` serves the same payload. What changed is where the work runs.

`POST /v1/rankings` enqueues a `rank` task in the Postgres `tasks` table with `concurrency_key = "rank:default"`. The worker (`python -m backend.worker`, see [DEPLOYMENT.md](DEPLOYMENT.md#task-worker)) claims it, ranks the profile against the **database** corpus, and writes `data/ranked_jobs.json`. Every write of that file goes through `services.ranking` (the worker; with no database, the Streamlit demo and the CLIs).

Since Phase 3 a rank run is **incremental**. Each job's matcher output is cached in `job_scores` per (job, profile hash, cache key), and only jobs with no cached row for their current content are scored. The cache key is `<FORMULA_VERSION>:<fingerprint[:12]>`, where the fingerprint hashes `WEIGHTS`, `HARD_FILTERS`, `EMBED_MODEL` and the matching engine's source code, so a new profile, a formula bump, or any edit to the weights, gates or matcher rescores everything. Responses still report the bare `formula_version`. The assembled list is exactly what a full `rank_jobs` would return, and `GET /v1/rankings` is unchanged. Every rank execution, from this endpoint or from a scan, holds a Postgres advisory lock for the scoring and the file write, so two never interleave. The task `result` keeps `ranked_count`, `corpus_version` and `formula_version`, and adds `scored`, `skipped_unchanged` and `profile_hash`.

| Response | When |
|---|---|
| `202` + `RankingStatus` (`state: running`, detail names the task id) | Task queued |
| `404` | No profile yet (`POST /v1/resumes` first) |
| `409` "A ranking run is already in progress." | A `rank` task is already queued or running (enforced by a partial unique index, so it holds across API processes) |
| `409` "No jobs in the database corpus…" | The database holds no collected jobs. Import with `python -m backend.database.corpus import [path]` or run the collector |
| `503` | **No database configured** (neither `DATABASE_URL` nor `DB_HOST`). There is no queue without one, so the API won't rank in-process. The DB-less Streamlit demo still ranks inline. Also returned when a configured database is unreachable |

`GET /v1/rankings/status` maps the latest `rank` task onto the existing `RankingStatus` schema:

| Task | `state` | `detail` / `ranked_count` |
|---|---|---|
| none yet, ranked file exists | `done` | "loaded from previous run" (as in v1) |
| none yet, no ranked file | `idle` | — |
| `queued` (not started) | `running` | "Task #N queued, waiting for a worker (attempt 0/3)." |
| `running` | `running` | "Task #N running (attempt n/3)." |
| `running`, lease expired (`lease_expires_at < now()`, database clock) | `running` | "Task #N stalled — waiting for a worker to reclaim (attempt n/3, lease expired)." Its worker died or hung; the next worker to poll takes it over (or marks it dead if that was its last attempt) |
| `queued` after a failed attempt | `running` | "Task #N retrying: attempt n/3 failed (…error…)." Retries back off exponentially with jitter |
| `succeeded` | `done` | `ranked_count` from the task result |
| `dead` (attempts exhausted) | `failed` | the last error (`Type: message`) |

Without a database, `/status` never errors: it reports `done` ("loaded from previous run") or `idle` from the ranked file alone. With a configured but unreachable database it returns `503`.

## Jobs

`GET /v1/jobs` lists the jobs ranked for the **current** profile, read from Postgres (`job_scores` and `canonical_jobs`) instead of the ranked file. The order is that of `GET /v1/rankings`: best score first, ties by id. `GET /v1/rankings` and `ranked_jobs.json` are unchanged.

A score belongs to the exact profile it was computed for, and ranking again takes minutes and a lot of memory, so it never starts by itself. `ranking` in the response (and in `GET /v1/overview`) says what you are looking at: `{"state": "current" | "outdated" | "none", "ranked_at": ...}`.

| `state` | The list holds |
|---|---|
| `current` | the ranking of the profile as it is now |
| `outdated` | the most recent ranking, made before the profile (or the scoring code) changed. `POST /v1/rankings` brings it up to date |
| `none` | nothing: no ranking has finished yet |

A save that changes nothing (extra spaces around a text, an empty field sent as `null`) leaves the profile file, and so the scores, as they are. One job (`GET /v1/jobs/{id}`) and a new application go by the current profile only: with an outdated ranking the job has no score there, and starting an application is a 409.

| Parameter | Keeps jobs |
|---|---|
| `q` | with every word somewhere in the title, the company or the location |
| `min_score` | at or above it |
| `company` | of this company: the shown name or the board slug, whole, in any case |
| `location_eligible` | that `AGENT_LOCATIONS` accepts (`true`) or doesn't (`false`), by their own location or a posting's |
| `application_state` | with no application (`none`), with one (`any`), or with one in this status |
| `limit` (50, at most 200), `offset` | one page; `total` counts the matches on all pages |

```http
GET /v1/jobs?q=engineer&location_eligible=true&application_state=none
-> 200 {"total": 41, "ranking": {"state": "current", "ranked_at": "..."}, "items": [{"id": 1204, "title": "AI Engineer", "company": "gitlab", "company_display": "GitLab", "location": "Bengaluru, India", "seniority": "Junior", "apply_link": "https://...", "first_seen_at": "...", "last_seen_at": "...", "location_eligible": true, "match_score": 29.4, "score_breakdown": {...}, "strong_matches": [...], "likely_matches": [...], "missing_skills": [...], "application_id": null, "application_status": null}, ...]}
```

`first_seen_at` and `last_seen_at` are the collector's sightings. The boards' own posting dates are not collected.

`GET /v1/jobs/{id}` adds `description`, `tags`, `postings` and the state of the score: `passed` (`false`: a hard filter rejected it, so the score fields are null), `scored_at`, and `score_is_current` (`false` once the posting changed after it was scored, or if it never was for this profile).

**`POST /v1/jobs/{id}/application`** starts an application for a job the agent did not pick. It is an ordinary application: the same graph, validators, claim verifier and approval. Triage's filters (score, location, seniority, age, earlier events, memories) decide what the agent may pick by itself, so they don't apply here. `202 {"application_id", "task_id", "job_id", "match_score"}`; `409` with `application_id` if the job already has one; `409` if it has no current score (rank first); `404` for an unknown job or without a profile.

**Links.** An `apply_link` comes from a third party. Every response gives it only if it is `http(s)`, else `null`.

## Scans

A scan refreshes the corpus and the rankings in one task. It collects from the public ATS boards (Greenhouse, Lever, Ashby), upserts into `canonical_jobs`, then runs an incremental rank. The worker runs it as a `scan` task. The scheduler (`python -m backend.scheduler`, see [DEPLOYMENT.md](DEPLOYMENT.md#scan-scheduler)) queues one every `SCAN_CRON` (default 09:00 IST). `POST /v1/scans` queues one now.

| Response | When |
|---|---|
| `202` + `ScanStatus` (`state: running`, `trigger: "api"`) | Scan queued |
| `409` "A scan is already in progress." | A scan, scheduled or manual, is already queued or running (`concurrency_key = "scan:default"`) |
| `503` | No database configured, or the configured one doesn't answer (probed with `DB_CONNECT_TIMEOUT`) |

No profile is needed. Without one the scan still refreshes the corpus and skips ranking (`result.rank_skipped`, `profile_hash: null`).

`GET /v1/scans/latest` returns the latest scan task as `ScanStatus`. It is `503` without a database, and `state: idle` before the first scan.

| Field | Meaning |
|---|---|
| `state`, `detail` | `idle`, `running`, `done` or `failed`, with the same wording as `/v1/rankings/status` (queued, retrying, stalled, running, or the last error) |
| `task_id`, `attempts`, `max_attempts` | The `tasks` row (3 attempts) |
| `trigger`, `scheduled_for` | `"schedule"` (with the slot's fire time, UTC) or `"api"` |
| `created_at`, `started_at`, `finished_at` | Timestamps (UTC) |
| `result` | Set when `done`, otherwise `null` |

`result` fields:

| Field | Meaning |
|---|---|
| `inserted`, `updated`, `changed` | From the upsert: new jobs, re-sighted jobs, and re-sighted jobs whose content changed |
| `scored`, `skipped_unchanged` | Jobs scored by this scan's rank, and jobs whose cached score was still current. An unchanged re-scan scores 0 |
| `sources_ok`, `sources_failed` | Boards fetched, and `[{source, slug, company, error}]` for the ones that failed after the collector's retries. A failing board doesn't fail the scan. Only when **every** board fails does the attempt fail and retry with backoff |
| `duration_s` | Wall time of the whole scan |
| `corpus_version`, `profile_hash`, `formula_version`, `ranked_count` | What was ranked, for whom, and how many jobs passed the gates |

```http
POST /v1/scans               -> 202 {"state": "running", "task_id": 12, "trigger": "api", "detail": "Task #12 queued, waiting for a worker (attempt 0/3).", ...}
GET  /v1/scans/latest        -> 200 {"state": "done", "task_id": 12, "result": {"inserted": 0, "updated": 4676, "changed": 0, "scored": 0, "skipped_unchanged": 4676, "sources_ok": 23, "sources_failed": [{"source": "greenhouse", "slug": "doordash", "error": "HTTP 404 (board not found -- renamed or removed token?)"}, ...], "duration_s": 65.62, "ranked_count": 1609, ...}}
```

(The `result` above is from a real re-scan of the live boards right after a first scan: nothing had changed, so nothing was scored. The first scan inserted and scored all 4,676 jobs in about 9 minutes on a laptop CPU. The two boards that failed then, `greenhouse/doordash` and `ashby/perplexity-ai`, have since been switched to their current names, `doordashusa` and `perplexity`.)

If `AGENT_ENABLED=true` and a profile exists, the scan's last step queues an agent run, keyed `agent_run:scan:<scan task id>` so a retried scan never queues a second one. The task row's `result` then also has `agent_run: {"task_id": n}`. That key is not part of `ScanResult`, and the `/v1/scans` responses are unchanged.

## Agent (Phase 4, dry run)

The agent drafts a tailored resume and cover letter for the best new jobs. **Nothing leaves the system.** There is no email, no upload and no submission. The only network traffic is the LLM provider's. Two LangGraph graphs run as worker tasks, each checkpointed in Postgres ([ADR-001 addendum](adr/ADR-001-v2-always-on-architecture.md#addendum-phase-4-the-queue-and-langgraph-split)).

**`POST /v1/agent/runs`** queues an `agent_run` task. Its graph, on thread `agent_run:<task_id>`:

1. `refresh_ranking` runs the same incremental rank as `rank` and `scan` tasks, under the rank lock. When nothing changed it scores nothing.
2. `triage` picks jobs from `job_scores` for the **current** profile and cache key. A job qualifies if it passed the gates, scored at least `AGENT_MIN_SCORE` (20), was seen within `AGENT_MAX_JOB_AGE_DAYS` (14), has no application yet, has no `applied`, `dismiss` or `declined` event, and is in a location `AGENT_LOCATIONS` / `AGENT_ACCEPT_GLOBAL_REMOTE` accept (its own or a posting's; a qualifying posting's `apply_link` becomes the application's), and has a title `AGENT_EXCLUDE_TITLE_WORDS` doesn't exclude (whole words: `senior`, `sr`, `staff`, `lead`, ...). Phase 6: it first re-learns your memories from your decisions, then applies the active ones: an `*_avoid` memory leaves matching jobs out, `*_prefer` memories add a bounded boost to the triage **order** of the jobs left (never to `match_score`, never past `AGENT_MIN_SCORE`; [memory](#memory)). The run's `result.excluded` counts every job over the score gate each rule left out (`location`, `title`, `memory`), and `result.memory` says how many memories applied and what learning changed. Best first, at most `AGENT_MAX_DRAFTS_PER_RUN` (5); each dispatched application records the memories that boosted it (`memory_effects`). See [CONFIGURATION.md](../CONFIGURATION.md#the-agent-phase-4-dry-run).
3. `dispatch` creates, for each job in **one transaction**, the `applications` row (`queued`) and its `application` task (idempotency key `application:<id>`). Re-running never duplicates one, because of `UNIQUE (user_id, job_id)`.

Each `application` task runs the application graph on thread `application:<id>`:

`load → extract_requirements → tailor_resume → validate_resume → verify_resume_claims → cover_letter → validate_letter → verify_letter_claims → render → persist`

- There is one LLM call per LLM node (five: extraction, tailoring, the letter, and the claim verifier for each document). The JD requirements are extracted once and used for both documents.
- Phase 7: the **claim verifier** lists every factual claim of the tailored bullets and of the letter and labels it `SUPPORTED` (with a verbatim quote from your profile, which a deterministic guard checks) or `UNSUPPORTED`. Unsupported claims set `needs_review`; nothing is rewritten. A resume whose projects all fell back to their original bullets needs no verifier call ([truthfulness](#truthfulness-checks-phase-6-and-7)).
- Phase 7: a Groq **rate limit** (a 429, or the shared tokens-per-minute limiter) defers the task by the stated wait without using up an attempt (`tasks.deferrals`), up to `RATE_LIMIT_MAX_WAIT_S` in total ([CONFIGURATION.md](../CONFIGURATION.md#groq-rate-limits)).
- The truthfulness validators are the resume engine's, unchanged. A flagged resume project keeps its original bullets, and a flagged letter paragraph is reported. Nothing is regenerated. Any flag sets **`needs_review: true`**.
- The files go to `data/applications/<id>/`: `resume.docx`, `cover_letter.docx`, `cover_letter.txt` and `jd_requirements.json`. `persist` records each one, with its sha256 and validator report, moves the application to **`awaiting_approval`** at version 1, queues its approval expiry and logs one `drafted` event with the score snapshot, all in one transaction. The graph then stops at the approval gate (below) and the task completes.
- A retried task resumes from its last checkpoint. A worker killed in `tailor_resume` costs one more `tailor_resume` call, and nothing before it runs again. An LLM outage fails the attempt, which is retried with backoff. Once the task is dead, the application is **`failed`** with the error.

```http
POST /v1/agent/runs          -> 202 {"state": "running", "task_id": 31, "trigger": "api", "detail": "Task #31 queued, waiting for a worker (attempt 0/3).", ...}
POST /v1/agent/runs          -> 409 {"detail": "An agent run is already in progress."}
GET  /v1/agent/runs/latest   -> 200 {"state": "done", "task_id": 31, "result": {"triaged": 2, "dispatched": [{"application_id": 7, "task_id": 32, "job_id": 1204, "match_score": 86.4, "title": "...", "company": "..."}, ...], "skipped_existing": 0, "refresh": {"scored": 0, "skipped_unchanged": 4676, ...}, "profile_hash": "...", "cache_key": "1:3f9c...", "settings": {...}, ...}}
GET  /v1/applications        -> 200 [{"id": 7, "job_id": 1204, "title": "...", "company": "gitlab", "company_display": "GitLab", "status": "awaiting_approval", "needs_review": true, "version": 1, "match_score": 86.4, "error": null, ...}]
GET  /v1/applications/7      -> 200 {..., "validator": {"resume": {"ok": false, "projects": [{"project": "...", "ok": false, "flagged": ["Kubernetes"]}, ...], "claims": [...]}, "cover_letter": {"ok": false, "paragraphs": [], "claims": [{"id": "p3", "claim": "available to start immediately", "category": "availability", "label": "UNSUPPORTED", "model_label": "UNSUPPORTED", "evidence_quote": "", "reason": "the model found no evidence"}]}}, "documents": {"cover_letter_paragraphs": [...], "resume_projects": [...], "claims": {"resume": [...], "cover_letter": [...]}}, "artifacts": [{"kind": "resume_docx", "sha256": "...", "size_bytes": 10012, "download_url": "/v1/applications/7/artifacts/resume_docx", "report": {...}}, ...], "task": {"task_id": 32, "state": "done", "attempts": 1, ...}}
GET  /v1/applications/7/artifacts/cover_letter_txt -> 200 text/plain (X-Artifact-SHA256: ...)
```

| Status | Meaning |
|---|---|
| `queued` | Dispatched; its task is waiting for a worker |
| `drafting` | The graph is running (or waiting to retry after a failed attempt) |
| `awaiting_approval` | All four files written; waiting for your decision on `version`. `needs_review: true` means the validator flagged something: read `validator` first |
| `approved` | You approved; the worker is building the packet |
| `ready_to_apply` | The packet is ready (`packet`): apply yourself from `apply_link` |
| `email_drafted` | ...and one Gmail draft was created for the JD's contact address (never sent) |
| `declined` | You declined |
| `expired` | Nobody decided within `AGENT_APPROVAL_TTL_DAYS` |
| `failed` | The drafting task died; `error` has the last error. [Retry it](#agent-phase-4-dry-run) |

**`POST /v1/applications/{id}/retry`** drafts a `failed` application again: `202 {"application_id", "task_id", "retry": 1}`. Its graph resumes at the step that failed, so no finished LLM call is repeated. The new task has three attempts of its own (idempotency key `application:<id>:retry:<n>`), and `task` in `GET /v1/applications/{id}` is always the latest one. `409` for any other status; of two retries at once one gets the 202. A failed *decision* has [its own retry](#health-metrics-and-retries-phase-8).

Phase 4's `drafted` and `needs_review` are gone: the migration moved those rows to `awaiting_approval` (with the `needs_review` flag). Artifact kinds are `resume_docx`, `cover_letter_docx`, `cover_letter_txt`, `jd_requirements` and `packet`. An unknown kind, an application with no such file yet, or a file deleted from disk returns 404. `?status=` must be one of the statuses above (otherwise 422).

**The sum of a run.** `result.considered` is how many jobs passed the score gate (with their age, and without an application or an event that rules them out). Of those, `excluded` left out some by location, title and memory, `over_cap` were left but over `AGENT_MAX_DRAFTS_PER_RUN`, and the rest was `triaged`: `considered = location + title + memory + over_cap + triaged`. Both are null for a run from before v3.0.0 and for one that had nothing to do.

## Approval gate (Phase 5)

After `persist` the application graph calls LangGraph's `interrupt({application_id, version})`. The thread pauses in the checkpointer and the `application` task **completes** (`result.state = "awaiting_approval"`), so no worker waits for a person. A decision resumes the same thread with `Command(resume=decision)`. **Approve, decline and expire make no LLM call.** Nothing is ever sent or submitted: you apply yourself.

**`POST /v1/applications/{id}/decision`**

```json
{"action": "approve" | "decline" | "edit",
 "version": 1,                         // the version you reviewed
 "reason": "optional text",
 "edits": {"cover_letter_paragraphs": ["...", "..."],          // the whole body
           "resume_bullets": {"RAG Medical Copilot": ["...", "..."]}},
 "acknowledge_flags": false}
```

In **one transaction** it locks the application, checks it is `awaiting_approval` at `version` (else **409**), inserts the `approvals` row (one per version: a second decision on it is **409** too) and queues an `application_decision` task (key `decision:<approval_id>`). It answers **202** with `{approval_id, task_id, application_id, decision, version, source}`. The worker then:

- **approve:** logs an `approved` event (source `user`), writes `packet.json` (the documents with their sha256, the apply link, a job summary, why it matched, the gaps, the validator verdict) as the `packet` artifact → `ready_to_apply`. If the JD names a contact address (not no-reply / privacy / accommodation / support / ...) **and** Gmail is configured, it creates **one** Gmail draft with both `.docx` files attached → `email_drafted`.
- **decline:** `declined` plus a `declined` event with your reason.
- **edit:** your paragraphs and bullets are re-checked by the truthfulness validators (no LLM). If any edited text is flagged, the request is **422** with `{"detail": "The edit has unverified claims; ...", "flags": [{"document": "cover_letter", "paragraph": 3, "flags": ["Google"]}, ...]}` (abridged; see [errors](#errors)) unless `acknowledge_flags` is true. An acknowledged edit is kept as you wrote it, flagged in the report, and sets `needs_review`. The worker re-renders the documents, persists them as **version + 1** (still `awaiting_approval`, with a new expiry) and the graph waits again.
- **expire:** an `approval_expiry` task (due `AGENT_APPROVAL_TTL_DAYS` after each version is drafted, key `expiry:<id>:<version>`) records `expire` (source `expiry`) only if that version is still awaiting with no decision. The worker then sets `expired` and logs a `declined` event with source `expiry`. Otherwise it does nothing.

```http
POST /v1/applications/7/decision {"action": "approve", "version": 1}   -> 202 {"approval_id": 3, "task_id": 41, "application_id": 7, "decision": "approve", "version": 1, "source": "user"}
POST /v1/applications/7/decision {"action": "approve", "version": 1}   -> 409 {"detail": "Version 1 of application 7 already has a decision."}
POST /v1/applications/8/decision {"action": "edit", "version": 2, ...} -> 409 {"detail": "Application 8 is at version 3, not 2; reload it."}
POST /v1/applications/9/decision {"action": "edit", "version": 1, "edits": {...}} -> 422 {"detail": "The edit has unverified claims; ...", "flags": [...]}
GET  /v1/applications/7  -> 200 {..., "status": "ready_to_apply", "packet": {"job": {"apply_link": "...", "summary": "..."}, "documents": {...}, "why_match": {...}, "gaps": [...], ...}, "actions": [{"action": "packet", "status": "done", ...}], "approvals": [{"decision": "approve", "source": "user", "application_version": 1, ...}], "documents": {"cover_letter_paragraphs": [...], "resume_projects": [{"title": "...", "bullets": [...]}]}, "match": {"score_breakdown": {...}, "explanation": {"strong_matches": [...], "missing_skills": [...]}}}
```

The web app's Inbox is this queue.

### What the inbox reads

`GET /v1/applications?open=true` lists what still has something to do: being drafted, waiting for a decision, approved but not applied for yet, or failed. Each entry, and the detail, carries:

- **`open_points`**: how many things in the current documents the profile doesn't back up. The detail lists them in `points`, in reading order (`backend/agent/open_points.py` is the one definition):

  | `kind` | What | `text` |
  |---|---|---|
  | `claim` | A claim the verifier found no support for | In the verifier's words, so it may not occur in the document |
  | `flag` | A word or number the validator could not verify, or one in resume bullets that you edited and kept | An exact string from the text |
  | `posting_name` | Such a word that the job posting uses | An exact string from the text |

  `paragraph` counts the letter's paragraphs from 1; `project` and `bullet` count `documents.resume_projects` and its bullets. A rewritten project that the validator refused is not an open point, because the resume has the original bullets instead. A claim has a `reason`: why the verifier found no support.
- **`last_decision`**: `{decision, version, state, source, decided_at}`, or null. `state` is `applying` until the worker has carried it out (the application is still `awaiting_approval` until then), `done`, or `failed` when it stopped halfway and [can be retried](#approval-gate-phase-5).
- **`applied_at`**: when you said that you applied.

## Memory

What the agent remembers about your preferences (`backend/agent/memory.py`). **Triage only:** a memory never changes a score, the score gate, `job_scores` or any ranking output.

| `kind` | Effect in triage |
|---|---|
| `company_avoid` | jobs at this company are left out (letters and digits compared: `Sarvam AI` = `sarvamai`) |
| `title_avoid` | jobs whose title contains these word(s) are left out (whole words) |
| `company_prefer`, `title_prefer`, `location_prefer` | matching jobs get the memory's `weight` (score points) added to their triage ORDER key, capped in total at `AGENT_MEMORY_MAX_BOOST` (5) |
| `note` | none: a note for you |

**Provenance.** `stated` memories come only from you (`POST /v1/memories`, the Inbox) and learning never changes them. `learned` ones are derived from your own approve/decline decisions, deterministically and without an LLM, every time a decision is applied and before every triage:

- `company_avoid`: a company declined `AGENT_LEARN_COMPANY_DECLINES` (2) times and never approved;
- `title_avoid`: a title word declined `AGENT_LEARN_TITLE_DECLINES` (3) times and never approved (generic words such as `engineer` and location words are never learned);
- `*_prefer`: a company, title word or location (the `AGENT_LOCATIONS` entry it matched, never `India`, or `remote`) approved `AGENT_LEARN_PREFER_APPROVALS` (2) times and more often than declined; `weight` = approvals - declines.

Expiries and edits teach nothing. `evidence` lists every decision behind a learned memory (approval, application, job and event ids, title, company, decline reason). A learned memory whose evidence no longer meets its rule is removed. Learning never learns the opposite of a memory you stated and keep active. A **deactivated** memory has no effect and learning never touches it again; editing a learned memory's `value` or `weight` makes it `stated`. A deleted learned memory can be learned again from the same decisions: deactivate it to stop that. A stated memory's default `weight` is 2.

**Company names.** Triage knows a company by its board's name (`doordashusa`). A company you name as the jobs show it ("DoorDash") is stored under that name, so that it takes effect: `value` in the answer is then the board's name, and `display_value` the one to show. A company that no job has yet is stored as you typed it. The decisions in `evidence` carry a `company_display` too.

```http
POST  /v1/memories {"kind": "company_avoid", "value": "Acme"}          -> 201 {"id": 4, "kind": "company_avoid", "value": "Acme", "provenance": "stated", "evidence": {"stated_via": "api"}, "weight": 2.0, "active": true, ...}
POST  /v1/memories {"kind": "company_avoid", "value": "ACME"}          -> 409 {"detail": "You already have a company_avoid memory for 'Acme' (#4); edit it instead."}
GET   /v1/memories?provenance=learned                                   -> 200 [{"id": 7, "kind": "title_avoid", "value": "frontend", "provenance": "learned", "weight": 3.0, "evidence": {"rule": "declined 3 times (>= 3), never approved", "declined": [{"approval_id": 12, "application_id": 31, "event_id": 88, "reason": "not my field", ...}], "approved": [], "decline_reasons": ["not my field"]}, ...}]
PATCH /v1/memories/7 {"active": false}                                  -> 200 {..., "active": false, "provenance": "learned"}
DELETE /v1/memories/4                                                   -> 204
```

## Follow-ups

When you log `applied` (`POST /v1/applications/{id}/applied`, `POST /v1/tracker/events`, the Tracker, the CLI) for a job the agent has an application for, a `follow_up` task is queued **in the same transaction**, due `AGENT_FOLLOW_UP_DAYS` (7) later, key `follow_up:<application_id>` (once per application). When it runs:

- if an `interview`, `rejected`, `offer` or `dismiss` was logged for the job after `applied`, it does nothing;
- otherwise the application's `follow_up_due` becomes `true` (`GET /v1/applications`, the Inbox's **Follow-ups due**), and only if the job description names a contact address **and** Gmail is configured, it creates **one** follow-up Gmail draft (never sent): a fixed template (title, company, your name and contact lines; checked by the cover-letter validator), `In-Reply-To` the approval's draft if there was one. Exactly once: the `gmail_follow_up` action row is committed with the Message-ID `<aja-followup-<application_id>@ai-job-agent>` before Gmail is called, and a retry looks the draft up first (`tests/test_follow_up_kill.py` kills a worker in that window).

Logging a later outcome clears `follow_up_due`. So does `followed_up`: you wrote to them yourself. Logged before the reminder is due, it cancels it.

## The tracker

`GET /v1/tracker` is one job per entry: `job_id`, `company` (the board's name) and `company_display`, `title`, `location`, the derived `status`, `applied_at`, `posting_link`, the application's id and status, `follow_up_due`, `follow_up_at` (when the reminder is, or was, due), `follow_up_draft` (the email drafted in Gmail) and the `history`, newest first. In an event, `note` is the text as stored; `your_note` is only what you wrote, and `version` the version of the documents it is about.

`POST /v1/tracker/events` names the job by company and title. The company may be the board's name or the one shown.

- **`followed_up`** needs an `applied` event (otherwise `409`). It ends the reminder and is on the timeline. It never changes the job's status, triage, memories or the learning-to-rank data.
- **`Idempotency-Key`**: any text of yours for this one event, such as a UUID. The same request again, also at the same time, logs nothing and answers with the first event's id. A key that already logged another job or type is a `409`.

## Truthfulness checks (Phase 6 and 7)

Every cover letter (the UI, the CLI, the agent's drafts and edits, the follow-up template) is checked by `backend/resume_engine/letter_validator.py`; resume bullets keep `validate_tailored.validate_bullet`, unchanged. Same numbers check and lookup as the bullet validator, plus three letter rules: a capitalized word that starts a sentence is not a claim on its capital alone; a hyphenated token is checked part by part (`cutting-edge` is prose, `Spark-based` is checked); and a **known name** that starts a sentence (a company in the job corpus, a skill-taxonomy name, or a short curated list of big companies and tools) is flagged unless your profile has it or it is the target company. Multi-word names are one term (`Hugging Face`). On the labelled fixture (`tests/fixtures/letter_validator/`) that is precision 1.000 and recall 1.000, against 0.281 / 0.818 with the bullet rules.

Phase 7, both validators (`backend/resume_engine/truthtext.py`): the text and the evidence are normalized first (NFKC, every dash variant to `-`, non-breaking spaces to spaces), and the model's output is stored normalized; numbers compare by value (`166K+` = `166,000` = `166000`) and number words in the evidence count (`four-level` = `4-level`); known tools and companies are claims in any case (`langchain`), except everyday words (`spark`, `react`); a hyphenated term matches its spaced or joined form (`deep-learning`, `EfficientNet-B0`) and `X-based` / `X-powered` claim only X; profile `experience` entries are evidence. The target company is checked under its display name and its slug.

**Claim verifier.** Every validator report (`validator.resume`, `validator.cover_letter`, and each artifact's `report`) has `claims`: `{id, claim, category, label, model_label, evidence_quote, reason}` per claim, where `id` is `p<n>` (letter paragraph) or `r<project>.<bullet>` (resume), `category` one of skill, tool, metric, degree, employer, availability, performance, other, and `label` the final verdict after the guard (`SUPPORTED` only if `evidence_quote` is in your profile verbatim and holds the claim's numbers). `ok` is false on any unsupported claim. `documents.claims` has the current version's claims; an edit removes the edited text's claims (no LLM call). The fixture is `tests/fixtures/claim_verifier/`.

**Company names.** `company` is the ATS board slug (the corpus key, unchanged); `company_display` (additive, on every application) is the name letters use: the board's name from Greenhouse, a configured name for Lever and Ashby, else the slug. Titles are returned trimmed.

## Health, metrics and retries (Phase 8)

`GET /readyz` (like `/metrics`, it needs credentials; `/healthz` doesn't):

```json
{"ready": true, "checks": {
  "database": {"ok": true},
  "worker": {"ok": true, "alive": 1, "newest_age_s": 4.2, "max_age_s": 120.0},
  "scheduler": {"ok": true, "alive": 1, "leader": "host:41:3f9a1c2b", "age_s": 9.8, "max_age_s": 120.0},
  "queue": {"ok": true, "due": 0, "deferred": 1, "running": 1, "lag_s": 0, "max_lag_s": 900.0},
  "llm_budget": {"ok": true, "budget": 200000, "used_today": 41250, "remaining": 158750,
                 "exhausted": false, "waiting_tasks": 0, "day_start": "...", "resets_at": "..."}}}
```

`GET /metrics` (Prometheus text format 0.0.4) is computed from Postgres at
scrape time, so it covers every process; counters are sums over the rows
retention keeps (a pruning run looks like a counter reset).

`POST /v1/applications/{id}/decision/retry` answers like a decision
(`DecisionAccepted`, plus `retry`: 1 for the first retry). The new task's
idempotency key is `decision:<approval_id>:retry:<n>`; the error on the
application is cleared when it succeeds. A decision that died **before**
it was applied is still removed (decide again) and is not retryable.

## Live updates

`GET /v1/events` is a stream of [Server-Sent Events](https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events) that says what changed, right after the change is committed (`backend/api/changes.py`):

```
event: application
data: {"type":"application","id":12}

event: task
data: {"type":"task","id":88}

event: resync
data: {"type":"resync","id":null}
```

- An event names a row, not its contents: read it through its normal endpoint. Tasks are announced when they are created and when their status or attempts change; applications when they are created and when `status`, `version`, `needs_review`, `error` or `follow_up_due` change; `tracker` names an event that was logged, and `memory` a memory that was added, changed or deleted. A worker's heartbeat is not an event.
- **`resync`** means events may have been missed (the client fell more than 100 changes behind, or the API lost its database connection for a moment): refetch what is on screen. Do the same whenever the stream (re)connects, because nothing is kept for a client that is away.
- The browser's `EventSource` sends the cookie by itself and reconnects after an interruption, but it gives up on an error status. On a `401` log in again; on a `503` (no database, or the API is stopping) open a new one after `Retry-After`.
- A session's streams end at once when it logs out or the password changes, and within 15 seconds when it expires. An open stream doesn't count as activity.
- The stream starts with a comment line, because Firefox and Safari fire `open` only when something arrives. Another one every 15 idle seconds keeps proxies from closing the connection.

The events come from Postgres triggers (`LISTEN`/`NOTIFY`), so they cover the worker, the scheduler and every CLI. The API needs a direct connection to Postgres for them: a transaction-pooling proxy such as PgBouncer doesn't pass notifications on.

## Learning-to-rank export

`GET /v1/ltr/export` (and `python -m backend.ltr.export --out data/ltr/outcomes.csv`) returns one CSV row per (user, job) with a decision or an outcome. **Export only:** nothing is trained yet; training starts once there are at least **50** labelled rows (`X-Training-Minimum`; `X-Labelled-Outcomes` is the row count). An empty database returns the header only.

| Column | Meaning |
|---|---|
| `user_id`, `job_id`, `application_id` | ids (`application_id` empty for a job the agent never drafted for) |
| `company`, `title`, `location` | the job (the matched posting's location) |
| `label` | the furthest stage reached: **0** declined / expired / dismissed, **1** approved, **2** applied (or rejected, which implies applying), **3** interview or offer |
| `label_name` | the event that set the label |
| `match_score`, `skill_overlap`, `semantic`, `role`, `seniority` | score features at decision time: the first labelled event's snapshot, else the application's `job_scores` row |
| `cache_key` | the scoring regime of the application's score |
| `memory_boost`, `memory_effects` | triage's memory effects (the boost, and the memories as JSON) |
| `events` | the labelled events in order, e.g. `approved>applied>interview` |
| `first_event_at`, `label_at`, `last_event_at` | UTC ISO 8601 timestamps |

Impressions, clicks, saves and `drafted` are not decisions: a job with only those has no row. It holds your decisions, so like every read it needs credentials.

## Example

```http
GET /v1/profile/health

200 OK
{
  "score": 91.0,
  "grade": "A",
  "breakdown": {
    "Quantified Impact": {
      "score": 6.0, "max": 15,
      "findings": ["Only 4/10 bullets contain numbers. ..."]
    }
  }
}
```

## Design Notes

- Ranking and document generation are **async jobs** (returns 202) because they take minutes and must not block a request thread. Both run on the Postgres task queue and the worker (above); the 202 body names the task id.
- Auth: single-user ([above](#authentication)). The login is not the profile's `users` row: that one follows the resume's email.
- Versioning: `/v1` prefix from day one; score-formula changes bump a `formula_version` field in responses (the events table already snapshots scores for exactly this reason).
