"""Ranked jobs, one by one: a list to filter, a page per job, and an
application for a job the agent did not pick (backend/services/jobs.py).
GET /v1/rankings stays as it is: the ranked file of the last rank run."""
from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, HTTPException, Query

from ...services import jobs
from ..deps import load_profile, needs_database, profile_if_any
from ..problems import ProblemError, problems
from ..schemas import ApplicationStarted, ApplicationState, JobDetail, JobPage

router = APIRouter(prefix="/jobs", tags=["jobs"])

NO_DATABASE = "Jobs are read from the database"


@router.get("", response_model=JobPage, responses=problems(404, 503))
def list_jobs(q: Optional[str] = Query(None, max_length=200, description=(
                  "Every word must appear in the title, the company or the location.")),
              min_score: float = Query(0.0, ge=0.0),
              company: Optional[str] = Query(None, max_length=200, description=(
                  "The company's name or board slug, whole, in any case.")),
              location_eligible: Optional[bool] = Query(None, description=(
                  "Whether AGENT_LOCATIONS accepts the job.")),
              application_state: Optional[ApplicationState] = Query(None, description=(
                  "none, any, or an application status.")),
              limit: int = Query(50, ge=1, le=200),
              offset: int = Query(0, ge=0)):
    """The ranked jobs, best score first (the order of GET /v1/rankings).
    `ranking.state` says for which profile: `current`, this one; `outdated`,
    the one of the most recent ranking, because the profile (or the scoring
    code) changed since; `none`, nothing was ranked yet. Rank again with
    POST /v1/rankings; that never happens by itself."""
    with needs_database(NO_DATABASE):
        return jobs.list_jobs(load_profile(), text=q, min_score=min_score, company=company,
                              location_eligible=location_eligible,
                              application_state=application_state, limit=limit,
                              offset=offset)


@router.get("/{job_id}", response_model=JobDetail, responses=problems(404, 503))
def get_job(job_id: int):
    """One job: description, postings, and why it scored what it did."""
    with needs_database(NO_DATABASE):
        try:
            return jobs.get_job(job_id, profile_if_any())
        except jobs.JobNotFound as exc:
            raise HTTPException(404, str(exc)) from None


@router.post("/{job_id}/application", response_model=ApplicationStarted, status_code=202,
             responses=problems(404, 409, 503))
def start_application(job_id: int):
    """Draft an application for this job even though the agent did not pick
    it: triage's filters (score, location, seniority and the rest) don't
    apply to your own choice. The same validators and the same approval
    follow, and nothing is sent. 409 with `application_id` if the job
    already has one; 409 if it has no current score."""
    with needs_database("Applications are kept in the database"):
        try:
            return jobs.start_application(job_id, load_profile())
        except jobs.JobNotFound as exc:
            raise HTTPException(404, str(exc)) from None
        except jobs.ApplicationExists as exc:
            raise ProblemError(409, str(exc), application_id=exc.application_id) from None
        except jobs.NoCurrentScore as exc:
            raise HTTPException(409, str(exc)) from None
