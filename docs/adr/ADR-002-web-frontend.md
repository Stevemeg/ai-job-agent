# ADR-002: v2.1 web frontend

- **Status:** Accepted
- **Date:** 2026-12-22
- **Scope:** v2.1 (branch `v2.1-web`), phases U0–U6 in [V2_1_PLAN.md](../V2_1_PLAN.md)
- **Release:** v3.0.0. Authenticated reads and the new error format break the API, and the changelog follows SemVer. "v2.1" remains the name of the branch and the plan.
- **Builds on:** [ADR-001](ADR-001-v2-always-on-architecture.md). Its guardrails still apply: the web app can approve, edit and decline, and nothing in it can send an email or submit an application.

## Context

v2.0 made the agent durable, but the only screen for it is still the v1
Streamlit app. That app is a Python process with direct access to the
backend, not a client of the API.

| Concern | How v2.0 does it | Where | Limitation |
|---|---|---|---|
| UI to backend | Streamlit imports the backend and calls it directly | `ui/views/*.py` | The API is not what the UI uses, so gaps in it go unnoticed (see the next table) |
| Login | None | `ui/app.py` | Anyone who can open port 8501 can approve decisions (release audit **H2**). Compose hides it behind `127.0.0.1`, so the app can't be used from another device |
| API auth | One static bearer token, `API_TOKEN`, on the 13 mutating operations | `api/auth.py` | Fine for scripts. A browser would have to store it where any script on the page can read it, and it can only be revoked by changing it everywhere |
| API reads | All 18 `GET` operations are open | `api/auth.py` | They include the profile, the tailored resumes and the letters |
| Live updates | The Streamlit ranking panel polls on a timer | `ui/views/jobs.py` | The Inbox doesn't update until something reruns the page |
| Errors | FastAPI's `{"detail": ...}`, where `detail` is a string, an object (`{message, flags}`) or a list of validation errors | `api/routers/` | A client has to guess which of three shapes it got |

What Streamlit does today that no API endpoint offers:

| Function | Called by the UI |
|---|---|
| Decisions whose task died, listed for a retry | `decisions.failed_decisions()` |
| Follow-ups that are due, as one list | `followups.list_follow_ups_due()` (the API only flags each application) |
| A tailored resume or a letter for any ranked job, on demand | `tailor_to_job()`, `generate_for_job()`, run inside the page |
| One ranked job with its description | `RankedJob` has neither an id nor a description, so a page can't link to a job |

## Decision

v2.1 adds a single-page web app that uses only the HTTP API. The API gains what
a browser needs: a login, sessions, live updates and one error format.

```mermaid
flowchart LR
    B[Browser] -->|one origin, HTTPS| C[Caddy]
    C -->|"/"| SPA[SPA static files]
    C -->|"/api, prefix stripped"| API[FastAPI]
    CLI[Scripts / CLI] -->|bearer token| API
    API <--> PG[(Postgres<br/>domain tables, sessions)]
    W[Worker] -->|writes + NOTIFY| PG
    PG -->|LISTEN| API
    API -->|SSE| B
    ST[Streamlit<br/>DB-less demo only]
```

### 1. A React SPA

- React 19, TypeScript in `strict` mode, built by Vite into static files.
- React Router for routes, TanStack Query for everything that comes from the
  server (caching, refetching, optimistic state). No separate global store.
- Tailwind CSS with shadcn/ui: accessible Radix-based components copied into
  the repository, so they are ours to change.
- It lives in `frontend/`, next to `backend/`.

### 2. A client generated from a committed OpenAPI spec

- The API's OpenAPI document is committed. `openapi-typescript` generates the
  types from it and `openapi-fetch` is the client, so a renamed field is a
  compile error in the SPA rather than a bug at run time.
- CI regenerates both and fails if they differ from what is committed. An API
  change therefore shows up in review as a spec diff.
- Before that is useful the spec has to be complete: today it declares no
  security scheme, and a few JSON responses have no schema (for example
  `POST /v1/tracker/events` and `/readyz`).

### 3. One origin, behind Caddy

- Caddy serves the SPA at `/` and proxies `/api` to FastAPI, stripping the
  prefix. API paths don't change: `/api/v1/profile` reaches `/v1/profile`.
- One origin means **no CORS in production**, and none is configured. In
  development the Vite dev server proxies `/api` the same way.
- Caddy also terminates TLS and sets the security headers.
- `/metrics`, `/readyz`, `/docs` and `/openapi.json` are not proxied. They stay
  on the API's own loopback port.

### 4. Single-user login with server-side sessions

- **Sessions live in Postgres.** The cookie carries a random 256-bit id and the
  table stores only its hash, so a leaked backup holds no usable session.
  Sessions expire when idle and after a fixed maximum age; logging out deletes
  the row. The daily `maintenance` task prunes expired ones.
- **Cookie:** `HttpOnly`, `Secure`, `SameSite=Lax`, no `Domain`. Logging in
  always issues a new id.
- **CSRF:** a double-submit token. The server gives the page a token bound to
  the session, and every mutating request must return it in a header. Binding
  it matters: a plain double-submit can be defeated by anyone able to set a
  cookie for the domain.
- **Reads need a login too.** Every operation except `/healthz` takes a session
  or the bearer token. This closes the open reads in the table above.
- **Auth fails closed.** In v2.0 an unset `API_TOKEN` means the API is open.
  That ends: with neither a password nor a token configured, every protected
  route returns 401, on localhost too. Only `DEMO_MODE` may serve reads without
  a login.
- **Login attempts are rate limited**, with the counters in Postgres so they
  survive a restart. The limit slows attempts down rather than locking the
  account, because a lockout would let a stranger lock out the only user.
- **The password** is set with a command on the host and stored as a salted,
  memory-hard hash. There is no sign-up page: on a fresh install, one could be
  claimed by whoever finds it first.
- **The account is not the profile.** The agent's user row is looked up by the
  email in the profile (`store.user_for_profile`), and a new resume can change
  that. Login credentials must not depend on it.

### 5. The bearer token stays, for scripts

`API_TOKEN` keeps working for the CLI and scripts. A request with an
`Authorization` header is judged by that header alone: it needs no CSRF token,
since browsers never attach the header by themselves, and a wrong token is a
401 even if a valid cookie came with it. With `API_TOKEN` unset, no bearer token
is valid.

### 6. Live updates over SSE, from `LISTEN`/`NOTIFY`

- A change to a task or an application sends a `NOTIFY` in the same transaction
  as the write. Postgres delivers it only on commit, so the browser never hears
  about work that was rolled back.
- The API holds **one** listening connection per process and fans out to its
  open SSE streams.
- An event says only what changed (`{"type": "application", "id": 12}`). The SPA
  then refetches it through the normal endpoint. That keeps one code path for
  data, keeps personal text out of the channel, and stays far below `NOTIFY`'s
  8,000-byte limit.
- `NOTIFY` is not a log: what was sent while a client was disconnected is gone.
  On every (re)connect the SPA refetches what it is showing.
- The task queue itself still polls (ADR-001). This is for the browser only.

### 7. Errors are `application/problem+json`

Every error uses the RFC 7807 shape (`type`, `title`, `status`, `detail`), which
[RFC 9457](https://www.rfc-editor.org/rfc/rfc9457) has since replaced without
changing the media type.

- `detail` is always a string.
- Structured data moves to top-level members: `flags` on the 422 for an edit the
  truthfulness validator refused, and `errors` on the 422 for a request that
  fails validation.

### 8. Two demos, each with one job

- **Streamlit stays only as the database-less demo**, where a visitor can upload
  a resume without any setup. Its Inbox needs a database, so it goes. The `ui`
  service leaves Compose once the SPA covers everything it does (phase U4).
- **`DEMO_MODE`** runs the real stack as a public, read-only demo: a synthetic
  profile, the fake LLM, and every mutation refused by the server.

`DEMO_MODE` removes the login from reads, so turning it on over real data would
publish the owner's resume. It therefore starts only if **both** hold:

1. the database carries a marker row written by the demo seed command, and
2. none of `GROQ_API_KEY`, `GMAIL_*` and `API_TOKEN` is set (an empty value, as
   Compose passes for a missing one, counts as not set).

The marker vouches for the database only. The profile, the ranked jobs and the
generated documents are files under `data/`, so a seeded database next to a real
`data/` directory would pass both checks and still serve the real resume. U6 has
to close that, for example by having the seed command write those files too and
the start-up check compare them with the marker.

## Alternatives considered

| Alternative | Why it was rejected |
|---|---|
| Next.js | Its main strengths, server rendering and SEO, don't help an app behind a login. It would add a Node server to run in production and a second place for backend logic. A static export avoids the server, but what remains is a router and a build tool, which Vite and React Router already provide |
| MUI | Complete and well tested, but it brings its own design language, which is work to override, and it generates styles at run time. Under a strict CSP those need a nonce per response, which static files can't have. shadcn/ui gives us plain source to edit; the cost is that we maintain it |
| JWT in `localStorage` | Any script injected into the page could read the token and use it elsewhere until it expires. Revoking one needs server-side state, which removes the reason to use a JWT. `EventSource` can't send an `Authorization` header either, so SSE would need the token in the URL. For one user, a session lookup per request costs nothing noticeable |
| Streamlit behind an auth proxy | The smallest change, and it does close H2. It leaves the UI outside the API, with page-wide reruns, little control over layout on a phone, and no way to test it end to end like a normal web app |
| SPA and API on separate origins | Needs CORS with credentials and cross-site cookies: more to get wrong, and nothing gained on one host |
| WebSockets | Updates only flow one way. SSE is plain HTTP, reconnects by itself and uses the same cookie |
| Polling only | Simple, and it stays as the fallback. As the main mechanism it is either slow or wasteful while a draft takes a minute or more |

## Security notes

What each measure is for, and what it doesn't cover:

| Threat | Measure | What remains |
|---|---|---|
| Someone opens the app | Login on every read and write | A weak password. The command enforces a minimum length |
| Password guessing | Rate limit per client and overall | The client's address is known only through Caddy, so the API must trust forwarded headers from Caddy and nobody else |
| Another site submits a form (CSRF) | `SameSite=Lax`, the session-bound token, and an `Origin` check on login | None known |
| Injected script (XSS) | React escapes by default, a strict `Content-Security-Policy`, no `dangerouslySetInnerHTML` | `HttpOnly` stops the session from being stolen, but a script on the page can still act as the user while it is open |
| Hostile job postings | Descriptions come from third parties and are rendered as text. An apply link is only a link if it is `http(s)` | A posting can still link to a bad site |
| Stolen session | Idle and absolute expiry, logout | Until then it can read the documents, decide, and make the agent write a Gmail **draft**. It can't send or submit: no such code exists (ADR-001) |
| No credentials configured | Auth fails closed: protected routes return 401 | None known |
| Misconfigured demo | The `DEMO_MODE` start-up checks above, and refusal in the server rather than hidden buttons | Real files under `data/`, until U6 checks them too |

Three rules carry over from v2.0: the API still refuses to listen beyond
localhost without credentials (`api/bind.py`; a demo that passed its start-up
checks is the one exception, since it must run without them), secrets stay
masked in logs (the session id and the CSRF token join that list), and Compose
still publishes on `127.0.0.1`. Making the app reachable from other devices is a deliberate step
that needs a real hostname and certificate.

## Consequences

### Positive

- The UI has a login, which closes audit finding H2, and personal documents are
  no longer readable without one.
- The API becomes complete, because the only full UI depends on it.
- Backend and frontend can't drift apart unnoticed: CI compares them.
- The app can be used from a phone and tested in a real browser.

### Negative / trade-offs

- **A second toolchain.** Node, npm packages and their updates, for a project
  that so far used Node only to write `.docx` files. The SPA gets its own build
  stage instead of the runtime image's Debian Node.
- **Breaking changes for scripts.** Reads need the bearer token, and an error's
  `detail` is no longer an object or a list. That makes the release v3.0.0. The
  path prefix stays `/v1`.
- **No more running without credentials.** Failing closed means that local
  development and the existing API tests, which rely on an open API, need a
  password or a token too.
- **`Secure` cookies on plain `http://localhost`.** Chrome and Firefox accept
  them there; Safari has not. Caddy can serve HTTPS locally with its own
  certificate authority, which the browser must be told to trust. U2 tests this.
- **SSE connection limits.** Over HTTP/1.1 a browser opens about six connections
  per host, and every tab's stream holds one. HTTP/2, which needs HTTPS,
  removes the limit.
- **`LISTEN` needs a direct connection.** It doesn't work through a
  transaction-pooling proxy such as PgBouncer. Also, psycopg's async mode doesn't
  run on Windows' default event loop, and development happens on Windows, so the
  listener should be a thread with an ordinary connection.
- **The spec depends on library versions.** FastAPI is pinned, but Pydantic,
  which writes the schemas, is not. U1 pins `pydantic` and `pydantic-core`
  exactly, in both requirements files and in CI, so that the committed spec
  can't change by itself.
- **The fake LLM makes a dull demo.** It repeats the original bullets and its
  claim verifier reports nothing, so no flag would ever appear. The demo data
  needs hand-written documents that show the validators working.
- **Two UIs until U4.** Streamlit and the SPA run side by side, and new features
  go only to the SPA. (Over since U4: Compose has no Streamlit, and what is left
  of it is the demo without a database.)
