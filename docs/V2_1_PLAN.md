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
| U2 | Frontend scaffold | `frontend/` builds in strict TypeScript on the generated client, CI lints, type-checks, tests and builds it, and a user can log in, see the app shell and log out on one origin, both through Caddy in Compose and through the Vite dev server. | ✅ Done |
| U3 | Core screens | In the browser alone a user can upload a resume, correct the profile, browse ranked jobs with the reasons for each match, and review, edit, approve or decline an application, with progress appearing without a page reload. | ✅ Done |
| U4 | Remaining screens | Overview, skills, gaps, suggestions, career paths, tracker, memory, follow-ups, failed decisions, scans, agent runs and system status are in the SPA; a checklist shows nothing Streamlit does is missing; and Compose no longer runs Streamlit. | ✅ Done |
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

- Compose still required `API_TOKEN`, although a login password would do. (U2 changed that.)
- Jobs carry the dates the collector first and last saw them. The boards' own posting dates are not collected, so there is no "posted" date.
- A browser's `EventSource` gives up on an error status, so the SPA has to open a new stream after a 401 or a 503 itself. (It does since U2.)

## U2 record

At the end of U2, 2026-12-23:

| Suite | Result |
|---|---|
| Backend without a database | 792 passed |
| Backend with Postgres 16 | 314 passed, 1 skipped (POSIX only; it runs in CI) |
| Frontend unit tests (`npm test`) | 179 passed |
| Browser tests on the real stack (`npm run e2e`) | 35 passed: login to logout in Chromium, Firefox and WebKit, screenshots, and Caddy's rules |

The built app is 426 kB, 136 kB compressed.

What U2 decided beyond its criteria:

- **ESLint 10, TypeScript 5.9.** The newest TypeScript is 7, which the type generator and typescript-eslint don't support yet. `eslint-plugin-jsx-a11y` declares ESLint 9 as its newest; its rules were tried on 10 and work, so `package.json` overrides that limit instead of using a version without support.
- **No Radix overlays.** Dialogs, menus and selects of shadcn/ui can add `<style>` elements at runtime (scroll locking), which the CSP blocks. The components so far are plain elements; U3 needs a dialog and should start from the native `<dialog>`.
- **`/api/v1` answers are not compressed.** They can hold the CSRF token next to text others wrote.
- **The event stream starts with a comment line.** Firefox and WebKit fire `open` only when something arrives, which was the 15-second ping.

Left open on purpose, for later phases:

- The look is neutral. A visual design comes before U3 and replaces `frontend/src/styles/tokens.css`. (It did.)
- A refetch that follows an event counts as activity in the session, so a tab left open on Status stays logged in while tasks keep changing, up to `SESSION_MAX_DAYS`. (Not since U3: such a request says `X-Background-Refresh`.)
- Playwright's WebKit is close to Safari but not the same program. Safari itself was not tested.

## U3 record

At the end of U3, 2026-12-23. The design is in [design/u3/](design/u3/DESIGN.md).

| Suite | Result |
|---|---|
| Backend without a database | 814 passed |
| Backend with Postgres 16 | 324 passed, 1 skipped (POSIX only; it runs in CI) |
| Frontend unit tests (`npm test`) | 334 passed |
| Browser tests on the real stack (`npm run e2e`) | 44 passed: login to logout, and an application from draft to files, in Chromium, Firefox and WebKit; 29 screens and states in both themes at 390 and 1360 px; a resume upload; and Caddy's rules |

axe finds no serious or critical problem on any screen. The built app is 511 kB, 161 kB compressed, plus two fonts of 47 kB and 132 kB.

Where the app departs from the design, and why:

- **"Missing" skills are called "Not in the posting".** The API's `missing_skills` are skills of yours that the posting doesn't name, not skills you lack.
- **"Worth a second look" lists sections, not fields.** The parser says how sure it is of its contact, skills, projects and education, with warnings.
- **The resume tab says that your skills were put in another order,** because they are.
- **The theme and, on a phone, the logout stay.** The design doesn't show them.
- **On a phone the link to the job posting is on the Match tab.** The letter's design has none, and you may want to read the posting before you decide.
- **More buttons on Profile:** adding a degree, a project or a skill, and discarding changes.

What U3 decided beyond its criteria:

- **A mark needs certainty.** A flag is an exact string of the text. A claim belongs to a paragraph; its sentence is highlighted only if exactly one fits, and nothing otherwise.
- **Unsaved text is kept outside React,** per application and for the profile. It survives live updates, a lost connection and a session that ends, and a logout forgets it.
- **Lists don't move under the pointer.** If a live update would reorder one that is in use, it offers to show the change instead.
- **An edit is always sent without an acknowledgement first.** Only flags that you were shown and kept are acknowledged.
- **The upload uses `XMLHttpRequest`,** because `fetch` can't say how much was sent. It follows the same CSRF and session rules.

Left open on purpose, for later phases:

- Name, email, phone and links can't be edited on Profile. The design has no fields for them, and Streamlit's review step does. (Done in U4.)
- `PUT /v1/profile` has no version check. The page notices a profile that changed elsewhere when it reads it again, on returning to the tab, but two saves in the same moment are last-write-wins. (Done in U4.)
- Playwright's WebKit downloads nothing from an address with a self-signed certificate, so there the test reads the file's address instead of clicking it.
- U5 asks for a browser test from upload to files. Both halves exist, but as two tests.

## U4 record

At the end of U4, 2026-12-24. The design is in [design/u4/](design/u4/DESIGN.md), and where everything of Streamlit went is in [STREAMLIT_PARITY.md](STREAMLIT_PARITY.md).

| Suite | Result |
|---|---|
| Backend without a database | 836 passed |
| Backend with Postgres 16 | 358 passed, 1 skipped (POSIX only; it runs in CI) |
| Frontend unit tests (`npm test`) | 524 passed |
| Browser tests on the real stack (`npm run e2e`) | 72 passed: the way through the app and six pieces of work (draft to files, decline, apply to follow-up, memories in the agent's next run, a job of your own, How you compare) in Chromium, Firefox and WebKit; 51 screens and states in both themes at 390 and 1360 px, each walked through with the Tab key; the three cases of lost data; a resume upload; and Caddy's rules |

axe finds no serious or critical problem on any screen. The built app is 549 kB, 173 kB compressed, plus the two fonts.

**Data safety,** which came first:

- **The app's user is one row,** marked `is_owner`, behind `backend/database/owner.py`. The email is a label on it. An existing database adopts the row of the current profile's email or, if there is none, the row with the most history; no other row is changed ([CONFIGURATION.md](../CONFIGURATION.md#the-apps-user)).
- **Going on with unsaved text merges it field by field** with the version saved elsewhere. Where both changed a field, both texts are shown and you choose.
- **A save of the profile says which version it is for** (`ETag`, `If-Match`, 412). The check and the write are one step inside the API process. The Streamlit demo and the command line write the same file without it.

Where the app departs from the design, and why:

- **The merge screen has no design.** It uses the parts of U3's.
- **The question before a job board reading says that drafts follow only if drafting on a schedule is switched on.** `AGENT_ENABLED` is off by default.
- **One more line in the sum of a run,** for jobs that already had an application. Without it the numbers don't add up.
- **Kept from the Status page or added for parity:** the ranking job, how many applications there are, the version, "Keep a note" as a kind of memory, and links from a job to the tracker.
- **In What it learned, the counts of a learned memory are a button** that opens the decisions behind it.
- **How you compare shows the server's words** for titles and findings. The design's are friendlier, but they are not what the check says.
- **How you compare has no button that adds a missing skill to your profile.** The profile says what is true, and one click there would be too easy.

What U4 decided beyond its criteria:

- **`followed_up` needs an application you sent.** For another job it is a 409. Logged before the reminder is due, it cancels the reminder.
- **A company counts under both of its names,** the one on the jobs page and the job board's. A memory about "DoorDash" had no effect, because the agent knows it as "doordashusa".
- **A resume in which nothing was found is refused.** A scan used to replace the profile with an empty one.
- **A process that starts locks no table of a current database.** The migration used `ALTER TABLE ... IF NOT EXISTS`, which locks the table with nothing to add, too, and the health checks start a process every 30 seconds. A CI run ended in the deadlock; v2.0.0 has it as well.
- **The Streamlit app is the demo and nothing else.** It has no login, so it can't decide about applications any more. Without a database it shows the same as before, element by element.

Left open on purpose, for later phases:

- The five things of Streamlit that were [not built](STREAMLIT_PARITY.md#not-built).
- The demo's Tracker still tries a database on `localhost:5432` with the default password when none is configured. It always did, and the demo was to stay as it is.
- Any change of the profile, the email too, outdates the ranking. The scores belong to the whole profile.
- The browser tests start no real job board reading with a worker, because it would call the job boards. The button is tested without one, and the reading itself by the backend's tests.
- U5 still asks for one browser test from upload to files.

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
