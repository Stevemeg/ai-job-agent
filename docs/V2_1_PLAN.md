# v2.1 Plan — "Web frontend"

Branch: `v2.1-web` · Architecture: [ADR-002](adr/ADR-002-web-frontend.md) · Status tracked in [ROADMAP.md](ROADMAP.md)

v2.1 gives the always-on agent a real web app: a React single-page app that
uses only the HTTP API, with a login and live updates. Streamlit stays as the
database-less demo. It ships as **v3.0.0**, because authenticated reads and the
new error format break the API; the branch and phase names stay. The guardrails in
[ADR-001](adr/ADR-001-v2-always-on-architecture.md#guardrails-non-negotiable)
apply to **every** phase: never auto-submit, Gmail drafts only, ATS APIs only,
no CAPTCHA bypass, and the truthfulness validator is mandatory on every
generated document.

**Rule for every phase:** the full test suite stays green, and each phase adds
tests for what it introduces.

| # | Phase | Acceptance criteria (one line) | Status |
|---|---|---|---|
| U0 | Baseline + design record | `v2.1-web` branched from the v2.0.0 code, pytest baseline recorded, ADR-002 and this plan committed, and no files under `backend/` or `tests/` changed. | ✅ Done |
| U1 | Backend for the browser | Login, logout and sessions work with the cookie and CSRF rules of ADR-002; every operation except `/healthz` needs a session or the bearer token and returns 401 when no credentials are configured; errors are `application/problem+json` with a string `detail`; an SSE stream reports a committed task or application change within 2 seconds; failed decisions, follow-ups due, on-demand documents and a single job have endpoints; and Pydantic is pinned and CI fails when the committed OpenAPI spec is out of date. | ✅ Done |
| U2 | Frontend scaffold | `frontend/` builds in strict TypeScript on the generated client, CI lints, type-checks, tests and builds it, and a user can log in, see the app shell and log out on one origin, both through Caddy in Compose and through the Vite dev server. | Planned |
| U3 | Core screens | In the browser alone a user can upload a resume, correct the profile, browse ranked jobs with the reasons for each match, and review, edit, approve or decline an application, with progress appearing without a page reload. | Planned |
| U4 | Remaining screens | Overview, skills, gaps, suggestions, career paths, tracker, memory, follow-ups, failed decisions, scans, agent runs and system status are in the SPA; a checklist shows nothing Streamlit does is missing; and Compose no longer runs Streamlit. | Planned |
| U5 | Quality / E2E | Playwright drives upload → draft → approve → packet against the real stack with the fake LLM in CI; every screen passes automated accessibility checks and works by keyboard and at phone width; the CSP is enforced; and tests cover CSRF, session expiry, the login rate limit and unauthenticated reads. | Planned |
| U6 | Public demo + release | A hosted `DEMO_MODE` stack shows a synthetic profile and refuses every mutation, the mode starts only on a database marked by the demo seed command, with no real files under `data/` and none of `GROQ_API_KEY`, `GMAIL_*` or `API_TOKEN` set, the docs and screenshots match the app, CI is green, and `v3.0.0` is tagged from a reviewed merge to `main`. | Planned |

## Baseline (U0)

Recorded on 2026-12-22 at `ca65259`, the tip of `v2-always-on`, with Python 3.11
on Windows. The merge commit tagged `v2.0.0` (`4f868b9`) has the same tree:

| Suite | Command | Result |
|---|---|---|
| Without a database | `pytest -m "not db"` | 688 passed |
| With Postgres 16 | `pytest -m db` | 245 passed, 1 skipped (the SIGTERM test needs POSIX; it runs in CI) |

## U1 record

At the end of U1, 2026-12-23:

| Suite | Result |
|---|---|
| Without a database | 788 passed |
| With Postgres 16 | 306 passed, 1 skipped (POSIX only; it runs in CI) |

Left open on purpose, for later phases:

- Compose still requires `API_TOKEN`, although a login password would do. U2 decides, when it puts Caddy in front.
- Jobs carry the dates the collector first and last saw them. The boards' own posting dates are not collected, so there is no "posted" date.
- A browser's `EventSource` gives up on an error status, so the SPA (U3) has to open a new stream after a 401 or a 503 itself.

## Additions to U1's scope

Endpoints, found by comparing what Streamlit calls in Python with what the API
offers:

- **Decisions that failed to finish**, as a list (retrying one already has an endpoint).
- **Follow-ups that are due**, as a list. Today each application only carries a flag.
- **A tailored resume or a letter on demand** for any ranked job. Streamlit runs this inside the page for up to a minute or more; the API queues it. Built as `POST /v1/jobs/{id}/application`: a normal application, so the documents get the same validators and approval, and no second way to generate them exists.
- **Single-job detail:** one job with its description, plus a stable id on every ranked job, so that a job can have its own page.
- **The daily token budget and system status** under `/v1`, because `/readyz` is not proxied to the browser.
- **Response schemas** for the JSON operations that have none, and a security scheme in the spec.

A stable spec:

- **Pin `pydantic` and `pydantic-core` exactly** in `requirements.txt`, `requirements-docker.txt` and CI. Pydantic writes the schemas, so an unpinned upgrade would change the committed OpenAPI spec.
