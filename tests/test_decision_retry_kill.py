"""Phase 8 B.2 under a real kill: an approval whose task died after it was
applied (Gmail down on every attempt) is re-driven with retry_decision(),
and the worker running the retry is killed (SIGKILL on POSIX,
TerminateProcess on Windows) after Gmail created the draft and before the
action row was marked done. A second worker reclaims the retry once the
lease lapses, finds the draft by its Message-ID, and finishes: exactly one
draft, the application email_drafted with its error cleared, one approved
event, no LLM call, nothing sent. Real subprocesses and Postgres; Gmail is
the file-backed fake HTTP layer. Run with -s for the trace."""
import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend import taskqueue                     # noqa: E402
from backend.agent import decisions, store        # noqa: E402
from backend.integrations import gmail_auth       # noqa: E402
from backend.llm.fake_provider import read_call_log   # noqa: E402
from _fake_gmail import FakeGmailSession          # noqa: E402

from test_agent_approval_db import JD_WITH_EMAIL, _draft   # noqa: E402
from test_decision_retry_db import kill_the_decision      # noqa: E402

pytestmark = pytest.mark.db

ROOT = Path(__file__).resolve().parents[1]
HARNESS = ROOT / "tests" / "_decision_worker_harness.py"
LEASE_S = 2.0


def _spawn(env, log_path, args):
    log = open(log_path, "w", encoding="utf-8")
    proc = subprocess.Popen([sys.executable, str(HARNESS), *args], cwd=ROOT, env=env,
                            stdout=log, stderr=subprocess.STDOUT)
    proc._log = log
    return proc


def _finish(proc, timeout):
    try:
        return proc.wait(timeout=timeout)
    finally:
        proc._log.close()


def _gmail_action(pg, app_id):
    with pg.connect() as conn:
        return conn.execute(text(
            "SELECT status, external_id, message_id FROM application_actions "
            "WHERE application_id = :a AND action = 'gmail_draft'"),
            {"a": app_id}).mappings().first()


def test_a_retry_killed_after_gmail_create_still_leaves_exactly_one_draft(
        agent_env, monkeypatch, tmp_path):
    pg = agent_env.pg
    mailbox_path, marker = tmp_path / "mailbox.json", tmp_path / "created.marker"
    mailbox = FakeGmailSession(mailbox_path)
    monkeypatch.setenv("GMAIL_CREDENTIALS_FILE", str(tmp_path / "client.json"))
    monkeypatch.setattr(gmail_auth, "authorized_session", lambda: mailbox)

    app_id, _ = _draft(agent_env, monkeypatch, jd=JD_WITH_EMAIL)
    made = kill_the_decision(agent_env, app_id, monkeypatch)
    dead = taskqueue.get_task(made["task_id"])
    app = store.get_application(app_id)
    assert dead["status"] == "dead" and app["status"] == "ready_to_apply"
    assert _gmail_action(pg, app_id)["status"] == "failed" and mailbox.drafts() == []
    retry = decisions.retry_decision(app_id)
    print(f"\n[retry-kill] approval {made['approval_id']}: task {made['task_id']} dead after "
          f"{dead['attempts']} attempts ({app['error']}); retry task {retry['task_id']} "
          f"queued as {taskqueue.get_task(retry['task_id'])['idempotency_key']}")

    llm_log = tmp_path / "llm.jsonl"
    with pg.connect() as conn:
        schema = conn.execute(text("SELECT current_schema()")).scalar()
    env = {k: v for k, v in os.environ.items()
           if k not in ("FAKE_LLM_SLEEP", "FAKE_LLM_RAISE")}
    env.update(PGOPTIONS=f"-csearch_path={schema}", PYTHONUNBUFFERED="1",
               LLM_PROVIDER="fake", FAKE_LLM_LOG=str(llm_log),
               GMAIL_CREDENTIALS_FILE=str(tmp_path / "client.json"))
    args = ["--apps-dir", str(agent_env.apps), "--mailbox", str(mailbox_path),
            "--lease", str(LEASE_S)]

    # Worker A runs the retry: Gmail creates the draft, then A is killed.
    proc_a = _spawn(env, tmp_path / "worker_a.log", args + ["--hold-after-create", str(marker)])
    deadline = time.monotonic() + 90
    while not marker.exists():
        assert proc_a.poll() is None, (tmp_path / "worker_a.log").read_text()
        assert time.monotonic() < deadline, "worker A never created the draft"
        time.sleep(0.05)
    time.sleep(LEASE_S)
    with pg.connect() as conn:
        worker_a = conn.execute(text("SELECT locked_by FROM tasks WHERE id = :i"),
                                {"i": retry["task_id"]}).scalar()
    proc_a.kill()
    code_a = _finish(proc_a, 30)
    if os.name == "posix":
        assert code_a == -signal.SIGKILL
    assert len(mailbox.drafts()) == 1
    assert _gmail_action(pg, app_id)["external_id"] is None          # not recorded yet
    print(f"[retry-kill] worker A {worker_a} killed (exit {code_a}) after Gmail create "
          f"returned: drafts {[d['id'] for d in mailbox.drafts()]}, action row "
          f"{dict(_gmail_action(pg, app_id))}")

    # Worker B reclaims the retry once A's lease lapses, and finds the draft.
    requests_before_b = len(mailbox.requests())
    proc_b = _spawn(env, tmp_path / "worker_b.log", args)
    code_b = _finish(proc_b, 120)
    assert code_b == 0, (tmp_path / "worker_b.log").read_text(encoding="utf-8")
    done = taskqueue.get_task(retry["task_id"])
    action = _gmail_action(pg, app_id)
    drafts = mailbox.drafts()
    app = store.get_application(app_id)
    b_requests = [m for m, _, _ in mailbox.requests()[requests_before_b:]]
    with pg.connect() as conn:
        approved = conn.execute(text(
            "SELECT count(*) FROM events WHERE event_type = 'approved'")).scalar()
    print(f"[retry-kill] worker B {done['locked_by']} (exit {code_b}): retry task "
          f"{done['status']} after {done['attempts']} attempts, outcome "
          f"{done['result']['outcome']}; B's Gmail calls {b_requests}")
    print(f"[retry-kill] drafts {[d['id'] for d in drafts]}, action {dict(action)}, "
          f"application {app['status']} error={app['error']!r}, approved events {approved}, "
          f"LLM calls {dict(read_call_log(llm_log))}, sends {mailbox.send_attempts()}")

    assert done["status"] == "succeeded" and done["attempts"] == 2
    assert done["locked_by"] != worker_a
    assert f"lease expired (worker {worker_a}, attempt 1/3)" in done["last_error"]
    assert done["result"]["retry"] == 1
    assert len(drafts) == 1                                          # EXACTLY one draft
    assert action["status"] == "done" and action["external_id"] == drafts[0]["id"]
    assert all(m == "GET" for m in b_requests)                       # B created nothing
    assert (app["status"], app["error"]) == ("email_drafted", None)
    assert approved == 1
    assert sum(read_call_log(llm_log).values()) == 0
    assert mailbox.send_attempts() == []
    assert taskqueue.get_task(made["task_id"])["status"] == "dead"   # history kept
    assert decisions.failed_decisions() == []
