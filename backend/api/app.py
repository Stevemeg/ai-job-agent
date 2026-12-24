"""
FastAPI application factory.

Run from project root:
    uvicorn backend.api.app:app --reload
Interactive docs at http://localhost:8000/docs (auto-generated).

Auth: every operation except GET /healthz and POST /v1/auth/login needs a
login session or "Authorization: Bearer <API_TOKEN>" (backend/api/auth.py),
on localhost too. The API refuses to listen beyond localhost when neither a
password nor a token is configured (backend/api/bind.py): `python -m
backend.api --host 0.0.0.0` exits 2, and `uvicorn ... --host 0.0.0.0` fails
at startup.

Versioning: everything under /v1 from day one. Score-formula changes bump
`formula_version` here so clients can detect scoring regime changes -- the
events table snapshots scores for the same reason.
"""
from __future__ import annotations

import asyncio
import os
import sys
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import PlainTextResponse

from ..version import __version__, FORMULA_VERSION
from . import openapi, problems
from .auth import check_settings, require_auth
from .changes import close_streams_on_signals, feed
from .limits import BodyLimitMiddleware
from .problems import ProblemError
from .routers import (agent, analysis, auth, events, jobs, ltr, memories, overview, profile,
                      rankings, scans, tracker)
from .schemas import Liveness, Readiness


@asynccontextmanager
async def _lifespan(_app):
    """Refuse bad settings, and a non-localhost --host without credentials
    (a direct `uvicorn backend.api.app:app --host ...` run; `python -m
    backend.api` checks both before it starts uvicorn). And end the event
    streams when the process is told to stop (changes.py)."""
    from .bind import host_from_argv, refusal
    problem = check_settings() or refusal(host_from_argv(sys.argv, os.environ))
    if problem:
        raise RuntimeError(problem)
    feed.open()
    restore = close_streams_on_signals(asyncio.get_running_loop())
    try:
        yield
    finally:
        restore()
        await run_in_threadpool(feed.stop)


app = FastAPI(
    lifespan=_lifespan,
    title="Universal AI Job Agent API",
    version=__version__,
    description=(
        "Public HTTP interface over the job agent's engines. Routers hold no "
        "business logic -- every endpoint maps 1:1 to a tested function in "
        "backend.analysis / matching_engine / database."),
    # Every operation, unless auth.PUBLIC names it.
    dependencies=[Depends(require_auth)],
    # operationId = the endpoint function's name (a duplicate fails the build).
    generate_unique_id_function=lambda route: route.name,
)
problems.install(app)
app.add_middleware(BodyLimitMiddleware)
app.openapi = lambda: openapi.build(app)

app.include_router(auth.router, prefix="/v1")
app.include_router(overview.router, prefix="/v1")
app.include_router(profile.router, prefix="/v1")
app.include_router(analysis.router, prefix="/v1")
app.include_router(rankings.router, prefix="/v1")
app.include_router(jobs.router, prefix="/v1")
app.include_router(scans.router, prefix="/v1")
app.include_router(tracker.router, prefix="/v1")
app.include_router(agent.router, prefix="/v1")
app.include_router(memories.router, prefix="/v1")
app.include_router(events.router, prefix="/v1")
app.include_router(ltr.router, prefix="/v1")


@app.get("/healthz", tags=["meta"], response_model=Liveness)
def healthz():
    """Liveness probe + version info for clients (no database call)."""
    return {"status": "ok", "version": __version__,
            "formula_version": FORMULA_VERSION}


@app.get("/readyz", tags=["meta"], response_model=Readiness,
         responses=problems.problems(503))
def readyz():
    """Readiness of the always-on agent (Phase 8, backend/ops/health.py):
    the database answers, a worker beat within 2 minutes, a scheduler holds
    the leader lock, and the queue's lag is under READY_MAX_QUEUE_LAG_S;
    plus the daily token budget as detail. 200 when ready; else a 503
    problem that carries the same `ready` and `checks`."""
    from ..ops.health import readiness
    ready, report = readiness()
    if not ready:
        failing = [name for name, check in report["checks"].items() if not check.get("ok")]
        raise ProblemError(503, f"Not ready: {', '.join(failing)}.", **report)
    return report


@app.get("/metrics", tags=["meta"], response_class=PlainTextResponse)
def get_metrics():
    """Prometheus text format (Phase 8, backend/ops/metrics.py): queue
    depth, task durations, LLM tokens by step and provider, rate-limit and
    budget deferrals, the needs_review rate, process heartbeats."""
    from ..ops.metrics import CONTENT_TYPE, render
    return PlainTextResponse(render(), media_type=CONTENT_TYPE)
