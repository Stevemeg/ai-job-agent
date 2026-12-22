"""Phase 8 B.4 without a database: the JSON and text log formats, the
log context, and /metrics, /readyz with no database configured."""
import io
import json
import logging

import pytest

from backend.ops import logs


@pytest.fixture
def root_logging():
    root = logging.getLogger()
    handlers, level = list(root.handlers), root.level
    yield
    for h in list(root.handlers):
        root.removeHandler(h)
    for h in handlers:
        root.addHandler(h)
    root.setLevel(level)


def _lines(buf):
    return [json.loads(line) for line in buf.getvalue().splitlines()]


def test_json_lines_carry_level_logger_message_and_context(root_logging):
    buf = io.StringIO()
    logs.configure("DEBUG", "json", stream=buf)
    log = logging.getLogger("backend.test")
    log.info("plain %s", "message")
    with logs.log_context(task_id=5, kind="application", application_id=9,
                          thread_id="application:9"):
        log.warning("inside")
        with logs.log_context(kind="override"):
            log.debug("nested")
    try:
        raise ValueError("boom")
    except ValueError:
        log.exception("failed")
    plain, inside, nested, failed = _lines(buf)
    assert set(plain) == {"ts", "level", "logger", "msg"} and plain["msg"] == "plain message"
    assert plain["ts"].endswith("Z")
    assert inside == {**inside, "level": "WARNING", "task_id": 5, "kind": "application",
                      "application_id": 9, "thread_id": "application:9"}
    assert nested["kind"] == "override" and nested["task_id"] == 5
    assert "ValueError: boom" in failed["exc"] and "task_id" not in failed


def test_extra_fields_win_and_the_text_format_shows_the_context(root_logging):
    buf = io.StringIO()
    logs.configure("INFO", "text", stream=buf)
    with logs.log_context(task_id=1):
        logging.getLogger("t").info("hello", extra={"application_id": 3})
    line = buf.getvalue().strip()
    assert line.endswith("INFO t: hello [task_id=1 application_id=3]")


def test_configure_rejects_unknown_formats(monkeypatch):
    monkeypatch.setenv("LOG_FORMAT", "xml")
    with pytest.raises(ValueError):
        logs.configure()


def test_metrics_and_readiness_without_a_database():
    from fastapi.testclient import TestClient
    from backend.api.app import app
    c = TestClient(app)
    r = c.get("/metrics")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith("text/plain; version=0.0.4")
    assert r.text.splitlines()[-1] == "aja_up 0"
    r = c.get("/readyz")
    assert r.status_code == 503
    body = r.json()                                       # a problem, with the checks
    assert body["detail"] == "Not ready: database."
    assert (body["ready"], body["checks"]) == (False, {"database": {
        "ok": False, "error": "no database configured (DATABASE_URL or DB_HOST)"}})
