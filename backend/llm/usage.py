"""
usage.py -- every LLM call's tokens, and the daily token budget (Phase 8).

record(): each provider calls it after a response with the tokens the
provider reported (Groq: usage; Ollama: prompt_eval_count / eval_count;
the fake provider: an estimate), and one llm_usage row is written with the
step (the prompt's marker: extract_requirements, tailor_resume,
cover_letter, verify_*_claims, ...) and the worker task / application it
ran for (from the log context). Only with a configured, reachable
database; it never raises.

The budget: AGENT_DAILY_TOKEN_BUDGET (tokens per day, 0 = off, the
default) caps what the AGENT spends -- calls made inside a worker task.
check_budget() runs before every such call (backend.llm.generate): when
today's usage (all providers, all processes, the UI's calls included) plus
the call's prompt estimate would exceed the budget it raises
LLMBudgetExceededError, which defers the task to the start of the next day
(the worker gives the attempt back; budget deferrals are not capped like
rate limits, and the task resumes at the node it stopped in). Calls from
the UI and the CLIs are counted but never blocked. The day is the
scheduler's: Asia/Kolkata (UTC+05:30, no daylight saving), so it resets at
local midnight.
"""
from __future__ import annotations

import logging
import math
import os
from datetime import datetime, timedelta, timezone

from .provider import LLMRateLimitedError

log = logging.getLogger(__name__)

IST = timezone(timedelta(hours=5, minutes=30), "Asia/Kolkata")
CHARS_PER_TOKEN = 3.5
RESUME_JITTER_S = 60.0           # start a little after midnight


class LLMBudgetExceededError(LLMRateLimitedError):
    """Today's token budget is spent: retry after `retry_after_s` (the next
    day). A worker defers the task without using an attempt and without
    counting the wait against the rate-limit cap (`budget_deferral`)."""
    budget_deferral = True


def step_of(prompt: str) -> str:
    """The drafting step a prompt belongs to (the fake LLM's markers), or
    "other"."""
    from .fake_provider import UnknownPrompt, classify
    try:
        return classify(prompt or "")
    except UnknownPrompt:
        return "other"


def _db_on() -> bool:
    try:
        from ..database import corpus
        return corpus.db_available()
    except Exception:                                       # noqa: BLE001
        return False


def estimate_tokens(text: str) -> int:
    return math.ceil(len(text or "") / CHARS_PER_TOKEN)


def record(provider: str, model: str | None, prompt: str, *, prompt_tokens=None,
           completion_tokens=None, reasoning_tokens=None, total_tokens=None) -> None:
    """One llm_usage row for a finished call. Never raises."""
    if not _db_on():
        return
    try:
        from sqlalchemy import text
        from ..database.db import get_engine, init_db
        from ..ops.logs import current_context
        p = int(prompt_tokens or 0)
        c = int(completion_tokens or 0)
        total = int(total_tokens if total_tokens is not None else p + c)
        ctx = current_context()
        init_db()
        with get_engine().begin() as conn:
            conn.execute(text(
                "INSERT INTO llm_usage (provider, model, step, prompt_tokens, "
                "completion_tokens, reasoning_tokens, total_tokens, task_id, application_id) "
                "VALUES (:provider, :model, :step, :p, :c, :r, :t, :task, :app)"),
                {"provider": provider, "model": model, "step": step_of(prompt), "p": p,
                 "c": c, "r": int(reasoning_tokens or 0), "t": total,
                 "task": ctx.get("task_id"), "app": ctx.get("application_id")})
    except Exception:                                       # noqa: BLE001
        log.warning("could not record LLM usage", exc_info=True)


# ---- the daily budget ------------------------------------------------------------------
def daily_budget() -> int:
    """AGENT_DAILY_TOKEN_BUDGET: tokens per day for agent work; 0 = off."""
    raw = (os.environ.get("AGENT_DAILY_TOKEN_BUDGET") or "").strip()
    try:
        value = int(raw) if raw else 0
    except ValueError:
        raise ValueError(f"AGENT_DAILY_TOKEN_BUDGET must be a whole number of tokens; "
                         f"got {raw!r}") from None
    if value < 0:
        raise ValueError("AGENT_DAILY_TOKEN_BUDGET must be >= 0 (0 turns it off)")
    return value


def day_bounds(now: datetime | None = None) -> tuple[datetime, datetime]:
    """(start of today, start of tomorrow) in Asia/Kolkata."""
    now = (now or datetime.now(timezone.utc)).astimezone(IST)
    start = now.replace(hour=0, minute=0, second=0, microsecond=0)
    return start, start + timedelta(days=1)


def used_today(now: datetime | None = None) -> int:
    """Tokens every process spent since today's start (Asia/Kolkata)."""
    from sqlalchemy import text
    from ..database.db import get_engine, init_db
    start, _ = day_bounds(now)
    init_db()
    with get_engine().connect() as conn:
        return int(conn.execute(text(
            "SELECT COALESCE(SUM(total_tokens), 0) FROM llm_usage WHERE created_at >= :s"),
            {"s": start}).scalar())


def check_budget(prompt: str) -> None:
    """Raise LLMBudgetExceededError if this call, made inside a worker task,
    would take today's usage past AGENT_DAILY_TOKEN_BUDGET. Off without a
    budget, outside a worker task, or without a database; a database error
    lets the call through (fail-open, like the rate limiter)."""
    budget = daily_budget()
    if budget <= 0:
        return
    from ..ops.logs import current_context
    if current_context().get("task_id") is None or not _db_on():
        return
    try:
        used = used_today()
    except Exception:                                       # noqa: BLE001
        log.warning("daily token budget: usage unreadable; calling anyway", exc_info=True)
        return
    estimate = estimate_tokens(prompt)
    if used + estimate <= budget:
        return
    now = datetime.now(timezone.utc)
    _, tomorrow = day_bounds(now)
    wait = (tomorrow - now).total_seconds() + RESUME_JITTER_S
    raise LLMBudgetExceededError(
        f"The daily token budget is spent ({used:,} of {budget:,} tokens used today, "
        f"this call needs about {estimate:,}); the task waits until "
        f"{tomorrow.isoformat()} (Asia/Kolkata midnight).", wait)


def budget_status() -> dict:
    """The budget, today's usage and the tasks waiting for tomorrow's
    budget (for /readyz, /metrics and the Inbox)."""
    from sqlalchemy import text
    from ..database.db import get_engine, init_db
    budget = daily_budget()
    start, tomorrow = day_bounds()
    init_db()
    with get_engine().connect() as conn:
        used = int(conn.execute(text(
            "SELECT COALESCE(SUM(total_tokens), 0) FROM llm_usage WHERE created_at >= :s"),
            {"s": start}).scalar())
        waiting = int(conn.execute(text(
            "SELECT COUNT(*) FROM tasks WHERE status = 'queued' AND budget_deferrals > 0 "
            "AND run_after > now()")).scalar())
    return {"budget": budget or None, "used_today": used,
            "remaining": max(budget - used, 0) if budget else None,
            "exhausted": bool(budget) and used >= budget,
            "waiting_tasks": waiting, "day_start": start.isoformat(),
            "resets_at": tomorrow.isoformat()}
