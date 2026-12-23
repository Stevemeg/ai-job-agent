"""
retention.py -- the daily "maintenance" task: prune what the always-on
agent accumulates (Phase 8).

    python -m backend.ops.retention [--dry-run]

The scheduler enqueues one "maintenance" task a day (MAINTENANCE_CRON,
default 03:30 Asia/Kolkata; MAINTENANCE_DRY_RUN=true makes the scheduled
runs report only), and the worker runs run(). It removes:

  tasks            succeeded and finished more than RETENTION_SUCCEEDED_DAYS
                   (30) ago; dead and finished more than RETENTION_DEAD_DAYS
                   (90) ago. Queued and running tasks are never touched.
                   (An idempotency key older than that is free again: no
                   enqueue path reuses one that old.)
  checkpoints      LangGraph's checkpoints, pending writes and blobs of the
                   threads that are done -- applications that are declined,
                   expired, ready_to_apply, email_drafted or failed, and the
                   agent runs whose task is not queued or running -- keeping
                   each thread's LATEST checkpoint (PostgresSaver.prune,
                   strategy keep_latest: exactly what get_tuple loads, with
                   its pending writes and the blobs it references), so every
                   thread can still be read, audited and resumed (the
                   decision retry path needs that).
  job_scores       rows for a cache key or a profile hash other than the
                   current and the previous one (current: what the code and
                   the profile give now; previous: the most recently scored
                   other one) and the latest completed ranking's, which GET
                   /v1/jobs shows while a new profile isn't ranked yet;
                   except rows an application points at (its "why it matched"
                   and the events' score snapshots read them). The rankings
                   rows of removed scores go with them.
  llm_usage        rows older than RETENTION_LLM_USAGE_DAYS (90).
  heartbeats       processes not seen for RETENTION_HEARTBEAT_DAYS (7).
  auth_sessions    login sessions past their idle or absolute expiry.
  login_throttle   clients whose last login attempt is over a day old.

The report counts the rows freed per table (a dry run: the rows that
would be). Each section runs in its own transaction; a failing section is
reported and the others still run.
"""
from __future__ import annotations

import json
import logging
import os
import sys
from typing import Any

from sqlalchemy import text

log = logging.getLogger(__name__)

MAINTENANCE_KIND = "maintenance"
MAINTENANCE_CONCURRENCY_KEY = "maintenance:default"
TERMINAL_APPLICATION_STATUSES = ("declined", "expired", "ready_to_apply", "email_drafted",
                                 "failed")
DEFAULT_DAYS = {"RETENTION_SUCCEEDED_DAYS": 30, "RETENTION_DEAD_DAYS": 90,
                "RETENTION_LLM_USAGE_DAYS": 90, "RETENTION_HEARTBEAT_DAYS": 7}
CHECKPOINT_TABLES = ("checkpoints", "checkpoint_writes", "checkpoint_blobs")


def settings() -> dict:
    out = {}
    for name, default in DEFAULT_DAYS.items():
        raw = (os.environ.get(name) or "").strip()
        try:
            value = int(raw) if raw else default
        except ValueError:
            raise ValueError(f"{name} must be a whole number of days; got {raw!r}") from None
        if value < 1:
            raise ValueError(f"{name} must be >= 1")
        out[name] = value
    return out


def _count_or_delete(conn, table: str, where: str, params: dict, dry_run: bool) -> int:
    if dry_run:
        return int(conn.execute(text(f"SELECT COUNT(*) FROM {table} WHERE {where}"),
                                params).scalar())
    return int(conn.execute(text(f"DELETE FROM {table} WHERE {where}"), params).rowcount)


# ---- tasks ------------------------------------------------------------------------------
def prune_tasks(dry_run: bool, cfg: dict) -> dict:
    from ..database.db import get_engine
    with get_engine().begin() as conn:
        succeeded = _count_or_delete(
            conn, "tasks", "status = 'succeeded' AND COALESCE(finished_at, updated_at) < "
            "now() - make_interval(days => :d)", {"d": cfg["RETENTION_SUCCEEDED_DAYS"]},
            dry_run)
        dead = _count_or_delete(
            conn, "tasks", "status = 'dead' AND COALESCE(finished_at, updated_at) < "
            "now() - make_interval(days => :d)", {"d": cfg["RETENTION_DEAD_DAYS"]}, dry_run)
    return {"tasks_succeeded": succeeded, "tasks_dead": dead}


# ---- checkpoints ----------------------------------------------------------------------
def _checkpoints_exist(conn) -> bool:
    return conn.execute(text("SELECT to_regclass('checkpoints') IS NOT NULL")).scalar()


def done_threads(conn) -> list[str]:
    """The LangGraph threads that are done: terminal applications' and
    agent runs whose task is neither queued nor running."""
    apps = conn.execute(text(
        "SELECT thread_id FROM applications WHERE status = ANY(:s) ORDER BY id"),
        {"s": list(TERMINAL_APPLICATION_STATUSES)}).scalars().all()
    runs = conn.execute(text("""
        SELECT DISTINCT c.thread_id FROM checkpoints c
        WHERE c.thread_id ~ '^agent_run:[0-9]+$'
          AND NOT EXISTS (SELECT 1 FROM tasks t
                          WHERE t.id = CAST(substring(c.thread_id FROM 11) AS BIGINT)
                            AND t.status IN ('queued', 'running'))
        ORDER BY c.thread_id""")).scalars().all()
    return list(apps) + list(runs)


_CHECKPOINT_COUNTS = {
    "checkpoints": "SELECT COUNT(*) FROM checkpoints WHERE thread_id = ANY(:t)",
    "checkpoint_writes": "SELECT COUNT(*) FROM checkpoint_writes WHERE thread_id = ANY(:t)",
    "checkpoint_blobs": "SELECT COUNT(*) FROM checkpoint_blobs WHERE thread_id = ANY(:t)",
}
# What keep_latest keeps: each (thread, namespace)'s newest checkpoint, its
# pending writes, and the blobs its channel_versions reference.
_KEPT_COUNTS = """
    WITH heads AS (
        SELECT DISTINCT ON (thread_id, checkpoint_ns) thread_id, checkpoint_ns,
               checkpoint_id, checkpoint
        FROM checkpoints WHERE thread_id = ANY(:t)
        ORDER BY thread_id, checkpoint_ns, checkpoint_id DESC)
    SELECT
      (SELECT COUNT(*) FROM heads) AS checkpoints,
      (SELECT COUNT(*) FROM checkpoint_writes w JOIN heads h
         ON w.thread_id = h.thread_id AND w.checkpoint_ns = h.checkpoint_ns
        AND w.checkpoint_id = h.checkpoint_id) AS checkpoint_writes,
      (SELECT COUNT(*) FROM checkpoint_blobs b WHERE b.thread_id = ANY(:t) AND EXISTS (
         SELECT 1 FROM heads h, jsonb_each_text(h.checkpoint -> 'channel_versions') v
         WHERE h.thread_id = b.thread_id AND h.checkpoint_ns = b.checkpoint_ns
           AND v.key = b.channel AND v.value = b.version)) AS checkpoint_blobs
"""


def _counts(conn, threads: list[str]) -> dict:
    return {table: int(conn.execute(text(sql), {"t": threads}).scalar())
            for table, sql in _CHECKPOINT_COUNTS.items()}


def prune_checkpoints(dry_run: bool) -> dict:
    from ..database.db import get_engine
    zero = {table: 0 for table in CHECKPOINT_TABLES}
    with get_engine().connect() as conn:
        if not _checkpoints_exist(conn):
            return {**zero, "threads": 0}
        threads = done_threads(conn)
        if not threads:
            return {**zero, "threads": 0}
        before = _counts(conn, threads)
        if dry_run:
            kept = conn.execute(text(_KEPT_COUNTS), {"t": threads}).mappings().one()
            return {**{t: before[t] - int(kept[t]) for t in CHECKPOINT_TABLES},
                    "threads": len(threads)}
    from ..agent.checkpoint import open_checkpointer
    with open_checkpointer() as saver:
        saver.prune(threads, strategy="keep_latest")
    with get_engine().connect() as conn:
        after = _counts(conn, threads)
    return {**{t: before[t] - after[t] for t in CHECKPOINT_TABLES}, "threads": len(threads)}


# ---- job_scores -----------------------------------------------------------------------
def _current_scoring() -> tuple[str | None, str | None]:
    """(the code's cache key, the current profile's hash); None where it
    can't be computed (no profile yet, the matcher not importable)."""
    key = profile_hash = None
    try:
        from ..services import scoring
        key = scoring.cache_key()
        from ..services.ranking import load_profile_if_present
        profile = load_profile_if_present()
        if profile is not None:
            profile_hash = scoring.profile_hash(profile)
    except Exception:                                       # noqa: BLE001
        log.warning("retention: the current scoring key is not computable; keeping the "
                    "two most recently scored instead", exc_info=True)
    return key, profile_hash


def _keep(conn, column: str, current: str | None) -> list[str]:
    ordered = conn.execute(text(
        f"SELECT {column} FROM job_scores GROUP BY {column} "
        f"ORDER BY MAX(scored_at) DESC")).scalars().all()
    if current is None:
        return list(ordered[:2])
    previous = next((v for v in ordered if v != current), None)
    return [current] + ([previous] if previous is not None else [])


def prune_job_scores(dry_run: bool) -> dict:
    from ..database.db import get_engine
    from ..services.scoring import latest_ranking
    key, profile_hash = _current_scoring()
    with get_engine().begin() as conn:
        keys, hashes = _keep(conn, "cache_key", key), _keep(conn, "profile_hash", profile_hash)
        latest = latest_ranking(conn)
        if latest is not None:
            keys = list(dict.fromkeys([*keys, latest["cache_key"]]))
            hashes = list(dict.fromkeys([*hashes, latest["profile_hash"]]))
        if not keys or not hashes:                     # no scores at all
            return {"job_scores": 0, "kept_cache_keys": keys,
                    "kept_profile_hashes": [h[:12] for h in hashes]}
        freed = _count_or_delete(conn, "job_scores s", """
            (s.cache_key <> ALL(:keys) OR s.profile_hash <> ALL(:hashes))
            AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = s.job_id
                            AND a.profile_hash = s.profile_hash AND a.cache_key = s.cache_key)
            """, {"keys": keys, "hashes": hashes}, dry_run)
        _count_or_delete(conn, "rankings", "cache_key <> ALL(:keys) OR "
                         "profile_hash <> ALL(:hashes)", {"keys": keys, "hashes": hashes}, dry_run)
    return {"job_scores": freed, "kept_cache_keys": keys,
            "kept_profile_hashes": [h[:12] for h in hashes]}


# ---- usage and heartbeats -------------------------------------------------------------
def prune_usage(dry_run: bool, cfg: dict) -> dict:
    from ..database.db import get_engine
    with get_engine().begin() as conn:
        usage = _count_or_delete(conn, "llm_usage", "created_at < now() - make_interval("
                                 "days => :d)", {"d": cfg["RETENTION_LLM_USAGE_DAYS"]}, dry_run)
        beats = _count_or_delete(conn, "process_heartbeats", "last_seen_at < now() - "
                                 "make_interval(days => :d)",
                                 {"d": cfg["RETENTION_HEARTBEAT_DAYS"]}, dry_run)
    return {"llm_usage": usage, "process_heartbeats": beats}


# ---- login sessions ---------------------------------------------------------------------
def prune_auth(dry_run: bool) -> dict:
    from ..auth import sessions, throttle
    from ..database.db import get_engine
    where, params = sessions.expired_where()
    with get_engine().begin() as conn:
        expired = _count_or_delete(conn, "auth_sessions", where, params, dry_run)
        throttled = _count_or_delete(
            conn, "login_throttle", "updated_at < now() - make_interval(days => :d)",
            {"d": throttle.STALE_AFTER_DAYS}, dry_run)
    return {"auth_sessions": expired, "login_throttle": throttled}


# ---- the run --------------------------------------------------------------------------
SECTIONS = (("tasks", lambda dry, cfg: prune_tasks(dry, cfg)),
            ("checkpoints", lambda dry, cfg: prune_checkpoints(dry)),
            ("job_scores", lambda dry, cfg: prune_job_scores(dry)),
            ("usage", lambda dry, cfg: prune_usage(dry, cfg)),
            ("auth", lambda dry, cfg: prune_auth(dry)))
COUNTED = ("tasks_succeeded", "tasks_dead", *CHECKPOINT_TABLES, "job_scores", "llm_usage",
           "process_heartbeats", "auth_sessions", "login_throttle")


def run(dry_run: bool = False, ctx: Any = None) -> dict:
    """Prune (or, dry_run, count) everything the module docstring lists.
    Returns {"dry_run", "freed": {table: rows}, "total", "detail",
    "errors", "settings"}."""
    from ..database.db import init_db
    init_db()
    cfg = settings()
    freed: dict = {}
    detail: dict = {}
    errors: dict = {}
    for name, section in SECTIONS:
        if ctx is not None and not dry_run:
            ctx.ensure_lease()
        try:
            out = section(dry_run, cfg)
        except Exception as exc:                            # noqa: BLE001
            log.exception("maintenance: %s failed", name)
            errors[name] = f"{exc.__class__.__name__}: {exc}"
            continue
        for key, value in out.items():
            (freed if key in COUNTED else detail)[key] = value
    report = {"dry_run": dry_run, "freed": freed, "total": sum(freed.values()),
              "detail": detail, "errors": errors, "settings": cfg}
    log.info("maintenance%s: %s rows %s (%s)", " (dry run)" if dry_run else "",
             report["total"], "would be freed" if dry_run else "freed",
             ", ".join(f"{k} {v}" for k, v in freed.items()))
    return report


def run_maintenance_task(payload: dict, ctx: Any = None) -> dict:
    """Worker handler for "maintenance" tasks."""
    return run(dry_run=bool((payload or {}).get("dry_run")), ctx=ctx)


def request_maintenance(payload: dict | None = None, *, idempotency_key: str | None = None,
                        conn: Any = None) -> int:
    from .. import taskqueue
    return taskqueue.enqueue(MAINTENANCE_KIND, payload or {}, idempotency_key=idempotency_key,
                             concurrency_key=MAINTENANCE_CONCURRENCY_KEY, max_attempts=2,
                             conn=conn)


def main(argv: list[str] | None = None) -> int:
    import argparse
    parser = argparse.ArgumentParser(
        prog="python -m backend.ops.retention",
        description="Prune old tasks, checkpoints, job scores and usage rows.")
    parser.add_argument("--dry-run", action="store_true",
                        help="count what would be freed; change nothing")
    args = parser.parse_args(argv)
    from ..worker import check_database
    problem = check_database()
    if problem:
        print(f"retention: {problem}", file=sys.stderr)
        return 2
    print(json.dumps(run(dry_run=args.dry_run), indent=2, default=str))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
