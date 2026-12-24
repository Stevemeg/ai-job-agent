"""POST /v1/applications/{id}/retry: a failed draft is re-driven from its
last checkpoint, and no LLM call that finished runs again -- in-process and
after real kills (SIGKILL on POSIX, TerminateProcess on Windows) that used
up every attempt. Run with -s for the trace."""
import os
import signal
import subprocess
import sys
import threading
import time
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                            # noqa: E402

from backend.agent import application_graph, run_graph, store   # noqa: E402
from backend.database import corpus                    # noqa: E402
from backend.llm.fake_provider import read_call_log    # noqa: E402
from backend.worker import Worker                      # noqa: E402

pytestmark = pytest.mark.db

ROOT = Path(__file__).resolve().parents[1]
HARNESS = ROOT / "tests" / "_agent_worker_harness.py"
LEASE_S = 2.0
STEPS = ("extract_requirements", "tailor_resume", "verify_resume_claims", "cover_letter",
         "verify_letter_claims")


def _dispatched(monkeypatch):
    corpus.upsert_jobs([{"title": "AI Engineer", "company": "TestCo",
                         "location": "Bengaluru, India", "tags": [], "seniority": "Junior",
                         "clean_description": "Build RAG pipelines with FAISS and LLMs.",
                         "apply_link": "https://x/1", "source": "ats"}])
    monkeypatch.setenv("AGENT_MIN_SCORE", "0")
    run_graph.request_agent_run(trigger="api")
    assert Worker({run_graph.AGENT_RUN_KIND: run_graph.run_agent_run_task},
                  lease_s=30).run_once().outcome == "succeeded"
    [app] = store.list_applications()
    return app["id"]


def _worker():
    return Worker({"application": application_graph.run_application_task}, lease_s=30)


def _make_due(pg):
    with pg.begin() as conn:                               # skip the backoff
        conn.execute(text("UPDATE tasks SET run_after = now() WHERE status = 'queued'"))


def _fail_every_attempt(agent_env, step):
    def broken(prompt, answer):
        raise RuntimeError("the LLM is down")
    agent_env.llm.on(step, broken)
    for _ in range(store.APPLICATION_MAX_ATTEMPTS):
        _make_due(agent_env.pg)
        assert _worker().run_once() is not None


def test_a_failed_draft_resumes_where_it_failed(agent_env, monkeypatch, api_client):
    c = api_client()
    app_id = _dispatched(monkeypatch)
    url = f"/v1/applications/{app_id}/retry"
    r = c.post(url)
    assert r.status_code == 409 and "is queued" in r.json()["detail"]
    _fail_every_attempt(agent_env, "cover_letter")
    failed = c.get(f"/v1/applications/{app_id}").json()
    assert failed["status"] == "failed" and "the LLM is down" in failed["error"]
    assert (failed["task"]["state"], failed["task"]["attempts"]) == ("failed", 3)
    before = {s: agent_env.llm.calls[s] for s in STEPS}
    assert (before["tailor_resume"], before["cover_letter"]) == (1, 3)

    r = c.post(url)
    assert r.status_code == 202 and r.json()["retry"] == 1
    queued = c.get(f"/v1/applications/{app_id}").json()
    assert (queued["status"], queued["error"]) == ("queued", None)
    assert queued["task"]["task_id"] == r.json()["task_id"]        # the retry's, not the dead one's
    assert c.post(url).status_code == 409                           # once is enough

    seen = []
    agent_env.llm.on("cover_letter",
                     lambda prompt, answer: seen.append(store.get_application(app_id)["status"])
                     or answer)
    assert _worker().run_once().outcome == "succeeded"
    assert seen == ["drafting"]                                     # visible as in progress
    after = {s: agent_env.llm.calls[s] for s in STEPS}
    assert after == {**before, "cover_letter": 4, "verify_letter_claims": 1}
    done = c.get(f"/v1/applications/{app_id}").json()
    assert (done["status"], done["version"], done["error"]) == ("awaiting_approval", 1, None)
    assert "awaiting_approval" in c.post(url).json()["detail"]
    assert c.post("/v1/applications/999999/retry").status_code == 404


def test_a_retry_that_fails_can_be_retried_again(agent_env, monkeypatch, api_client):
    c = api_client()
    app_id = _dispatched(monkeypatch)
    _fail_every_attempt(agent_env, "cover_letter")
    assert c.post(f"/v1/applications/{app_id}/retry").json()["retry"] == 1
    _fail_every_attempt(agent_env, "cover_letter")
    assert store.get_application(app_id)["status"] == "failed"
    second = c.post(f"/v1/applications/{app_id}/retry").json()
    assert second["retry"] == 2
    assert store.application_task(app_id)["id"] == second["task_id"]


def test_two_retries_at_once_create_one_task(agent_env, monkeypatch, api_client):
    c = api_client()
    app_id = _dispatched(monkeypatch)
    _fail_every_attempt(agent_env, "extract_requirements")
    codes, barrier = [], threading.Barrier(6)

    def retry():
        barrier.wait(10)
        codes.append(c.post(f"/v1/applications/{app_id}/retry").status_code)
    threads = [threading.Thread(target=retry) for _ in range(6)]
    [t.start() for t in threads]
    [t.join(30) for t in threads]
    assert sorted(codes) == [202] + [409] * 5
    with agent_env.pg.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM tasks WHERE kind = 'application' "
                                 "AND status = 'queued'")).scalar() == 1


def test_a_retry_after_real_kills_repeats_no_finished_llm_call(agent_env, monkeypatch,
                                                               api_client, tmp_path):
    """Three workers in a row are killed inside cover_letter, which uses up
    the task's attempts. The retry finishes from the last checkpoint."""
    c, pg = api_client(), agent_env.pg
    app_id = _dispatched(monkeypatch)
    first_task = store.application_task(app_id)["id"]
    llm_log, render_log = tmp_path / "llm.jsonl", tmp_path / "render.log"
    with pg.connect() as conn:
        schema = conn.execute(text("SELECT current_schema()")).scalar()
    env = {k: v for k, v in os.environ.items() if k not in ("FAKE_LLM_SLEEP", "FAKE_LLM_RAISE")}
    env.update(PGOPTIONS=f"-csearch_path={schema}", PYTHONUNBUFFERED="1", LLM_PROVIDER="fake",
               FAKE_LLM_LOG=str(llm_log))
    args = [sys.executable, str(HARNESS), "--profile-file", str(agent_env.profile_file),
            "--apps-dir", str(agent_env.apps), "--render-log", str(render_log),
            "--lease", str(LEASE_S)]

    def spawn(name, **extra):
        log = open(tmp_path / f"{name}.log", "w", encoding="utf-8")
        return subprocess.Popen(args, cwd=ROOT, env={**env, **extra}, stdout=log,
                                stderr=subprocess.STDOUT), log

    print()
    for attempt in range(1, store.APPLICATION_MAX_ATTEMPTS + 1):
        proc, log = spawn(f"killed{attempt}", FAKE_LLM_SLEEP="cover_letter=120")
        deadline = time.monotonic() + 90
        while read_call_log(llm_log)["cover_letter"] < attempt:
            assert proc.poll() is None, (tmp_path / f"killed{attempt}.log").read_text()
            assert time.monotonic() < deadline, "the worker never reached cover_letter"
            time.sleep(0.05)
        proc.kill()                                        # SIGKILL / TerminateProcess
        code = proc.wait(30)
        log.close()
        if os.name == "posix":
            assert code == -signal.SIGKILL
        task = store.application_task(app_id)
        print(f"[retry-kill] attempt {attempt}: worker killed (exit {code}) in cover_letter; "
              f"task {task['id']} {task['status']} {task['attempts']}/{task['max_attempts']}; "
              f"llm calls {dict(read_call_log(llm_log))}")

    # The next worker to look finds the lease expired and no attempts left.
    deadline = time.monotonic() + 30
    while store.get_application(app_id)["status"] != "failed":
        assert time.monotonic() < deadline
        assert _worker().run_once() is None
        time.sleep(0.2)
    failed = c.get(f"/v1/applications/{app_id}").json()
    print(f"[retry-kill] application {app_id}: {failed['status']} ({failed['error']}); task "
          f"{first_task} {store.application_task(app_id)['status']}")
    before = dict(read_call_log(llm_log))
    assert before == {"extract_requirements": 1, "tailor_resume": 1, "verify_resume_claims": 1,
                      "cover_letter": 3}

    retry = c.post(f"/v1/applications/{app_id}/retry")
    assert retry.status_code == 202, retry.text
    proc, log = spawn("retry")
    code = proc.wait(120)
    log.close()
    assert code == 0, (tmp_path / "retry.log").read_text(encoding="utf-8")
    after = dict(read_call_log(llm_log))
    done = c.get(f"/v1/applications/{app_id}").json()
    print(f"[retry-kill] POST /retry -> 202 {retry.json()}")
    print(f"[retry-kill] a new worker finished it: {done['status']} v{done['version']}, "
          f"error={done['error']}; llm calls {after}")
    assert after == {**before, "cover_letter": 4, "verify_letter_claims": 1}
    assert (done["status"], done["version"], done["error"]) == ("awaiting_approval", 1, None)
    assert len(render_log.read_text(encoding="utf-8").split("\n")) - 1 == 3    # rendered once
    with pg.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM events WHERE event_type = 'drafted'")
                            ).scalar() == 1
