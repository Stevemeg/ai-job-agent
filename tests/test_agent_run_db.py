"""The agent run against a real Postgres: triage picks exactly the jobs the
spec allows, dispatch writes the application and its task atomically, and
re-running (or resuming) a run never duplicates an application."""
import json

import pytest

pytest.importorskip("sqlalchemy")
pytest.importorskip("langgraph.checkpoint.postgres")

from sqlalchemy import text                       # noqa: E402

from backend import taskqueue                     # noqa: E402
from backend.agent import run_graph, store        # noqa: E402
from backend.database import corpus               # noqa: E402
from backend.database.owner import owner_id      # noqa: E402
from backend.services import scoring              # noqa: E402
from backend.worker import Worker                 # noqa: E402

pytestmark = pytest.mark.db

PROFILE_HASH, CACHE_KEY = "p" * 64, "1:abcdef012345"


def _job(title, company="acme", location="Bengaluru, India", postings=None):
    job = {"title": title, "company": company, "location": location,
           "tags": [], "experience": "1 years", "seniority": "Junior",
           "clean_description": f"{title}: RAG with FAISS.",
           "apply_link": f"https://x/{title}", "source": "ats"}
    if postings is not None:
        job["postings"] = postings
    return job


def _seed(pg, specs, jobs=None):
    """specs: title -> (score, passed, days_since_seen, profile_hash, cache_key).
    jobs: title -> the job to upsert (default _job(title)).
    Returns {title: job_id}."""
    jobs = jobs or {}
    corpus.upsert_jobs([jobs.get(t) or _job(t) for t in specs])
    with pg.begin() as conn:
        ids = dict(conn.execute(text(
            "SELECT title, id FROM canonical_jobs")).all())
        for title, (score, passed, days, p_hash, key) in specs.items():
            conn.execute(text(
                "UPDATE canonical_jobs SET last_seen_at = now() - make_interval("
                "days => :d) WHERE id = :id"), {"d": days, "id": ids[title]})
            conn.execute(text(
                "INSERT INTO job_scores (job_id, profile_hash, cache_key, content_hash, "
                "passed, match_score, score_breakdown, explanation) VALUES (:j, :p, :k, "
                "'c', :passed, :s, CAST(:b AS jsonb), CAST(:e AS jsonb))"),
                {"j": ids[title], "p": p_hash, "k": key, "passed": passed,
                 "s": score if passed else None,
                 "b": json.dumps({"semantic": 0.5}) if passed else None,
                 "e": json.dumps({"strong_matches": []}) if passed else None})
    return ids


def _spec(score, passed=True, days=0, p_hash=PROFILE_HASH, key=CACHE_KEY):
    return (score, passed, days, p_hash, key)


def _triage(user_id, cap=50, min_score=80, age=14, policy=None):
    return store.triage(user_id=user_id, profile_hash=PROFILE_HASH,
                        cache_key=CACHE_KEY, min_score=min_score,
                        max_age_days=age, cap=cap, policy=policy)


@pytest.fixture
def user(pg, profile):
    return owner_id(profile)


def test_triage_applies_score_age_profile_and_cache_key_and_orders_by_score(pg, user):
    ids = _seed(pg, {
        "A": _spec(95), "B": _spec(90), "D": _spec(80),          # 80: inclusive
        "E": _spec(79.99),                                         # below threshold
        "F": _spec(None, passed=False),                            # gated out
        "G": _spec(99, days=15),                                   # too old
        "H": _spec(99, days=13),                                   # old but in window
        "I": _spec(97, p_hash="q" * 64),                           # another profile
        "J": _spec(97, key="1:000000000000"),                      # stale cache key
        "T1": _spec(85), "T2": _spec(85),                          # a tie
    })
    picked = _triage(user)
    assert [c["title"] for c in picked] == ["H", "A", "B", "T1", "T2", "D"]
    assert picked[0] == {"job_id": ids["H"], "match_score": 99.0, "title": "H",
                         "company": "acme", "location": "Bengaluru, India",
                         "apply_link": "https://x/H",
                         "location_match": "listed_location", "posting": None,
                         "memory_effects": None}
    assert ids["T1"] < ids["T2"]                                   # ties: job id


def test_triage_skips_jobs_with_an_application_or_a_closing_event(pg, user):
    from backend.database.events import log_outcome
    ids = _seed(pg, {t: _spec(90) for t in
                     ["applied", "dismissed", "declined", "saved", "drafted",
                      "has_app", "other_users_app", "untouched"]})
    for title, event in (("applied", "applied"), ("dismissed", "dismiss"),
                         ("declined", "declined"), ("saved", "save"),
                         ("drafted", "drafted")):
        log_outcome(user, "acme", title, event)
    store.dispatch(user_id=user, job_id=ids["has_app"], match_score=90,
                   profile_hash=PROFILE_HASH, cache_key=CACHE_KEY)
    with pg.begin() as conn:                    # a row from before v3
        other = conn.execute(text(
            "INSERT INTO users (email) VALUES ('someone@else') RETURNING id")).scalar()
    store.dispatch(user_id=other, job_id=ids["other_users_app"], match_score=90,
                   profile_hash=PROFILE_HASH, cache_key=CACHE_KEY)
    assert sorted(c["title"] for c in _triage(user)) == [
        "drafted", "other_users_app", "saved", "untouched"]


def test_triage_caps_the_batch(pg, user):
    _seed(pg, {f"J{i}": _spec(90 - i) for i in range(8)})
    assert [c["title"] for c in _triage(user, cap=3)] == ["J0", "J1", "J2"]
    assert _triage(user, cap=0) == []


def _posting(pid, location):
    return {"source": "greenhouse", "posting_id": pid, "location": location,
            "apply_link": f"https://x/posting/{pid}"}


def test_triage_keeps_only_location_eligible_jobs(pg, user):
    jobs = {
        "blr": _job("blr", location="Bengaluru"),
        "remote_india": _job("remote_india", location="Remote - India"),
        "remote": _job("remote", location="Remote"),
        "remote_us": _job("remote_us", location="Remote - USA"),
        "sf": _job("sf", location="San Francisco, CA"),
        "none": _job("none", location=None),
        # Only a posting qualifies: the application uses that posting.
        "sf_with_pune": _job("sf_with_pune", location="San Francisco, CA",
                             postings=[_posting("p1", "Remote, US"),
                                       _posting("p2", "Pune, Maharashtra")]),
        "sf_us_postings": _job("sf_us_postings", location="San Francisco",
                               postings=[_posting("p3", "Remote, US")]),
    }
    _seed(pg, {t: _spec(99 - i) for i, t in enumerate(jobs)}, jobs)
    picked = {c["title"]: c for c in _triage(user)}
    assert list(picked) == ["blr", "remote_india", "sf_with_pune"]
    assert picked["blr"]["posting"] is None
    assert picked["blr"]["apply_link"] == "https://x/blr"
    via = picked["sf_with_pune"]
    assert via["posting"]["posting_id"] == "p2"
    assert (via["location"], via["apply_link"]) == ("Pune, Maharashtra",
                                                    "https://x/posting/p2")

    # Opting in to global remote admits the remote ones, never San Francisco.
    from backend.agent.locations import LocationPolicy
    wide = {c["title"] for c in _triage(user, policy=LocationPolicy(
        accept_global_remote=True))}
    assert wide == {"blr", "remote_india", "remote", "remote_us", "sf_with_pune",
                    "sf_us_postings"}


def test_the_cap_counts_eligible_jobs_only(pg, user):
    jobs = {f"us{i}": _job(f"us{i}", location="Remote - USA") for i in range(5)}
    jobs.update({f"in{i}": _job(f"in{i}", location="Hyderabad") for i in range(3)})
    _seed(pg, {"us0": _spec(99), "us1": _spec(98), "us2": _spec(97), "us3": _spec(96),
               "us4": _spec(95), "in0": _spec(90), "in1": _spec(89), "in2": _spec(88)},
          jobs)
    assert [c["title"] for c in _triage(user, cap=2)] == ["in0", "in1"]


def test_triage_skips_seniority_titles_and_says_why(pg, user):
    from backend.agent.titles import TitlePolicy
    jobs = {"Senior Staff Software Engineer": _job("Senior Staff Software Engineer"),
            "Sr. ML Engineer": _job("Sr. ML Engineer"),
            "Leading-edge AI Engineer": _job("Leading-edge AI Engineer"),
            "AI Engineer": _job("AI Engineer"),
            "Lead Engineer, US": _job("Lead Engineer, US", location="Austin, TX")}
    _seed(pg, {t: _spec(99 - i) for i, t in enumerate(jobs)}, jobs)
    stats = {}
    picked = store.triage(user_id=user, profile_hash=PROFILE_HASH, cache_key=CACHE_KEY,
                          min_score=80, max_age_days=14, cap=50, stats=stats)
    assert [c["title"] for c in picked] == ["Leading-edge AI Engineer", "AI Engineer"]
    assert stats == {"considered": 5, "location": 1, "title": 2, "memory": 0,
                     "over_cap": 0}                      # location is checked first
    # The scores are untouched: the filter is triage-only.
    with pg.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM job_scores WHERE passed")
                            ).scalar() == 5
    # No exclusions: every location-eligible job comes back, in score order.
    assert [c["title"] for c in store.triage(
        user_id=user, profile_hash=PROFILE_HASH, cache_key=CACHE_KEY, min_score=80,
        max_age_days=14, cap=50, title_policy=TitlePolicy(()))] == [
        "Senior Staff Software Engineer", "Sr. ML Engineer", "Leading-edge AI Engineer",
        "AI Engineer"]


def test_the_cap_counts_jobs_the_title_filter_keeps(pg, user):
    jobs = {f"Senior {i}": _job(f"Senior {i}") for i in range(3)}
    jobs.update({f"Engineer {i}": _job(f"Engineer {i}") for i in range(3)})
    _seed(pg, {"Senior 0": _spec(99), "Senior 1": _spec(98), "Senior 2": _spec(97),
               "Engineer 0": _spec(90), "Engineer 1": _spec(89), "Engineer 2": _spec(88)},
          jobs)
    assert [c["title"] for c in _triage(user, cap=2)] == ["Engineer 0", "Engineer 1"]
    # The counts cover every job over the gate, not just those read before the cap.
    stats = {}
    store.triage(user_id=user, profile_hash=PROFILE_HASH, cache_key=CACHE_KEY,
                 min_score=80, max_age_days=14, cap=1, stats=stats)
    assert stats == {"considered": 6, "location": 0, "title": 3, "memory": 0, "over_cap": 2}
    # Nothing may start: still nothing is picked, and the sum still adds up.
    assert store.triage(user_id=user, profile_hash=PROFILE_HASH, cache_key=CACHE_KEY,
                        min_score=80, max_age_days=14, cap=0, stats=stats) == []
    assert stats == {"considered": 6, "location": 0, "title": 3, "memory": 0, "over_cap": 3}


def test_dispatch_records_the_posting_and_reads_use_it(pg, user):
    jobs = {"sf": _job("sf", location="San Francisco",
                       postings=[_posting("p9", "Gurugram")])}
    ids = _seed(pg, {"sf": _spec(91)}, jobs)
    [c] = _triage(user)
    made = store.dispatch(user_id=user, job_id=ids["sf"], match_score=91,
                          profile_hash=PROFILE_HASH, cache_key=CACHE_KEY,
                          posting=c["posting"])
    app = store.get_application(made["application_id"])
    assert (app["location"], app["apply_link"]) == ("Gurugram", "https://x/posting/p9")
    loaded = store.load_application(made["application_id"])
    assert (loaded["location"], loaded["apply_link"]) == ("Gurugram",
                                                          "https://x/posting/p9")
    with pg.connect() as conn:
        stored = conn.execute(text("SELECT posting FROM applications")).scalar()
    assert stored["posting_id"] == "p9"


# ---- dispatch -------------------------------------------------------------------------

def _counts(pg):
    with pg.connect() as conn:
        return (conn.execute(text("SELECT count(*) FROM applications")).scalar(),
                conn.execute(text("SELECT count(*) FROM tasks WHERE kind = 'application'"
                                  )).scalar())


def test_dispatch_writes_the_application_and_its_task_or_neither(pg, user, monkeypatch):
    ids = _seed(pg, {"A": _spec(90)})
    real_enqueue = taskqueue.enqueue

    def dies(*args, **kwargs):
        raise RuntimeError("worker died between the insert and the enqueue")
    monkeypatch.setattr(taskqueue, "enqueue", dies)
    with pytest.raises(RuntimeError):
        store.dispatch(user_id=user, job_id=ids["A"], match_score=90,
                       profile_hash=PROFILE_HASH, cache_key=CACHE_KEY)
    assert _counts(pg) == (0, 0)                                   # neither

    monkeypatch.setattr(taskqueue, "enqueue", real_enqueue)
    made = store.dispatch(user_id=user, job_id=ids["A"], match_score=90,
                          profile_hash=PROFILE_HASH, cache_key=CACHE_KEY)
    assert _counts(pg) == (1, 1)                                   # both
    task = taskqueue.get_task(made["task_id"])
    app = store.get_application(made["application_id"])
    assert task["payload"] == {"application_id": app["id"]}
    assert task["idempotency_key"] == f"application:{app['id']}"
    assert app["thread_id"] == f"application:{app['id']}"
    assert (app["status"], app["match_score"], app["cache_key"]) == ("queued", 90.0,
                                                                     CACHE_KEY)
    # Again for the same (user, job): nothing new.
    assert store.dispatch(user_id=user, job_id=ids["A"], match_score=90,
                          profile_hash=PROFILE_HASH, cache_key=CACHE_KEY) is None
    assert _counts(pg) == (1, 1)


# ---- the run graph, end to end (real rank, fake semantic score) ------------------------

def _corpus(n=4):
    corpus.upsert_jobs([{**_job(f"AI Engineer {i}"),
                         "clean_description": "Build RAG pipelines with FAISS, "
                                              "LLMs and Pandas. Git required."}
                        for i in range(n)])


def _run_agent(monkeypatch, **env):
    monkeypatch.setenv("AGENT_MIN_SCORE", "0")
    for k, v in env.items():
        monkeypatch.setenv(k, str(v))
    task_id = run_graph.request_agent_run(trigger="api")
    result = Worker({run_graph.AGENT_RUN_KIND: run_graph.run_agent_run_task},
                    lease_s=30).run_once()
    return task_id, result, taskqueue.get_task(task_id)


def test_a_run_honours_agent_locations(agent_env, monkeypatch):
    corpus.upsert_jobs([
        {**_job("AI Engineer US", location="Remote - USA"),
         "clean_description": "Build RAG pipelines with FAISS and LLMs."},
        {**_job("AI Engineer Pune", location="Pune"),
         "clean_description": "Build RAG pipelines with FAISS and LLMs."}])
    _, run, task = _run_agent(monkeypatch)
    assert run.outcome == "succeeded", run.error
    assert [d["title"] for d in task["result"]["dispatched"]] == ["AI Engineer Pune"]
    assert task["result"]["settings"]["accept_global_remote"] is False
    assert "Pune" in task["result"]["settings"]["locations"]
    _, run, task = _run_agent(monkeypatch, AGENT_ACCEPT_GLOBAL_REMOTE="true")
    assert [d["title"] for d in task["result"]["dispatched"]] == ["AI Engineer US"]


def test_a_run_honours_agent_exclude_title_words(agent_env, monkeypatch):
    jd = "Build RAG pipelines with FAISS and LLMs."
    corpus.upsert_jobs([{**_job("Senior AI Engineer"), "clean_description": jd},
                        {**_job("AI Engineer"), "clean_description": jd},
                        {**_job("AI Intern"), "clean_description": jd}])
    _, run, task = _run_agent(monkeypatch)
    assert run.outcome == "succeeded", run.error
    assert sorted(d["title"] for d in task["result"]["dispatched"]) == ["AI Engineer",
                                                                        "AI Intern"]
    assert task["result"]["excluded"] == {"location": 0, "title": 1, "memory": 0}
    assert "senior" in task["result"]["settings"]["exclude_title_words"]
    # A custom list replaces the default one.
    _, run, task = _run_agent(monkeypatch, AGENT_EXCLUDE_TITLE_WORDS="intern")
    assert [d["title"] for d in task["result"]["dispatched"]] == ["Senior AI Engineer"]


def test_a_runs_numbers_add_up(agent_env, monkeypatch):
    from backend.agent import memory
    from backend.api.schemas import AgentRunStatus
    from backend.database.owner import owner_id
    from backend.services import ranking
    memory.create_stated(owner_id(ranking.load_profile_if_present()), kind="company_avoid",
                         value="avoided")
    jd = "Build RAG pipelines with FAISS and LLMs."
    corpus.upsert_jobs([{**job, "clean_description": jd} for job in (
        *(_job(f"AI Engineer {i}") for i in range(5)),
        *(_job(f"AI Engineer US {i}", location="Austin, TX") for i in range(4)),
        *(_job(f"Senior AI Engineer {i}") for i in range(3)),
        *(_job(f"AI Engineer {i}", company="avoided") for i in range(2)))])

    def numbers(task):
        r = AgentRunStatus.model_validate(run_graph.agent_run_status(task)).result
        assert r.considered == sum(r.excluded.values()) + r.over_cap + r.triaged
        return {"considered": r.considered, **r.excluded, "over_cap": r.over_cap,
                "triaged": r.triaged}
    _, run, task = _run_agent(monkeypatch, AGENT_MAX_DRAFTS_PER_RUN=2)
    assert run.outcome == "succeeded", run.error
    assert numbers(task) == {"considered": 14, "location": 4, "title": 3, "memory": 2,
                             "over_cap": 3, "triaged": 2}
    # The next run doesn't see the two jobs that have an application by now.
    _, _, task = _run_agent(monkeypatch, AGENT_MAX_DRAFTS_PER_RUN=50)
    assert numbers(task) == {"considered": 12, "location": 4, "title": 3, "memory": 2,
                             "over_cap": 0, "triaged": 3}
    # What a run from before v3 stored has no such numbers: null, never a guess.
    old = {k: v for k, v in task["result"].items() if k not in ("considered", "over_cap")}
    r = AgentRunStatus.model_validate(run_graph.agent_run_status({**task, "result": old})).result
    assert (r.considered, r.over_cap) == (None, None)
    assert (r.triaged, r.excluded["location"]) == (3, 4)


def test_a_run_refreshes_triages_and_dispatches(agent_env, profile, monkeypatch):
    _corpus(4)
    task_id, run, task = _run_agent(monkeypatch, AGENT_MAX_DRAFTS_PER_RUN=3)
    assert run.outcome == "succeeded", run.error
    result = task["result"]
    assert result["refresh"]["scored"] == 4                 # first rank: everything
    assert result["profile_hash"] == scoring.profile_hash(profile)
    assert result["cache_key"] == scoring.cache_key()
    assert (result["triaged"], len(result["dispatched"])) == (3, 3)
    scores = [d["match_score"] for d in result["dispatched"]]
    assert scores == sorted(scores, reverse=True)
    assert _counts(agent_env.pg) == (3, 3)
    assert agent_env.ranked_file.exists()                   # the rank published

    # A second run: the rank is a no-op, the 3 jobs are taken, 1 is left.
    _, run, task = _run_agent(monkeypatch, AGENT_MAX_DRAFTS_PER_RUN=3)
    assert task["result"]["refresh"]["scored"] == 0
    assert (task["result"]["triaged"], len(task["result"]["dispatched"])) == (1, 1)
    _, run, task = _run_agent(monkeypatch)
    assert task["result"]["triaged"] == 0
    assert _counts(agent_env.pg) == (4, 4)                  # never a duplicate


def test_a_run_that_dies_in_dispatch_resumes_without_duplicates(agent_env, monkeypatch):
    _corpus(3)
    real = store.dispatch
    calls = []

    def dies_on_the_second(**kwargs):
        calls.append(kwargs["job_id"])
        if len(calls) == 2:
            raise RuntimeError("worker died mid-dispatch")
        return real(**kwargs)
    monkeypatch.setattr(store, "dispatch", dies_on_the_second)
    task_id, run, task = _run_agent(monkeypatch)
    assert run.outcome == "failed" and task["status"] == "queued"
    assert _counts(agent_env.pg) == (1, 1)

    monkeypatch.setattr(store, "dispatch", real)
    with agent_env.pg.begin() as conn:
        conn.execute(text("UPDATE tasks SET run_after = now()"))
    run = Worker({run_graph.AGENT_RUN_KIND: run_graph.run_agent_run_task},
                 lease_s=30).run_once()
    task = taskqueue.get_task(task_id)
    assert run.outcome == "succeeded" and task["attempts"] == 2
    # The same thread resumed at dispatch: triage was not redone, the first
    # job's application was found, the other two were created.
    assert task["result"]["triaged"] == 3
    assert task["result"]["skipped_existing"] == 1
    assert len(task["result"]["dispatched"]) == 2
    assert _counts(agent_env.pg) == (3, 3)


def test_without_a_profile_the_run_is_skipped(agent_env, monkeypatch):
    agent_env.profile_file.unlink()
    _corpus(2)
    _, run, task = _run_agent(monkeypatch)
    assert run.outcome == "succeeded"
    assert task["result"]["skipped"].startswith("no candidate profile")
    assert _counts(agent_env.pg) == (0, 0)


def test_one_run_at_a_time(agent_env):
    run_graph.request_agent_run(trigger="api")
    with pytest.raises(taskqueue.ConcurrencyConflict):
        run_graph.request_agent_run(trigger="api")
