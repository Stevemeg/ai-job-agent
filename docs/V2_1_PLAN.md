# v2.1 Plan — "Web frontend"

Branch: `v2.1-web` · Architecture: [ADR-002](adr/ADR-002-web-frontend.md) · Status tracked in [ROADMAP.md](ROADMAP.md)

v2.1 gives the always-on agent a real web app: a React single-page app that
uses only the HTTP API, with a login and live updates. Streamlit stays as the
database-less demo. The guardrails in
[ADR-001](adr/ADR-001-v2-always-on-architecture.md#guardrails-non-negotiable)
apply to **every** phase: never auto-submit, Gmail drafts only, ATS APIs only,
no CAPTCHA bypass, and the truthfulness validator is mandatory on every
generated document.

**Rule for every phase:** the full test suite stays green, and each phase adds
tests for what it introduces.

| # | Phase | Acceptance criteria (one line) | Status |
|---|---|---|---|
| U0 | Baseline + design record | `v2.1-web` branched from the v2.0.0 code, pytest baseline recorded, ADR-002 and this plan committed, and no files under `backend/` or `tests/` changed. | ✅ Done |
| U1 | Backend for the browser | Login, logout and sessions work with the cookie and CSRF rules of ADR-002; every operation except `/healthz` needs a session or the bearer token; errors are `application/problem+json`; an SSE stream reports a committed task or application change within 2 seconds; the functions only Streamlit has get endpoints; and CI fails when the committed OpenAPI spec is out of date. | Planned |
| U2 | Frontend scaffold | `frontend/` builds in strict TypeScript on the generated client, CI lints, type-checks, tests and builds it, and a user can log in, see the app shell and log out on one origin, both through Caddy in Compose and through the Vite dev server. | Planned |
| U3 | Core screens | In the browser alone a user can upload a resume, correct the profile, browse ranked jobs with the reasons for each match, and review, edit, approve or decline an application, with progress appearing without a page reload. | Planned |
| U4 | Remaining screens | Overview, skills, gaps, suggestions, career paths, tracker, memory, follow-ups, failed decisions, scans, agent runs and system status are in the SPA; a checklist shows nothing Streamlit does is missing; and Compose no longer runs Streamlit. | Planned |
| U5 | Quality / E2E | Playwright drives upload → draft → approve → packet against the real stack with the fake LLM in CI; every screen passes automated accessibility checks and works by keyboard and at phone width; the CSP is enforced; and tests cover CSRF, session expiry, the login rate limit and unauthenticated reads. | Planned |
| U6 | Public demo + release | A hosted `DEMO_MODE` stack shows a synthetic profile and refuses every mutation, the mode won't start on real data or with real keys, the docs and screenshots match the app, CI is green, and `v2.1.0` is tagged from a reviewed merge to `main`. | Planned |

## Baseline (U0)

Recorded on 2026-12-22 at `ca65259`, the tip of `v2-always-on` (the v2.0.0
code), with Python 3.11 on Windows:

| Suite | Command | Result |
|---|---|---|
| Without a database | `pytest -m "not db"` | 688 passed |
| With Postgres 16 | `pytest -m db` | 245 passed, 1 skipped (the SIGTERM test needs POSIX; it runs in CI) |

## What U1 has to add for the screens

Found while writing ADR-002, by comparing what Streamlit calls in Python with
what the API offers:

- **Decisions that failed to finish**, as a list (retrying one already has an endpoint).
- **Follow-ups that are due**, as a list. Today each application only carries a flag.
- **A tailored resume or a letter on demand** for any ranked job. Streamlit runs this inside the page for up to a minute or more; the API should queue it as a task.
- **A stable id and the description on a ranked job**, so that a job can have its own page.
- **The daily token budget and system status** under `/v1`, because `/readyz` is not proxied to the browser.
- **Response schemas** for the JSON operations that have none, and a security scheme in the spec.
