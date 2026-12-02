"""
FastAPI application factory.

Run from project root:
    uvicorn backend.api.app:app --reload
Interactive docs at http://localhost:8000/docs (auto-generated).

Auth: with API_TOKEN set, every mutating endpoint needs "Authorization:
Bearer <API_TOKEN>" (backend/api/auth.py). Without it the API is open, so
never expose it beyond localhost / a private network without API_TOKEN.

Versioning: everything under /v1 from day one. Score-formula changes bump
`formula_version` here so clients can detect scoring regime changes -- the
events table snapshots scores for the same reason.
"""
from __future__ import annotations

from fastapi import FastAPI

from ..version import __version__, FORMULA_VERSION
from .routers import agent, analysis, ltr, memories, profile, rankings, scans, tracker

app = FastAPI(
    title="Universal AI Job Agent API",
    version=__version__,
    description=(
        "Public HTTP interface over the job agent's engines. Routers hold no "
        "business logic -- every endpoint maps 1:1 to a tested function in "
        "backend.analysis / matching_engine / database."),
)

app.include_router(profile.router, prefix="/v1")
app.include_router(analysis.router, prefix="/v1")
app.include_router(rankings.router, prefix="/v1")
app.include_router(scans.router, prefix="/v1")
app.include_router(tracker.router, prefix="/v1")
app.include_router(agent.router, prefix="/v1")
app.include_router(memories.router, prefix="/v1")
app.include_router(ltr.router, prefix="/v1")


@app.get("/healthz", tags=["meta"])
def healthz():
    """Liveness probe + version info for clients (no database call)."""
    return {"status": "ok", "version": __version__,
            "formula_version": FORMULA_VERSION}


@app.get("/readyz", tags=["meta"])
def readyz():
    """Readiness of the always-on agent (Phase 8, backend/ops/health.py):
    the database answers, a worker beat within 2 minutes, a scheduler holds
    the leader lock, and the queue's lag is under READY_MAX_QUEUE_LAG_S;
    plus the daily token budget as detail. 200 when ready, else 503, with
    every check either way."""
    from fastapi.responses import JSONResponse
    from ..ops.health import readiness
    ready, report = readiness()
    return JSONResponse(report, status_code=200 if ready else 503)


@app.get("/metrics", tags=["meta"])
def metrics():
    """Prometheus text format (Phase 8, backend/ops/metrics.py): queue
    depth, task durations, LLM tokens by step and provider, rate-limit and
    budget deferrals, the needs_review rate, process heartbeats."""
    from fastapi.responses import PlainTextResponse
    from ..ops.metrics import CONTENT_TYPE, render
    return PlainTextResponse(render(), media_type=CONTENT_TYPE)
