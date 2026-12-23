"""Application-tracker endpoints over the Postgres events layer."""
from __future__ import annotations

from fastapi import APIRouter

from ..deps import owner_or_503
from ..problems import problems
from ..schemas import EventCreate, EventCreated, TrackedJob

router = APIRouter(prefix="/tracker", tags=["tracker"], responses=problems(404, 503))


@router.get("", response_model=list[TrackedJob])
def list_tracked_jobs():
    user_id = owner_or_503("Tracker")
    from ...database.tracker import get_tracked_jobs
    return get_tracked_jobs(user_id)


@router.post("/events", response_model=EventCreated, status_code=201)
def create_event(event: EventCreate):
    user_id = owner_or_503("Tracker")
    from ...database.events import log_outcome
    event_id = log_outcome(
        user_id, event.company, event.title, event.event_type,
        match_score=event.match_score, score_breakdown=event.score_breakdown,
        note=event.note)
    return {"event_id": event_id}
