"""Application-tracker endpoints over the Postgres events layer.

- GET  /v1/tracker         every job with something on its timeline, newest
       activity first, with its application and follow-up
- POST /v1/tracker/events  log what happened (201). With an Idempotency-Key,
       a repeated request logs nothing more and gets the same answer. This
       only writes it down: nothing is sent to anybody
"""
from __future__ import annotations

from typing import Annotated, Optional

from fastapi import APIRouter, Header, HTTPException

from ..deps import owner_or_503
from ..problems import problems
from ..schemas import EventCreate, EventCreated, TrackedJob

router = APIRouter(prefix="/tracker", tags=["tracker"], responses=problems(404, 503))


@router.get("", response_model=list[TrackedJob])
def list_tracked_jobs():
    user_id = owner_or_503("Tracker")
    from ...database.tracker import get_tracked_jobs
    return get_tracked_jobs(user_id)


@router.post("/events", response_model=EventCreated, status_code=201, responses=problems(409))
def create_event(event: EventCreate, idempotency_key: Annotated[Optional[str], Header(
        min_length=1, max_length=200,
        description="Any text of yours that names this one event, such as a UUID. The same "
                    "request with the same key again logs nothing and returns the first "
                    "event's id.")] = None):
    """Log an event for a job, named by its company and title. `applied`
    starts the follow-up reminder of the job's application; `followed_up`
    (you wrote to them) ends it and changes nothing else, and is a 409 for a
    job without an `applied` event. A key that already logged another event
    is a 409 too."""
    user_id = owner_or_503("Tracker")
    from ...database.events import KeyReused, NotApplied, log_outcome
    try:
        event_id = log_outcome(
            user_id, event.company, event.title, event.event_type,
            match_score=event.match_score, score_breakdown=event.score_breakdown,
            note=event.note, idempotency_key=idempotency_key)
    except (NotApplied, KeyReused) as exc:
        raise HTTPException(409, str(exc)) from None
    return {"event_id": event_id}
