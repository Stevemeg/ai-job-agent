"""Phase 7 F against a real Postgres: canonical_jobs.company_display is
stored by the corpus upsert (the key and the content hash unchanged; a
sighting without a name keeps the stored one), and applications, the API
and the drafted letter carry the display name, the slug as fallback."""
import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend.agent import application_graph, store   # noqa: E402
from backend.database import corpus               # noqa: E402
from backend.worker import Worker                 # noqa: E402

from test_agent_application_db import JD, _dispatch_one   # noqa: E402

pytestmark = pytest.mark.db


def _job(company="gitlab", display=None, desc="Build RAG pipelines."):
    job = {"title": "AI Engineer  ", "company": company, "location": "Bengaluru, India",
           "tags": [], "clean_description": desc, "apply_link": "u", "source": "ats"}
    if display is not None:
        job["company_display"] = display
    return job


def _row(pg):
    with pg.connect() as conn:
        return conn.execute(text("SELECT company, company_display, content_hash, "
                                 "content_changed_at FROM canonical_jobs")).mappings().one()


def test_the_upsert_stores_and_keeps_the_display_name(pg):
    corpus.upsert_jobs([_job(display="GitLab")])
    first = _row(pg)
    assert (first["company"], first["company_display"]) == ("gitlab", "GitLab")
    assert corpus.upsert_jobs([_job()]) == {"inserted": 0, "updated": 1, "changed": 0}
    again = _row(pg)
    assert again["company_display"] == "GitLab"            # kept
    assert again["content_hash"] == first["content_hash"]  # never part of the hash
    corpus.upsert_jobs([_job(display="GitLab Inc.")])
    assert _row(pg)["company_display"] == "GitLab Inc."    # the latest name wins
    assert corpus.content_hash(_job(display="X")) == corpus.content_hash(_job())


def test_applications_and_the_api_carry_the_display_name(agent_env, monkeypatch):
    [app_id] = _dispatch_one(agent_env, monkeypatch)       # company "TestCo", no name
    app = store.get_application(app_id)
    assert (app["company"], app["company_display"]) == ("TestCo", "TestCo")   # slug fallback
    with agent_env.pg.begin() as conn:
        conn.execute(text("UPDATE canonical_jobs SET company_display = 'Test Company', "
                          "title = title || '   '"))
    app = store.get_application(app_id)
    assert app["company_display"] == "Test Company"
    assert app["title"] == app["title"].strip()            # trimmed
    assert store.load_application(app_id)["company_display"] == "Test Company"

    run = Worker({"application": application_graph.run_application_task},
                 lease_s=30).run_once()
    assert run.outcome == "succeeded", run.error
    letter = {a["kind"]: a for a in store.get_artifacts(app_id)}["cover_letter_txt"]
    with open(letter["path"], encoding="utf-8") as f:
        body = f.read()
    assert f"Re: {app['title']} -- Test Company\n" in body
    assert "applying to Test Company" in body              # the fake names the target

    from fastapi.testclient import TestClient
    from backend.api.app import app as api_app
    client = TestClient(api_app)
    detail = client.get(f"/v1/applications/{app_id}").json()
    assert (detail["company"], detail["company_display"]) == ("TestCo", "Test Company")
    [listed] = client.get("/v1/applications").json()
    assert listed["company_display"] == "Test Company"


def test_a_mapped_slug_without_a_stored_name_uses_the_map(agent_env, monkeypatch):
    corpus.upsert_jobs([{**_job(company="sarvam", desc=JD), "title": "AI Engineer"}])
    monkeypatch.setenv("AGENT_MIN_SCORE", "0")
    from backend.agent import run_graph
    run_graph.request_agent_run(trigger="api")
    assert Worker({run_graph.AGENT_RUN_KIND: run_graph.run_agent_run_task},
                  lease_s=30).run_once().outcome == "succeeded"
    [app] = store.list_applications()
    assert (app["company"], app["company_display"]) == ("sarvam", "Sarvam AI")
