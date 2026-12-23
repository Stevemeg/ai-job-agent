"""
health.py -- liveness and readiness (Phase 8).

GET /healthz is liveness: the API process answers (no database call).

GET /readyz is readiness of the always-on agent, 200 or 503 with every
check's detail:
  database   configured and reachable (a 3 s probe); without it nothing
             else is checked
  worker     a worker heartbeat within READY_HEARTBEAT_MAX_AGE_S (120 s)
  scheduler  a scheduler that holds the leader lock, seen within the same
             window (a standby scheduler is alive but not enough)
  queue      lag = age of the oldest task that is due (queued, run_after
             passed) <= READY_MAX_QUEUE_LAG_S (900 s); with the queued,
             running and deferred (due later) counts
  llm_budget detail only (never fails readiness): the daily token budget,
             today's usage, and tasks waiting for tomorrow's budget

    python -m backend.ops.health worker|scheduler|ready

exits 0 when this container's worker / scheduler beat within the window
(or, for "ready", when /readyz would be 200), else 1: the compose
healthchecks.
"""
from __future__ import annotations

import os
import socket
import sys

from sqlalchemy import text

DEFAULT_HEARTBEAT_MAX_AGE_S = 120.0
DEFAULT_MAX_QUEUE_LAG_S = 900.0


def _float_env(name: str, default: float) -> float:
    raw = (os.environ.get(name) or "").strip()
    try:
        return float(raw) if raw else default
    except ValueError:
        raise ValueError(f"{name} must be a number; got {raw!r}") from None


def heartbeat_max_age_s() -> float:
    return _float_env("READY_HEARTBEAT_MAX_AGE_S", DEFAULT_HEARTBEAT_MAX_AGE_S)


def max_queue_lag_s() -> float:
    return _float_env("READY_MAX_QUEUE_LAG_S", DEFAULT_MAX_QUEUE_LAG_S)


def liveness() -> dict:
    from ..version import FORMULA_VERSION, __version__
    return {"status": "ok", "version": __version__, "formula_version": FORMULA_VERSION}


def _database() -> dict:
    from ..database.corpus import db_configured, probe_database
    if not db_configured():
        return {"ok": False, "error": "no database configured (DATABASE_URL or DB_HOST)"}
    exc = probe_database()
    if exc is not None:
        return {"ok": False, "error": f"unreachable ({exc.__class__.__name__})"}
    return {"ok": True}


def _workers(max_age: float) -> dict:
    from .heartbeat import recent
    rows = recent("worker", max_age)
    return {"ok": bool(rows), "alive": len(rows),
            "newest_age_s": round(float(rows[0]["age_s"]), 1) if rows else None,
            "max_age_s": max_age}


def _scheduler(max_age: float) -> dict:
    from .heartbeat import recent
    rows = recent("scheduler", max_age)
    leader = next((r for r in rows if r["is_leader"]), None)
    return {"ok": leader is not None, "alive": len(rows),
            "leader": leader["process_id"] if leader else None,
            "age_s": round(float(leader["age_s"]), 1) if leader else None,
            "max_age_s": max_age,
            "next_scan_at": (leader["info"] or {}).get("next_scan_at") if leader else None}


QUEUE_SQL = """
    SELECT
      COUNT(*) FILTER (WHERE status = 'queued' AND run_after <= now()) AS due,
      COUNT(*) FILTER (WHERE status = 'queued' AND run_after > now()) AS deferred,
      COUNT(*) FILTER (WHERE status = 'running') AS running,
      COALESCE(EXTRACT(EPOCH FROM now() - MIN(run_after)
               FILTER (WHERE status = 'queued' AND run_after <= now())), 0) AS lag_s
    FROM tasks
"""


def queue_state() -> dict:
    from ..database.db import get_engine, init_db
    init_db()
    with get_engine().connect() as conn:
        row = conn.execute(text(QUEUE_SQL)).mappings().one()
    return {"due": int(row["due"]), "deferred": int(row["deferred"]),
            "running": int(row["running"]), "lag_s": round(float(row["lag_s"]), 1)}


def _queue(max_lag: float) -> dict:
    state = queue_state()
    return {"ok": state["lag_s"] <= max_lag, **state, "max_lag_s": max_lag}


def _budget() -> dict:
    try:
        from ..llm import usage
        return {"ok": True, **usage.budget_status()}
    except Exception as exc:                                # noqa: BLE001
        return {"ok": True, "error": f"{exc.__class__.__name__}: {exc}"}


def components() -> dict:
    """The checks that read the database: worker, scheduler, queue and
    llm_budget. One that fails reports its error; the others still run."""
    checks: dict = {}
    for name, check in (("worker", lambda: _workers(heartbeat_max_age_s())),
                        ("scheduler", lambda: _scheduler(heartbeat_max_age_s())),
                        ("queue", lambda: _queue(max_queue_lag_s())),
                        ("llm_budget", _budget)):
        try:
            checks[name] = check()
        except Exception as exc:                            # noqa: BLE001
            checks[name] = {"ok": False, "error": f"{exc.__class__.__name__}: {exc}"}
    return checks


def readiness() -> tuple[bool, dict]:
    """(ready, report): see the module docstring."""
    checks: dict = {"database": _database()}
    if checks["database"]["ok"]:
        checks.update(components())
    ready = all(c.get("ok") for c in checks.values()) and len(checks) > 1
    return ready, {"ready": ready, "checks": checks}


def local_alive(kind: str) -> bool:
    """A heartbeat of `kind` from this host (this container) within the
    readiness window."""
    from .heartbeat import recent
    return bool(recent(kind, heartbeat_max_age_s(), host=socket.gethostname()))


def main(argv: list[str] | None = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    what = argv[0] if argv else "ready"
    try:
        if what in ("worker", "scheduler"):
            ok = local_alive(what)
            print(f"{what}: {'alive' if ok else 'no recent heartbeat from this host'}")
        elif what == "ready":
            ok, report = readiness()
            print(report)
        else:
            print("usage: python -m backend.ops.health worker|scheduler|ready",
                  file=sys.stderr)
            return 2
    except Exception as exc:                                # noqa: BLE001
        print(f"{what}: check failed ({exc.__class__.__name__}: {exc})", file=sys.stderr)
        return 1
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
