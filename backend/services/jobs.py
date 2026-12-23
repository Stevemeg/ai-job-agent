"""
jobs.py -- ranked jobs with an identity, read from Postgres.

GET /v1/rankings serves the ranked file as the last rank run wrote it: no
job ids, no descriptions, no link to an application. This reads the same
scores where they are kept (job_scores) joined to canonical_jobs and to the
user's applications, so a page can list, filter and open jobs.

Unfiltered, list_jobs() has the order of the ranked file: the first job per
company and title in id order, the ones that passed the hard filters, best
score first, ties by id (scoring.assemble; a test compares the two).

Every profile save changes the profile's hash, and a new ranking takes
minutes and a lot of memory, so none starts by itself. Until then the list
shows the most recent ranking and says that it is outdated
(scoring.ranking_for). One job and a new application don't fall back: they
go by the current profile's score only.

start_application() is the person's own pick: a normal application for a
job the agent did not choose. It goes through store.dispatch(), so the same
graph, validators and approval gate follow. Triage's filters (score,
location, seniority, age, earlier events, memories) are skipped: they
decide what the agent may pick by itself, not what the person may ask for.
What stays: the job needs a current score, which the application records.
"""
from __future__ import annotations

import logging
from typing import Any

log = logging.getLogger(__name__)

# The description stays out of the list: it is most of the data.
_COLUMNS = """
    j.id, j.title, j.company, j.company_display, j.location, j.seniority, j.tags,
    j.apply_link, j.postings, j.first_seen_at, j.last_seen_at,
    a.id AS application_id, a.status AS application_status
"""
# The user by the profile's email, as store.user_for_profile finds them; a
# read never creates one.
_APPLICATION = """
    LEFT JOIN applications a ON a.job_id = j.id
         AND a.user_id = (SELECT id FROM users WHERE email = :email)
"""
_LIST = f"""
    SELECT {_COLUMNS}, s.match_score, s.score_breakdown, s.explanation
    FROM job_scores s JOIN canonical_jobs j ON j.id = s.job_id {_APPLICATION}
    WHERE s.profile_hash = :profile_hash AND s.cache_key = :cache_key AND s.passed
    ORDER BY j.id
"""
_SCORED = """
    SELECT j.id, j.company, j.title
    FROM job_scores s JOIN canonical_jobs j ON j.id = s.job_id
    WHERE s.profile_hash = :profile_hash AND s.cache_key = :cache_key
    ORDER BY j.id
"""
_ONE = f"""
    SELECT {_COLUMNS}, j.clean_description, s.match_score, s.score_breakdown,
           s.explanation, s.passed, s.scored_at, s.content_hash AS scored_hash
    FROM canonical_jobs j {_APPLICATION}
    LEFT JOIN job_scores s ON s.job_id = j.id
         AND s.profile_hash = :profile_hash AND s.cache_key = :cache_key
    WHERE j.id = :job_id
"""


class JobNotFound(LookupError):
    """No such job (404)."""


class NoCurrentScore(RuntimeError):
    """The job can't get an application: it has no current score (409)."""


class ApplicationExists(RuntimeError):
    """The job already has an application (409)."""

    def __init__(self, application_id: int, status: str):
        super().__init__(f"This job already has application {application_id} ({status}).")
        self.application_id = application_id


def _params(profile: dict | None) -> dict:
    from . import scoring
    return {"profile_hash": scoring.profile_hash(profile) if profile is not None else None,
            "cache_key": scoring.cache_key(),
            "email": (profile or {}).get("email") or "local@user"}


def _policy() -> Any:
    from ..agent.locations import LocationPolicy
    from ..agent.settings import settings_from_env
    try:
        return settings_from_env().location_policy()
    except ValueError as exc:              # the worker refuses it; a list needn't
        log.warning("jobs: %s; using the default locations", exc)
        return LocationPolicy()


def _job(row: Any, policy: Any) -> dict:
    from ..agent.locations import job_eligibility
    from ..job_scraper.company_names import display_name
    from .scoring import _ordered_breakdown
    explanation = row["explanation"] or {}
    return {
        **{k: row[k] for k in ("id", "title", "company", "location", "seniority",
                               "apply_link", "first_seen_at", "last_seen_at",
                               "application_id", "application_status")},
        "company_display": display_name(row["company"], row["company_display"]),
        "match_score": None if row["match_score"] is None else float(row["match_score"]),
        "score_breakdown": _ordered_breakdown(row["score_breakdown"]),
        "strong_matches": explanation.get("strong_matches") or [],
        "likely_matches": explanation.get("likely_matches") or [],
        "missing_skills": explanation.get("missing_skills") or [],
        "location_eligible": job_eligibility(row["location"], row["postings"],
                                             policy).eligible}


def _matches(job: dict, *, words: list[str], min_score: float, company: str | None,
             location_eligible: bool | None, application_state: str | None) -> bool:
    if job["match_score"] < min_score:
        return False
    if company and company.casefold() not in (job["company"].casefold(),
                                              job["company_display"].casefold()):
        return False
    if location_eligible is not None and job["location_eligible"] is not location_eligible:
        return False
    if application_state == "none" and job["application_id"] is not None:
        return False
    if application_state == "any" and job["application_id"] is None:
        return False
    if application_state not in (None, "none", "any") \
            and job["application_status"] != application_state:
        return False
    haystack = " ".join(str(job[k] or "") for k in (
        "title", "company", "company_display", "location")).casefold()
    return all(word in haystack for word in words)


def list_jobs(profile: dict, *, text: str | None = None, min_score: float = 0.0,
              company: str | None = None, location_eligible: bool | None = None,
              application_state: str | None = None, limit: int = 50,
              offset: int = 0) -> dict:
    """{"items": one page, "total": how many match, "ranking": {"state",
    "ranked_at"}}, best score first.

    text: every word must appear in the title, company or location.
    company: the board slug or the display name, whole, in any case.
    location_eligible: whether AGENT_LOCATIONS accepts the job (or one of
    its postings). application_state: "none", "any", or a status."""
    from sqlalchemy import text as sql
    from ..database.db import get_engine, init_db
    from .scoring import first_seen, ranking_for
    init_db()
    with get_engine().connect() as conn:
        ranking, shown = ranking_for(conn, profile)
        if shown is None:
            return {"items": [], "total": 0, "ranking": ranking}
        params = {**_params(profile), "profile_hash": shown["profile_hash"],
                  "cache_key": shown["cache_key"]}
        rows = conn.execute(sql(_LIST), params).mappings().all()
        scored = conn.execute(sql(_SCORED), params).mappings().all()
    # A duplicate that lost its place to an earlier row can still have a
    # score; the ranked file leaves it out.
    listed = {job_id for job_id, _ in first_seen((r["id"], r) for r in scored)}
    policy = _policy()
    jobs = [_job(r, policy) for r in rows if r["id"] in listed]
    jobs = [j for j in jobs if _matches(
        j, words=(text or "").casefold().split(), min_score=min_score,
        company=(company or "").strip() or None, location_eligible=location_eligible,
        application_state=application_state)]
    jobs.sort(key=lambda j: j["match_score"], reverse=True)         # stable: ties by id
    return {"items": jobs[offset:offset + limit], "total": len(jobs), "ranking": ranking}


def _read(job_id: int, profile: dict | None) -> Any:
    from sqlalchemy import text as sql
    from ..database.db import get_engine, init_db
    init_db()
    with get_engine().connect() as conn:
        row = conn.execute(sql(_ONE), {**_params(profile), "job_id": job_id}
                           ).mappings().first()
    if row is None:
        raise JobNotFound(f"No job {job_id}.")
    return row


def _is_current(row: Any) -> bool:
    """The stored score was computed from the job as it is now."""
    from .scoring import score_input_hash
    return row["scored_hash"] is not None and row["scored_hash"] == score_input_hash(
        {"title": row["title"], "clean_description": row["clean_description"],
         "tags": list(row["tags"] or []), "seniority": row["seniority"]})


def get_job(job_id: int, profile: dict | None) -> dict:
    """One job with its description, postings and the full explanation of
    its score. Without a score for the current profile the score fields are
    None. JobNotFound if there is no such job."""
    row = _read(job_id, profile)
    return {**_job(row, _policy()),
            "description": row["clean_description"], "tags": list(row["tags"] or []),
            "postings": [p for p in row["postings"] or [] if isinstance(p, dict)],
            "passed": row["passed"], "scored_at": row["scored_at"],
            "score_is_current": _is_current(row)}


def start_application(job_id: int, profile: dict) -> dict:
    """Create the application and queue its task (store.dispatch). Raises
    JobNotFound, ApplicationExists or NoCurrentScore."""
    from ..agent import store
    from ..agent.locations import job_eligibility
    row = _read(job_id, profile)
    if row["application_id"] is not None:
        raise ApplicationExists(row["application_id"], row["application_status"])
    if row["passed"] is False and _is_current(row):
        raise NoCurrentScore("This job has no score: it failed the matcher's hard filters.")
    if not _is_current(row):
        raise NoCurrentScore("This job has no current score. Start a ranking "
                             "(POST /v1/rankings) and try again when it is done.")
    # Prefer the posting triage would use; for a job outside the accepted
    # locations that is the job's own location and link.
    fit = job_eligibility(row["location"], row["postings"], _policy())
    params = _params(profile)
    made = store.dispatch(user_id=store.user_for_profile(profile), job_id=job_id,
                          match_score=float(row["match_score"]),
                          profile_hash=params["profile_hash"],
                          cache_key=params["cache_key"], posting=fit.posting)
    if made is None:                       # someone else was faster (UNIQUE user, job)
        row = _read(job_id, profile)
        raise ApplicationExists(row["application_id"], row["application_status"])
    return made
