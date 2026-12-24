"""What the tracker shows and logs, against a real Postgres: the fields of
GET /v1/tracker, 'followed_up' (which ends the reminder and changes nothing
else), requests repeated with an Idempotency-Key, and the migration of a
v2.0.0 database to both."""
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                        # noqa: E402
from sqlalchemy.exc import IntegrityError          # noqa: E402

from backend import taskqueue                      # noqa: E402
from backend.agent import followups, memory, store  # noqa: E402
from backend.api import deps                       # noqa: E402
from backend.database import corpus, db            # noqa: E402
from backend.database.events import log_outcome    # noqa: E402
from backend.database.owner import owner_id        # noqa: E402
from backend.ltr import export                     # noqa: E402
from backend.worker import Worker                  # noqa: E402

pytestmark = pytest.mark.db

V2_SCHEMA = Path(__file__).parent / "fixtures" / "schema_v2.0.0.sql"


@pytest.fixture
def c(agent_env, monkeypatch, api_client):
    monkeypatch.setattr(deps, "PROFILE_FILE", agent_env.profile_file)
    return api_client()


def _application(pg, profile, title="AI Engineer", status="ready_to_apply", posting=None):
    corpus.upsert_jobs([{"title": title, "company": "testco", "company_display": "TestCo",
                         "location": "San Francisco", "tags": [], "source": "ats",
                         "clean_description": "Build RAG pipelines with FAISS.",
                         "apply_link": "https://jobs.example/sf"}])
    with pg.connect() as conn:
        job_id = conn.execute(text("SELECT id FROM canonical_jobs WHERE title = :t"),
                              {"t": title}).scalar()
    made = store.dispatch(user_id=owner_id(profile), job_id=job_id, match_score=30,
                          profile_hash="p", cache_key="k", posting=posting)
    with pg.begin() as conn:
        conn.execute(text("UPDATE applications SET status = :s, version = 2 WHERE id = :a"),
                     {"s": status, "a": made["application_id"]})
    return job_id, made["application_id"]


def _reminder_is_due(pg):
    with pg.begin() as conn:
        conn.execute(text("UPDATE tasks SET run_after = now() WHERE kind = 'follow_up'"))
    run = Worker({followups.FOLLOW_UP_KIND: followups.run_follow_up_task}, lease_s=30).run_once()
    assert run is not None and run.outcome == "succeeded", run and run.error
    return taskqueue.get_task(run.task_id)["result"]


def _log(c, event_type, title="AI Engineer", company="testco", key=None, **body):
    return c.post("/v1/tracker/events",
                  json={"company": company, "title": title, "event_type": event_type, **body},
                  headers={"Idempotency-Key": key} if key else {})


def _events(pg):
    with pg.connect() as conn:
        return [tuple(r) for r in conn.execute(text(
            "SELECT event_type, note FROM events ORDER BY id")).all()]


# ---- GET /v1/tracker ---------------------------------------------------------------------
def test_a_job_comes_with_its_application_and_follow_up(c, agent_env, profile):
    posting = {"location": "Pune", "apply_link": "https://jobs.example/pune"}
    job_id, application = _application(agent_env.pg, profile, posting=posting)
    said = c.post(f"/v1/applications/{application}/applied",
                  json={"note": "Referred by a college senior."})
    assert said.status_code == 200
    [job] = c.get("/v1/tracker").json()
    assert (job["job_id"], job["application_id"]) == (job_id, application)
    assert (job["company"], job["company_display"]) == ("testco", "TestCo")
    # Of the posting the application is for, not of the first one in the list.
    assert (job["location"], job["posting_link"]) == ("Pune", "https://jobs.example/pune")
    assert job["apply_link"] == "https://jobs.example/sf"           # as before
    assert (job["status"], job["application_status"]) == ("applied", "ready_to_apply")
    assert job["applied_at"] == said.json()["applied_at"] == job["history"][0]["created_at"]
    assert (job["follow_up_due"], job["follow_up_draft"]) == (False, None)
    assert job["follow_up_at"] == said.json()["follow_up_at"] > job["applied_at"]
    [event] = job["history"]
    assert (event["version"], event["your_note"]) == (2, "Referred by a college senior.")

    assert _reminder_is_due(agent_env.pg)["follow_up_due"] is True
    followups.begin_follow_up_draft(application, "<m@x>")
    followups.mark_follow_up_draft_done(application, "draft-1")
    [job] = c.get("/v1/tracker").json()
    assert job["follow_up_due"] is True
    assert job["follow_up_draft"] == {"status": "done", "external_id": "draft-1",
                                      "message_id": "<m@x>"}


def test_a_job_without_an_application_has_none_of_it(c):
    assert _log(c, "applied", note="On their site").status_code == 201
    [job] = c.get("/v1/tracker").json()
    assert {k: job[k] for k in ("company_display", "location", "posting_link", "application_id",
                                "application_status", "follow_up_due", "follow_up_at",
                                "follow_up_draft")} == {
        "company_display": "testco", "location": None, "posting_link": None,
        "application_id": None, "application_status": None, "follow_up_due": False,
        "follow_up_at": None, "follow_up_draft": None}
    assert job["applied_at"] == job["last_activity"]
    assert job["history"][0]["your_note"] == job["history"][0]["note"] == "On their site"


# ---- followed_up -------------------------------------------------------------------------
def test_i_followed_up_ends_the_reminder_and_nothing_else(c, agent_env, profile, monkeypatch):
    from backend.integrations import gmail
    for call in ("create_draft", "find_draft_by_message_id"):
        monkeypatch.setattr(gmail, call, lambda *a, **k: pytest.fail("Gmail was called"))
    _, application = _application(agent_env.pg, profile)
    c.post(f"/v1/applications/{application}/applied")
    _reminder_is_due(agent_env.pg)
    user = owner_id(profile)

    def rest():
        """What must stay the same."""
        with agent_env.pg.connect() as conn:
            return (conn.execute(text("SELECT status, version, error FROM applications")).all(),
                    conn.execute(text("SELECT id, kind, status, attempts FROM tasks "
                                      "ORDER BY id")).all(),
                    memory.learn(user), memory.list_memories(user), export.export_rows(),
                    c.get("/v1/tracker").json()[0]["status"],
                    [a["id"] for a in c.get("/v1/applications").json()])
    before = rest()
    assert [a["id"] for a in c.get("/v1/follow-ups/due").json()] == [application]
    assert _log(c, "followed_up", note="Wrote to their recruiter").status_code == 201
    assert c.get("/v1/follow-ups/due").json() == []
    [job] = c.get("/v1/tracker").json()
    assert (job["follow_up_due"], job["status"]) == (False, "applied")
    assert [h["event_type"] for h in job["history"]] == ["followed_up", "applied"]
    assert job["history"][0]["your_note"] == "Wrote to their recruiter"
    assert rest() == before


def test_a_follow_up_before_the_reminder_cancels_it(c, agent_env, profile):
    _, application = _application(agent_env.pg, profile)
    c.post(f"/v1/applications/{application}/applied")
    assert _log(c, "followed_up").status_code == 201
    result = _reminder_is_due(agent_env.pg)
    assert result["follow_up_due"] is False and "followed_up" in result["skipped"]
    assert c.get("/v1/tracker").json()[0]["follow_up_due"] is False


def test_triage_ignores_a_follow_up(agent_env, profile):
    """It neither takes a job off the agent's list nor brings one back."""
    user = owner_id(profile)
    corpus.upsert_jobs([{"title": t, "company": "testco", "location": "Pune", "tags": [],
                         "clean_description": "x", "source": "ats", "apply_link": "https://x/1"}
                        for t in ("Open", "Applied")])
    with agent_env.pg.begin() as conn:
        conn.execute(text(
            "INSERT INTO job_scores (job_id, profile_hash, cache_key, content_hash, passed, "
            "match_score, score_breakdown, explanation) SELECT id, 'p', 'k', 'c', true, 90, "
            "'{}'::jsonb, '{}'::jsonb FROM canonical_jobs"))
        conn.execute(text(
            "INSERT INTO events (user_id, job_id, event_type) "
            "SELECT :u, id, 'followed_up' FROM canonical_jobs"), {"u": user})
    log_outcome(user, "testco", "Applied", "applied")
    picked = store.triage(user_id=user, profile_hash="p", cache_key="k", min_score=80,
                          max_age_days=14, cap=5)
    assert [p["title"] for p in picked] == ["Open"]


def test_there_is_nothing_to_follow_up_on_without_applying(c, agent_env, profile):
    _application(agent_env.pg, profile)
    for title in ("AI Engineer", "Never seen"):
        r = _log(c, "followed_up", title=title)
        assert r.status_code == 409 and "applied" in r.json()["detail"]
    assert c.get("/v1/tracker").json() == [] and _events(agent_env.pg) == []
    with agent_env.pg.connect() as conn:                    # and no job was made up
        assert conn.execute(text("SELECT count(*) FROM canonical_jobs")).scalar() == 1


@pytest.mark.parametrize("company", ["TestCo", "testco", " TESTCO "])
def test_a_job_added_by_hand_is_the_one_the_agent_knows(c, agent_env, profile, company):
    """People type the company's name, not its board's. Another row would
    leave the job on the agent's list, to be drafted after they applied."""
    job_id, _ = _application(agent_env.pg, profile)
    assert _log(c, "applied", title="ai engineer", company=company).status_code == 201
    [job] = c.get("/v1/tracker").json()
    assert (job["job_id"], job["status"]) == (job_id, "applied")
    assert _log(c, "followed_up", title="AI Engineer", company=company).status_code == 201


def test_the_boards_name_goes_before_a_display_name(agent_env, profile):
    corpus.upsert_jobs([{"title": "AI Engineer", "company": slug, "company_display": name,
                         "location": "Pune", "tags": [], "clean_description": "x",
                         "source": "ats", "apply_link": "https://x/1"}
                        for slug, name in (("other", "TestCo"), ("TestCo", "Test Company"))])
    log_outcome(owner_id(profile), "TestCo", "AI Engineer", "applied")
    log_outcome(owner_id(profile), "nobody knows it", "AI Engineer", "save")
    with agent_env.pg.connect() as conn:
        assert conn.execute(text("SELECT j.company FROM events e JOIN canonical_jobs j "
                                 "ON j.id = e.job_id ORDER BY e.id")).scalars().all() == [
            "TestCo", "nobody knows it"]


# ---- the Idempotency-Key ------------------------------------------------------------------
def test_a_repeated_request_logs_one_event(c, agent_env, profile):
    _, application = _application(agent_env.pg, profile)
    first = _log(c, "applied", key="press-1", note="mine", match_score=12.5)
    again = _log(c, "applied", key="press-1", note="mine", match_score=12.5)
    assert (first.status_code, again.status_code) == (201, 201)
    assert first.json() == again.json()
    assert _events(agent_env.pg) == [("applied", "mine")]
    # Another key, or none, is another event: as before.
    assert _log(c, "interview", key="press-2").json() != first.json()
    _log(c, "interview")
    _log(c, "interview")
    assert [e for e, _ in _events(agent_env.pg)] == ["applied"] + ["interview"] * 3
    with agent_env.pg.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM tasks WHERE kind = 'follow_up'")
                            ).scalar() == 1


def test_a_key_names_one_event(c, agent_env):
    _log(c, "applied", key="k1")
    for again in (_log(c, "interview", key="k1"), _log(c, "applied", title="Other", key="k1")):
        assert again.status_code == 409 and "Idempotency-Key" in again.json()["detail"]
    assert _events(agent_env.pg) == [("applied", None)]
    assert _log(c, "applied", key="x" * 201).status_code == 422


def test_the_same_request_ten_times_at_once_logs_one_event(agent_env, profile):
    user = owner_id(profile)
    with ThreadPoolExecutor(10) as pool:
        ids = list(pool.map(lambda _: log_outcome(user, "testco", "AI Engineer", "applied",
                                                  idempotency_key="k1"), range(10)))
    assert len(set(ids)) == 1 and _events(agent_env.pg) == [("applied", None)]


# ---- a v2.0.0 database ----------------------------------------------------------------------
def test_a_v2_database_takes_the_new_event_and_keeps_its_own(pg, monkeypatch):
    with pg.begin() as conn:
        conn.exec_driver_sql(V2_SCHEMA.read_text(encoding="utf-8"))
        conn.execute(text("INSERT INTO users (email) VALUES ('a@example.com')"))
        conn.execute(text("INSERT INTO canonical_jobs (company, title, normalized_title) "
                          "VALUES ('testco', 'AI Engineer', 'ai engineer')"))
        conn.execute(text("INSERT INTO events (user_id, job_id, event_type, note) VALUES "
                          "(1, 1, 'drafted', 'x'), (1, 1, 'approved', 'y'), "
                          "(1, 1, 'applied', NULL)"))
    follow_up = "INSERT INTO events (user_id, job_id, event_type) VALUES (1, 1, 'followed_up')"
    with pytest.raises(IntegrityError), pg.begin() as conn:
        conn.execute(text(follow_up))
    for _ in range(2):
        monkeypatch.setattr(db, "_initialized", False)
        db.init_db()
    with pg.begin() as conn:
        conn.execute(text(follow_up))
        assert conn.execute(text("SELECT event_type, note, idempotency_key FROM events "
                                 "ORDER BY id")).all() == [
            ("drafted", "x", None), ("approved", "y", None), ("applied", None, None),
            ("followed_up", None, None)]
    with pytest.raises(IntegrityError), pg.begin() as conn:
        conn.execute(text("INSERT INTO events (user_id, job_id, event_type) "
                          "VALUES (1, 1, 'ghosted')"))
    # And the key's index is there.
    user = owner_id({"email": "a@example.com"})
    assert log_outcome(user, "testco", "AI Engineer", "interview", idempotency_key="k") == \
        log_outcome(user, "testco", "AI Engineer", "interview", idempotency_key="k")
