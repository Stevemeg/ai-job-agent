"""Phase 8 B.5 against a real Postgres: every LLM call's tokens land in
llm_usage (with its step, task and application), and with
AGENT_DAILY_TOKEN_BUDGET spent an application task is deferred to the next
day -- not failed, its attempt given back, outside the rate-limit cap --
and resumes where it stopped. The budget shows in /readyz, /metrics and
the Inbox."""
from datetime import datetime, timedelta, timezone

import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend.agent import application_graph, store   # noqa: E402
from backend.llm import usage                     # noqa: E402
from backend.ops import health, logs              # noqa: E402
from backend.worker import Worker                 # noqa: E402

from test_agent_application_db import _dispatch_one, _make_due   # noqa: E402

pytestmark = pytest.mark.db
LLM_STEPS = ("extract_requirements", "tailor_resume", "verify_resume_claims",
             "cover_letter", "verify_letter_claims")


def _usage(pg):
    with pg.connect() as conn:
        return conn.execute(text("SELECT provider, step, total_tokens, task_id, application_id "
                                 "FROM llm_usage ORDER BY id")).mappings().all()


def _task(pg, kind="application"):
    with pg.connect() as conn:
        return conn.execute(text("SELECT *, now() AS db_now FROM tasks WHERE kind = :k "
                                 "ORDER BY id DESC LIMIT 1"), {"k": kind}).mappings().one()


def test_every_call_is_recorded_with_its_step_task_and_application(agent_env, monkeypatch):
    [app_id] = _dispatch_one(agent_env, monkeypatch)
    run = Worker({"application": application_graph.run_application_task},
                 lease_s=30).run_once()
    assert run.outcome == "succeeded", run.error
    rows = [r for r in _usage(agent_env.pg) if r["application_id"] == app_id]
    assert [r["step"] for r in rows] == [s for s in LLM_STEPS
                                         if agent_env.llm.calls.get(s)]
    assert {r["provider"] for r in rows} == {"fake"}
    assert {r["task_id"] for r in rows} == {run.task_id}
    assert all(r["total_tokens"] > 0 for r in rows)


def test_outside_a_task_or_without_a_budget_nothing_is_blocked(agent_db, fake_llm, monkeypatch):
    from backend.llm import generate
    from backend.resume_engine.resume_tailor import extract_jd_requirements
    monkeypatch.setenv("AGENT_DAILY_TOKEN_BUDGET", "1")
    extract_jd_requirements("RAG and FAISS.", None)            # the UI / a CLI: counted only
    assert usage.used_today() > 1
    with logs.log_context(task_id=99):
        with pytest.raises(usage.LLMBudgetExceededError) as caught:
            generate("Extract requirements from this Job Description:\nx")
    assert caught.value.retry_after_s > 60 and caught.value.budget_deferral
    monkeypatch.setenv("AGENT_DAILY_TOKEN_BUDGET", "0")
    with logs.log_context(task_id=99):
        extract_jd_requirements("RAG and FAISS.", None)


def test_a_spent_budget_defers_the_application_to_tomorrow_and_it_resumes(agent_env,
                                                                         monkeypatch):
    [app_id] = _dispatch_one(agent_env, monkeypatch)
    pg = agent_env.pg
    worker = Worker({"application": application_graph.run_application_task}, lease_s=30)
    # Today's usage already reaches the budget.
    monkeypatch.setenv("AGENT_DAILY_TOKEN_BUDGET", "5000")
    with pg.begin() as conn:
        conn.execute(text("INSERT INTO llm_usage (provider, step, total_tokens) "
                          "VALUES ('groq', 'cover_letter', 5000)"))
    agent_env.llm.calls.clear()
    run = worker.run_once()
    assert run.outcome == "deferred"
    task = _task(pg)
    assert (task["status"], task["attempts"]) == ("queued", 0)         # attempt given back
    assert (task["budget_deferrals"], task["deferrals"], task["deferred_s"]) == (1, 0, 0)
    assert "daily token budget is spent" in task["last_error"]
    _, tomorrow = usage.day_bounds()
    resume_at = task["run_after"].astimezone(timezone.utc)
    assert tomorrow <= resume_at <= tomorrow + timedelta(minutes=2)
    assert store.get_application(app_id)["status"] == "drafting"        # not failed
    assert sum(agent_env.llm.calls.values()) == 0                       # no call made

    status = usage.budget_status()
    assert (status["budget"], status["used_today"], status["exhausted"],
            status["waiting_tasks"]) == (5000, 5000, True, 1)
    assert health.readiness()[1]["checks"]["llm_budget"]["waiting_tasks"] == 1
    from backend.ui.views.inbox_lines import budget_line
    assert budget_line(status) == (
        "LLM budget today: 5,000 of 5,000 tokens used (resets at midnight, "
        "Asia/Kolkata). The budget is spent: 1 task waits for tomorrow's budget and "
        "resumes where it stopped.")
    assert budget_line({**status, "budget": None}) is None

    # A second budget deferral is never capped like rate limits are.
    monkeypatch.setenv("RATE_LIMIT_MAX_WAIT_S", "1")
    _make_due(pg)
    assert Worker({"application": application_graph.run_application_task},
                  lease_s=30).run_once().outcome == "deferred"
    assert _task(pg)["budget_deferrals"] == 2

    # The next day: the budget has room again, and the task drafts in full.
    with pg.begin() as conn:
        conn.execute(text("UPDATE llm_usage SET created_at = now() - interval '1 day'"))
    _make_due(pg)
    run = worker.run_once()
    assert run.outcome == "succeeded", run.error
    assert store.get_application(app_id)["status"] == "awaiting_approval"
    assert all(agent_env.llm.calls.get(s, 0) <= 1 for s in LLM_STEPS)
    assert usage.budget_status()["waiting_tasks"] == 0


def test_the_budget_stops_mid_draft_and_the_retry_skips_finished_steps(agent_env,
                                                                     monkeypatch):
    """Room for the first calls only: the task stops at the step that would
    overrun, and the next day's attempt resumes there (one call per step)."""
    [app_id] = _dispatch_one(agent_env, monkeypatch)
    pg = agent_env.pg
    real = usage.check_budget
    allowed = {"n": 2}

    def two_calls_then_spent(prompt):
        if allowed["n"] <= 0:
            monkeypatch.setenv("AGENT_DAILY_TOKEN_BUDGET", "1")
        allowed["n"] -= 1
        return real(prompt)
    monkeypatch.setattr(usage, "check_budget", two_calls_then_spent)
    agent_env.llm.calls.clear()
    assert Worker({"application": application_graph.run_application_task},
                  lease_s=30).run_once().outcome == "deferred"
    done = {s: n for s, n in agent_env.llm.calls.items() if n}
    assert sum(done.values()) == 2
    monkeypatch.setattr(usage, "check_budget", real)           # the next day
    monkeypatch.setenv("AGENT_DAILY_TOKEN_BUDGET", "0")
    _make_due(pg)
    assert Worker({"application": application_graph.run_application_task},
                  lease_s=30).run_once().outcome == "succeeded"
    assert all(n == 1 for s, n in agent_env.llm.calls.items() if s in LLM_STEPS and n)
    assert store.get_application(app_id)["status"] == "awaiting_approval"


def test_day_bounds_are_asia_kolkata_midnights():
    start, end = usage.day_bounds(datetime(2026, 12, 2, 19, 0, tzinfo=timezone.utc))
    assert start.isoformat() == "2026-12-03T00:00:00+05:30"     # 00:30 IST on the 3rd
    assert end - start == timedelta(days=1)
