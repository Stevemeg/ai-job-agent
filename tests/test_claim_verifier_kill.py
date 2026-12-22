"""A worker killed inside verify_letter_claims (the claim verifier's letter
call) is resumed by another worker from the last checkpoint: every LLM call
that finished -- including verify_resume_claims -- runs exactly once in
total; only the killed call runs again. Real subprocesses, a real kill
(SIGKILL on POSIX, TerminateProcess on Windows), real Postgres."""
import os
import signal
import time

import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend.agent import application_graph, checkpoint, run_graph, store  # noqa: E402
from backend.database import corpus               # noqa: E402
from backend.llm.fake_provider import read_call_log  # noqa: E402
from backend.worker import Worker                 # noqa: E402

from test_agent_kill import LEASE_S, _finish, _spawn, _task_row   # noqa: E402

pytestmark = pytest.mark.db


def test_a_kill_in_the_claim_verifier_repeats_no_finished_call(agent_env, monkeypatch,
                                                                tmp_path):
    pg = agent_env.pg
    corpus.upsert_jobs([{"title": "AI Engineer", "company": "TestCo",
                         "location": "Bengaluru, India", "tags": [], "seniority": "Junior",
                         "clean_description": "Build RAG pipelines with FAISS and LLMs.",
                         "apply_link": "https://x/1", "source": "ats"}])
    monkeypatch.setenv("AGENT_MIN_SCORE", "0")
    run_graph.request_agent_run(trigger="api")
    assert Worker({run_graph.AGENT_RUN_KIND: run_graph.run_agent_run_task},
                  lease_s=30).run_once().outcome == "succeeded"
    [app] = store.list_applications()
    app_id, task_id = app["id"], store.application_task(app["id"])["id"]

    llm_log, render_log = tmp_path / "llm.jsonl", tmp_path / "render.log"
    with pg.connect() as conn:
        schema = conn.execute(text("SELECT current_schema()")).scalar()
    env = {k: v for k, v in os.environ.items()
           if k not in ("FAKE_LLM_SLEEP", "FAKE_LLM_RAISE")}
    env.update(PGOPTIONS=f"-csearch_path={schema}", PYTHONUNBUFFERED="1",
               LLM_PROVIDER="fake", FAKE_LLM_LOG=str(llm_log))
    args = ["--profile-file", str(agent_env.profile_file), "--apps-dir",
            str(agent_env.apps), "--render-log", str(render_log), "--lease", str(LEASE_S)]

    proc_a = _spawn({**env, "FAKE_LLM_SLEEP": "verify_letter_claims=120"},
                    tmp_path / "worker_a.log", args)
    deadline = time.monotonic() + 90
    while read_call_log(llm_log)["verify_letter_claims"] < 1:
        assert proc_a.poll() is None, (tmp_path / "worker_a.log").read_text()
        assert time.monotonic() < deadline, "worker A never reached verify_letter_claims"
        time.sleep(0.05)
    time.sleep(LEASE_S)
    worker_a = _task_row(pg, task_id)["locked_by"]
    proc_a.kill()
    code_a = _finish(proc_a, 30)
    if os.name == "posix":
        assert code_a == -signal.SIGKILL
    with checkpoint.open_checkpointer() as saver:
        graph = application_graph.build_application_graph().compile(checkpointer=saver)
        snap = graph.get_state(checkpoint.thread_config(store.application_thread(app_id)))
    print(f"\n[kill] worker A killed in verify_letter_claims; checkpoint next={snap.next}; "
          f"llm calls so far={dict(read_call_log(llm_log))}")
    assert snap.next == ("verify_letter_claims",)
    assert "resume_claims" in snap.values and "letter_claims" not in snap.values
    assert not render_log.exists()

    proc_b = _spawn(env, tmp_path / "worker_b.log", args)
    code_b = _finish(proc_b, 120)
    assert code_b == 0, (tmp_path / "worker_b.log").read_text(encoding="utf-8")
    done = _task_row(pg, task_id)
    calls = read_call_log(llm_log)
    print(f"[kill] llm calls per step across both workers: {dict(calls)}")
    assert done["status"] == "succeeded" and done["attempts"] == 2
    assert done["locked_by"] != worker_a
    assert calls["extract_requirements"] == 1
    assert calls["tailor_resume"] == 1
    assert calls["verify_resume_claims"] == 1          # finished before the kill: kept
    assert calls["cover_letter"] == 1
    assert calls["verify_letter_claims"] == 2          # killed once, then finished
    assert store.get_application(app_id)["status"] == "awaiting_approval"
