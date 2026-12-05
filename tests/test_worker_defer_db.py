"""Rate limits defer a task instead of failing it (Phase 7 B.1): the task
is queued again after the stated wait WITHOUT using up an attempt, up to a
per-task cap on the total wait, after which a rate limit fails the attempt
like any other error. And in the application graph: a 429 in the letter
step resumes at that step, without repeating the finished LLM calls."""
import pytest

pytest.importorskip("sqlalchemy")

from sqlalchemy import text                       # noqa: E402

from backend import taskqueue                     # noqa: E402
from backend.llm.provider import LLMRateLimitedError   # noqa: E402
from backend.worker import Worker, max_defer_from_env  # noqa: E402

pytestmark = pytest.mark.db


def _row(pg, task_id):
    with pg.connect() as conn:
        return conn.execute(text("SELECT *, extract(epoch FROM run_after - now()) AS due_in "
                                 "FROM tasks WHERE id = :i"), {"i": task_id}).mappings().one()


def _make_due(pg):
    with pg.begin() as conn:
        conn.execute(text("UPDATE tasks SET run_after = now() WHERE status = 'queued'"))


def test_a_rate_limit_defers_without_using_an_attempt(pg):
    task_id = taskqueue.enqueue("llm", {}, max_attempts=1)     # one attempt only
    seen = []

    def handler(payload, ctx):
        seen.append(ctx.task.attempts)
        if len(seen) == 1:
            raise LLMRateLimitedError("Groq rate limit reached", 7)
        return {"ok": True}

    worker = Worker({"llm": handler}, lease_s=30, max_defer_s=900)
    run = worker.run_once()
    assert run.outcome == "deferred"
    row = _row(pg, task_id)
    assert (row["status"], row["attempts"], row["deferrals"]) == ("queued", 0, 1)
    assert row["deferred_s"] == 7.0
    assert 5.5 <= row["due_in"] <= 7.5
    assert row["locked_by"] is None and row["lease_expires_at"] is None
    assert row["last_error"].startswith("LLMRateLimitedError: Groq rate limit reached")
    assert worker.run_once() is None                            # waiting as told

    _make_due(pg)
    run = worker.run_once()
    assert (run.outcome, run.attempt) == ("succeeded", 1)
    row = _row(pg, task_id)
    assert (row["status"], row["attempts"], row["deferrals"]) == ("succeeded", 1, 1)
    assert seen == [1, 1]                                       # the same attempt twice


def test_a_wrapped_rate_limit_still_defers(pg):
    taskqueue.enqueue("llm", {})

    def handler(payload, ctx):
        try:
            raise LLMRateLimitedError("429", 3)
        except LLMRateLimitedError as exc:
            raise RuntimeError("the letter step failed") from exc

    assert Worker({"llm": handler}, lease_s=30).run_once().outcome == "deferred"


def test_past_the_cap_a_rate_limit_fails_the_attempt_normally(pg):
    task_id = taskqueue.enqueue("llm", {}, max_attempts=2)
    dead = []

    def handler(payload, ctx):
        raise LLMRateLimitedError("Groq rate limit reached", 6)

    worker = Worker({"llm": handler}, lease_s=30, max_defer_s=10,
                    dead_handlers={"llm": lambda payload, error: dead.append(error)})
    assert worker.run_once().outcome == "deferred"              # 6s of 10
    _make_due(pg)
    run = worker.run_once()                                     # 12s > 10: an error
    assert (run.outcome, run.attempt) == ("failed", 1)
    row = _row(pg, task_id)
    assert (row["status"], row["attempts"], row["deferrals"]) == ("queued", 1, 1)
    assert row["deferred_s"] == 6.0
    _make_due(pg)
    run = worker.run_once()
    assert (run.outcome, run.attempt) == ("failed", 2)
    assert _row(pg, task_id)["status"] == "dead"
    assert len(dead) == 1 and dead[0].startswith("LLMRateLimitedError")


def test_ordinary_errors_still_use_attempts(pg):
    task_id = taskqueue.enqueue("llm", {}, max_attempts=1)

    def handler(payload, ctx):
        raise RuntimeError("Groq API error 500")

    assert Worker({"llm": handler}, lease_s=30).run_once().outcome == "failed"
    row = _row(pg, task_id)
    assert (row["status"], row["attempts"], row["deferrals"]) == ("dead", 1, 0)


def test_the_cap_comes_from_the_environment(monkeypatch):
    monkeypatch.delenv("RATE_LIMIT_MAX_WAIT_S", raising=False)
    assert max_defer_from_env() == taskqueue.DEFAULT_MAX_DEFER_S == 900.0
    monkeypatch.setenv("RATE_LIMIT_MAX_WAIT_S", "120")
    assert max_defer_from_env() == 120.0
    monkeypatch.setenv("RATE_LIMIT_MAX_WAIT_S", "forever")
    with pytest.raises(ValueError, match="RATE_LIMIT_MAX_WAIT_S"):
        max_defer_from_env()


# ---- in the application graph ----------------------------------------------------
def test_a_429_in_the_letter_step_resumes_there_without_repeating_calls(
        agent_env, monkeypatch):
    from backend.agent import application_graph, store
    from test_agent_application_db import _dispatch_one

    [app_id] = _dispatch_one(agent_env, monkeypatch)
    agent_env.llm.calls.clear()
    limited = []

    def letter(prompt, answer):
        if not limited:
            limited.append(1)
            raise LLMRateLimitedError("Groq rate limit reached", 4)
        return answer
    agent_env.llm.on("cover_letter", letter)

    worker = Worker({"application": application_graph.run_application_task}, lease_s=30)
    assert worker.run_once().outcome == "deferred"
    assert store.get_application(app_id)["status"] == "drafting"
    _make_due(agent_env.pg)
    run = worker.run_once()
    assert run.outcome == "succeeded", run.error
    assert store.get_application(app_id)["status"] == "awaiting_approval"
    calls = {k: agent_env.llm.calls[k] for k in
             ("extract_requirements", "tailor_resume", "cover_letter")}
    assert calls == {"extract_requirements": 1, "tailor_resume": 1, "cover_letter": 2}
    with agent_env.pg.connect() as conn:
        attempts, deferrals = conn.execute(text(
            "SELECT attempts, deferrals FROM tasks WHERE kind = 'application'")).one()
    assert (attempts, deferrals) == (1, 1)
