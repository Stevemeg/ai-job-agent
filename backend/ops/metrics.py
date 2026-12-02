"""
metrics.py -- GET /metrics in the Prometheus text format (Phase 8).

Everything is read from Postgres at scrape time, so it covers every
worker, scheduler and UI process without a metrics server or push
gateway (no external service):

  aja_up                                    1 when the database answers
  aja_queue_tasks{kind,status}              tasks by kind and status
  aja_queue_lag_seconds                     age of the oldest due task
  aja_task_duration_seconds{kind}           histogram of succeeded tasks'
                                            durations (last claim to finish)
  aja_task_rate_limit_deferrals_total{kind} rate-limit deferrals (Phase 7)
  aja_task_rate_limit_deferred_seconds_total{kind}
  aja_task_budget_deferrals_total{kind}     deferred to the next day (budget)
  aja_llm_calls_total{provider,step}
  aja_llm_tokens_total{provider,step,type}  type: prompt|completion|reasoning|total
  aja_llm_tokens_today / aja_llm_daily_budget_tokens
  aja_applications{status}
  aja_applications_drafted / aja_applications_needs_review
  aja_applications_needs_review_ratio       needs_review among drafted ones
  aja_process_heartbeat_age_seconds{kind,process,state}

Counters are sums over the rows retention keeps (backend/ops/retention.py),
so a pruning run looks like a counter reset to Prometheus.
"""
from __future__ import annotations

from sqlalchemy import text

CONTENT_TYPE = "text/plain; version=0.0.4; charset=utf-8"
DURATION_BUCKETS = (0.5, 1, 2, 5, 10, 30, 60, 120, 300, 600, 1800, 3600)


def _label(value) -> str:
    return str(value).replace("\\", "\\\\").replace("\n", "\\n").replace('"', '\\"')


def _labels(**labels) -> str:
    if not labels:
        return ""
    return "{" + ",".join(f'{k}="{_label(v)}"' for k, v in labels.items()) + "}"


def _num(value) -> str:
    value = float(value or 0)
    return str(int(value)) if value.is_integer() else repr(round(value, 6))


class _Out:
    def __init__(self):
        self.lines: list[str] = []

    def family(self, name: str, kind: str, help_text: str) -> None:
        self.lines += [f"# HELP {name} {help_text}", f"# TYPE {name} {kind}"]

    def sample(self, name: str, value, **labels) -> None:
        self.lines.append(f"{name}{_labels(**labels)} {_num(value)}")

    def text(self) -> str:
        return "\n".join(self.lines) + "\n"


def _rows(conn, sql: str, **params):
    return conn.execute(text(sql), params).mappings().all()


def render() -> str:
    """The exposition text. Without a reachable database: aja_up 0 only."""
    out = _Out()
    out.family("aja_up", "gauge", "1 if the database answered this scrape.")
    from ..database.corpus import db_configured
    if not db_configured():
        out.sample("aja_up", 0)
        return out.text()
    try:
        from ..database.db import get_engine, init_db
        init_db()
        with get_engine().connect() as conn:
            _queue(out, conn)
            _durations(out, conn)
            _deferrals(out, conn)
            _llm(out, conn)
            _applications(out, conn)
            _heartbeats(out, conn)
    except Exception:                                       # noqa: BLE001
        head = out.lines[:2]
        out.lines = head
        out.sample("aja_up", 0)
        return out.text()
    out.lines.insert(2, "aja_up 1")
    return out.text()


def _queue(out: _Out, conn) -> None:
    out.family("aja_queue_tasks", "gauge", "Tasks in the queue by kind and status.")
    for r in _rows(conn, "SELECT kind, status, COUNT(*) AS n FROM tasks "
                         "GROUP BY kind, status ORDER BY kind, status"):
        out.sample("aja_queue_tasks", r["n"], kind=r["kind"], status=r["status"])
    from .health import QUEUE_SQL
    row = conn.execute(text(QUEUE_SQL)).mappings().one()
    out.family("aja_queue_lag_seconds", "gauge",
               "Age of the oldest task that is due (queued, run_after passed).")
    out.sample("aja_queue_lag_seconds", row["lag_s"])


def _durations(out: _Out, conn) -> None:
    out.family("aja_task_duration_seconds", "histogram",
               "Duration of succeeded tasks, from their last claim to finishing.")
    buckets = ", ".join(
        f"COUNT(*) FILTER (WHERE d <= {b}) AS b{i}" for i, b in enumerate(DURATION_BUCKETS))
    rows = _rows(conn, f"""
        SELECT kind, COUNT(*) AS n, COALESCE(SUM(d), 0) AS total, {buckets}
        FROM (SELECT kind, EXTRACT(EPOCH FROM finished_at - started_at) AS d FROM tasks
              WHERE status = 'succeeded' AND started_at IS NOT NULL
                AND finished_at IS NOT NULL) t
        GROUP BY kind ORDER BY kind""")
    for r in rows:
        for i, b in enumerate(DURATION_BUCKETS):
            out.sample("aja_task_duration_seconds_bucket", r[f"b{i}"], kind=r["kind"],
                       le=_num(b))
        out.sample("aja_task_duration_seconds_bucket", r["n"], kind=r["kind"], le="+Inf")
        out.sample("aja_task_duration_seconds_sum", r["total"], kind=r["kind"])
        out.sample("aja_task_duration_seconds_count", r["n"], kind=r["kind"])


def _deferrals(out: _Out, conn) -> None:
    rows = _rows(conn, "SELECT kind, SUM(deferrals) AS d, SUM(deferred_s) AS s, "
                       "SUM(budget_deferrals) AS b FROM tasks GROUP BY kind ORDER BY kind")
    for name, key, help_text in (
            ("aja_task_rate_limit_deferrals_total", "d",
             "Rate-limit deferrals: retries that gave the attempt back."),
            ("aja_task_rate_limit_deferred_seconds_total", "s",
             "Seconds tasks waited on rate limits."),
            ("aja_task_budget_deferrals_total", "b",
             "Deferrals to the next day because the daily token budget was spent.")):
        out.family(name, "counter", help_text)
        for r in rows:
            out.sample(name, r[key], kind=r["kind"])


def _llm(out: _Out, conn) -> None:
    rows = _rows(conn, """
        SELECT provider, step, COUNT(*) AS calls, SUM(prompt_tokens) AS prompt,
               SUM(completion_tokens) AS completion, SUM(reasoning_tokens) AS reasoning,
               SUM(total_tokens) AS total
        FROM llm_usage GROUP BY provider, step ORDER BY provider, step""")
    out.family("aja_llm_calls_total", "counter", "LLM calls by provider and step.")
    for r in rows:
        out.sample("aja_llm_calls_total", r["calls"], provider=r["provider"], step=r["step"])
    out.family("aja_llm_tokens_total", "counter",
               "LLM tokens by provider, step and type (reasoning is part of completion).")
    for r in rows:
        for kind in ("prompt", "completion", "reasoning", "total"):
            out.sample("aja_llm_tokens_total", r[kind], provider=r["provider"],
                       step=r["step"], type=kind)
    from ..llm import usage
    start, _ = usage.day_bounds()
    today = conn.execute(text("SELECT COALESCE(SUM(total_tokens), 0) FROM llm_usage "
                              "WHERE created_at >= :s"), {"s": start}).scalar()
    out.family("aja_llm_tokens_today", "gauge",
               "Tokens spent since midnight Asia/Kolkata (all processes).")
    out.sample("aja_llm_tokens_today", today)
    out.family("aja_llm_daily_budget_tokens", "gauge",
               "AGENT_DAILY_TOKEN_BUDGET (0 = no budget).")
    out.sample("aja_llm_daily_budget_tokens", usage.daily_budget())


def _applications(out: _Out, conn) -> None:
    out.family("aja_applications", "gauge", "Agent applications by status.")
    for r in _rows(conn, "SELECT status, COUNT(*) AS n FROM applications "
                         "GROUP BY status ORDER BY status"):
        out.sample("aja_applications", r["n"], status=r["status"])
    row = conn.execute(text(
        "SELECT COUNT(*) FILTER (WHERE version >= 1) AS drafted, "
        "COUNT(*) FILTER (WHERE version >= 1 AND needs_review) AS flagged "
        "FROM applications")).mappings().one()
    out.family("aja_applications_drafted", "gauge", "Applications with drafted documents.")
    out.sample("aja_applications_drafted", row["drafted"])
    out.family("aja_applications_needs_review", "gauge",
               "Drafted applications whose current documents need review.")
    out.sample("aja_applications_needs_review", row["flagged"])
    out.family("aja_applications_needs_review_ratio", "gauge",
               "needs_review among drafted applications (0 when none is drafted).")
    out.sample("aja_applications_needs_review_ratio",
               row["flagged"] / row["drafted"] if row["drafted"] else 0)


def _heartbeats(out: _Out, conn) -> None:
    out.family("aja_process_heartbeat_age_seconds", "gauge",
               "Seconds since each worker / scheduler process last beat.")
    for r in _rows(conn, "SELECT process_id, kind, COALESCE(state, '') AS state, "
                         "EXTRACT(EPOCH FROM now() - last_seen_at) AS age FROM "
                         "process_heartbeats WHERE last_seen_at > now() - interval '1 day' "
                         "ORDER BY kind, process_id"):
        out.sample("aja_process_heartbeat_age_seconds", r["age"], kind=r["kind"],
                   process=r["process_id"], state=r["state"])
