"""Phase 8 B.2: a decision whose task died AFTER the decision was applied
(Gmail failing in email_draft on every attempt) is re-driven by
decisions.retry_decision() / POST /v1/applications/{id}/decision/retry:
one new task resumes the thread where it stopped, the packet and the
Gmail draft stay exactly-once, and the error is cleared. A decision that
died BEFORE it was applied is decided again instead. (The same retry
under a real SIGKILL: test_decision_retry_kill.py.)"""
import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend import taskqueue                     # noqa: E402
from backend.agent import application_graph, decisions, store   # noqa: E402
from backend.integrations import gmail as gmail_api   # noqa: E402

from test_agent_approval_db import (JD_WITH_EMAIL, _decision_worker, _draft,  # noqa: E402,F401
                                    gmail)

pytestmark = pytest.mark.db
REAL_CREATE = gmail_api.create_draft
REAL_RESUME = application_graph._resume


def _make_due(pg):
    with pg.begin() as conn:
        conn.execute(text("UPDATE tasks SET run_after = now() WHERE status = 'queued' "
                          "AND kind = 'application_decision'"))


def _count(pg, sql, **params):
    with pg.connect() as conn:
        return conn.execute(text(sql), params).scalar()


def kill_the_decision(env, app_id, monkeypatch, action="approve"):
    """Gmail fails on every attempt: the decision task dies after the
    approval was applied (ready_to_apply, the packet built)."""
    def gmail_down(message):
        raise RuntimeError("Gmail answered 503 Service Unavailable")
    monkeypatch.setattr(gmail_api, "create_draft", gmail_down)
    made = decisions.submit_decision(app_id, action=action, version=1)
    worker = _decision_worker()
    for _ in range(decisions.DECISION_MAX_ATTEMPTS):
        _make_due(env.pg)
        assert worker.run_once().outcome == "failed"
    monkeypatch.setattr(gmail_api, "create_draft", REAL_CREATE)
    return made


def test_a_decision_that_died_after_it_was_applied_is_retried_exactly_once(
        agent_env, gmail, monkeypatch):
    pg = agent_env.pg
    app_id, _ = _draft(agent_env, monkeypatch, jd=JD_WITH_EMAIL)
    made = kill_the_decision(agent_env, app_id, monkeypatch)
    assert taskqueue.get_task(made["task_id"])["status"] == "dead"
    app = store.get_application(app_id)
    assert app["status"] == "ready_to_apply" and "503" in app["error"]
    assert (app["last_decision"]["decision"], app["last_decision"]["state"]) == (
        "approve", "failed")
    [failed] = decisions.failed_decisions()
    assert (failed["application_id"], failed["decision"], failed["task_id"]) == (
        app_id, "approve", made["task_id"])
    from backend.ui.views.inbox_lines import failed_decision_line
    assert failed_decision_line(failed).startswith(
        "AI Engineer — TestCo: your approve of version 1 did not finish "
        "(status ready_to_apply): RuntimeError: Gmail answered 503")
    assert gmail.drafts() == []

    retry = decisions.retry_decision(app_id)
    assert (retry["approval_id"], retry["retry"]) == (made["approval_id"], 1)
    task = taskqueue.get_task(retry["task_id"])
    assert task["idempotency_key"] == f"decision:{made['approval_id']}:retry:1"
    with pytest.raises(decisions.DecisionConflict, match="being applied right now"):
        decisions.retry_decision(app_id)

    run = _decision_worker().run_once()
    assert run.outcome == "succeeded", run.error
    result = taskqueue.get_task(retry["task_id"])["result"]
    assert (result["outcome"], result["retry"], result["status"]) == (
        "continued", 1, "email_drafted")
    app = store.get_application(app_id)
    assert (app["status"], app["error"]) == ("email_drafted", None)
    [draft] = gmail.drafts()
    actions = {a["action"]: a for a in decisions.list_actions(app_id)}
    assert actions["gmail_draft"]["status"] == "done"
    assert actions["gmail_draft"]["external_id"] == draft["id"]
    assert actions["packet"]["status"] == "done"
    assert _count(pg, "SELECT COUNT(*) FROM events WHERE event_type = 'approved'") == 1
    assert _count(pg, "SELECT COUNT(*) FROM application_artifacts WHERE kind = 'packet'") == 1
    assert sum(agent_env.llm.calls.values()) == 0                  # no LLM call
    assert gmail.send_attempts() == []
    assert decisions.failed_decisions() == []
    with pytest.raises(decisions.DecisionConflict, match="did not fail"):
        decisions.retry_decision(app_id)


def test_a_retry_that_dies_again_can_be_retried_again(agent_env, gmail, monkeypatch):
    app_id, _ = _draft(agent_env, monkeypatch, jd=JD_WITH_EMAIL)
    made = kill_the_decision(agent_env, app_id, monkeypatch)
    first = decisions.retry_decision(app_id)
    monkeypatch.setattr(gmail_api, "create_draft",
                        lambda m: (_ for _ in ()).throw(RuntimeError("still down")))
    worker = _decision_worker()
    for _ in range(decisions.DECISION_MAX_ATTEMPTS):
        _make_due(agent_env.pg)
        assert worker.run_once().outcome == "failed"
    monkeypatch.setattr(gmail_api, "create_draft", REAL_CREATE)
    assert "still down" in store.get_application(app_id)["error"]
    second = decisions.retry_decision(app_id)
    assert second["retry"] == 2
    assert taskqueue.get_task(second["task_id"])["idempotency_key"] == (
        f"decision:{made['approval_id']}:retry:2")
    assert _decision_worker().run_once().outcome == "succeeded"
    assert store.get_application(app_id)["status"] == "email_drafted"
    assert len(gmail.drafts()) == 1 and first["task_id"] != second["task_id"]


def test_nothing_to_retry_is_a_conflict(agent_env, gmail, monkeypatch):
    app_id, _ = _draft(agent_env, monkeypatch, jd=JD_WITH_EMAIL)
    with pytest.raises(decisions.DecisionConflict, match="no decision to retry"):
        decisions.retry_decision(app_id)
    decisions.submit_decision(app_id, action="approve", version=1)
    with pytest.raises(decisions.DecisionConflict, match="being applied"):
        decisions.retry_decision(app_id)                  # queued, not failed
    assert _decision_worker().run_once().outcome == "succeeded"
    with pytest.raises(decisions.DecisionConflict, match="did not fail"):
        decisions.retry_decision(app_id)
    with pytest.raises(decisions.ApplicationMissing):
        decisions.retry_decision(99999)


def test_a_decision_that_died_before_it_was_applied_is_decided_again(agent_env, monkeypatch):
    app_id, _ = _draft(agent_env, monkeypatch)
    def thread_unreachable(application_id, decision, ctx):
        raise RuntimeError("checkpointer down")
    monkeypatch.setattr(application_graph, "_resume", thread_unreachable)
    decisions.submit_decision(app_id, action="decline", version=1)
    worker = _decision_worker()
    for _ in range(decisions.DECISION_MAX_ATTEMPTS):
        _make_due(agent_env.pg)
        assert worker.run_once().outcome == "failed"
    monkeypatch.setattr(application_graph, "_resume", REAL_RESUME)
    assert decisions.list_approvals(app_id) == []                # removed: decide again
    with pytest.raises(decisions.DecisionConflict, match="no decision to retry"):
        decisions.retry_decision(app_id)
    decisions.submit_decision(app_id, action="decline", version=1)
    assert _decision_worker().run_once().outcome == "succeeded"
    assert store.get_application(app_id)["status"] == "declined"


def test_the_retry_endpoint(agent_env, gmail, monkeypatch, api_client):
    c = api_client()
    app_id, _ = _draft(agent_env, monkeypatch, jd=JD_WITH_EMAIL)
    assert c.post(f"/v1/applications/{app_id}/decision/retry").status_code == 409
    kill_the_decision(agent_env, app_id, monkeypatch)
    monkeypatch.setenv("API_TOKEN", "s3cret")
    assert c.post(f"/v1/applications/{app_id}/decision/retry").status_code == 401
    r = c.post(f"/v1/applications/{app_id}/decision/retry",
               headers={"Authorization": "Bearer s3cret"})
    assert r.status_code == 202 and r.json()["retry"] == 1 and r.json()["decision"] == "approve"
    assert c.post(f"/v1/applications/{app_id}/decision/retry",
                  headers={"Authorization": "Bearer s3cret"}).status_code == 409
    assert c.post("/v1/applications/99999/decision/retry",
                  headers={"Authorization": "Bearer s3cret"}).status_code == 404
