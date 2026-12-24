"""The claim verifier in the application graph, against a real Postgres:
unsupported claims mean needs_review and are stored per claim in the
validator reports, the API detail and the documents; the guard rejects a
model's fake quote; a resume that fell back to its original bullets is not
verified (no call); a person's edit takes the edited text's claims off."""
import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from backend.agent import application_graph, decisions, store   # noqa: E402
from backend.worker import Worker                 # noqa: E402

from test_agent_application_db import _dispatch_one   # noqa: E402

pytestmark = pytest.mark.db

UNSUPPORTED = {"claims": [
    {"id": "p3", "claim": "available to start immediately", "category": "availability",
     "label": "UNSUPPORTED", "evidence_quote": ""}]}


def _draft(env, monkeypatch):
    [app_id] = _dispatch_one(env, monkeypatch)
    env.llm.calls.clear()
    run = Worker({"application": application_graph.run_application_task},
                 lease_s=30).run_once()
    assert run.outcome == "succeeded", run.error
    return app_id, store.get_application(app_id), {
        a["kind"]: a for a in store.get_artifacts(app_id)}


def test_an_unsupported_claim_means_needs_review_and_is_stored(agent_env, monkeypatch, api_client):
    agent_env.llm.on("verify_letter_claims", lambda prompt, answer: UNSUPPORTED)
    app_id, app, artifacts = _draft(agent_env, monkeypatch)
    assert (app["status"], app["needs_review"]) == ("awaiting_approval", True)
    letter = artifacts["cover_letter_docx"]["report"]
    assert letter["ok"] is False and letter["paragraphs"] == []      # no deterministic flag
    [claim] = letter["claims"]
    assert (claim["id"], claim["label"], claim["category"]) == (
        "p3", "UNSUPPORTED", "availability")
    assert artifacts["cover_letter_txt"]["report"] == letter
    assert artifacts["resume_docx"]["report"]["claims"] == []         # the fake: no claims
    calls = {k: agent_env.llm.calls[k] for k in (
        "extract_requirements", "tailor_resume", "verify_resume_claims", "cover_letter",
        "verify_letter_claims")}
    assert calls == dict.fromkeys(calls, 1)                           # one call per node

    detail = api_client().get(f"/v1/applications/{app_id}").json()
    assert detail["needs_review"] is True
    assert detail["validator"]["cover_letter"]["claims"] == letter["claims"]
    assert detail["documents"]["claims"]["cover_letter"] == letter["claims"]
    # The response models drop and rename nothing: every report is as stored.
    assert {a["kind"]: a["report"] for a in detail["artifacts"]} == {
        kind: a["report"] for kind, a in artifacts.items()}


def test_the_guard_turns_a_fake_quote_into_unsupported(agent_env, monkeypatch):
    agent_env.llm.on("verify_resume_claims", lambda prompt, answer: {"claims": [
        {"id": "r1.1", "claim": "served 10,000 clinicians", "category": "metric",
         "label": "SUPPORTED", "evidence_quote": "served 10,000 clinicians daily"}]})
    _, app, artifacts = _draft(agent_env, monkeypatch)
    [claim] = artifacts["resume_docx"]["report"]["claims"]
    assert (claim["model_label"], claim["label"]) == ("SUPPORTED", "UNSUPPORTED")
    assert claim["reason"] == "the quote is not in the profile (verbatim)"
    assert app["needs_review"] is True


def test_a_resume_that_fell_back_everywhere_is_not_verified(agent_env, monkeypatch):
    def fabricate(prompt, answer):
        return {**answer, "projects": [{"title": p["title"],
                                        "tailored_bullets": ["Deployed it on Databricks."]}
                                       for p in answer["projects"]]}
    agent_env.llm.on("tailor_resume", fabricate)
    _, app, artifacts = _draft(agent_env, monkeypatch)
    assert all(not p["ok"] for p in artifacts["resume_docx"]["report"]["projects"])
    assert agent_env.llm.calls["verify_resume_claims"] == 0           # nothing tailored left
    assert agent_env.llm.calls["verify_letter_claims"] == 1


def test_an_edit_takes_the_edited_letters_claims_off(agent_env, monkeypatch):
    agent_env.llm.on("verify_letter_claims", lambda prompt, answer: UNSUPPORTED)
    app_id, app, _ = _draft(agent_env, monkeypatch)
    state = application_graph.current_state(app_id)
    paragraphs = list(state["paragraphs"])
    paragraphs[-1] = "Thank you for your time."
    decisions.submit_decision(app_id, action="edit", version=1,
                              edits={"cover_letter_paragraphs": paragraphs})
    run = Worker({decisions.DECISION_KIND: application_graph.run_decision_task},
                 lease_s=30).run_once()
    assert run.outcome == "succeeded", run.error
    app = store.get_application(app_id)
    assert (app["version"], app["needs_review"]) == (2, False)
    letter = {a["kind"]: a for a in store.get_artifacts(app_id)}["cover_letter_docx"]["report"]
    assert letter == {"ok": True, "paragraphs": [], "claims": []}
    assert agent_env.llm.calls["verify_letter_claims"] == 1           # the edit made no call
