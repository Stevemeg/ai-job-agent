"""The app's one user (backend/database/owner.py) against a real Postgres: a
changed email, saved by hand or read from a new resume, loses nothing, and a
v2.0.0 database's users row is adopted by the rule."""
import json
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend import taskqueue                     # noqa: E402
from backend.agent import run_graph               # noqa: E402
from backend.api import deps                      # noqa: E402
from backend.database import corpus, db           # noqa: E402
from backend.resume_parser import api as parser_api  # noqa: E402
from backend.worker import Worker                 # noqa: E402

pytestmark = pytest.mark.db

V2_SCHEMA = Path(__file__).parent / "fixtures" / "schema_v2.0.0.sql"
PDF = b"%PDF-1.4 the parser is replaced"


@pytest.fixture
def c(agent_env, monkeypatch, api_client):
    monkeypatch.setattr(deps, "PROFILE_FILE", agent_env.profile_file)
    monkeypatch.setattr(parser_api, "PROFILE_FILE", agent_env.profile_file)
    monkeypatch.setenv("AGENT_MIN_SCORE", "0")
    return api_client()


def _agent_run():
    run_graph.request_agent_run(trigger="api")
    run = Worker({run_graph.AGENT_RUN_KIND: run_graph.run_agent_run_task}, lease_s=30).run_once()
    assert run.outcome == "succeeded", run.error
    return taskqueue.get_task(run.task_id)["result"]


def _seen(c):
    """Everything the person has built up, as the API shows it."""
    return {"tracker": c.get("/v1/tracker").json(),
            "memories": c.get("/v1/memories").json(),
            "applications": c.get("/v1/applications").json(),
            "follow_ups": c.get("/v1/follow-ups/due").json(),
            "on_jobs": sorted((j["title"], j["application_id"])
                              for j in c.get("/v1/jobs").json()["items"])}


def _by_hand(c, profile, email, monkeypatch):
    r = c.put("/v1/profile", json={**c.get("/v1/profile").json(), "email": email})
    assert r.status_code == 200, r.text


def _by_a_resume(c, profile, email, monkeypatch):
    monkeypatch.setattr(parser_api, "parse_resume_pdf", lambda path: {**profile, "email": email})
    r = c.post("/v1/resumes", files={"file": ("cv.pdf", PDF, "application/pdf")})
    assert r.status_code == 200, r.text


@pytest.mark.parametrize("change", [_by_hand, _by_a_resume])
def test_a_changed_email_loses_nothing(c, agent_env, profile, monkeypatch, change):
    corpus.upsert_jobs([{
        "title": f"AI Engineer {n}", "company": "TestCo", "location": "Pune", "tags": [],
        "seniority": "Junior", "source": "ats", "apply_link": "https://x.example/1",
        "clean_description": "Build RAG pipelines with FAISS and LLMs."} for n in range(3)])
    first = _agent_run()
    assert len(first["dispatched"]) == 3
    applied = first["dispatched"][0]
    c.post("/v1/tracker/events", json={"company": "TestCo", "title": applied["title"],
                                       "event_type": "applied", "note": "referred"})
    c.post("/v1/memories", json={"kind": "title_prefer", "value": "machine learning"})
    with agent_env.pg.begin() as conn:
        conn.execute(text("UPDATE applications SET follow_up_due = true WHERE id = :a"),
                     {"a": applied["application_id"]})
        conn.execute(text("DELETE FROM tasks"))           # the drafts aren't the subject
    before = _seen(c)
    assert len(before["tracker"]) == len(before["memories"]) == len(before["follow_ups"]) == 1
    assert len(before["applications"]) == 3
    assert all(app for _, app in before["on_jobs"])

    change(c, profile, "new.address@example.com", monkeypatch)
    assert json.loads(agent_env.profile_file.read_text("utf-8"))["email"] == "new.address@example.com"
    assert _seen(c) == before
    again = _agent_run()
    assert again["triaged"] == 0 and again["dispatched"] == []
    assert _seen(c) == before
    with agent_env.pg.connect() as conn:                 # the row, not a second one
        assert conn.execute(text("SELECT email FROM users")).scalars().all() == [
            "new.address@example.com"]


# ---- which row: the rule for a database from before v3 ---------------------------------------
JOBS = """
INSERT INTO canonical_jobs (id, company, title, normalized_title)
SELECT n, 'acme', 'Job ' || n, 'job ' || n FROM generate_series(1, 9) n;
"""


def _v2(pg, users, monkeypatch):
    """A v2.0.0 database: users is {email: SQL that gives user :u something}."""
    with pg.begin() as conn:
        conn.exec_driver_sql(V2_SCHEMA.read_text(encoding="utf-8"))
        conn.exec_driver_sql(JOBS)
        for n, (email, rows) in enumerate(users.items(), 1):
            conn.execute(text("INSERT INTO users (id, email) VALUES (:n, :e)"),
                         {"n": n, "e": email})
            if rows:
                conn.exec_driver_sql(rows.replace(":u", str(n)))
        conn.exec_driver_sql("SELECT setval('users_id_seq', 100)")
    monkeypatch.setattr(db, "_initialized", False)


EVENT = "INSERT INTO events (user_id, job_id, event_type) VALUES (:u, {job}, '{type}');"
IMPRESSIONS = ("INSERT INTO events (user_id, job_id, event_type) "
               "SELECT :u, 1 + mod(n, 9), 'impression' FROM generate_series(1, 50) n;")
MEMORY = ("INSERT INTO agent_memories (user_id, kind, value, provenance) "
          "VALUES (:u, 'company_avoid', 'acme', 'stated');")
APPLICATION = ("INSERT INTO applications (user_id, job_id, profile_hash, cache_key, thread_id) "
               "VALUES (:u, 5, 'p', 'k', 'application:' || :u);")


def _rows(pg):
    with pg.connect() as conn:
        return {r.id: (r.email, r.is_owner) for r in conn.execute(
            text("SELECT id, email, is_owner FROM users ORDER BY id"))}


def test_a_v2_database_keeps_the_row_of_the_profiles_email(pg, monkeypatch, caplog):
    from backend.database.owner import owner_id
    _v2(pg, {"old@x.example": EVENT.format(job=1, type="applied") + MEMORY,
             "me@x.example": EVENT.format(job=2, type="save")}, monkeypatch)
    assert owner_id({"email": "me@x.example", "name": "Me"}) == 2
    # The other row's history is still there, and the log says so without an address.
    assert _rows(pg) == {1: ("old@x.example", False), 2: ("me@x.example", True)}
    assert "row 1 has 2" in caplog.text and "@" not in caplog.text
    assert owner_id({"email": "third@x.example"}) == 2
    assert _rows(pg) == {1: ("old@x.example", False), 2: ("third@x.example", True)}


def test_without_that_row_the_one_with_the_most_history_is_kept(pg, monkeypatch):
    from backend.database.owner import owner_id
    _v2(pg, {"demo@x.example": IMPRESSIONS,                       # shown, never decided on
             "saved@x.example": EVENT.format(job=1, type="save"),
             "real@x.example": EVENT.format(job=2, type="applied") + APPLICATION + MEMORY},
        monkeypatch)
    assert owner_id({"email": "new@x.example"}) == 3
    assert _rows(pg) == {1: ("demo@x.example", False), 2: ("saved@x.example", False),
                         3: ("new@x.example", True)}


def test_the_upgrade_itself_marks_no_row_and_runs_twice(pg, monkeypatch):
    """The scheduler migrates too, and doesn't have the profile."""
    _v2(pg, {"a@x.example": None, "b@x.example": MEMORY}, monkeypatch)
    for _ in range(2):
        monkeypatch.setattr(db, "_initialized", False)
        db.init_db()
    assert _rows(pg) == {1: ("a@x.example", False), 2: ("b@x.example", False)}


def test_an_address_an_old_row_holds_stays_there(pg, monkeypatch):
    from backend.database.owner import owner_id
    _v2(pg, {"old@x.example": MEMORY, "me@x.example": None}, monkeypatch)
    assert owner_id({"email": "me@x.example"}) == 2
    assert owner_id({"email": "old@x.example", "name": "Me Again"}) == 2      # still me
    assert _rows(pg) == {1: ("old@x.example", False), 2: ("me@x.example", True)}


def test_first_requests_at_once_make_one_row(pg):
    from backend.database.owner import owner_id
    with ThreadPoolExecutor(6) as pool:
        ids = set(pool.map(lambda n: owner_id({"email": f"tab{n}@x.example"}), range(6)))
    assert len(ids) == 1 and len(_rows(pg)) == 1


def test_the_first_request_waits_for_another_processs_migration(pg):
    """The worker and the API start together. Both touch several tables, in
    their own order: one after the other, or Postgres ends one of them."""
    from backend.database.owner import owner_id
    db.init_db()
    with ThreadPoolExecutor(1) as pool:
        with pg.begin() as migration:
            migration.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": db.MIGRATION_LOCK_KEY})
            migration.execute(text("ALTER TABLE applications ADD COLUMN IF NOT EXISTS error TEXT"))
            me = pool.submit(owner_id, {"email": "me@x.example"})
            _wait_for_a_waiting_session(pg)
            migration.execute(text("ALTER TABLE users ADD COLUMN IF NOT EXISTS email TEXT"))
        mine = me.result(timeout=20)          # before the rows are read
    assert _rows(pg) == {mine: ("me@x.example", True)}


def _wait_for_a_waiting_session(pg):
    for _ in range(200):
        with pg.connect() as conn:
            if conn.execute(text("SELECT count(*) FROM pg_stat_activity WHERE datname = "
                                 "current_database() AND wait_event_type = 'Lock'")).scalar():
                return
        time.sleep(0.05)
    pytest.fail("nobody waits")


def test_threads_that_start_together_migrate_once(pg, monkeypatch):
    runs = []
    migrate = db._run_migrations
    monkeypatch.setattr(db, "_run_migrations", lambda conn=None: (runs.append(1), migrate(conn)))
    monkeypatch.setattr(db, "_initialized", False)
    with ThreadPoolExecutor(6) as pool:
        list(pool.map(lambda _: db.init_db(), range(6)))
    assert len(runs) == 1


def test_a_read_makes_no_row_and_a_profile_without_an_email_changes_none(pg):
    from backend.database.owner import owner_id
    assert owner_id(None, create=False) is None
    assert owner_id({"email": "me@x.example"}, create=False) is None and _rows(pg) == {}
    me = owner_id({"name": "Me"})                                  # no email in the resume
    assert _rows(pg) == {me: ("local@user", True)}
    assert owner_id({"email": "me@x.example"}) == me
    assert owner_id({"email": ""}) == owner_id(None, create=False) == me
    assert _rows(pg) == {me: ("me@x.example", True)}


def test_an_outcome_logged_in_the_terminal_is_the_same_users(c, agent_env, monkeypatch, capsys):
    from backend.database import log_outcome_cli
    answers = iter(["TestCo", "AI Engineer", "applied"])
    monkeypatch.setattr("builtins.input", lambda _prompt="": next(answers))
    log_outcome_cli.main()
    assert [j["status"] for j in c.get("/v1/tracker").json()] == ["applied"]
