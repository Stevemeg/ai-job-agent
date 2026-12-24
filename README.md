<div align="center">

<img src="assets/banner.svg" alt="Universal AI Job Acquisition Agent" width="100%">

#  Universal AI Job Acquisition Agent

**An always-on AI job agent that scans legal ATS job boards on a schedule, ranks every job against your real profile, drafts a tailored resume and cover letter for the best matches, checks every claim against your own resume, and stops for your approval. It never submits an application and never sends an email.**

[![Version](https://img.shields.io/badge/version-2.0.0-blueviolet.svg)](CHANGELOG.md)
[![Python](https://img.shields.io/badge/python-3.11-blue.svg)](https://www.python.org/)
[![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)
[![React](https://img.shields.io/badge/UI-React%2019-149ECA.svg)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/DB-PostgreSQL%2016-336791.svg)](https://www.postgresql.org/)
[![LangGraph](https://img.shields.io/badge/agent-LangGraph-1C3C3C.svg)](https://www.langchain.com/langgraph)
[![LLM](https://img.shields.io/badge/LLM-Groq%20gpt--oss--120b%20%7C%20Ollama-black.svg)](CONFIGURATION.md)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

[Features](#-features) · [Guardrails](#-guardrails) · [Architecture](#-architecture) · [Quickstart](#-quickstart) · [Configuration](#-configuration) · [Limitations](#-honest-limitations) · [Docs](docs/)

</div>

---

##  Table of Contents

- [The Problem](#-the-problem)
- [The Solution](#-the-solution)
- [Features](#-features)
- [Guardrails](#-guardrails)
- [Design Principles](#-design-principles)
- [Architecture](#-architecture)
- [Quickstart](#-quickstart)
- [Running Without Docker](#-running-without-docker)
- [Configuration](#-configuration)
- [Example Output](#-example-output)
- [Results](#-results)
- [Honest Limitations](#-honest-limitations)
- [Project Structure](#-project-structure)
- [Technologies](#-technologies)
- [Roadmap](#-roadmap)
- [Contributing](#-contributing)
- [License](#-license)
- [Contact](#-contact)

---

##  The Problem

Job searching is broken. Candidates manually search a dozen portals with inconsistent filters, apply blindly to low-probability roles, get silently rejected by ATS parsers, and never learn *why*. Tools that "auto-apply" make it worse: they spray generic, sometimes fabricated applications under the candidate's name.

##  The Solution

v1 was a career-intelligence pipeline you ran by hand. **v2 is an agent that runs on its own and stops for you:**

```
Schedule → Scan ATS boards → Rank new jobs → Triage → Draft resume + letter
        → Validate + verify every claim → Your approval → Packet (+ one Gmail draft)
        → You apply → Follow-up reminder
```

It understands the candidate first (health score, skill gaps, career fit), ranks real jobs from legal ATS sources against that understanding, explains every number, and treats truthfulness as something code enforces, not something a prompt asks for.

##  Features

**The always-on agent (v2)**
- **Scheduled scans** (APScheduler, `Asia/Kolkata`, one leader by Postgres advisory lock) of Greenhouse, Lever and Ashby boards, upserted into `canonical_jobs`; only new or changed jobs are re-embedded and re-scored
- **Durable work queue in Postgres** (`SELECT … FOR UPDATE SKIP LOCKED`, leases with heartbeats, retries with backoff, idempotency and concurrency keys): a killed worker's task is retried to exactly one completion
- **LangGraph graphs with a Postgres checkpointer:** a run graph (refresh ranking → triage → dispatch) and one application graph per job (extract requirements → tailor resume → validate → verify claims → cover letter → validate → verify claims → render → persist → approval gate). A crash resumes at the node it died in; finished LLM calls never re-run
- **Approval Inbox** (web app) and API: approve, edit (re-validated) or decline each draft; nothing expires silently (`AGENT_APPROVAL_TTL_DAYS`)
- **Packet + at most one Gmail draft** per approved application, exactly once even across a SIGKILL (deterministic Message-ID)
- **Memory:** learns which companies and titles you decline or approve, and only ever changes triage order, never a score
- **Follow-ups:** logging `applied` schedules a follow-up reminder (and draft) that a later reply cancels
- **Profile editor:** the parser extracts work experience and internships; correct or add everything on the web app's Profile page or with `PUT /v1/profile`

**Truthfulness**
- **Deterministic validators** for resume bullets and cover letters: every tool, company and number must be in your profile (normalized text, numbers by value, known names in any case); a flagged project falls back to its original bullets
- **Claim verifier:** one LLM call lists every factual claim about you and labels it SUPPORTED (with a verbatim quote from your profile) or UNSUPPORTED; a **deterministic guard** keeps SUPPORTED only if the quote really is in your profile (one evidence item per elided quote), holds the claim's numbers, and the claim names no tool or company your profile lacks
- **Prompts that state your degree and experience** and forbid availability, invented figures, unlisted tools, other degree names and unsupported adjectives ("proven", "expert", "passionate about")
- Names the job description uses but your profile doesn't (the employer's product) are flagged as **JD terms**, listed apart in the Inbox

**Operations**
- An authenticated **HTTP API** ([docs/API.md](docs/API.md)): a login with server-side sessions for browsers, a bearer token for scripts, live updates over SSE, and a committed OpenAPI document
- `GET /healthz` (liveness) and `GET /readyz` (database, a live worker, a scheduler leader, queue lag, today's token budget)
- `GET /metrics` in Prometheus text: queue depth and lag, task durations, LLM tokens by step and provider, rate-limit and budget deferrals, the needs_review rate
- **JSON logs** carrying `task_id`, `application_id` and `thread_id`, with secrets masked
- **Daily token budget** (`AGENT_DAILY_TOKEN_BUDGET`): over budget, agent work waits for the next day instead of failing; Groq 429s and a shared tokens-per-minute limiter defer instead of failing
- **Daily maintenance** prunes old tasks, finished threads' checkpoints (keeping the latest) and stale scores; `--dry-run` reports what it would free
- A decision that died after it was applied can be **retried** from the Inbox; it resumes where it stopped

**Career intelligence (v1, unchanged)**
- PDF resume parsing with per-section **parse confidence** and a page to correct it
- **Resume Health Score (0–100)**, market-driven **skill gaps** with a statistical honesty guard, **career-path fit** with evidence
- Explainable **job matching**: hard gates, `0.40·skill_overlap + 0.30·semantic + 0.20·role + 0.10·seniority`, strong / likely / missing skills per job
- Event-sourced **Application Tracker**
- The **DB-less Streamlit demo** still runs on JSON files alone (no queue, no agent), with in-app resume tailoring and cover letters behind the same validators

##  Guardrails

These are enforced by what code exists and which graph edges exist, not by prompts, and each has an automated test ([ADR-001](docs/adr/ADR-001-v2-always-on-architecture.md)):

1. **Never submits an application.** No node, task or endpoint can. "Execute" builds a packet with the apply link; you apply.
2. **Never sends email.** The Gmail wrapper can create and find drafts only; its single HTTP entry point refuses any URL outside `users/me/drafts` or containing `/send`, and tests assert no send path exists.
3. **Drafts only, after your approval.** Every drafted application stops at an `interrupt()` until you approve, edit or decline it.
4. **Truthfulness checks on every document:** tailored resumes, cover letters, edits and follow-ups go through the deterministic validators and the claim verifier; flagged content is shown, never silently dropped.
5. **Legal sourcing only:** public ATS board APIs; no scraping of LinkedIn, Naukri or Indeed, no CAPTCHA bypass, no headless form filling.
6. **No exposure by accident:** every API operation but the liveness probe and the login needs credentials, the API refuses to listen beyond localhost when none are configured, compose publishes on `127.0.0.1` only, and secrets never reach a log line.

##  Design Principles

1. **Explainable over impressive.** Every score decomposes into visible sub-scores and findings.
2. **Honest numbers only.** Skill-gap demand comes from the collected corpus; when a sample is too small to trust, the UI says so.
3. **Truthfulness is enforced, not requested.** The LLM is asked not to fabricate, and then deterministic code verifies it didn't.
4. **The human decides.** The agent prepares; you approve, edit or decline, and you submit.
5. **Durable by construction.** Postgres holds the queue, the checkpoints, the schedule and the audit trail; any process can die and the work resumes.

##  Architecture

```mermaid
flowchart LR
    SCH["Scheduler<br/>APScheduler · Asia/Kolkata<br/>leader lock"] -->|"scan · daily maintenance"| Q[("Postgres task queue<br/>SKIP LOCKED leases")]
    API["FastAPI /v1"] -->|enqueue| Q
    UI["Web app<br/>React · Caddy"] -->|"login · decisions"| API
    Q -->|claim| W["Worker"]
    W --> SCAN["Scan: ATS boards →<br/>canonical_jobs → incremental rank"]
    SCAN -->|"agent_run (AGENT_ENABLED)"| RUN["LangGraph run graph<br/>refresh → triage → dispatch"]
    RUN -->|"one application task per job"| APP["LangGraph application graph<br/>tailor → validate → verify claims<br/>letter → validate → verify claims → render"]
    APP <-->|checkpoints| CP[("Postgres checkpointer")]
    APP -->|"interrupt()"| GATE{{"Approval<br/>Inbox / API"}}
    GATE -->|edit| APP
    GATE -->|"decline / expire"| MEM["Declined<br/>memory learns"]
    GATE -->|approve| PKT["Packet<br/>documents + apply link"]
    PKT -->|"contact in JD + Gmail configured"| GM["ONE Gmail draft<br/>never sent"]
    PKT -.->|"you apply yourself"| YOU(("You"))
```

The queue owns durability *between* tasks (leases, retries, idempotency); LangGraph owns it *within* a task (checkpoints after every node). Details, alternatives considered and the per-phase addenda: **[ADR-001](docs/adr/ADR-001-v2-always-on-architecture.md)** · all diagrams: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** · plan and acceptance criteria: **[docs/V2_PLAN.md](docs/V2_PLAN.md)**

##  Quickstart

Docker Compose runs the whole stack: Postgres, the API, the worker, the scheduler and the web app.

```bash
git clone https://github.com/Stevemeg/ai-job-agent.git
cd ai-job-agent
cp .env.example .env
#   GROQ_API_KEY   drafting needs an LLM (Ollama on the host isn't reachable from containers)
#   AGENT_ENABLED  true: every scan drafts for the best new matches
#   API_TOKEN      for scripts (python -c "import secrets; print(secrets.token_urlsafe(32))")

# First run only: choose the login password. The API doesn't start without it (or API_TOKEN)
docker compose run --rm --build api python -m backend.api.set_password
docker compose up --build -d

# First run only: seed the corpus the worker ranks against (or collect the full one later)
docker compose exec api python -m backend.database.corpus import data/sample_jobs.json
```

Then:

1. Open **https://localhost** and log in. The browser warns about the certificate until you [trust it](docs/DEPLOYMENT.md#the-web-app). Upload your resume PDF on **Profile** and **correct what was read** — every claim in a letter is checked against that page.
2. Check the stack (with `API_TOKEN` set): `curl -H "Authorization: Bearer $API_TOKEN" http://localhost:8000/readyz` (200 when the worker and the scheduler leader are alive).
3. The job boards are read on `SCAN_CRON` (09:00 IST by default), or when you press "Read job boards now" on **Agent**.
4. Drafts land in the **Inbox**. Review the flags and claims, then approve, edit or decline. An approval gives you a packet (and, with Gmail configured, one draft in your Gmail). **You** send and submit.

The other pages: **Jobs** (ranked, with the reasons for each score), **Tracker** (what you applied for, and when to follow up), **Agent** (what it did and does, and what it learned) and **Profile > How you compare**. If port 443 is taken, set `WEB_PORT=8443` and `APP_ORIGINS=https://localhost:8443` in `.env`. Coming from v2? There is no UI on port 8501 any more: `docker compose up -d --build --remove-orphans` takes its container away, and [this list](docs/STREAMLIT_PARITY.md) says where everything went.

Gmail drafts are optional: see [CONFIGURATION.md](CONFIGURATION.md#approvals-and-gmail-drafts-phase-5). Deployment notes: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

##  Running Without Docker

**Requirements:** Python 3.11 · Node.js ≥ 18 (renders the `.docx` files) · PostgreSQL 16 for the agent · an LLM: `GROQ_API_KEY`, or [Ollama](https://ollama.com) locally

```bash
python -m venv venv
# Windows: .\venv\Scripts\Activate.ps1   |   Linux/macOS: source venv/bin/activate
pip install -r requirements.txt
npm ci --prefix backend/resume_engine

export DB_HOST=localhost DB_USER=ai_job_agent DB_PASSWORD=... DB_NAME=ai_job_agent
python -m backend.database.corpus import data/sample_jobs.json
python -m backend.worker          # the queue's consumer
python -m backend.scheduler       # scans + daily maintenance (run one)
export API_TOKEN=...              # every request but /healthz needs it, or a login
python -m backend.api             # 127.0.0.1:8000 (/docs, /readyz, /metrics)
npm ci --prefix frontend && npm run dev --prefix frontend   # the web app, http://localhost:5173 (choose a password first, below)
```

**The DB-less demo:** without `DB_HOST` / `DATABASE_URL`, `streamlit run backend/ui/app.py` runs v1's career-intelligence app on JSON files alone (the bundled 120-job sample): parsing, review, health score, gaps, careers, ranking, tailoring. No queue, no agent, no login. Its tracker uses the database at `localhost:5432` if one is there, so don't run it next to the Compose stack.

CLIs that still work on their own: `python -m backend.job_scraper.ats_collector` (collect), `python -m backend.resume_engine.resume_tailor --rank 1`, `python -m backend.resume_engine.cover_letter --rank 1`, `python -m backend.ops.retention --dry-run`, `python -m backend.ltr.export`.

### Developing the web app

`frontend/` is a React 19 single-page app in strict TypeScript (Vite, TanStack Query, Tailwind, shadcn/ui). It needs the Node version in `frontend/.nvmrc` and a running API with a login password:

```bash
python -m backend.api.set_password   # once
python -m backend.api                # 127.0.0.1:8000

cd frontend
npm ci
npm run dev                          # http://localhost:5173, /api goes to the API
```

- Another API address: `API_URL=http://127.0.0.1:8010 npm run dev` (PowerShell: `$env:API_URL = 'http://127.0.0.1:8010'` first).
- Use Chrome or Firefox here. Safari refuses the login's `Secure` cookie over plain HTTP: test it on the Compose stack's `https://localhost`.
- The dev server sends no Content-Security-Policy; Caddy does. Inline styles and scripts work here and break there, so check a new component on the Compose stack (CI does too).

| Command | What it does |
|---|---|
| `npm run lint` · `npm run typecheck` · `npm test` | ESLint, the type check, the unit tests (Vitest, with the API played by MSW) |
| `npm run api:types` | Writes `src/api/schema.ts` from `docs/openapi.json`, after an API change. `npm run api:check` fails when it is out of date |
| `npm run build` · `npm run size` | The production build and its size |
| `npm run e2e` | Playwright against a running **throwaway** stack with made-up data (`e2e/seed.py` replaces the profile and the jobs); CI's `web-smoke` job shows the setup. The `screens` project checks every screen with axe and leaves pictures in `frontend/screenshots/` |

Every color, font, size, radius and spacing step is a variable in `src/styles/tokens.css`. Components only use the names, and a test checks that. The design, with its rules and pictures, is in [docs/design/u3/](docs/design/u3/DESIGN.md).

##  Configuration

The settings you are most likely to change; every one is in **[CONFIGURATION.md](CONFIGURATION.md)**.

| Variable | Default | What it does |
|---|---|---|
| `API_TOKEN` | — | Bearer token for scripts: every API operation but `/healthz` and the login needs it or a login session. A browser logs in with the password set by `python -m backend.api.set_password` |
| `GROQ_API_KEY` / `LLM_PROVIDER` | — / `auto` | Groq (`openai/gpt-oss-120b`) when a key is set, else Ollama; `fake` for tests |
| `AGENT_ENABLED` | `false` | Every scan queues an agent run (manual runs work either way) |
| `SCAN_CRON` | `0 9 * * *` | When scans are queued (Asia/Kolkata) |
| `AGENT_MIN_SCORE` | `20` | Triage: the lowest match score drafted for |
| `AGENT_LOCATIONS` | Indian cities + India | Triage: where a job (or one of its postings) must be |
| `AGENT_MAX_DRAFTS_PER_RUN` | `5` | Triage: new applications per run |
| `AGENT_EXCLUDE_TITLE_WORDS` | senior, staff, lead, … | Triage: titles to skip (`none` turns it off) |
| `AGENT_APPROVAL_TTL_DAYS` | `7` | An undecided draft expires after this |
| `AGENT_FOLLOW_UP_DAYS` | `7` | A follow-up is due this long after `applied` |
| `AGENT_DAILY_TOKEN_BUDGET` | `0` (off) | Tokens per day the agent may spend; over it, work waits for tomorrow |
| `GROQ_TPM` / `GROQ_REASONING_EFFORT` | `8000` / `low` | The shared tokens-per-minute limiter; reasoning effort |
| `GMAIL_CREDENTIALS_FILE` | — | Turns Gmail drafts on (OAuth Desktop client JSON) |
| `MAINTENANCE_CRON` / `MAINTENANCE_DRY_RUN` | `30 3 * * *` / `false` | The daily retention run |
| `LOG_FORMAT` | `json` | `text` for the old log format |

##  Example Output

```
GET /readyz → 200
{"ready": true, "checks": {"database": {"ok": true},
  "worker": {"ok": true, "alive": 1, "newest_age_s": 4.2},
  "scheduler": {"ok": true, "leader": "a1b2c3:1:9f3e", "age_s": 9.8},
  "queue": {"ok": true, "due": 0, "deferred": 0, "running": 1, "lag_s": 0},
  "llm_budget": {"ok": true, "budget": 200000, "used_today": 41250, "exhausted": false}}}

CLAIM VERIFIER (cover letter, paragraph 2)
  SUPPORTED    Indexed over 2,500 medical documents   -- "indexing 2,500+ medical document"
  UNSUPPORTED  sub-second latency with Kafka           -- the claim names Kafka, which the profile does not

HALLUCINATION VALIDATOR
 [FLAGGED] Medical AI Copilot:
   Unverified terms: ['Databricks', 'LangChain', 'DSPy']
   -> Falling back to original bullets
```

##  Results

Real outputs on the developer's profile and corpus. See [docs/RESULTS.md](docs/RESULTS.md), [docs/V2_PLAN.md](docs/V2_PLAN.md) and the [v2 release audit](docs/RELEASE_AUDIT_V2.md).

| Metric | Value |
|---|---|
| Job corpus (legal ATS boards, deduplicated) | **9,007** jobs after the Part D scan (8,432 after the Phase 6 India boards) |
| Location-eligible / eligible and gate-passing jobs (real profile, Phase 6) | 438 / 163 |
| Claim verifier on the labelled fixture (4 real fabrications + 9 clean statements, 3 of them intentions) | 4/4 caught, 0 false flags |
| Cover-letter validator on its labelled fixture | precision 1.000, recall 1.000 |
| Unsupported letter claims, same 5 jobs, before / after the Phase 8 adjective rule | 32 → 19 (adjective claims 15 → 0) |
| Kill tests (real SIGKILL / TerminateProcess) | worker mid-rank, mid-graph, after Gmail create, mid-retry: each finishes exactly once |
| Test suite | 688 tests without a database + 245 with Postgres, green in CI |

**End-to-end run (Phase 8 Part D, 2026-12-03/04, real Groq, real profile).** The stack ran as plain processes, not Docker (see the limitations):

| Step | Result |
|---|---|
| Scheduler | Fired the scan at its `SCAN_CRON` slot |
| Scan | 706.9 s: 32 boards, 0 failures, 575 new jobs, all 9,007 jobs re-scored for the edited profile |
| Agent run | 5.2 s: triage left out 1,919 jobs on location and 50 on seniority words, and dispatched 5 applications (scores 34.65–36.29) |
| Drafting | 41.5–95.2 s per application (attempt time, with the shared limiter's 9–15 s waits); 5 Groq calls each |
| Tokens per application | 10.1K–12.6K (58,243 for five; the claim verifier's two calls are 55% of it) |
| Rate limits | 1 deferral (attempt given back), 0 failures |
| Crash recovery | The stack was killed mid-draft; the restarted worker reclaimed the task as attempt 2 and resumed at `extract_requirements`, repeating no finished step |
| needs_review | **5/5**: 21 flags, 12 of them false (see the re-check below); the 5 letters carry 3 of them |
| Decisions | Approve → packet (`ready_to_apply`); decline with a reason; `applied` → a follow-up task due 7 days later. Nothing sent or submitted |

**Re-check after the pre-merge fixes (2026-12-05, deterministic only).** The three causes of the false flags are fixed (an en or em dash between words is punctuation; "Attained" and similar verbs are common words; the parser re-joins a word split at a line break). The five stored drafts were re-checked: the deterministic validators and the claim verifier's guard re-ran over the verifier answers recorded in Part D. No LLM was called.

| Re-checked | Flags (21 in Part D) | needs_review |
|---|---|---|
| The drafts as stored | **19**: only "Attained" (2) clears. The drafts' text was normalized before storage, so their em dashes can't be read back, and the profile was parsed before the parser fix | 5/5 |
| With those two inputs reconstructed (the profile's split words re-joined by the fixed parser; the 4 glued dashes written back as em dashes) | **10**: all 12 false flags clear. Left: 7 real catches, 2 names from the job in letters, and 1 artifact of reusing an answer (a recorded quote copied the profile's "mini- mize", which the repaired profile no longer contains) | 5/5 |

Projects that now pass the validator use their tailored bullets, which the verifier never saw in Part D (6 bullets as stored, 12 reconstructed): a live run would verify them, so their outcome isn't measured here.

##  Honest Limitations

- **Every real draft so far needed review: 5/5 in the Part D run, and still 5/5 when re-checked after the pre-merge fixes.** 12 of Part D's 21 flags were false, from three causes now fixed: a PDF line-break hyphen in the profile ("evaluating gen- erated images" made the verifier reject a true claim's quote in all five resumes), em dashes glued into one term ("KPIs-including"), and "Attained" missing from the common verbs. What still holds every draft is not a bug: inflation in three resumes ("enterprise-grade", "production-ready"; those projects use your original bullets), one unsupported letter claim, and in two letters a name from the job ("AWS-OpenAI", "People-system"), which the letter validator can't tell from a claim about you.
  - A profile parsed before the fix keeps its split words ("gen- erated"): upload the resume again, or fix them on Profile.
  - The dash fix applies to new drafts only: stored drafts were normalized ("KPIs-including") before they were saved.
  - An inflated compound written with an en or em dash ("production–grade") now reads as two words to the deterministic validators. Groq's gpt-oss writes compounds with a non-breaking hyphen, which still joins them; the claim verifier still judges the claim.
- **One known flaky catch:** in the claim verifier's re-recording, one of two samples labelled "orchestrated through a single Git-based deployment" SUPPORTED by quoting the skill "Git" (the profile says a single Docker command). A prompt clause that fixed it flagged true statements too, so it was not kept.
- **The end-to-end run used plain processes, not Docker.** Docker is installed in WSL on the development machine, but its daemon socket isn't open to the default user. CI builds the image and renders both documents inside it; the compose stack, healthchecks included, has still not run end to end.
- **A full re-score needs more memory than the development machine had free.** Editing the profile changes its hash, so the next scan re-scores every job (9,007, same scores) with the embedding model loaded; on the developer's machine the memory guard killed the stack during that run. It finished on a slimmer stack (no scheduler, a worker without rank and scan), and the interrupted draft resumed from its checkpoint.
- **One user, one profile.** No accounts, no multi-tenancy: whoever has the password sees and decides everything.
- **Gmail has only been exercised against a fake HTTP layer** in tests (including kill tests), not against a live mailbox; in Part D the approved job named no contact address.
- **The free Groq tier is slow for this:** 8,000 tokens per minute and 10–13K tokens per application means about one application a minute, and a day's free quota caps the volume. Use `AGENT_DAILY_TOKEN_BUDGET` to stay inside it.
- **The resume parser is heuristic.** Experience extraction handles the common layouts in its fixtures; check Profile after every upload.
- **Scores are hand-tuned and low** (the real corpus tops out in the mid-30s out of 100); learning-to-rank is export-only until 50 labelled outcomes exist.

##  Project Structure

```
AI_JOB_AGENT/
├── backend/
│   ├── agent/               # LangGraph run + application graphs, decisions, memory, follow-ups, packet
│   ├── api/                 # FastAPI: routers, schemas, auth, bind guard (python -m backend.api)
│   ├── taskqueue/           # The Postgres task queue (claim, lease, retry, defer)
│   ├── worker/              # python -m backend.worker
│   ├── scheduler/           # python -m backend.scheduler (scans + daily maintenance)
│   ├── ops/                 # Logs, heartbeats, /readyz, /metrics, retention
│   ├── llm/                 # Groq / Ollama / fake providers, rate limiter, usage + budget
│   ├── integrations/        # Gmail drafts (create / find only) and OAuth
│   ├── resume_engine/       # Tailoring, validators, claim verifier, cover letters, .docx
│   ├── resume_parser/       # PDF → profile (education, projects, experience)
│   ├── matching_engine/     # Gates, scorer, taxonomy, explainer
│   ├── services/            # Ranking, scanning, scoring cache
│   ├── job_scraper/         # ATS collectors, board probe, diagnostics
│   ├── database/            # Postgres schema, ORM + migrations, corpus, events, tracker
│   ├── analysis/            # Pure career-intelligence functions
│   ├── ltr/                 # Learning-to-rank export
│   └── ui/                  # Streamlit: the DB-less demo
├── frontend/                # The web app: React + TypeScript, served by Caddy (ADR-002)
├── tests/                   # Unit, Postgres, golden and kill tests; fixtures
├── docs/                    # Architecture, ADR-001, V2 plan, engines, API, audits
├── data/                    # sample_jobs.json (others gitignored: profile, corpus, drafts)
└── assets/                  # Banner, architecture SVG
```

Folder-by-folder purpose: **[docs/DEVELOPER_GUIDE.md](docs/DEVELOPER_GUIDE.md)**

## 🛠 Technologies

Python 3.11 · LangGraph + langgraph-checkpoint-postgres · APScheduler 3 · PostgreSQL 16 + SQLAlchemy (psycopg2) + psycopg 3 · FastAPI · sentence-transformers (`all-MiniLM-L6-v2`) · PyMuPDF · Node.js + docx.js (ATS-safe documents) · React 19 + TypeScript + Vite, served by Caddy · Streamlit (the DB-less demo) · Docker Compose · GitHub Actions

**LLM:** Groq `openai/gpt-oss-120b` (JSON mode, reasoning effort low) when `GROQ_API_KEY` is set, Ollama locally otherwise, and a deterministic fake provider for CI. Same prompts, same validators and verifier either way — see [CONFIGURATION.md](CONFIGURATION.md).

## 🗺 Roadmap

| Status | Milestone |
|---|---|
| ✅ v1.0 | Legal ATS sourcing · explainable ranking · resume tailoring and cover letters behind a deterministic validator · tracker · FastAPI · Docker |
| ✅ v2.0 | Always-on agent: scheduled scans, Postgres queue, LangGraph with checkpoints, approval Inbox, packets and Gmail drafts, memory, follow-ups, claim verifier, health, metrics, budget, retention |
| 🚧 v3.0 | A web app with a login instead of Streamlit: Inbox, Jobs, Tracker, Agent and Profile, with live updates, on a phone too ([plan](docs/V2_1_PLAN.md)) |
| ⏭ Next | Fewer false review flags (forward-looking sentences, skills implied by projects) · a live Gmail run |
| 🔮 Future | Learning-to-rank from real outcomes (after 50) · multi-domain taxonomies · multi-user |

Detailed roadmap: **[docs/ROADMAP.md](docs/ROADMAP.md)** · changes: **[CHANGELOG.md](CHANGELOG.md)**

##  Contributing

Contributions welcome — see **[CONTRIBUTING.md](CONTRIBUTING.md)**. Good first issues: new verified ATS board slugs (`python -m backend.job_scraper.probe_boards`), role archetypes for new domains, and labelled cases for the validator and verifier fixtures.

##  License

MIT — see [LICENSE](LICENSE).

##  Contact

**Kona Bharath Vamshidhar Reddy**
B.E. Artificial Intelligence & Machine Learning · Acharya Institute of Technology
 konabharath2004@gmail.com · [LinkedIn](https://www.linkedin.com/in/kona-bharath-vamshidhar-reddy/) · [GitHub](https://github.com/Stevemeg)

---

<div align="center"><sub>Built with the conviction that career tools should show their work.</sub></div>
