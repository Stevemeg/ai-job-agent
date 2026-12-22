"""
tracker.py -- read-side queries for the Application Tracker.

The write side has existed since Phase 2 (events.py). This module derives
the tracker's view of the world from the append-only events log:

- A job is "tracked" once it has any deliberate event (save/applied/
  interview/rejected/offer/dismiss). Impressions and clicks are ambient
  telemetry, not tracking.
- A job's STATUS is derived, not stored: the furthest pipeline stage
  reached -- unless the most recent deliberate event is terminal
  (rejected/dismiss/declined), which overrides. This means status never
  needs migration and is always consistent with history.
- v2 agent events (approved/declined/drafted) are deliberate decisions, so
  they put a job on the board and show on its timeline. "drafted" is
  timeline-only: the agent drafting documents says nothing about where the
  application stands, so it never changes status.
- Phase 5: every agent event carries its source. A 'declined' logged by
  the approval TTL (source 'expiry') reads as "expired" -- a terminal
  status of its own, so nobody mistakes a timeout for a decision.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy.dialects.postgresql import insert

from .db import get_session, CanonicalJob, Event, User, AGENT_EVENT_TYPES

# Deliberate events only -- impressions/clicks don't put a job on the board.
TRACKED_TYPES = ("save", "applied", "interview", "rejected", "offer",
                 "dismiss") + AGENT_EVENT_TYPES

# Pipeline progression for status derivation. "approved" sits between save
# and applied: the packet is ready, but the human still submits (ADR-001).
STAGE_ORDER = {"save": 1, "approved": 2, "applied": 3, "interview": 4,
               "offer": 5}
TERMINAL = {"rejected", "dismiss", "declined", "expired"}
TIMELINE_ONLY = {"drafted"}
# Not an event type: a 'declined' event whose source is 'expiry'.
EXPIRED = "expired"


def effective_type(event_type: str, source: str | None) -> str:
    """The status-relevant type of an event: an expiry's 'declined' is
    'expired'."""
    return EXPIRED if event_type == "declined" and source == "expiry" else event_type


def get_or_create_user(email: str, display_name: str = "") -> int:
    """The user's id, creating the row the first time. Two first requests at
    once (a browser sends several) get the same row."""
    with get_session() as session:
        user = session.query(User).filter_by(email=email).first()
        if user:
            return user.id
        session.execute(insert(User).values(
            email=email, display_name=display_name or email.split("@")[0],
        ).on_conflict_do_nothing(index_elements=["email"]))
        return session.query(User).filter_by(email=email).one().id


def derive_status(event_types_newest_first: list[str]) -> str:
    """Furthest stage reached, unless the newest deliberate event is terminal."""
    deliberate = [e for e in event_types_newest_first
                  if (e in TRACKED_TYPES or e == EXPIRED) and e not in TIMELINE_ONLY]
    if not deliberate:
        return "save"
    if deliberate[0] in TERMINAL:
        return deliberate[0]
    stages = [e for e in deliberate if e in STAGE_ORDER]
    return max(stages, key=lambda e: STAGE_ORDER[e]) if stages else deliberate[0]


def get_tracked_jobs(user_id: int) -> list[dict[str, Any]]:
    """All tracked jobs for a user with derived status + full history.

    Returns newest-activity-first:
    [{"company", "title", "apply_link", "status", "match_score",
      "last_activity", "history": [{"event_type", "created_at", "note",
      "source"}]}]
    """
    with get_session() as session:
        rows = (session.query(Event, CanonicalJob)
                .join(CanonicalJob, Event.job_id == CanonicalJob.id)
                .filter(Event.user_id == user_id,
                        Event.event_type.in_(TRACKED_TYPES))
                .order_by(Event.created_at.desc())
                .all())

        by_job: dict[int, dict[str, Any]] = {}
        for event, job in rows:
            entry = by_job.setdefault(job.id, {
                "company": job.company,
                "title": job.title,
                "apply_link": job.apply_link,
                "match_score": None,
                "last_activity": event.created_at,
                "history": [],
            })
            entry["history"].append({
                "event_type": event.event_type,
                "created_at": event.created_at,
                "note": event.note,
                "source": event.source,
            })
            if event.match_score is not None and entry["match_score"] is None:
                entry["match_score"] = float(event.match_score)

        tracked = []
        for entry in by_job.values():
            entry["status"] = derive_status(
                [effective_type(h["event_type"], h["source"])
                 for h in entry["history"]])
            tracked.append(entry)

        tracked.sort(key=lambda e: e["last_activity"], reverse=True)
        return tracked


def get_funnel_counts(tracked: list[dict]) -> dict[str, int]:
    """Pipeline counts from an already-fetched tracked list (pure)."""
    counts = {"save": 0, "approved": 0, "applied": 0, "interview": 0,
              "offer": 0, "rejected": 0, "dismiss": 0, "declined": 0,
              "expired": 0}
    for t in tracked:
        counts[t["status"]] = counts.get(t["status"], 0) + 1
    return counts
