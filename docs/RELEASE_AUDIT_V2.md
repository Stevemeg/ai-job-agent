# v2.0 Release-Readiness Audit

A self-review of branch `v2-always-on` before the v2.0.0 merge and tag, in the format of the [v1 audit](RELEASE_AUDIT_V1.md). Findings are prioritized; **FIXED** items were resolved in Phase 8 itself. Verified by the full suite (642 tests without a database, 245 with Postgres, including the kill tests), green in CI.

## Scope

v2 adds a long-running system: a scheduler, a worker, a Postgres queue, LangGraph checkpoints, an approval Inbox, Gmail drafts and an LLM spending real money and quota. The audit asked five questions of it: can it **act without the person** (submit, send, publish)? Can it **lie for the person** (unsupported claims in documents)? Can it **lose or double work** (crashes, retries, kills)? Can it **leak** (secrets, documents, open ports)? Can it **run unattended** (health, observability, spend, growth)?

## Critical

**None found.**

- No code path submits an application or sends an email. The Gmail wrapper's single HTTP entry point refuses any URL outside `users/me/drafts` or containing `/send`; tests assert no send attribute exists and the mocked HTTP layer never sees a send URL, including in the kill tests.
- Every drafted document passes the deterministic validators and the claim verifier before the approval gate; nothing leaves the system without an `approvals` row from the person (or the expiry, which only declines).
- No secrets are committed or logged (see S1–S3 below); the Docker image contains no personal data (`.dockerignore`).

## High

| # | Finding | Status |
|---|---|---|
| H1 | **The API listened on 0.0.0.0 in compose with `API_TOKEN` optional.** Without a token every mutating endpoint, decisions included, was open to anyone who could reach port 8000. | **FIXED** — the API refuses a non-localhost bind without `API_TOKEN` (`python -m backend.api` exits 2; a direct `uvicorn --host` run fails at startup); compose requires the token and publishes on 127.0.0.1 |
| H2 | **The Streamlit UI has no authentication and can approve decisions** (the Inbox). Compose published it on every interface. | **MITIGATED** — published on 127.0.0.1 only; DEPLOYMENT.md and README say to put an auth proxy in front before exposing it. A login is post-2.0 work |
| H3 | **Secrets could reach the logs and the stored task errors.** The worker stored and logged exception text verbatim; a proxy or Google error that echoed a token would have written it to the log and to `tasks.last_error` (shown by the API). | **FIXED** — both log formats and stored task errors mask the env secrets, the Gmail tokens and client secret (registered as they are loaded), bearer tokens and Groq/Google token shapes; tests drive Groq, the API and a Gmail refresh at DEBUG, with echoed secrets, and find none |
| H4 | **A decision that died after it was applied had no way forward** (Phase 5 consequence): the error stayed on the application and the person could neither retry nor decide again. | **FIXED** — `retry_decision()` / `POST .../decision/retry` / the Inbox's Retry re-drive it exactly once (kill-tested) |
| H5 | **Unbounded growth.** Succeeded tasks, every checkpoint of every thread, `job_scores` for every past profile and cache key, follow-up tasks: nothing was ever deleted. | **FIXED** — the daily `maintenance` task prunes them, keeping each finished thread's latest checkpoint and every score row an application points at; dry-run counts match the real run in tests |
| H6 | **Every real draft needs review.** All five Phase 7 applications were `needs_review`; in the Phase 8 measurement all five letters still were. False flags train the person to approve without reading. | **PARTLY FIXED** — the adjective prompt removed every adjective claim (15 → 0) and cut unsupported letter claims 32 → 19; `Provided` and 178 other verbs no longer flag; JD terms are listed apart. **OPEN:** the verifier still flags forward-looking sentences ("I will apply X") and terms the profile implies but doesn't list ("LLM", "GPU") — see M1 |

## Medium

| # | Finding | Status |
|---|---|---|
| M1 | **The claim verifier labelled intentions as claims.** "I would apply the RAG approach from the Medical AI Copilot" was listed and UNSUPPORTED. | **FIXED (D0)** — intentions are not claims (the facts inside them and availability still are); the fixture was re-recorded with three intent sentences in the clean set (4/4 caught, 0 false flags). One of two samples missed the Git-based deployment claim (the model quoted the skill "Git"); a prompt fix for it added false flags and was not kept, so that catch is flaky |
| M2 | **No liveness for the worker and the scheduler**, no readiness for the stack: a dead worker left the queue growing with nothing saying so. | **FIXED** — heartbeats, `GET /readyz`, compose healthchecks |
| M3 | **No structured logs** (v1 M6) and no metrics. | **FIXED** — JSON logs with task / application / thread ids (LangGraph node threads included), `GET /metrics` read from Postgres |
| M4 | **No spending cap.** A large scan with `AGENT_ENABLED` could spend a day's Groq quota, after which every application died at its 429 cap. | **FIXED** — `AGENT_DAILY_TOKEN_BUDGET` defers agent work to the next day without using attempts or the rate-limit cap |
| M5 | **The profile had no experience** (the parser extracted none) and `PUT /v1/profile` silently dropped any. The drafts said "none listed" for a candidate with internships. | **FIXED** — the experience extractor, the editor, the API and every prompt / validator / the verifier / the rendered resume use it |
| M6 | **Elided quotes could stitch evidence together** ("Reduced ... latency" from two unrelated bullets), and a real quote could carry a claim naming a tool the profile never mentions. | **FIXED** — one evidence item per elided quote; the claim's own names go through the letter term validator |
| M7 | **Editing the profile re-scores every job once.** `profile_hash` covers the whole profile, so adding an internship (which the matcher never reads) invalidates every cached score. Scores come out identical; it costs one full scoring pass. | **OPEN (accepted)** — changing the hash would also invalidate every cached row once; revisit if profile edits become frequent |
| M8 | **Gmail has never run against a live mailbox.** Every test uses the file-backed fake HTTP layer. | **OPEN** — the end-to-end acceptance run with real Gmail is the remaining check |
| M9 | **The full compose stack has not been run on the development machine** (no Docker there). CI builds the image and renders both documents inside it; the healthchecks and `/readyz` were tested against real processes and Postgres, not containers. | **OPEN** — the end-to-end acceptance run (`docker compose up`) closes it |
| M10 | **The letter validator's residual miss:** a name in none of its lists (corpus, taxonomy, curated) that starts a sentence is not flagged (Phase 6). The claim verifier usually catches the claim. | **OPEN (documented)** |
| M11 | **The experience extractor is a heuristic,** tested on one fixture with two layouts plus synthetic headers. | **MITIGATED** — Review & Edit and `PUT /v1/profile/experience` correct it; parse it, then check it |
| M12 | **Default database password** in compose (v1 M8). | **MITIGATED** — the port is published on 127.0.0.1 only; change `DB_PASSWORD` for anything else |

## Low

| # | Finding | Status |
|---|---|---|
| L1 | Retention frees idempotency keys older than its windows (30 / 90 days). No enqueue path reuses a key that old (keys carry slot times, approval ids or application ids). | By design (documented) |
| L2 | `/metrics` counters are sums over retained rows, so a pruning run looks like a counter reset. | By design (documented) |
| L3 | The budget check estimates the prompt only; an allowed call can overshoot the budget by its completion (1–2K tokens). | By design (documented) |
| L4 | A `jd_term` flag still sets `needs_review`: the letter may be claiming the candidate used the employer's product. | By design |
| L5 | `GET /metrics` and `GET /readyz` need no token (read-only, localhost). | By design |
| L6 | The scheduler is one process (a second waits in standby). | By design (ADR-001 §3) |
| L7 | JSON is now the default log format; operators used to the text format set `LOG_FORMAT=text`. | By design |
| L8 | UI container had no healthcheck (v1 L4). | **FIXED** |

## v1 findings carried into v2

| v1 # | Status in v2 |
|---|---|
| H3 (API unauthenticated) | `API_TOKEN` on every mutating endpoint (Phase 5) and the bind guard (Phase 8). Reads stay open: keep the API private |
| M5 (parser project bleed) | Unchanged in general; the INTERNSHIPS-after-PROJECTS case is fixed |
| M6 (no structured logging) | **Fixed** (Phase 8) |
| M7 (two writers of `ranked_jobs.json`) | **Fixed** with a database (Phase 2); the demo keeps an atomic inline writer |
| M8 (default DB credentials) | Mitigated: loopback-only port |
| L4 (UI healthcheck) | **Fixed** |
| L5 (module-global ranking state) | **Fixed** (Phase 2) |

## Dimension Summary

| Dimension | Verdict |
|---|---|
| Guardrails | **Strong.** Never submit, never send, drafts only after approval, truthfulness checks: each is structural and tested |
| Durability | **Strong.** Leases, fencing, idempotency and checkpoints; kill tests cover a worker mid-rank, mid-graph, after a Gmail create, mid-follow-up, mid-verification and mid-retry |
| Truthfulness | **Good, conservative.** No fabrication from the real runs survives the checks; the cost is false review flags (H6, M1) |
| Security | **Good for single-user, local-first.** Token-gated writes, loopback binds, masked secrets; the UI's missing login (H2) gates any shared deployment |
| Operability | **Good.** Readiness, heartbeats, metrics, JSON logs, a budget, retention, a retry path. Not yet proven in a container run (M9) |
| Testing | **Strong.** 642 + 245 tests; the DB tests run against real Postgres in CI, fail the job on any skip, and replay a real model's verifier answers |
| Documentation | **Good.** ADR-001 with an addendum per phase, the V2 plan with acceptance criteria, CONFIGURATION.md for every setting |

## Out of scope for v2.0 (conscious decisions)

| Item | Why | Revisit when |
|---|---|---|
| UI login / multi-user | Single-user, local-first; auth means accounts, sessions and per-user data | A shared or hosted deployment |
| Learning-to-rank training | Fewer than 50 labelled outcomes; export only | 50 outcomes |
| A metrics server or tracing | `/metrics` from Postgres covers one user without new infrastructure | Several workers on several hosts |
| Submitting applications | Never: a guardrail, not a missing feature | — |
