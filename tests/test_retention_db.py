"""Phase 8 B.1 against a real Postgres: the daily maintenance task prunes
old succeeded / dead tasks, the checkpoints of finished threads (keeping
each one's latest, so it is still readable and resumable), job scores of
stale cache keys / profile hashes, and old usage and heartbeat rows; a dry
run counts the same rows and changes nothing; the scheduler enqueues it
once per slot."""
import json
from datetime import datetime, timezone

import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend import taskqueue                     # noqa: E402
from backend.agent import application_graph, decisions, store   # noqa: E402
from backend.database import db                   # noqa: E402
from backend.ops import retention                 # noqa: E402
from backend.worker import Worker                 # noqa: E402

from test_agent_approval_db import _decide, _draft   # noqa: E402

pytestmark = pytest.mark.db


def _n(pg, sql, **params):
    with pg.connect() as conn:
        return conn.execute(text(sql), params).scalar()


def _checkpoint_rows(pg, thread):
    return {t: _n(pg, f"SELECT COUNT(*) FROM {t} WHERE thread_id = :t", t=thread)
            for t in ("checkpoints", "checkpoint_writes", "checkpoint_blobs")}


def test_old_succeeded_and_dead_tasks_go_queued_ones_stay(pg):
    db.init_db()
    with pg.begin() as conn:
        conn.execute(text("""
            INSERT INTO tasks (kind, status, finished_at, idempotency_key) VALUES
              ('rank', 'succeeded', now() - interval '31 days', 'old-ok'),
              ('rank', 'succeeded', now() - interval '29 days', 'recent-ok'),
              ('rank', 'dead', now() - interval '91 days', 'old-dead'),
              ('rank', 'dead', now() - interval '89 days', 'recent-dead'),
              ('rank', 'queued', NULL, 'old-queued')"""))
        conn.execute(text("UPDATE tasks SET created_at = now() - interval '200 days'"))
    dry = retention.run(dry_run=True)
    assert (dry["freed"]["tasks_succeeded"], dry["freed"]["tasks_dead"]) == (1, 1)
    assert _n(pg, "SELECT COUNT(*) FROM tasks") == 5                      # nothing changed
    real = retention.run()
    assert (real["freed"]["tasks_succeeded"], real["freed"]["tasks_dead"]) == (1, 1)
    with pg.connect() as conn:
        left = conn.execute(text("SELECT idempotency_key FROM tasks ORDER BY id")).scalars().all()
    assert left == ["recent-ok", "recent-dead", "old-queued"]
    assert retention.run()["total"] == 0                                  # idempotent


def test_finished_threads_keep_only_their_latest_checkpoint(agent_env, monkeypatch):
    pg = agent_env.pg
    declined, _ = _draft(agent_env, monkeypatch)
    _decide(declined, "decline", reason="not for me")
    thread = store.application_thread(declined)
    before = _checkpoint_rows(pg, thread)
    assert before["checkpoints"] > 2
    [run_thread] = [t for t in _n_all(pg) if t.startswith("agent_run:")]
    run_before = _checkpoint_rows(pg, run_thread)

    dry = retention.run(dry_run=True)
    assert _checkpoint_rows(pg, thread) == before                         # untouched
    real = retention.run()
    for table in ("checkpoints", "checkpoint_writes", "checkpoint_blobs"):
        assert dry["freed"][table] == real["freed"][table], table
    after = _checkpoint_rows(pg, thread)
    assert after["checkpoints"] == 1 and _checkpoint_rows(pg, run_thread)["checkpoints"] == 1
    assert real["freed"]["checkpoints"] == (before["checkpoints"] - 1
                                            + run_before["checkpoints"] - 1)
    assert real["detail"]["threads"] == 2
    # The kept checkpoint is the whole final state.
    state = application_graph.current_state(declined)
    assert state["status"] == "declined" and state["decision"]["action"] == "decline"
    assert state["paragraphs"] and state["resume_content"]
    assert store.get_application(declined)["status"] == "declined"
    assert retention.run()["freed"]["checkpoints"] == 0


def _n_all(pg):
    with pg.connect() as conn:
        return conn.execute(text("SELECT DISTINCT thread_id FROM checkpoints")).scalars().all()


def test_a_thread_waiting_for_a_decision_is_not_pruned_and_can_still_be_decided(
        agent_env, monkeypatch):
    pg = agent_env.pg
    app_id, _ = _draft(agent_env, monkeypatch)
    thread = store.application_thread(app_id)
    before = _checkpoint_rows(pg, thread)
    retention.run()
    assert _checkpoint_rows(pg, thread) == before                         # awaiting approval
    _decide(app_id, "approve")
    assert store.get_application(app_id)["status"] == "ready_to_apply"
    retention.run()
    assert _checkpoint_rows(pg, thread)["checkpoints"] == 1
    # A pruned, finished thread replays as finished: a retried decision
    # task changes nothing.
    approval = decisions.list_approvals(app_id)[-1]
    out = application_graph.run_decision_task({"application_id": app_id,
                                               "approval_id": approval["id"]})
    assert out["outcome"] == "already_applied" and out["status"] == "ready_to_apply"


def test_job_scores_keep_the_current_and_previous_key_and_hash_and_what_apps_use(
        pg, monkeypatch):
    db.init_db()
    with pg.begin() as conn:
        conn.execute(text("INSERT INTO users (id, email) VALUES (1, 'u@example.com')"))
        conn.execute(text("INSERT INTO canonical_jobs (id, company, title, normalized_title) "
                          "SELECT g, 'c' || g, 'T', 't' || g FROM generate_series(1, 3) g"))
        # (profile, key, age in days): p1/k1 oldest, p3/k3 newest.
        for i, (p, k, age) in enumerate([("p1", "k1", 30), ("p2", "k2", 10), ("p3", "k3", 1),
                                         ("p3", "k1", 30), ("p1", "k3", 30)]):
            for job in (1, 2, 3):
                conn.execute(text(
                    "INSERT INTO job_scores (job_id, profile_hash, cache_key, content_hash, "
                    "passed, scored_at) VALUES (:j, :p, :k, 'h', false, "
                    "now() - make_interval(days => :a))"), {"j": job, "p": p, "k": k, "a": age})
        conn.execute(text(
            "INSERT INTO applications (user_id, job_id, profile_hash, cache_key, status, "
            "thread_id) VALUES (1, 2, 'p1', 'k1', 'declined', 'application:1')"))
    monkeypatch.setattr(retention, "_current_scoring", lambda: ("k3", "p3"))
    dry = retention.run(dry_run=True)
    assert dry["detail"]["kept_cache_keys"] == ["k3", "k2"]
    assert dry["detail"]["kept_profile_hashes"] == ["p3", "p2"]
    real = retention.run()
    # Removed: p1/k1 (jobs 1, 3: job 2's row is the application's), p3/k1, p1/k3.
    assert dry["freed"]["job_scores"] == real["freed"]["job_scores"] == 2 + 3 + 3
    with pg.connect() as conn:
        left = conn.execute(text("SELECT profile_hash, cache_key, job_id FROM job_scores "
                                 "ORDER BY 1, 2, 3")).all()
    assert [tuple(r) for r in left] == [("p1", "k1", 2)] + [
        (p, k, j) for p, k in (("p2", "k2"), ("p3", "k3")) for j in (1, 2, 3)]


def test_the_latest_ranking_is_kept_even_if_its_scores_are_the_oldest(pg, monkeypatch):
    """GET /v1/jobs shows it until the new profile is ranked."""
    db.init_db()
    with pg.begin() as conn:
        conn.execute(text("INSERT INTO canonical_jobs (id, company, title, normalized_title) "
                          "VALUES (1, 'c', 'T', 't')"))
        for p, scored, ranked in (("a", 30, 1), ("b", 10, 10), ("c", 20, 20)):
            conn.execute(text(
                "INSERT INTO job_scores (job_id, profile_hash, cache_key, content_hash, passed, "
                "scored_at) VALUES (1, :p, 'k', 'h', false, now() - make_interval(days => :d))"),
                {"p": p, "d": scored})
            conn.execute(text(
                "INSERT INTO rankings (profile_hash, cache_key, ranked_at) "
                "VALUES (:p, 'k', now() - make_interval(days => :d))"), {"p": p, "d": ranked})
    monkeypatch.setattr(retention, "_current_scoring", lambda: ("k", "new"))
    assert retention.run(dry_run=True)["freed"]["job_scores"] == 1
    assert retention.run()["freed"]["job_scores"] == 1
    with pg.connect() as conn:
        for table in ("job_scores", "rankings"):               # b: the previous one, as before
            assert set(conn.execute(text(f"SELECT profile_hash FROM {table}")).scalars()) == {
                "a", "b"}, table


def test_old_usage_and_heartbeats_go(pg):
    db.init_db()
    with pg.begin() as conn:
        conn.execute(text("INSERT INTO llm_usage (provider, step, total_tokens, created_at) "
                          "VALUES ('groq', 's', 1, now() - interval '91 days'), "
                          "('groq', 's', 1, now() - interval '1 day')"))
        conn.execute(text("INSERT INTO process_heartbeats (process_id, kind, host, pid, "
                          "last_seen_at) VALUES ('a', 'worker', 'h', 1, now() - interval "
                          "'8 days'), ('b', 'worker', 'h', 2, now())"))
    report = retention.run()
    assert (report["freed"]["llm_usage"], report["freed"]["process_heartbeats"]) == (1, 1)


def test_the_maintenance_task_and_its_schedule(pg, capsys):
    from backend import scheduler
    db.init_db()
    slot = datetime(2026, 12, 3, 22, 0, tzinfo=timezone.utc)
    first = scheduler.enqueue_scheduled_maintenance(scheduled_for=slot, dry_run=True)
    assert scheduler.enqueue_scheduled_maintenance(scheduled_for=slot) == first   # same slot
    assert scheduler.enqueue_scheduled_maintenance(
        scheduled_for=datetime(2026, 12, 4, 22, 0, tzinfo=timezone.utc)) is None  # one at a time
    task = taskqueue.get_task(first)
    assert task["payload"]["dry_run"] is True
    assert task["idempotency_key"] == f"maintenance:scheduled:{slot.isoformat()}"
    run = Worker({retention.MAINTENANCE_KIND: retention.run_maintenance_task},
                 lease_s=30).run_once()
    assert run.outcome == "succeeded", run.error
    result = taskqueue.get_task(first)["result"]
    assert result["dry_run"] is True and result["errors"] == {}
    assert set(result["freed"]) >= {"tasks_succeeded", "tasks_dead", "checkpoints",
                                    "job_scores", "llm_usage", "process_heartbeats"}
    assert retention.main(["--dry-run"]) == 0
    printed = json.loads(capsys.readouterr().out)
    assert printed["dry_run"] is True


def test_maintenance_settings_are_validated(monkeypatch):
    from backend import scheduler
    assert scheduler.maintenance_settings_from_env({}) == ("30 3 * * *", False)
    assert scheduler.maintenance_settings_from_env({"MAINTENANCE_DRY_RUN": "true"})[1] is True
    with pytest.raises(ValueError):
        scheduler.maintenance_settings_from_env({"MAINTENANCE_CRON": "nope"})
    monkeypatch.setenv("RETENTION_DEAD_DAYS", "0")
    with pytest.raises(ValueError):
        retention.settings()
