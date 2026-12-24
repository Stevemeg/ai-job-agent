"""GET /v1/jobs, GET /v1/jobs/{id}, POST /v1/jobs/{id}/application and
GET /v1/overview against a real Postgres."""
import json
import threading
from pathlib import Path

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                            # noqa: E402

from backend.agent import run_graph, store             # noqa: E402
from backend.api import deps                           # noqa: E402
from backend.api.routers import rankings as rankings_router   # noqa: E402
from backend.database import corpus                    # noqa: E402
from backend.services import ranking                   # noqa: E402
from backend.worker import Worker                      # noqa: E402

pytestmark = pytest.mark.db

SAMPLE = Path(__file__).resolve().parents[1] / "data" / "sample_jobs.json"


def _job(title, company="TestCo", location="Pune", **extra):
    return {"title": title, "company": company, "location": location, "tags": [],
            "seniority": "Junior", "source": "ats", "apply_link": "https://x.example/1",
            "clean_description": "Build RAG pipelines with FAISS and LLMs.", **extra}


@pytest.fixture
def c(agent_env, monkeypatch, api_client):
    """A client whose files are the agent's (agent_env patches the services)."""
    monkeypatch.setattr(deps, "PROFILE_FILE", agent_env.profile_file)
    monkeypatch.setattr(deps, "RANKED_FILE", agent_env.ranked_file)
    monkeypatch.setattr(rankings_router, "RANKED_FILE", agent_env.ranked_file)
    return api_client()


def _rank():
    return ranking.execute_rank(ranking._load_profile())


def _by_title(c, **params):
    return {j["title"]: j for j in c.get("/v1/jobs", params=params).json()["items"]}


def _all_pages(c, path, size, key=None):
    out, offset = [], 0
    while True:
        body = c.get(path, params={"limit": size, "offset": offset}).json()
        page = body[key] if key else body
        if not page:
            return out
        out += page
        offset += size


# ---- the list ----------------------------------------------------------------------------
def test_the_order_and_the_scores_are_those_of_the_rankings_on_the_sample_corpus(c):
    jobs = json.loads(SAMPLE.read_text(encoding="utf-8"))
    # Duplicates by the matcher's key: the company differs only in case.
    jobs += [{**j, "company": j["company"].upper(), "clean_description": "Another text."}
             for j in jobs[:15] if j["company"].upper() != j["company"]]
    corpus.upsert_jobs(jobs)
    assert c.get("/v1/jobs").json() == {"items": [], "total": 0, "ranking": {
        "state": "none", "ranked_at": None}}                             # not ranked yet
    _rank()
    ranked = _all_pages(c, "/v1/rankings", 40)
    listed = _all_pages(c, "/v1/jobs", 33, "items")
    assert len(ranked) > 40
    same = ("title", "company", "location", "match_score", "score_breakdown",
            "strong_matches", "likely_matches", "missing_skills", "apply_link")
    assert [[j[k] for k in same] for j in listed] == [[j[k] for k in same] for j in ranked]
    assert c.get("/v1/jobs").json()["total"] == len(ranked)
    assert len({j["id"] for j in listed}) == len(listed)
    print(f"\n[order] {len(jobs)} jobs in the corpus, {len(ranked)} ranked: GET /v1/jobs "
          "and GET /v1/rankings give the same jobs, scores and order")


def test_a_listed_job_carries_its_identity_dates_and_application(c):
    corpus.upsert_jobs([_job("AI Engineer", company_display="Test Company")])
    _rank()
    [job] = c.get("/v1/jobs").json()["items"]
    assert (job["company"], job["company_display"]) == ("TestCo", "Test Company")
    assert job["first_seen_at"] and job["last_seen_at"] and job["location_eligible"] is True
    assert (job["application_id"], job["application_status"]) == (None, None)
    made = c.post(f"/v1/jobs/{job['id']}/application").json()
    [job] = c.get("/v1/jobs").json()["items"]
    assert (job["application_id"], job["application_status"]) == (
        made["application_id"], "queued")


def test_the_filters_and_the_total(c, monkeypatch):
    monkeypatch.setenv("AGENT_LOCATIONS", "Pune")
    corpus.upsert_jobs([
        _job("AI Engineer", company_display="Acme Labs", company="acme"),
        _job("ML Engineer", location="Berlin", company="beta"),
        _job("Data Analyst", company="acme", location="Oslo",
             postings=[{"source": "ats", "posting_id": "7", "location": "Pune, India",
                        "apply_link": "https://x.example/7"}]),
        _job("Accountant", company="gamma", clean_description="Ledgers.")])
    _rank()

    def titles(**params):
        body = c.get("/v1/jobs", params=params).json()
        assert body["total"] == len(body["items"])
        return {j["title"] for j in body["items"]}
    everything = titles()
    assert {"AI Engineer", "ML Engineer", "Data Analyst"} <= everything
    assert titles(q="engineer") == {"AI Engineer", "ML Engineer"}
    assert titles(q="BERLIN engineer") == {"ML Engineer"}                 # every word
    assert titles(q="acme labs") == {"AI Engineer"}                       # the shown name
    assert titles(q="engineer 100%_") == set()                            # no wildcards
    assert titles(company="ACME") == {"AI Engineer", "Data Analyst"}
    assert titles(company="acme labs") == {"AI Engineer"}
    assert titles(company="acm") == set()
    assert titles(location_eligible=True) == everything - {"ML Engineer"}
    assert titles(location_eligible=False) == {"ML Engineer"}
    best = max(j["match_score"] for j in c.get("/v1/jobs").json()["items"])
    assert all(j["match_score"] >= best for j in _by_title(c, min_score=best).values())
    assert titles(min_score=best + 0.01) == set()

    job = _by_title(c)["ML Engineer"]
    assert c.post(f"/v1/jobs/{job['id']}/application").status_code == 202
    assert titles(application_state="any") == {"ML Engineer"}
    assert titles(application_state="queued") == {"ML Engineer"}
    assert titles(application_state="declined") == set()
    assert titles(application_state="none") == everything - {"ML Engineer"}
    assert c.get("/v1/jobs", params={"application_state": "nonsense"}).status_code == 422
    page = c.get("/v1/jobs", params={"limit": 1, "offset": 1}).json()
    assert len(page["items"]) == 1 and page["total"] == len(everything)


def test_without_a_score_for_the_profile_a_job_has_none_and_without_a_profile_no_list(
        c, agent_env, profile, monkeypatch, tmp_path):
    corpus.upsert_jobs([_job("AI Engineer")])
    _rank()
    job_id = c.get("/v1/jobs").json()["items"][0]["id"]
    agent_env.profile_file.write_text(json.dumps({**profile, "name": "Someone Else"}),
                                      encoding="utf-8")
    detail = c.get(f"/v1/jobs/{job_id}").json()
    assert detail["match_score"] is None and detail["score_is_current"] is False
    monkeypatch.setattr(deps, "PROFILE_FILE", tmp_path / "none.json")
    assert c.get("/v1/jobs").status_code == 404
    assert c.get(f"/v1/jobs/{job_id}").json()["description"]              # still readable
    with agent_env.pg.connect() as conn:                   # reading created no user
        assert conn.execute(text("SELECT COUNT(*) FROM users")).scalar() == 0


# ---- the state of the ranking -------------------------------------------------------------
def _change_profile(agent_env, **changes):
    stored = json.loads(agent_env.profile_file.read_text(encoding="utf-8"))
    agent_env.profile_file.write_text(json.dumps({**stored, **changes}), encoding="utf-8")


def _states(c):
    """The state, the same in both responses."""
    jobs, overview = c.get("/v1/jobs").json()["ranking"], c.get("/v1/overview").json()["ranking"]
    assert jobs == overview
    return jobs["state"], jobs["ranked_at"]


def test_the_ranking_is_none_then_current_then_outdated_then_current(c, agent_env):
    corpus.upsert_jobs([_job("AI Engineer"), _job("ML Engineer", company="beta")])
    assert _states(c) == ("none", None)
    _rank()
    before = c.get("/v1/jobs").json()
    state, ranked_at = _states(c)
    assert state == "current" and ranked_at and before["total"] == 2

    _change_profile(agent_env, name="Someone Else")
    after = c.get("/v1/jobs").json()
    assert after["ranking"] == {"state": "outdated", "ranked_at": ranked_at}
    assert (after["items"], after["total"]) == (before["items"], 2)       # still the old list
    assert c.get("/v1/jobs", params={"q": "ml"}).json()["total"] == 1     # filters still work
    assert _states(c) == ("outdated", ranked_at)
    # No ranking started by itself, and an application needs a current score.
    with agent_env.pg.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM tasks")).scalar() == 0
    r = c.post(f"/v1/jobs/{before['items'][0]['id']}/application")
    assert r.status_code == 409 and "no current score" in r.json()["detail"]

    _rank()
    assert _states(c)[0] == "current" and _states(c)[1] > ranked_at


def test_outdated_shows_the_latest_ranking_not_the_latest_scores(c, agent_env, profile):
    """A, then B, then A again: the last run scores nothing new, but it is
    the most recent ranking."""
    corpus.upsert_jobs([_job("AI Engineer")])
    _rank()
    a = c.get("/v1/jobs").json()["items"]
    _change_profile(agent_env, skills=[{"skill": "Accounting"}])
    _rank()
    b = c.get("/v1/jobs").json()["items"]
    assert a[0]["match_score"] != b[0]["match_score"]
    agent_env.profile_file.write_text(json.dumps(profile), encoding="utf-8")
    assert _rank()["scored"] == 0
    _change_profile(agent_env, name="A third one")
    body = c.get("/v1/jobs").json()
    assert body["ranking"]["state"] == "outdated" and body["items"] == a


def test_changed_scoring_code_outdates_the_ranking_too(c, monkeypatch):
    from backend.services import scoring
    corpus.upsert_jobs([_job("AI Engineer")])
    _rank()
    monkeypatch.setattr(scoring, "cache_key", lambda: "2:abcdefabcdef")
    body = c.get("/v1/jobs").json()
    assert body["ranking"]["state"] == "outdated" and body["total"] == 1


def test_an_unfinished_ranking_is_not_shown_as_the_current_one(c, agent_env, monkeypatch):
    from backend.services import scoring
    corpus.upsert_jobs([_job(f"AI Engineer {n}", company=f"c{n}") for n in range(4)])
    _rank()
    _change_profile(agent_env, name="Someone Else")
    real, monkeyed = scoring.matcher_scorer, []

    def dies_at_the_third(profile):
        score = real(profile)

        def one(job):
            monkeyed.append(job)
            if len(monkeyed) == 3:
                raise KeyboardInterrupt
            return score(job)
        return one
    monkeypatch.setattr(ranking, "_make_scorer", dies_at_the_third)
    real_run = scoring.rank_incrementally
    monkeypatch.setattr(scoring, "rank_incrementally",
                        lambda *a, **kw: real_run(*a, **{**kw, "batch": 1}))
    with pytest.raises(KeyboardInterrupt):
        _rank()
    with agent_env.pg.connect() as conn:                   # two of four are scored
        assert conn.execute(text("SELECT COUNT(*) FROM job_scores")).scalar() == 4 + 2
    body = c.get("/v1/jobs").json()
    assert body["ranking"]["state"] == "outdated" and body["total"] == 4


def test_a_save_that_changes_nothing_leaves_the_file_and_the_scores_alone(
        c, agent_env, monkeypatch):
    from backend.resume_parser import api as parser_api
    monkeypatch.setattr(parser_api, "PROFILE_FILE", agent_env.profile_file)
    corpus.upsert_jobs([_job("AI Engineer")])
    _rank()
    before = agent_env.profile_file.read_bytes()
    shown = c.get("/v1/profile").json()                    # has fields the file leaves out
    assert set(shown) - set(json.loads(before))
    assert c.put("/v1/profile", json=shown).status_code == 200
    assert c.put("/v1/profile/education", json=shown["education"]).status_code == 200
    assert c.put("/v1/profile/experience", json=[]).status_code == 200
    assert agent_env.profile_file.read_bytes() == before
    assert not agent_env.profile_file.with_suffix(".json.bak").exists()
    assert _states(c)[0] == "current" and _rank()["scored"] == 0
    c.put("/v1/profile", json={**shown, "phone": "+91 8888888888"})
    assert agent_env.profile_file.read_bytes() != before and _states(c)[0] == "outdated"


# ---- one job -----------------------------------------------------------------------------
def test_one_job_with_its_description_postings_and_explanation(c):
    corpus.upsert_jobs([_job("AI Engineer", postings=[
        {"source": "ashby", "posting_id": "1", "location": "Pune",
         "apply_link": "https://x.example/pune"},
        {"source": "ashby", "posting_id": "2", "location": "Oslo",
         "apply_link": "javascript:alert(1)"}])])
    _rank()
    [listed] = c.get("/v1/jobs").json()["items"]
    job = c.get(f"/v1/jobs/{listed['id']}").json()
    assert {k: job[k] for k in listed} == listed
    assert job["description"] == "Build RAG pipelines with FAISS and LLMs."
    assert job["passed"] is True and job["scored_at"] and job["score_is_current"] is True
    assert "RAG" in job["strong_matches"]
    links = {p["posting_id"]: p["apply_link"] for p in job["postings"]}
    assert links["1"] == "https://x.example/pune" and links["2"] is None
    assert c.get("/v1/jobs/999999").status_code == 404


def test_apply_links_are_http_only_in_every_response(c, agent_env):
    corpus.upsert_jobs([_job("AI Engineer", apply_link="javascript:alert(document.cookie)")])
    _rank()
    [job] = c.get("/v1/jobs").json()["items"]
    app_id = c.post(f"/v1/jobs/{job['id']}/application").json()["application_id"]
    worker = Worker(lease_s=30)
    while worker.run_once() is not None:
        pass
    assert c.get(f"/v1/applications/{app_id}").json()["status"] == "awaiting_approval"
    c.post(f"/v1/applications/{app_id}/decision", json={"action": "approve", "version": 1})
    while worker.run_once() is not None:
        pass
    detail = c.get(f"/v1/applications/{app_id}")
    assert detail.json()["packet"]["job"]["apply_link"] is None
    c.post("/v1/tracker/events", json={"company": "TestCo", "title": "AI Engineer",
                                       "event_type": "applied"})
    urls = ["/v1/jobs", f"/v1/jobs/{job['id']}", "/v1/rankings", "/v1/applications",
            f"/v1/applications/{app_id}", f"/v1/applications/{app_id}/artifacts/packet",
            "/v1/tracker"]
    for url in urls:
        r = c.get(url)
        assert r.status_code == 200 and "apply_link" in r.text, url
        assert "javascript" not in r.text, url
    # The stored data is untouched.
    assert "javascript" in store.get_application(app_id)["apply_link"]


# ---- an application for a job the agent did not pick --------------------------------------
def _titles_the_agent_picks(monkeypatch):
    monkeypatch.setenv("AGENT_MIN_SCORE", "0")
    run_graph.request_agent_run(trigger="api")
    Worker({run_graph.AGENT_RUN_KIND: run_graph.run_agent_run_task}, lease_s=30).run_once()
    return {a["title"] for a in store.list_applications()}


def test_a_job_outside_every_triage_filter_can_be_started_and_is_drafted(c, agent_env,
                                                                          monkeypatch):
    monkeypatch.setenv("AGENT_LOCATIONS", "Pune")
    corpus.upsert_jobs([_job("Staff AI Engineer", location="Berlin"), _job("AI Engineer")])
    assert _titles_the_agent_picks(monkeypatch) == {"AI Engineer"}         # not the Berlin one
    monkeypatch.setenv("AGENT_MIN_SCORE", "100")
    job = _by_title(c)["Staff AI Engineer"]
    r = c.post(f"/v1/jobs/{job['id']}/application")
    assert r.status_code == 202, r.text
    made = r.json()
    assert (made["job_id"], made["match_score"]) == (job["id"], job["match_score"])
    worker = Worker(lease_s=30)
    while worker.run_once() is not None:
        pass
    app = c.get(f"/v1/applications/{made['application_id']}").json()
    # The same graph, validators and gate: it waits for approval.
    assert (app["status"], app["version"], app["location"]) == ("awaiting_approval", 1, "Berlin")
    assert {"resume", "cover_letter"} <= set(app["validator"])
    assert app["match"]["score_breakdown"] and app["task"]["task_id"] == made["task_id"]
    assert (agent_env.apps / str(app["id"]) / "resume.docx").is_file()


def test_starting_uses_the_eligible_posting(c, monkeypatch):
    monkeypatch.setenv("AGENT_LOCATIONS", "Pune")
    corpus.upsert_jobs([_job("AI Engineer", location="Oslo", postings=[
        {"source": "ats", "posting_id": "1", "location": "Pune",
         "apply_link": "https://x.example/pune"}])])
    _rank()
    [job] = c.get("/v1/jobs").json()["items"]
    app_id = c.post(f"/v1/jobs/{job['id']}/application").json()["application_id"]
    app = store.get_application(app_id)
    assert (app["location"], app["apply_link"]) == ("Pune", "https://x.example/pune")


def test_a_second_application_is_a_409_that_names_the_first(c, agent_env):
    corpus.upsert_jobs([_job("AI Engineer")])
    _rank()
    [job] = c.get("/v1/jobs").json()["items"]
    # At once, and as the very first writes: the user's row is created too.
    answers, url = [], f"/v1/jobs/{job['id']}/application"
    barrier = threading.Barrier(4)

    def start():
        barrier.wait(10)
        answers.append(c.post(url))
    threads = [threading.Thread(target=start) for _ in range(4)]
    [t.start() for t in threads]
    [t.join(30) for t in threads]
    assert sorted(r.status_code for r in answers) == [202, 409, 409, 409]
    [made] = [r.json() for r in answers if r.status_code == 202]
    refused = [r for r in answers if r.status_code == 409]
    for r in refused:
        assert r.json()["application_id"] == made["application_id"]
        assert isinstance(r.json()["detail"], str)
    with agent_env.pg.connect() as conn:
        assert conn.execute(text("SELECT COUNT(*) FROM tasks WHERE kind = 'application'")
                            ).scalar() == 1


def test_a_job_without_a_current_score_cannot_be_started(c):
    corpus.upsert_jobs([_job("AI Engineer"),
                        _job("Director of Engineering", seniority="Senior",
                             clean_description="Requires 15+ years of experience.")])
    ids = {j["title"]: i for i, j in corpus.load_corpus_rows().rows}

    def start(title):
        r = c.post(f"/v1/jobs/{ids[title]}/application")
        assert r.status_code == 409 and "application_id" not in r.json()
        return r.json()["detail"]
    assert "no current score" in start("AI Engineer")                       # never ranked
    _rank()
    detail = c.get(f"/v1/jobs/{ids['Director of Engineering']}").json()
    assert (detail["passed"], detail["match_score"]) == (False, None)
    assert "hard filters" in start("Director of Engineering")
    corpus.upsert_jobs([_job("AI Engineer", clean_description="Now a COBOL job.")])
    assert c.get(f"/v1/jobs/{ids['AI Engineer']}").json()["score_is_current"] is False
    assert "no current score" in start("AI Engineer")                       # it changed
    _rank()
    assert c.post(f"/v1/jobs/{ids['AI Engineer']}/application").status_code == 202
    assert c.post("/v1/jobs/999999/application").status_code == 404


# ---- the overview ------------------------------------------------------------------------
def test_the_overview(c, agent_env, monkeypatch):
    from backend.ops import heartbeat
    monkeypatch.setenv("AGENT_DAILY_TOKEN_BUDGET", "1000000")
    body = c.get("/v1/overview").json()
    assert set(body["applications"].values()) == {0} and body["awaiting_approval"] == 0
    assert (body["last_scan"]["state"], body["last_agent_run"]["state"]) == ("idle", "idle")
    assert (body["worker"]["ok"], body["scheduler"]["ok"]) == (False, False)
    assert body["queue"] == {"ok": True, "error": None, "due": 0, "deferred": 0,
                             "running": 0, "lag_s": 0.0, "max_lag_s": 900.0}
    assert (body["token_budget"]["budget"], body["token_budget"]["used_today"]) == (1000000, 0)

    corpus.upsert_jobs([_job("AI Engineer"), _job("ML Engineer")])
    monkeypatch.setenv("AGENT_MIN_SCORE", "0")
    c.post("/v1/agent/runs")
    worker = Worker(lease_s=30)
    while worker.run_once() is not None:
        pass
    heartbeat.beat("h:1:w", "worker", state="idle")
    heartbeat.beat("h:2:s", "scheduler", state="leader", is_leader=True)
    body = c.get("/v1/overview").json()
    assert body["awaiting_approval"] == body["applications"]["awaiting_approval"] == 2
    assert body["last_agent_run"]["state"] == "done"
    assert body["worker"]["ok"] and body["scheduler"]["leader"] == "h:2:s"


def test_the_status_types_of_the_spec_are_the_databases():
    from typing import get_args
    from backend.api.schemas import ApplicationState, ApplicationStatus
    from backend.database.db import APPLICATION_STATUSES
    assert get_args(ApplicationStatus) == APPLICATION_STATUSES
    assert get_args(ApplicationState) == ("none", "any", *APPLICATION_STATUSES)


# ---- failed decisions and follow-ups -----------------------------------------------------
def test_failed_decisions_are_listed_until_they_are_retried(c, agent_env, monkeypatch):
    from backend.integrations import gmail_auth
    from test_agent_approval_db import JD_WITH_EMAIL, _draft
    from test_decision_retry_db import kill_the_decision
    from _fake_gmail import FakeGmailSession
    mailbox = FakeGmailSession(agent_env.apps.parent / "mailbox.json")
    monkeypatch.setenv("GMAIL_CREDENTIALS_FILE", str(agent_env.apps.parent / "client.json"))
    monkeypatch.setattr(gmail_auth, "authorized_session", lambda: mailbox)
    assert c.get("/v1/decisions/failed").json() == []
    app_id, _ = _draft(agent_env, monkeypatch, jd=JD_WITH_EMAIL)
    made = kill_the_decision(agent_env, app_id, monkeypatch)
    [failed] = c.get("/v1/decisions/failed").json()
    assert (failed["application_id"], failed["decision"], failed["task_id"]) == (
        app_id, "approve", made["task_id"])
    assert failed["error"] and failed["title"] and failed["company"]
    assert c.post(f"/v1/applications/{app_id}/decision/retry").status_code == 202
    assert c.get("/v1/decisions/failed").json() == []


def test_follow_ups_that_are_due_are_listed_with_their_draft(c, agent_env):
    corpus.upsert_jobs([_job("AI Engineer"), _job("ML Engineer")])
    _rank()
    ids = [c.post(f"/v1/jobs/{j['id']}/application").json()["application_id"]
           for j in c.get("/v1/jobs").json()["items"]]
    assert c.get("/v1/follow-ups/due").json() == []
    with agent_env.pg.begin() as conn:
        conn.execute(text("UPDATE applications SET follow_up_due = true"))
        conn.execute(text("INSERT INTO application_actions (application_id, action, status, "
                          "external_id) VALUES (:i, 'gmail_follow_up', 'done', 'draft-1')"),
                     {"i": ids[0]})
    due = {a["id"]: a for a in c.get("/v1/follow-ups/due").json()}
    assert set(due) == set(ids) and all(a["follow_up_due"] for a in due.values())
    assert due[ids[0]]["follow_up_draft"]["external_id"] == "draft-1"
    assert due[ids[1]]["follow_up_draft"] is None
