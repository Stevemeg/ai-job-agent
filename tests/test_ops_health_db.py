"""Phase 8 B.3 / B.4 against a real Postgres: process heartbeats, GET
/readyz (database, worker, scheduler leader, queue lag), the worker's and
the scheduler's heartbeat rows, task log context, and GET /metrics."""
import io
import json
import logging
import random
import threading
import time
from datetime import datetime, timezone

import pytest

pytest.importorskip("sqlalchemy")

from sqlalchemy import text                       # noqa: E402

from backend import taskqueue                     # noqa: E402
from backend.api.schemas import SchedulerHealth  # noqa: E402
from backend.database import db                   # noqa: E402
from backend.ops import health, heartbeat, logs, metrics   # noqa: E402
from backend.worker import Worker                 # noqa: E402

pytestmark = pytest.mark.db


def _wait(predicate, timeout=20.0, what="condition"):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.05)
    pytest.fail(f"timed out waiting for {what}")


def _age(pg, process_id, seconds):
    with pg.begin() as conn:
        conn.execute(text("UPDATE process_heartbeats SET last_seen_at = now() - "
                          "make_interval(secs => :s) WHERE process_id = :p"),
                     {"s": seconds, "p": process_id})


@pytest.fixture
def root_logging():
    """Tests that call logs.configure() get the root logger back after."""
    root = logging.getLogger()
    handlers, level = list(root.handlers), root.level
    yield
    for h in list(root.handlers):
        root.removeHandler(h)
    for h in handlers:
        root.addHandler(h)
    root.setLevel(level)


# ---- heartbeats and readiness ---------------------------------------------------------------
def test_beats_upsert_one_row_per_process(pg):
    assert heartbeat.beat("h:1:a", "worker", state="idle", info={"kinds": ["rank"]})
    assert heartbeat.beat("h:1:a", "worker", state="running")
    [row] = heartbeat.recent("worker")
    assert (row["process_id"], row["state"], row["info"]) == ("h:1:a", "running", {})
    _age(pg, "h:1:a", 600)
    assert heartbeat.recent("worker", 120) == []
    assert heartbeat.beat("h:1:a", "worker", state="stopped")
    assert heartbeat.recent("worker", 120) == []          # stopped is not alive


def test_readiness_needs_a_worker_a_scheduler_leader_and_a_short_queue(pg, monkeypatch):
    ready, report = health.readiness()
    assert not ready
    checks = report["checks"]
    assert checks["database"] == {"ok": True}
    assert checks["worker"]["ok"] is False and checks["scheduler"]["ok"] is False
    assert checks["queue"]["ok"] is True and checks["queue"]["lag_s"] == 0
    assert checks["llm_budget"]["ok"] is True and checks["llm_budget"]["budget"] is None

    heartbeat.beat("h:1:w", "worker", state="idle")
    heartbeat.beat("h:2:s", "scheduler", state="standby")
    ready, report = health.readiness()
    assert not ready and report["checks"]["scheduler"]["alive"] == 1   # standby only
    heartbeat.beat("h:3:s", "scheduler", state="leader", is_leader=True)
    ready, report = health.readiness()
    assert ready, report
    assert report["checks"]["scheduler"]["leader"] == "h:3:s"

    # A worker silent for 3 minutes is gone.
    _age(pg, "h:1:w", 180)
    ready, report = health.readiness()
    assert not ready and report["checks"]["worker"]["alive"] == 0
    heartbeat.beat("h:1:w", "worker", state="idle")

    # A task due for longer than READY_MAX_QUEUE_LAG_S: the queue is stuck.
    task_id = taskqueue.enqueue("rank", {})
    with pg.begin() as conn:
        conn.execute(text("UPDATE tasks SET run_after = now() - interval '20 minutes' "
                          "WHERE id = :i"), {"i": task_id})
    ready, report = health.readiness()
    assert not ready
    assert report["checks"]["queue"]["ok"] is False
    assert report["checks"]["queue"]["lag_s"] >= 1199 and report["checks"]["queue"]["due"] == 1
    monkeypatch.setenv("READY_MAX_QUEUE_LAG_S", "3600")
    assert health.readiness()[0]


def test_the_readyz_and_healthz_endpoints(pg, api_client):
    c = api_client()
    r = c.get("/readyz")
    assert r.status_code == 503 and r.json()["checks"]["worker"]["ok"] is False
    heartbeat.beat("h:1:w", "worker", state="idle")
    heartbeat.beat("h:3:s", "scheduler", state="leader", is_leader=True)
    r = c.get("/readyz")
    assert r.status_code == 200 and r.json()["ready"] is True
    assert c.get("/healthz").json()["status"] == "ok"


def test_the_compose_healthcheck_cli_wants_this_hosts_process(pg, capsys):
    assert health.main(["worker"]) == 1
    heartbeat.beat("elsewhere:1:x", "worker", state="idle")
    with pg.begin() as conn:
        conn.execute(text("UPDATE process_heartbeats SET host = 'another-container'"))
    assert health.main(["worker"]) == 1                 # another container's worker
    heartbeat.beat("here:1:x", "worker", state="idle")
    assert health.main(["worker"]) == 0
    assert health.main(["scheduler"]) == 1
    assert health.main(["bogus"]) == 2


# ---- the worker and the scheduler beat -------------------------------------------------------
def test_a_running_worker_beats_with_its_state_and_stops_cleanly(pg, monkeypatch):
    monkeypatch.setenv("HEARTBEAT_INTERVAL_S", "0.1")
    started, release = threading.Event(), threading.Event()

    def slow(payload, ctx):
        started.set()
        release.wait(10)
        return {"ok": True}

    worker = Worker({"slow": slow}, lease_s=30, poll_min_s=0.05, poll_max_s=0.2)
    code = []
    t = threading.Thread(target=lambda: code.append(worker.run_forever()), daemon=True)
    t.start()

    def state():
        rows = heartbeat.recent("worker")
        return rows[0] if rows else None

    _wait(lambda: state() is not None and state()["state"] == "idle", what="idle beat")
    assert state()["process_id"] == worker.worker_id
    task_id = taskqueue.enqueue("slow", {})
    _wait(started.is_set, what="task start")
    _wait(lambda: state()["state"] == "running", what="running beat")
    assert state()["info"]["task"] == {"task_id": task_id, "kind": "slow"}
    release.set()
    _wait(lambda: taskqueue.get_task(task_id)["status"] == "succeeded", what="task done")
    worker.request_stop()
    t.join(15)
    assert code == [0]
    with pg.connect() as conn:
        assert conn.execute(text("SELECT state FROM process_heartbeats WHERE process_id = :p"),
                            {"p": worker.worker_id}).scalar() == "stopped"


def test_the_scheduler_leader_beats_as_leader(pg, monkeypatch):
    from backend import scheduler
    monkeypatch.setenv("HEARTBEAT_INTERVAL_S", "0.1")
    db.init_db()
    service = scheduler.SchedulerService(cron="0 3 * * *", lock_key=random.randint(1 << 24, 1 << 30),
                                         standby_retry_s=0.2, check_s=0.2)
    code = []
    t = threading.Thread(target=lambda: code.append(service.run()), daemon=True)
    t.start()
    _wait(lambda: any(r["is_leader"] for r in heartbeat.recent("scheduler")), what="leader")
    heartbeat.beat("h:1:w", "worker", state="idle")
    said = health.readiness()[1]["checks"]["scheduler"]
    assert said["leader"] == service.process_id
    # The next reading of the job boards, from the job it stored: 03:00 in
    # Kolkata. Not from this process's environment, which says otherwise.
    monkeypatch.setenv("SCAN_CRON", "0 17 * * *")
    said = SchedulerHealth.model_validate(health.components()["scheduler"])
    assert said.next_scan_at > datetime.now(timezone.utc)
    assert said.next_scan_at.strftime("%H:%M %Z") == "21:30 UTC"
    service.scheduler.pause_job(scheduler.JOB_ID)
    _wait(lambda: health.components()["scheduler"]["next_scan_at"] is None, what="paused")
    service.scheduler.resume_job(scheduler.JOB_ID)
    _wait(lambda: health.components()["scheduler"]["next_scan_at"], what="resumed")
    service.stop()
    t.join(15)
    assert code == [scheduler.EXIT_OK]
    with pg.connect() as conn:
        row = conn.execute(text("SELECT state, is_leader FROM process_heartbeats "
                                "WHERE process_id = :p"), {"p": service.process_id}).one()
    assert tuple(row) == ("stopped", False)
    assert health.components()["scheduler"]["next_scan_at"] is None


def test_a_heartbeat_without_the_next_scan_means_unknown(pg):
    db.init_db()
    assert SchedulerHealth.model_validate(health.components()["scheduler"]).next_scan_at is None
    heartbeat.beat("h:1:s", "scheduler", state="standby", info={"next_scan_at": None})
    heartbeat.beat("h:2:s", "scheduler", state="leader", is_leader=True)     # a v2 scheduler
    said = SchedulerHealth.model_validate(health.components()["scheduler"])
    assert said.ok and said.next_scan_at is None


# ---- log context -----------------------------------------------------------------------------
def test_every_log_line_of_a_task_carries_its_ids(pg, root_logging):
    buf = io.StringIO()
    logs.configure("INFO", "json", stream=buf)
    seen = []

    def handler(payload, ctx):
        logging.getLogger("backend.agent.test").info("drafting step")
        t = threading.Thread(target=lambda: logging.getLogger("x").info("other thread"))
        t.start()
        t.join()
        seen.append(logs.current_context())
        return None

    task_id = taskqueue.enqueue("application", {"application_id": 42})
    Worker({"application": handler}, lease_s=30).run_once()
    lines = [json.loads(line) for line in buf.getvalue().splitlines()]
    step = next(r for r in lines if r["msg"] == "drafting step")
    assert {k: step[k] for k in ("task_id", "kind", "application_id", "thread_id")} == {
        "task_id": task_id, "kind": "application", "application_id": 42,
        "thread_id": "application:42"}
    assert step["level"] == "INFO" and step["logger"] == "backend.agent.test"
    claimed = next(r for r in lines if "claimed by" in r["msg"])
    assert claimed["task_id"] == task_id
    # A thread started without the context does not get it; the context
    # is gone once the task is done.
    assert "task_id" not in next(r for r in lines if r["msg"] == "other thread")
    assert seen[0]["task_id"] == task_id and logs.current_context() == {}


def test_a_langgraph_node_logs_with_the_tasks_context(pg, root_logging):
    """The application graph's nodes run inside LangGraph's executor:
    the task's log fields still reach them."""
    from typing import TypedDict
    from langgraph.checkpoint.memory import InMemorySaver
    from langgraph.graph import END, START, StateGraph

    class S(TypedDict, total=False):
        n: int

    def node(state):
        logging.getLogger("backend.agent.node").info("inside the node")
        return {"n": 1}

    g = StateGraph(S)
    g.add_node("a", node)
    g.add_edge(START, "a")
    g.add_edge("a", END)
    graph = g.compile(checkpointer=InMemorySaver())
    buf = io.StringIO()
    logs.configure("INFO", "json", stream=buf)
    with logs.log_context(task_id=7, application_id=3, thread_id="application:3"):
        graph.invoke({}, {"configurable": {"thread_id": "t"}})
    line = next(json.loads(x) for x in buf.getvalue().splitlines() if "inside the node" in x)
    assert (line["task_id"], line["application_id"], line["thread_id"]) == (
        7, 3, "application:3")


# ---- metrics ----------------------------------------------------------------------------------
def _samples(body: str) -> dict:
    out = {}
    for line in body.splitlines():
        if line and not line.startswith("#"):
            name, _, value = line.rpartition(" ")
            out[name] = float(value)
    return out


def test_metrics_cover_the_queue_durations_tokens_and_review_rate(pg, api_client):
    db.init_db()
    with pg.begin() as conn:
        conn.execute(text("""
            INSERT INTO tasks (kind, status, started_at, finished_at, deferrals, deferred_s,
                               budget_deferrals)
            VALUES ('application', 'succeeded', now() - interval '40 seconds', now(), 2, 30, 1),
                   ('application', 'succeeded', now() - interval '3 seconds', now(), 0, 0, 0),
                   ('application', 'queued', NULL, NULL, 0, 0, 0),
                   ('scan', 'dead', now(), now(), 0, 0, 0)"""))
        conn.execute(text("""
            INSERT INTO llm_usage (provider, model, step, prompt_tokens, completion_tokens,
                                   reasoning_tokens, total_tokens)
            VALUES ('groq', 'm', 'cover_letter', 800, 300, 80, 1100),
                   ('groq', 'm', 'cover_letter', 820, 280, 70, 1100),
                   ('groq', 'm', 'verify_letter_claims', 1100, 1700, 700, 2800)"""))
        conn.execute(text("INSERT INTO users (id, email) VALUES (1, 'u@example.com')"))
        conn.execute(text("INSERT INTO canonical_jobs (id, company, title, normalized_title) "
                          "VALUES (1, 'a', 'A', 'a'), (2, 'b', 'B', 'b'), (3, 'c', 'C', 'c')"))
        conn.execute(text("""
            INSERT INTO applications (user_id, job_id, profile_hash, cache_key, status,
                                      thread_id, needs_review, version)
            VALUES (1, 1, 'p', 'k', 'awaiting_approval', 'application:1', true, 1),
                   (1, 2, 'p', 'k', 'ready_to_apply', 'application:2', false, 1),
                   (1, 3, 'p', 'k', 'drafting', 'application:3', false, 0)"""))
    heartbeat.beat("h:1:w", "worker", state="idle")
    body = api_client().get("/metrics").text
    s = _samples(body)
    assert s["aja_up"] == 1
    assert s['aja_queue_tasks{kind="application",status="succeeded"}'] == 2
    assert s['aja_queue_tasks{kind="application",status="queued"}'] == 1
    assert s['aja_queue_tasks{kind="scan",status="dead"}'] == 1
    assert s['aja_task_duration_seconds_count{kind="application"}'] == 2
    assert s['aja_task_duration_seconds_bucket{kind="application",le="5"}'] == 1
    assert s['aja_task_duration_seconds_bucket{kind="application",le="60"}'] == 2
    assert s['aja_task_duration_seconds_bucket{kind="application",le="+Inf"}'] == 2
    assert 42 < s['aja_task_duration_seconds_sum{kind="application"}'] < 45
    assert s['aja_task_rate_limit_deferrals_total{kind="application"}'] == 2
    assert s['aja_task_rate_limit_deferred_seconds_total{kind="application"}'] == 30
    assert s['aja_task_budget_deferrals_total{kind="application"}'] == 1
    assert s['aja_llm_calls_total{provider="groq",step="cover_letter"}'] == 2
    assert s['aja_llm_tokens_total{provider="groq",step="cover_letter",type="prompt"}'] == 1620
    assert s['aja_llm_tokens_total{provider="groq",step="verify_letter_claims",type="reasoning"}'] == 700
    assert s["aja_llm_tokens_today"] == 5000
    assert s["aja_llm_daily_budget_tokens"] == 0
    assert s['aja_applications{status="awaiting_approval"}'] == 1
    assert (s["aja_applications_drafted"], s["aja_applications_needs_review"]) == (2, 1)
    assert s["aja_applications_needs_review_ratio"] == 0.5
    assert any(k.startswith('aja_process_heartbeat_age_seconds{kind="worker",process="h:1:w"')
               for k in s)
    for family in ("aja_queue_tasks", "aja_task_duration_seconds", "aja_llm_tokens_total"):
        assert f"# TYPE {family} " in body
