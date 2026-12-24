"""The triggers that NOTIFY about tasks, applications, the tracker and
memories (database/db.py):
which statements of the real queue and agent code are heard, and which are
not. The listener here is a plain psycopg connection."""
import json
from pathlib import Path

import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("psycopg")

from sqlalchemy import text                            # noqa: E402

from backend import taskqueue                          # noqa: E402
from backend.agent import store                        # noqa: E402
from backend.auth import passwords, sessions           # noqa: E402
from backend.database import db                        # noqa: E402

pytestmark = pytest.mark.db

SCHEMA_SQL = Path(__file__).resolve().parents[1] / "backend" / "database" / "schema.sql"
PASSWORD = "correct horse battery"


class Heard:
    """What the block's committed statements sent on the channel."""

    def __init__(self, conn, schema):
        self.conn, self.schema = conn, schema

    def __call__(self):
        """[(type, id)] since the last call. The marker comes from this same
        connection, after everything already committed: no waiting."""
        self.conn.execute(f"NOTIFY {db.CHANGE_CHANNEL}, 'marker'")
        out = []
        for note in self.conn.notifies(timeout=10):
            if note.payload == "marker":
                return out
            message = json.loads(note.payload)
            assert set(message) == {"schema", "type", "id"}        # and nothing else
            if message["schema"] == self.schema:
                out.append((message["type"], message["id"]))
        raise AssertionError("no marker within 10 s")


@pytest.fixture
def heard(agent_db):
    import psycopg
    from backend.agent.checkpoint import conninfo
    db.init_db()
    with psycopg.connect(conninfo(), autocommit=True) as conn:
        schema = conn.execute("SELECT current_schema()").fetchone()[0]
        conn.execute(f"LISTEN {db.CHANGE_CHANNEL}")
        yield Heard(conn, schema)


def _application(pg):
    with pg.begin() as conn:
        return conn.execute(text("""
            WITH u AS (INSERT INTO users (email) VALUES ('a@example.com') RETURNING id),
                 j AS (INSERT INTO canonical_jobs (company, title, normalized_title)
                       VALUES ('c', 'T', 't') RETURNING id)
            INSERT INTO applications (user_id, job_id, profile_hash, cache_key, thread_id)
            SELECT u.id, j.id, 'p', 'k', 'application:1' FROM u, j RETURNING id""")).scalar()


def test_every_step_of_a_task_is_heard_and_a_heartbeat_is_not(heard, agent_db):
    task_id = taskqueue.enqueue("rank", {})
    assert heard() == [("task", task_id)]
    assert taskqueue.claim("w1", ["rank"], 30).id == task_id
    assert heard() == [("task", task_id)]                  # one statement, one event
    for _ in range(3):
        assert taskqueue.heartbeat(task_id, "w1", 30)
    assert heard() == []
    assert taskqueue.fail(task_id, "w1", "boom")           # back in the queue
    assert heard() == [("task", task_id)]
    with agent_db.begin() as conn:                         # nothing a page shows
        conn.execute(text("UPDATE tasks SET run_after = now(), updated_at = now()"))
    assert heard() == []
    taskqueue.claim("w1", ["rank"], 30)
    assert taskqueue.complete(task_id, "w1", {"ranked_count": 1})
    assert heard() == [("task", task_id)] * 2


def test_a_reclaimed_task_is_heard_through_its_attempts(heard, agent_db):
    task_id = taskqueue.enqueue("rank", {})
    taskqueue.claim("w1", ["rank"], 30)
    with agent_db.begin() as conn:
        conn.execute(text("UPDATE tasks SET lease_expires_at = now() - interval '1 s'"))
    heard()
    assert taskqueue.claim("w2", ["rank"], 30).id == task_id    # running -> running
    assert heard() == [("task", task_id)]


def test_only_meaningful_changes_of_an_application_are_heard(heard, agent_db):
    app_id = _application(agent_db)
    assert heard() == [("application", app_id)]
    assert store.set_status(app_id, "drafting")
    assert heard() == [("application", app_id)]
    store.set_status(app_id, "drafting")                   # the same again
    assert heard() == []

    def update(assignment):
        with agent_db.begin() as conn:
            conn.execute(text(f"UPDATE applications SET {assignment}, updated_at = now()"))
        return heard()
    for meaningful in ("version = version + 1", "needs_review = true", "error = 'x'",
                       "error = 'y'", "error = NULL", "follow_up_due = true"):
        assert update(meaningful) == [("application", app_id)], meaningful
    for silent in ("follow_up_due = true", "error = NULL", "match_score = 5",
                   "posting = '{}'", "memory_effects = '{}'"):
        assert update(silent) == [], silent


def test_the_trackers_events_are_heard_and_telemetry_is_not(heard, agent_db):
    from backend.database import events
    from backend.database.owner import owner_id
    user = owner_id({"email": "a@example.com"})
    assert heard() == []
    for what in ("save", "applied", "followed_up"):
        event = events.log_outcome(user, "c", "T", what)
        assert heard() == [("tracker", event)]
    events.log_outcome(user, "c", "T", "click")
    events.log_impressions(user, [{"title": "T", "company": "c"}])
    assert heard() == []
    # A repeated request writes nothing, so nobody hears of it.
    event = events.log_outcome(user, "c", "T", "interview", idempotency_key="k")
    assert events.log_outcome(user, "c", "T", "interview", idempotency_key="k") == event
    assert heard() == [("tracker", event)]


def test_ending_a_reminder_is_heard_as_both(heard, agent_db):
    from backend.database import events
    app_id = _application(agent_db)
    with agent_db.begin() as conn:
        conn.execute(text("UPDATE applications SET follow_up_due = true"))
    events.log_outcome(1, "c", "T", "applied")
    heard()
    event = events.log_outcome(1, "c", "T", "followed_up")
    assert heard() == [("tracker", event), ("application", app_id)]


def test_only_meaningful_changes_of_a_memory_are_heard(heard, agent_db):
    from backend.agent import memory
    from backend.database.owner import owner_id
    user = owner_id({"email": "a@example.com"})
    m = memory.create_stated(user, kind="company_avoid", value="acme")["id"]
    assert heard() == [("memory", m)]
    for change in ({"active": False}, {"value": "acme 2"}, {"weight": 3}):
        memory.update(user, m, **change)
        assert heard() == [("memory", m)], change
        memory.update(user, m, **change)                   # the same again
        assert heard() == [], change
    assert memory.delete(user, m)
    assert heard() == [("memory", m)]


def test_a_rolled_back_change_is_never_heard(heard, agent_db):
    with agent_db.connect() as conn:
        conn.execute(text("INSERT INTO tasks (kind) VALUES ('rank')"))
        conn.rollback()
    assert heard() == []


def test_a_deleted_session_is_heard_by_its_hash(heard):
    passwords.set_password(PASSWORD)
    ids = [sessions.create(passwords.stored_hash())[1].id_hash for _ in range(2)]
    assert heard() == []                                   # a login concerns nobody else
    sessions.delete(ids[0])
    assert heard() == [("session", ids[0])]
    passwords.set_password(PASSWORD)                       # ends the other one
    assert heard() == [("session", ids[1])]


# ---- the migration -----------------------------------------------------------------------
_TRIGGERS = """
    SELECT t.tgname, t.oid, pg_get_triggerdef(t.oid) FROM pg_trigger t
    JOIN pg_class c ON c.oid = t.tgrelid
    WHERE c.relnamespace = current_schema()::regnamespace AND NOT t.tgisinternal ORDER BY 1"""
_FUNCTION = """SELECT prosrc FROM pg_proc WHERE proname = 'aja_notify_change'
               AND pronamespace = current_schema()::regnamespace"""


def _read(pg):
    with pg.connect() as conn:
        rows = conn.execute(text(_TRIGGERS)).all()
        return ({r[0]: r[1] for r in rows}, {r[0]: r[2] for r in rows},
                conn.execute(text(_FUNCTION)).scalar())


def _migrate(monkeypatch):
    monkeypatch.setattr(db, "_initialized", False)
    db.init_db()


def test_running_the_migration_again_changes_nothing(pg, monkeypatch):
    _migrate(monkeypatch)
    before = _read(pg)
    assert set(before[0]) == {name for name, _, _ in db._CHANGE_TRIGGERS}
    _migrate(monkeypatch)
    db._run_migrations()
    assert _read(pg) == before                             # the same trigger oids


def test_a_missing_or_outdated_trigger_is_repaired(pg, monkeypatch):
    _migrate(monkeypatch)
    oids, definitions, source = _read(pg)
    with pg.begin() as conn:
        conn.execute(text("DROP TRIGGER tasks_notify_update ON tasks"))
    _migrate(monkeypatch)
    assert _read(pg)[1:] == (definitions, source)
    with pg.begin() as conn:                               # as an older version left it
        conn.execute(text("COMMENT ON FUNCTION aja_notify_change() IS 'older'"))
    _migrate(monkeypatch)
    assert _read(pg)[1:] == (definitions, source)
    assert not set(_read(pg)[0].values()) & set(oids.values())


def test_schema_sql_has_the_same_triggers(pg, monkeypatch):
    with pg.begin() as conn:
        conn.exec_driver_sql(SCHEMA_SQL.read_text(encoding="utf-8"))
    from_sql = _read(pg)
    with pg.begin() as conn:                               # and can be run again
        conn.exec_driver_sql(SCHEMA_SQL.read_text(encoding="utf-8"))
    _migrate(monkeypatch)
    from_orm = _read(pg)
    assert from_orm[1:] == from_sql[1:] and len(from_sql[0]) == len(db._CHANGE_TRIGGERS)
