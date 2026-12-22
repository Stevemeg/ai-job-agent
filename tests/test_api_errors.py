"""One error format (ADR-002 section 7): every error the API answers is
application/problem+json with a string `detail`, and structured data sits
in top-level members."""
import json

import pytest

pytest.importorskip("fastapi")
from fastapi.testclient import TestClient          # noqa: E402

from backend.api import limits, problems           # noqa: E402
from backend.api.app import app                    # noqa: E402

BASE = {"type", "title", "status", "detail"}


def assert_problem(r, status, *members):
    assert r.status_code == status, r.text
    assert r.headers["content-type"] == problems.PROBLEM_JSON
    body = r.json()
    assert set(body) == BASE | set(members), body
    assert isinstance(body["detail"], str) and body["detail"]
    assert body["status"] == status and body["type"] == "about:blank"
    return body


@pytest.fixture
def c():
    return TestClient(app, raise_server_exceptions=False)


def test_the_routers_own_404_and_405_are_problems(c):
    assert assert_problem(c.get("/v1/nope"), 404)["title"] == "Not Found"
    r = c.delete("/healthz")
    assert_problem(r, 405)
    assert "GET" in r.headers["allow"]


def test_an_unhandled_error_is_a_500_that_says_nothing_about_it(c, monkeypatch):
    from backend.ops import metrics

    def broken():
        raise RuntimeError("password=hunter2 at C:/secret/path")
    monkeypatch.setattr(metrics, "render", broken)
    body = assert_problem(c.get("/metrics"), 500)
    assert body["detail"] == problems.INTERNAL_ERROR
    assert "hunter2" not in json.dumps(body) and "RuntimeError" not in json.dumps(body)


def test_validation_errors_carry_loc_msg_and_type_only(c):
    body = assert_problem(c.post("/v1/tracker/events", json={
        "company": "X", "title": "Y", "event_type": "sekrit-value"}), 422, "errors")
    assert [set(e) for e in body["errors"]] == [{"loc", "msg", "type"}]
    assert body["errors"][0]["loc"] == ["body", "event_type"]
    assert "body.event_type" in body["detail"]
    assert "sekrit-value" not in json.dumps(body)          # the input is never echoed


@pytest.mark.parametrize("content", [b'{"company": "sekrit-value', b'"sekrit-value"'])
def test_a_malformed_body_is_not_echoed(c, content):
    r = c.post("/v1/tracker/events", content=content,
               headers={"content-type": "application/json"})
    assert "sekrit-value" not in json.dumps(assert_problem(r, 422, "errors"))


def test_many_validation_errors_stay_one_readable_line(c):
    body = assert_problem(c.put("/v1/profile", json={
        "name": 1, "email": 1, "phone": 1, "skills": 1, "education": 1}), 422, "errors")
    assert len(body["errors"]) == 5 and body["detail"].endswith("and 2 more.")


def test_a_flagged_edit_puts_its_flags_next_to_a_string_detail(c, monkeypatch):
    from backend.agent import decisions
    from backend.database import corpus
    from backend.services import ranking
    flags = [{"document": "cover_letter", "paragraph": 2, "flags": ["Kafka"]}]

    def flagged(*_a, **_k):
        raise decisions.FlaggedEdit(flags)
    monkeypatch.setattr(ranking, "queue_configured", lambda: True)
    monkeypatch.setattr(corpus, "require_database", lambda: None)
    monkeypatch.setattr(decisions, "submit_decision", flagged)
    body = assert_problem(c.post("/v1/applications/1/decision", json={
        "action": "edit", "version": 1, "edits": {}}), 422, "flags")
    assert body["flags"] == flags and "acknowledge_flags" in body["detail"]


def test_readyz_503_is_a_problem_that_keeps_the_checks(c):
    body = assert_problem(c.get("/readyz"), 503, "ready", "checks")
    assert body["ready"] is False and body["checks"]["database"]["ok"] is False
    assert body["detail"] == "Not ready: database."


def test_an_oversized_body_is_a_413_whether_or_not_its_length_is_declared(c, monkeypatch):
    big = b"x" * (limits.MAX_BODY_BYTES + 1)
    headers = {"content-type": "application/json"}
    assert_problem(c.post("/v1/tracker/events", content=big, headers=headers), 413)

    def chunks():
        for start in range(0, len(big), 1 << 20):
            yield big[start:start + (1 << 20)]
    assert_problem(c.post("/v1/tracker/events", content=chunks(), headers=headers), 413)
