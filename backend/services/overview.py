"""
overview.py -- the start page's numbers in one read: applications by
status, the state of the ranking, the latest scan and agent run, the queue,
the worker and scheduler heartbeats, and the daily token budget. /readyz has the health part too,
but it isn't proxied to the browser (ADR-002 section 3).
"""
from __future__ import annotations


def overview(profile: dict | None) -> dict:
    from sqlalchemy import text
    from ..agent import run_graph, store
    from ..database.db import APPLICATION_STATUSES, get_engine, init_db
    from ..ops import health
    from . import scan, scoring
    init_db()
    with get_engine().connect() as conn:
        counts = dict(conn.execute(text(
            "SELECT status, COUNT(*) FROM applications GROUP BY status")).all())
        waiting = store.waiting_for_you(conn)
        ranking, _ = scoring.ranking_for(conn, profile)
    by_status = {status: int(counts.get(status, 0)) for status in APPLICATION_STATUSES}
    checks = health.components()
    return {"applications": by_status,
            "awaiting_approval": by_status["awaiting_approval"], "waiting_for_you": waiting,
            "ranking": ranking,
            "last_scan": scan.scan_status(scan.latest_scan_task()),
            "last_agent_run": run_graph.agent_run_status(run_graph.latest_agent_run_task()),
            "queue": checks["queue"], "worker": checks["worker"],
            "scheduler": checks["scheduler"], "token_budget": checks["llm_budget"]}
