"""API contract tests. FastAPI is a light dependency; tests skip cleanly
where it isn't installed. All file paths are monkeypatched to tmp_path so
tests can never touch real user data."""
import json

import pytest

fastapi = pytest.importorskip("fastapi")
from fastapi.testclient import TestClient          # noqa: E402

from backend.api.app import app                    # noqa: E402
from backend.api import deps                       # noqa: E402
from backend.api.routers import rankings as rankings_router  # noqa: E402


@pytest.fixture
def client(tmp_path, monkeypatch, profile, api_client):
    """TestClient with all data paths redirected to tmp_path."""
    profile_file = tmp_path / "candidate_profile.json"
    jobs_file = tmp_path / "jobs.json"
    ranked_file = tmp_path / "ranked_jobs.json"

    profile_file.write_text(json.dumps(profile), encoding="utf-8")
    jobs_file.write_text(json.dumps([
        {"title": "AI Engineer", "company": "TestCo",
         "clean_description": "LLM work. Docker required.", "tags": []},
    ] * 40), encoding="utf-8")

    monkeypatch.setattr(deps, "PROFILE_FILE", profile_file)
    monkeypatch.setattr(deps, "JOBS_FILE", jobs_file)
    monkeypatch.setattr(deps, "RANKED_FILE", ranked_file)
    monkeypatch.setattr(rankings_router, "RANKED_FILE", ranked_file)

    return api_client(), tmp_path


def test_healthz_reports_formula_version(client):
    c, _ = client
    body = c.get("/healthz").json()
    assert body["status"] == "ok"
    assert "formula_version" in body


def test_get_profile_roundtrip(client, profile):
    c, _ = client
    r = c.get("/v1/profile")
    assert r.status_code == 200
    assert r.json()["name"] == profile["name"]


def test_profile_404_when_missing(client, monkeypatch, tmp_path):
    c, _ = client
    monkeypatch.setattr(deps, "PROFILE_FILE", tmp_path / "nope.json")
    assert c.get("/v1/profile").status_code == 404


def test_health_endpoint_matches_engine(client, profile):
    c, _ = client
    body = c.get("/v1/profile/health").json()
    from backend.analysis.resume_health import compute_health
    assert body["score"] == compute_health(profile)["score"]
    assert body["grade"] in "ABCDE"
    # Each part says how it is scored, in the words the demo uses too.
    from backend.analysis.labels import DOMAIN_LABELS, HEALTH_EXPLANATIONS
    assert {part: scored["how"] for part, scored in body["breakdown"].items()} \
        == HEALTH_EXPLANATIONS
    from backend.matching_engine.domain_filter import detect_candidate_domains
    assert body["domains"] == [DOMAIN_LABELS[d] for d in detect_candidate_domains(profile)]
    assert body["domains"]


def test_careers_and_gaps_endpoints(client):
    c, _ = client
    careers = c.get("/v1/profile/careers").json()
    assert careers and all(0 <= x["fit_pct"] <= 100 for x in careers)
    gaps = c.get("/v1/profile/gaps").json()
    assert any(g["skill"] == "Docker" for g in gaps)   # in fixture jobs
    for g in gaps:
        assert set(g) >= {"skill", "demand_pct", "role_demand_pct",
                          "role_weighted", "priority"}
        assert g["demand_pct"] == round(g["jobs_mentioning"] / g["total_jobs"] * 100, 1)


def test_rankings_404_before_any_run(client):
    c, _ = client
    assert c.get("/v1/rankings").status_code == 404


def test_rankings_pagination_and_filter(client):
    c, tmp = client
    ranked = [{"title": f"Job {i}", "company": "X", "match_score": float(i),
               "score_breakdown": {"skill_overlap": 0.1, "semantic": 0.5,
                                   "role": 1.0, "seniority": 1.0},
               "strong_matches": [], "likely_matches": [],
               "missing_skills": [], "apply_link": None, "location": None}
              for i in range(60, 0, -1)]
    (tmp / "ranked_jobs.json").write_text(json.dumps(ranked), encoding="utf-8")

    r = c.get("/v1/rankings?limit=10").json()
    assert len(r) == 10 and r[0]["match_score"] == 60.0
    r2 = c.get("/v1/rankings?limit=10&offset=10").json()
    assert r2[0]["match_score"] == 50.0
    r3 = c.get("/v1/rankings?min_score=55").json()
    assert all(j["match_score"] >= 55 for j in r3) and len(r3) == 6


def test_ranking_status_reports_previous_run(client):
    c, tmp = client
    (tmp / "ranked_jobs.json").write_text("[]", encoding="utf-8")
    body = c.get("/v1/rankings/status").json()
    assert body["state"] in ("idle", "done")


def test_non_pdf_upload_rejected(client):
    c, _ = client
    r = c.post("/v1/resumes",
               files={"file": ("resume.txt", b"hello", "text/plain")})
    assert r.status_code == 422


def test_put_profile_saves_to_patched_path(client, monkeypatch, profile):
    c, tmp = client
    from backend.resume_parser import api as parser_api
    target = tmp / "saved_profile.json"
    monkeypatch.setattr(parser_api, "PROFILE_FILE", target)

    profile["name"] = "Edited Name"
    r = c.put("/v1/profile", json=profile)
    assert r.status_code == 200
    assert json.loads(target.read_text(encoding="utf-8"))["name"] == "Edited Name"


def test_event_validation_rejects_bad_type(client):
    c, _ = client
    r = c.post("/v1/tracker/events", json={
        "company": "X", "title": "Y", "event_type": "ghosted"})
    assert r.status_code == 422        # schema rejects before touching the DB


def test_start_ranking_without_a_db_is_503(client):
    """No database configured (conftest strips it): there is no queue to
    run on, so POST refuses clearly instead of ranking in-process."""
    c, tmp = client
    r = c.post("/v1/rankings")
    assert r.status_code == 503
    assert "DATABASE_URL" in r.json()["detail"]
    assert not (tmp / "ranked_jobs.json").exists()


def test_ranking_status_without_a_db_or_previous_run_is_idle(client):
    c, _ = client
    assert c.get("/v1/rankings/status").json() == {
        "state": "idle", "detail": "", "ranked_count": None}


# ---- /v1/scans without a (reachable) database ---------------------------------------

def test_scans_need_a_database(client):
    c, _ = client
    for method, path in (("post", "/v1/scans"), ("get", "/v1/scans/latest")):
        r = getattr(c, method)(path)
        assert r.status_code == 503
        assert "DATABASE_URL" in r.json()["detail"]


def test_scan_post_with_an_unreachable_database_is_503(client, monkeypatch):
    pytest.importorskip("psycopg2")
    import socket
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        closed = s.getsockname()[1]
    monkeypatch.setenv("DB_HOST", "127.0.0.1")
    monkeypatch.setenv("DB_PORT", str(closed))
    monkeypatch.setenv("DB_CONNECT_TIMEOUT", "1")
    c, _ = client
    r = c.post("/v1/scans")
    assert r.status_code == 503
    assert "Database unavailable" in r.json()["detail"]


# ---- /v1/agent and /v1/applications without a database -------------------------------

def test_the_agent_endpoints_need_a_database(client):
    c, _ = client
    for method, path in (("post", "/v1/agent/runs"), ("get", "/v1/agent/runs/latest"),
                         ("get", "/v1/applications"), ("get", "/v1/applications/1"),
                         ("get", "/v1/applications/1/artifacts/resume_docx")):
        r = getattr(c, method)(path)
        assert r.status_code == 503, path
        assert "DATABASE_URL" in r.json()["detail"]


def test_the_decision_endpoint_needs_a_database(client, monkeypatch):
    c, _ = client
    r = c.post("/v1/applications/1/decision", json={"action": "approve", "version": 1})
    assert r.status_code == 503 and "DATABASE_URL" in r.json()["detail"]


# ---- API_TOKEN (sessions: test_auth_db.py) --------------------------------------------

def test_every_route_requires_the_token(client, monkeypatch):
    """Black-box: every route answers 401 without the token, reads
    included, and including routes added later."""
    # The public API as OpenAPI describes it: stable across FastAPI versions
    # (0.165 no longer flattens included routers into app.routes).
    monkeypatch.setenv("API_TOKEN", "s3cret")
    c = TestClient(app)
    routes = [(method.upper(), path) for path, ops in app.openapi()["paths"].items()
              for method in sorted(ops)]
    assert {p for _, p in routes} >= {
        "/v1/resumes", "/v1/profile", "/v1/rankings", "/v1/scans", "/v1/tracker/events",
        "/v1/agent/runs", "/v1/applications/{application_id}/decision",
        "/healthz", "/readyz", "/metrics", "/v1/auth/login", "/v1/auth/session"}
    for method, path in routes:
        if path in ("/healthz", "/v1/auth/login"):         # the only open ones
            continue
        url = path.replace("{application_id}", "1")
        r = c.request(method, url, json={})
        assert r.status_code == 401, (method, path, r.status_code)
    assert c.get("/healthz").status_code == 200


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer wrong"},
                                     {"Authorization": "s3cret"},
                                     {"Authorization": "Basic s3cret"}])
def test_with_api_token_set_a_missing_or_wrong_token_is_401(client, monkeypatch, headers):
    monkeypatch.setenv("API_TOKEN", "s3cret")
    c, _ = client
    for method, path, body in (
            ("post", "/v1/applications/1/decision", {"action": "approve", "version": 1}),
            ("post", "/v1/agent/runs", None), ("post", "/v1/rankings", None),
            ("post", "/v1/scans", None), ("put", "/v1/profile", {})):
        r = getattr(c, method)(path, json=body, headers=headers)
        assert r.status_code == 401, (path, r.status_code)
        assert r.headers["www-authenticate"] == "Bearer"


def test_with_the_right_token_the_request_goes_through(client, monkeypatch):
    monkeypatch.setenv("API_TOKEN", "s3cret")
    c = TestClient(app)
    good = {"Authorization": "Bearer s3cret"}
    r = c.post("/v1/applications/1/decision", json={"action": "approve", "version": 1},
               headers=good)
    assert r.status_code == 503                      # past auth; no database here
    assert c.get("/healthz").status_code == 200      # needs no token
    assert c.get("/v1/profile", headers=good).status_code == 200


@pytest.mark.parametrize("headers", [{}, {"Authorization": "Bearer "},
                                     {"Authorization": "Bearer x"}])
def test_without_api_token_nothing_passes(client, monkeypatch, headers):
    """Fail closed: no credentials configured means no access, not an open API."""
    monkeypatch.delenv("API_TOKEN", raising=False)
    c = TestClient(app)
    for method, path in (("post", "/v1/agent/runs"), ("get", "/v1/profile")):
        assert getattr(c, method)(path, headers=headers).status_code == 401


# ---- Phase 8: the profile editor's API ------------------------------------------------
INTERNSHIP = {"title": "ML Intern", "company": "Acme Analytics", "dates": "Jun 2025 - Aug 2025",
              "location": "Bengaluru", "bullets": ["Built a ticket classifier."]}


@pytest.fixture
def saving(client, monkeypatch):
    """PUTs save where GET reads (both the tmp profile file)."""
    from backend.resume_parser import api as parser_api
    c, tmp = client
    monkeypatch.setattr(parser_api, "PROFILE_FILE", deps.PROFILE_FILE)
    return c, deps.PROFILE_FILE


def test_put_profile_keeps_experience(saving, profile):
    c, path = saving
    r = c.put("/v1/profile", json={**profile, "experience": [INTERNSHIP]})
    assert r.status_code == 200
    assert r.json()["experience"] == [INTERNSHIP]
    assert json.loads(path.read_text(encoding="utf-8"))["experience"] == [INTERNSHIP]
    assert c.get("/v1/profile").json()["experience"] == [INTERNSHIP]


def test_what_counts_as_a_change_to_the_profile(profile):
    from backend.resume_parser.api import same_profile
    skills = [{k: v for k, v in s.items()} for s in profile["skills"]]
    same = [dict(reversed(profile.items())),                              # the order of keys
            {**profile, "experience": [], "note": None},                  # empty is left out
            {**profile, "name": f" {profile['name']} "},
            {**profile, "projects": [{**p, "description": p["description"].strip()}
                                     for p in profile["projects"]]}]
    assert all(same_profile(profile, other) for other in same)
    assert same_profile({"skills": [{"skill": "RAG"}]},
                        {"skills": [{"skill": "RAG", "category": "Other", "domain": "General"}]})
    changed = [{**profile, "name": "test candidate"}, {**profile, "linkedin": None},
               {**profile, "skills": skills[1:]}, {**profile, "skills": skills[::-1]},
               {**profile, "education": [*profile["education"], {}]},     # an empty entry shows
               {**profile, "projects": [{**p, "description": p["description"].replace("  ", " ")
                                         .replace("RAG", "R AG")} for p in profile["projects"]],
                "phone": ""}]
    assert not any(same_profile(profile, other) for other in changed)


def test_an_unreadable_stored_profile_is_replaced(saving, profile):
    c, path = saving
    path.write_text("{not json", encoding="utf-8")
    assert c.put("/v1/profile", json=profile).status_code == 200
    assert json.loads(path.read_text(encoding="utf-8"))["name"] == profile["name"]


GAPS = {"name": "Asha Example", "email": "a@example.com", "phone": None, "linkedin": None,
        "github": None, "skills": [{"skill": "Rust", "category": None, "domain": None}],
        "education": [{"college": None, "degree": "B.E.", "cgpa": None, "years": None}],
        "projects": [{"title": "Planner", "duration": None, "description": None}],
        "experience": [{"title": "Intern", "company": None, "dates": None, "location": None,
                        "bullets": []}]}


def test_a_profile_with_gaps_is_returned_with_empty_texts(saving):
    """The parser writes null for what it doesn't find in a resume."""
    c, path = saving
    path.write_text(json.dumps(GAPS), encoding="utf-8")
    answer = c.get("/v1/profile")
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert body["phone"] == "" and body["linkedin"] is None
    assert body["education"] == [{"college": "", "degree": "B.E.", "cgpa": "", "years": ""}]
    assert body["projects"] == [{"title": "Planner", "duration": "", "description": ""}]
    assert body["experience"][0]["company"] == ""
    # The parts can be saved, and saving the same is still no change.
    assert c.put("/v1/profile/education", json=body["education"]).status_code == 200
    assert c.put("/v1/profile", json={**body, "skills": GAPS["skills"]}).status_code == 200
    assert json.loads(path.read_text(encoding="utf-8"))["education"] == GAPS["education"]


def test_put_experience_replaces_only_the_experience(saving, profile):
    c, path = saving
    r = c.put("/v1/profile/experience", json=[INTERNSHIP, {"company": "Beta Labs",
                                                           "team": "Search"}])
    assert r.status_code == 200
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert saved["experience"] == [INTERNSHIP, {"title": "", "company": "Beta Labs",
                                                "dates": "", "location": "", "bullets": [],
                                                "team": "Search"}]
    assert {k: saved[k] for k in profile} == profile          # nothing else changed
    assert path.with_suffix(".json.bak").exists()             # the old one is kept


def test_put_education_adds_and_corrects_entries(saving, profile):
    c, path = saving
    education = [{"college": "Test Institute", "degree": "B.E. Information Science",
                  "cgpa": "8.2", "years": "2022 - 2026"},
                 {"college": "Test PU College", "degree": "PUC", "years": "2020 - 2022"}]
    r = c.put("/v1/profile/education", json=education)
    assert r.status_code == 200
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert [e["degree"] for e in saved["education"]] == ["B.E. Information Science", "PUC"]
    assert saved["projects"] == profile["projects"]


def test_profile_editor_puts_need_the_token_and_a_profile(saving, monkeypatch, tmp_path):
    c, _ = saving
    monkeypatch.setenv("API_TOKEN", "s3cret")
    for path in ("/v1/profile/experience", "/v1/profile/education"):
        assert c.put(path, json=[]).status_code == 401
        assert c.put(path, json=[], headers={"Authorization": "Bearer s3cret"}
                     ).status_code == 200
    monkeypatch.setattr(deps, "PROFILE_FILE", tmp_path / "none.json")
    assert c.put("/v1/profile/experience", json=[],
                 headers={"Authorization": "Bearer s3cret"}).status_code == 404


# ---- resume upload ---------------------------------------------------------------------
@pytest.fixture
def parser(client, monkeypatch, profile):
    """The upload with a stand-in parser (CI has no PyMuPDF)."""
    from types import SimpleNamespace
    from backend.resume_parser import api as parser_api
    saved = []
    monkeypatch.setattr(parser_api, "parse_resume_pdf", lambda path: dict(profile))
    monkeypatch.setattr(parser_api, "save_profile", saved.append)
    return SimpleNamespace(c=client[0], api=parser_api, saved=saved)


def _upload(c, content, name="resume.pdf"):
    return c.post("/v1/resumes", files={"file": (name, content, "application/pdf")})


@pytest.mark.parametrize("content, ok", [
    (b"%PDF-1.7\n...", True), (b"\xef\xbb\xbf\n%PDF-1.4\n...", True),       # a BOM before it
    (b"PK\x03\x04 a Word file renamed to .pdf", False), (b"", False),
    (b" " * 1024 + b"%PDF-1.7", False)])
def test_an_upload_needs_a_pdf_signature(parser, content, ok):
    r = _upload(parser.c, content)
    assert r.status_code == (200 if ok else 422), r.text
    assert len(parser.saved) == (1 if ok else 0)
    if not ok:
        assert "not a PDF" in r.json()["detail"]


def test_an_upload_with_gaps_is_returned(parser, monkeypatch):
    from backend.resume_parser import api as parser_api
    monkeypatch.setattr(parser_api, "parse_resume_pdf", lambda path: dict(GAPS))
    answer = _upload(parser.c, b"%PDF-1.7 ...")
    assert answer.status_code == 200, answer.text
    assert answer.json()["profile"]["phone"] == ""
    assert answer.json()["parse_confidence"]["sections"]["Contact"]["warnings"]


def test_an_upload_in_which_nothing_was_found_keeps_the_profile(parser, monkeypatch):
    """A scanned resume: its name may be read, and nothing else."""
    empty = {"name": "Unknown", "email": "", "phone": "", "linkedin": None, "github": None,
             "skills": [], "education": [], "projects": [], "experience": []}
    monkeypatch.setattr(parser.api, "parse_resume_pdf", lambda path: dict(empty))
    r = _upload(parser.c, b"%PDF-1.7 ...")
    assert r.status_code == 422 and "scanned" in r.json()["detail"]
    assert parser.saved == []


def test_an_upload_over_the_limit_is_a_413(parser):
    r = _upload(parser.c, b"%PDF-" + b"x" * (10 * 1024 * 1024))
    assert r.status_code == 413 and parser.saved == []


def test_a_slow_parse_does_not_hold_up_other_requests(parser, monkeypatch, profile):
    """The parse runs in a worker thread: the event loop keeps serving."""
    import threading
    started, release, peak = threading.Event(), threading.Event(), [0, 0]

    def slow(path):
        peak[0] += 1
        peak[1] = max(peak)
        started.set()
        release.wait(20)
        peak[0] -= 1
        return dict(profile)
    monkeypatch.setattr(parser.api, "parse_resume_pdf", slow)
    with parser.c as c:                                    # one event loop for all requests
        results = []
        uploads = [threading.Thread(target=lambda: results.append(_upload(c, b"%PDF-1.7")))
                   for _ in range(2)]
        [t.start() for t in uploads]
        assert started.wait(10)
        try:
            assert c.get("/healthz", timeout=5).status_code == 200
            assert results == []                           # both still parsing or waiting
        finally:
            release.set()
        [t.join(20) for t in uploads]
    assert [r.status_code for r in results] == [200, 200]
    assert peak[1] == 1                                    # PyMuPDF: one at a time


# ---- apply links -------------------------------------------------------------------------
@pytest.mark.parametrize("value, expected", [
    ("https://jobs.example.com/1?a=b#c", "https://jobs.example.com/1?a=b#c"),
    ("HTTP://jobs.example.com", "HTTP://jobs.example.com"), ("  https://x.example ", "https://x.example"),
    ("javascript:alert(1)", None), ("java\nscript:alert(1)", None), ("data:text/html,x", None),
    ("//evil.example", None), ("https:evil.example", None), ("https:///x", None),
    ("https://a.example/\n.evil", None), ("ftp://x.example", None), ("", None), (None, None),
    (7, None)])
def test_only_http_links_leave_the_api(value, expected):
    from backend.api.links import http_link, with_safe_links
    assert http_link(value) == expected
    assert with_safe_links({"job": [{"apply_link": value, "title": "x"}]}) == {
        "job": [{"apply_link": expected, "title": "x"}]}


def test_the_new_reads_need_a_database(client):
    c, _ = client
    for method, path in (("get", "/v1/jobs"), ("get", "/v1/jobs/1"),
                         ("post", "/v1/jobs/1/application"), ("get", "/v1/overview"),
                         ("post", "/v1/applications/1/retry"), ("get", "/v1/decisions/failed"),
                         ("get", "/v1/follow-ups/due")):
        r = getattr(c, method)(path)
        assert r.status_code == 503 and "DATABASE_URL" in r.json()["detail"], path


# ---- saves that would undo each other -------------------------------------------------
SAVES = {"/v1/profile": lambda p: {**p, "phone": "+91 1111111111"},
         "/v1/profile/education": lambda p: [{"college": "Another", "degree": "M.E.",
                                              "cgpa": "", "years": ""}],
         "/v1/profile/experience": lambda p: [INTERNSHIP]}


@pytest.mark.parametrize("path", SAVES)
def test_a_save_on_an_older_profile_is_refused(saving, profile, path):
    c, file = saving
    read = c.get("/v1/profile")
    etag, body = read.headers["ETag"], SAVES[path](read.json())
    assert etag == c.get("/v1/profile").headers["ETag"]
    # Someone else saves first.
    first = c.put("/v1/profile", json={**read.json(), "name": "Changed Elsewhere"},
                  headers={"If-Match": etag})
    assert first.status_code == 200 and first.headers["ETag"] != etag
    before = file.read_bytes()
    late = c.put(path, json=body, headers={"If-Match": etag})
    assert late.status_code == 412, late.text
    assert late.headers["content-type"] == "application/problem+json"
    assert late.json()["title"] == "Precondition Failed" and "changed" in late.json()["detail"]
    assert file.read_bytes() == before
    # With the version it has now, or without the header (scripts), it is saved.
    now = c.get("/v1/profile").headers["ETag"]
    assert now == first.headers["ETag"]
    saved = c.put(path, json=body, headers={"If-Match": f'"other", {now}'})
    assert saved.status_code == 200
    assert saved.headers["ETag"] == c.get("/v1/profile").headers["ETag"] != now
    assert c.put(path, json=SAVES[path](read.json())).status_code == 200
    assert c.put(path, json=body, headers={"If-Match": "*"}).status_code == 200


def test_the_version_stays_when_a_save_changes_nothing(saving):
    c, _ = saving
    read = c.get("/v1/profile")
    same = c.put("/v1/profile", json=read.json(), headers={"If-Match": read.headers["ETag"]})
    assert same.headers["ETag"] == read.headers["ETag"] == c.get("/v1/profile").headers["ETag"]


def test_of_saves_at_once_one_wins_and_the_others_hear_of_it(saving, monkeypatch):
    """The check and the write are one step."""
    import time
    from concurrent.futures import ThreadPoolExecutor
    from backend.resume_parser import api as parser_api
    c, file = saving
    read, real = c.get("/v1/profile"), parser_api.save_profile

    def slow(profile, path=None):
        time.sleep(0.1)
        return real(profile, path)
    monkeypatch.setattr(parser_api, "save_profile", slow)

    def save(n):
        return c.put("/v1/profile", json={**read.json(), "phone": str(n)},
                     headers={"If-Match": read.headers["ETag"]}).status_code
    with ThreadPoolExecutor(5) as pool:
        codes = list(pool.map(save, range(5)))
    assert sorted(codes) == [200, 412, 412, 412, 412]
    assert json.loads(file.read_text(encoding="utf-8"))["phone"] == str(codes.index(200))


def test_a_version_of_no_profile_is_refused(saving):
    c, file = saving
    etag = c.get("/v1/profile").headers["ETag"]
    file.unlink()
    assert c.put("/v1/profile", json={"name": "A"}, headers={"If-Match": etag}).status_code == 412
    assert not file.exists()


@pytest.mark.parametrize("link, status", [
    ("https://linkedin.com/in/asha", 200), ("http://asha.example", 200), (None, 200), ("", 200),
    ("linkedin.com/in/asha", 200), ("asha.example:8080/me", 200),
    ("javascript:alert(1)", 422), (" JavaScript:alert(1)", 422), ("data:text/html,x", 422),
    ("mailto:asha@example.com", 422)])
def test_a_link_of_the_profile_is_a_web_address(saving, profile, link, status):
    c, file = saving
    before = file.read_bytes()
    r = c.put("/v1/profile", json={**profile, "github": link})
    assert r.status_code == status, r.text
    if status == 422:
        assert "https://" in r.json()["detail"] and file.read_bytes() == before
