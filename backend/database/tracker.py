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
- v3: "followed_up" (you wrote to them after applying) is timeline-only too.
- What the agent knows about a job on the board comes with it: its
  application, the posting that one is for, and the follow-up.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import text

from . import notes
from .db import AGENT_EVENT_TYPES, FOLLOWED_UP, CanonicalJob, Event, get_session

# Deliberate events only -- impressions/clicks don't put a job on the board.
TRACKED_TYPES = ("save", "applied", "interview", "rejected", "offer",
                 "dismiss", FOLLOWED_UP) + AGENT_EVENT_TYPES

# Pipeline progression for status derivation. "approved" sits between save
# and applied: the packet is ready, but the human still submits (ADR-001).
STAGE_ORDER = {"save": 1, "approved": 2, "applied": 3, "interview": 4,
               "offer": 5}
TERMINAL = {"rejected", "dismiss", "declined", "expired"}
TIMELINE_ONLY = {"drafted", FOLLOWED_UP}
# Not an event type: a 'declined' event whose source is 'expiry'.
EXPIRED = "expired"


def effective_type(event_type: str, source: str | None) -> str:
    """The status-relevant type of an event: an expiry's 'declined' is
    'expired'."""
    return EXPIRED if event_type == "declined" and source == "expiry" else event_type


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


def applied_at(history: list[dict[str, Any]]) -> Any:
    """When you applied, from a job's history (newest first): the first
    'applied' of the current round. A round begins after a rejection or a
    dismissal, or with the agent's draft; saying it twice moves nothing."""
    found = None
    for h in history:
        if h["event_type"] == "applied":
            found = h["created_at"]
        elif found is not None and (h["event_type"] in TERMINAL or h["event_type"] == "drafted"):
            break
    return found


# The application of a job, with the posting it is for and its follow-up. The
# reminder's task may have been pruned since (then: no date).
_APPLICATIONS = text("""
    SELECT a.job_id, a.id AS application_id, a.status AS application_status,
           a.follow_up_due, a.posting->>'location' AS location,
           a.posting->>'apply_link' AS posting_link, t.run_after AS follow_up_at,
           f.status AS draft_status, f.external_id AS draft_external_id,
           f.message_id AS draft_message_id
    FROM applications a
    LEFT JOIN application_actions f
           ON f.application_id = a.id AND f.action = 'gmail_follow_up'
    LEFT JOIN tasks t ON t.idempotency_key = 'follow_up:' || a.id
    WHERE a.user_id = :u
""")
_NO_APPLICATION = {"application_id": None, "application_status": None, "follow_up_due": False,
                   "follow_up_at": None, "follow_up_draft": None}


def _applications(session, user_id: int) -> dict[int, dict[str, Any]]:
    out = {}
    for row in session.execute(_APPLICATIONS, {"u": user_id}).mappings():
        a = dict(row)
        draft = {k: a.pop(f"draft_{k}") for k in ("status", "external_id", "message_id")}
        a["follow_up_draft"] = draft if draft["status"] else None
        out[a.pop("job_id")] = a
    return out


def get_tracked_jobs(user_id: int) -> list[dict[str, Any]]:
    """All tracked jobs for a user with derived status + full history,
    newest activity first. `company` is the key an event is logged under
    (POST /v1/tracker/events), `company_display` the name to show;
    `location` and `posting_link` are those of the posting the application
    is for, else the job's own."""
    with get_session() as session:
        rows = (session.query(Event, CanonicalJob)
                .join(CanonicalJob, Event.job_id == CanonicalJob.id)
                .filter(Event.user_id == user_id,
                        Event.event_type.in_(TRACKED_TYPES))
                .order_by(Event.created_at.desc(), Event.id.desc())
                .all())
        applications = _applications(session, user_id)

        by_job: dict[int, dict[str, Any]] = {}
        for event, job in rows:
            entry = by_job.setdefault(job.id, {
                "job_id": job.id,
                "company": job.company,
                "company_display": job.company_display or job.company,
                "title": job.title,
                "location": job.location,
                "apply_link": job.apply_link,
                "match_score": None,
                "last_activity": event.created_at,
                "history": [],
            })
            said = notes.read(event.note)
            entry["history"].append({
                "id": event.id,
                "event_type": event.event_type,
                "created_at": event.created_at,
                "note": event.note,
                "version": said.version,
                "your_note": said.your_note,
                "source": event.source,
            })
            if event.match_score is not None and entry["match_score"] is None:
                entry["match_score"] = float(event.match_score)

        tracked = []
        for entry in by_job.values():
            entry["status"] = derive_status(
                [effective_type(h["event_type"], h["source"])
                 for h in entry["history"]])
            entry["applied_at"] = applied_at(entry["history"])
            application = dict(applications.get(entry["job_id"], _NO_APPLICATION))
            entry["location"] = application.pop("location", None) or entry["location"]
            entry["posting_link"] = application.pop("posting_link", None) or entry["apply_link"]
            entry.update(application)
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
