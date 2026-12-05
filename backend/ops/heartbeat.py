"""
heartbeat.py -- liveness rows for the worker and scheduler processes
(Phase 8).

Each process upserts its row in process_heartbeats (process_id = its
worker_id / scheduler id, host:pid:uuid) every HEARTBEAT_INTERVAL_S
(default 15 s) from a daemon thread, with its state (worker: idle /
running; scheduler: standby / leader) and whether it holds the scheduler's
leader lock. A beat that fails is logged and retried next interval; it
never stops the process. On a clean stop the row says "stopped".

Readers: health.readiness() (GET /readyz) wants a worker seen within
READY_HEARTBEAT_MAX_AGE_S and a scheduler leader; `python -m
backend.ops.health worker|scheduler` (the compose healthchecks) wants this
container's own process.
"""
from __future__ import annotations

import contextvars
import logging
import os
import socket
import threading
from typing import Callable

from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import JSONB

log = logging.getLogger(__name__)

DEFAULT_INTERVAL_S = 15.0

_UPSERT = text("""
    INSERT INTO process_heartbeats (process_id, kind, host, pid, state, is_leader, info)
    VALUES (:process_id, :kind, :host, :pid, :state, :is_leader, :info)
    ON CONFLICT (process_id) DO UPDATE SET
        state = EXCLUDED.state, is_leader = EXCLUDED.is_leader, info = EXCLUDED.info,
        last_seen_at = now()
""").bindparams(bindparam("info", type_=JSONB))


def interval_s() -> float:
    raw = (os.environ.get("HEARTBEAT_INTERVAL_S") or "").strip()
    try:
        value = float(raw) if raw else DEFAULT_INTERVAL_S
    except ValueError:
        raise ValueError(f"HEARTBEAT_INTERVAL_S must be a number; got {raw!r}") from None
    if value <= 0:
        raise ValueError("HEARTBEAT_INTERVAL_S must be > 0")
    return value


def beat(process_id: str, kind: str, *, state: str | None = None,
         is_leader: bool = False, info: dict | None = None) -> bool:
    """Upsert this process's row (last_seen_at = now()). False, logged, if
    the database can't be written."""
    try:
        from ..database.db import get_engine, init_db
        init_db()
        with get_engine().begin() as conn:
            conn.execute(_UPSERT, {"process_id": process_id, "kind": kind,
                                   "host": socket.gethostname(), "pid": os.getpid(),
                                   "state": state, "is_leader": bool(is_leader),
                                   "info": info or {}})
        return True
    except Exception as exc:                                # noqa: BLE001
        log.warning("heartbeat for %s %s failed (%s: %s)", kind, process_id,
                    exc.__class__.__name__, exc)
        return False


Status = Callable[[], tuple]        # -> (state, is_leader, info)


class Heartbeat(threading.Thread):
    """Beats every `interval` seconds until stop(); `status()` gives the
    (state, is_leader, info) to record. Runs in the context it was created
    in, so its log lines carry the same fields."""

    def __init__(self, process_id: str, kind: str, status: Status,
                 interval: float | None = None):
        super().__init__(name=f"heartbeat-{kind}", daemon=True)
        self.process_id, self.kind, self.status = process_id, kind, status
        self.interval = float(interval if interval is not None else interval_s())
        self._halt = threading.Event()
        self._ctx = contextvars.copy_context()

    def _beat(self, state_override: str | None = None) -> bool:
        try:
            state, is_leader, info = self.status()
        except Exception:                                   # noqa: BLE001
            state, is_leader, info = "unknown", False, {}
        return beat(self.process_id, self.kind, state=state_override or state,
                    is_leader=bool(is_leader) and state_override is None, info=info)

    def run(self) -> None:
        self._ctx.run(self._loop)

    def _loop(self) -> None:
        self._beat()
        while not self._halt.wait(self.interval):
            self._beat()

    def stop(self, final_state: str = "stopped") -> None:
        """Stop beating and record `final_state` (not leader any more)."""
        self._halt.set()
        if self.is_alive() and threading.current_thread() is not self:
            self.join(timeout=10)
        self._beat(final_state)


def recent(kind: str | None = None, max_age_s: float = 120.0, *,
           host: str | None = None) -> list[dict]:
    """Rows seen within max_age_s (newest first), with age_s."""
    from ..database.db import get_engine, init_db
    init_db()
    where = ["last_seen_at > now() - make_interval(secs => CAST(:age AS double precision))",
             "COALESCE(state, '') <> 'stopped'"]
    params: dict = {"age": float(max_age_s)}
    if kind:
        where.append("kind = :kind")
        params["kind"] = kind
    if host:
        where.append("host = :host")
        params["host"] = host
    with get_engine().connect() as conn:
        rows = conn.execute(text(
            "SELECT *, EXTRACT(EPOCH FROM now() - last_seen_at) AS age_s "
            "FROM process_heartbeats WHERE " + " AND ".join(where)
            + " ORDER BY last_seen_at DESC"), params).mappings().all()
    return [dict(r) for r in rows]
