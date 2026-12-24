"""
events.py — the actual logging functions Phase 2 exists for.

log_impressions()  : call automatically every time rank_jobs() produces a
                      ranked list, so every job a user sees gets recorded.
log_outcome()       : call manually (e.g. from a small CLI prompt or future
                      API endpoint) when something real happens -- applied,
                      got an interview, rejected, offer. Phase 6: an
                      'applied' for a job the agent has an application for
                      also queues its follow-up, in the same transaction
                      (agent/followups.py); a later outcome clears a due one.

Both functions upsert the job into canonical_jobs first (insert if new,
update last_seen_at if already known), so events always have a stable job_id
to point to, regardless of how many times the same job gets re-scraped.
"""
from sqlalchemy import text
from sqlalchemy.dialects.postgresql import insert as pg_insert

from .db import FOLLOWED_UP, get_session, init_db, CanonicalJob, Event, VALID_EVENT_TYPES


class NotApplied(ValueError):
    """'followed_up' for a job without an 'applied' event."""


class KeyReused(ValueError):
    """An idempotency key that already logged another job or event type."""


def _get_or_create_job(session, job_dict):
    """Find the canonical_jobs row for this job, or create it. Returns the
    CanonicalJob ORM object (with a real .id) either way.

    Race-safe: when two sessions create the same new job at once, the stub
    insert is INSERT ... ON CONFLICT (company, normalized_title) DO NOTHING,
    so the loser waits for the winner's commit and then selects its row
    instead of failing with a unique violation. The plain SELECT first
    keeps the common (already known) path from burning a SERIAL value on a
    conflicting insert for every impression."""
    from sqlalchemy import func

    company = (job_dict.get("company") or "").strip()
    normalized_title = CanonicalJob.normalize_title(job_dict.get("title", ""))

    def _select():
        return (session.query(CanonicalJob)
                .filter_by(company=company, normalized_title=normalized_title)
                .first())

    existing = _select()
    if existing:
        existing.last_seen_at = func.now()
        return existing

    inserted_id = session.execute(
        pg_insert(CanonicalJob.__table__)
        .values(
            company=company,
            title=job_dict.get("title"),
            normalized_title=normalized_title,
            location=job_dict.get("location"),
            tags=job_dict.get("tags") or [],
            experience=job_dict.get("experience"),
            seniority=job_dict.get("seniority"),
            clean_description=job_dict.get("clean_description"),
            apply_link=job_dict.get("apply_link"),
            source=job_dict.get("source"),
        )
        .on_conflict_do_nothing(index_elements=["company", "normalized_title"])
        .returning(CanonicalJob.__table__.c.id)).scalar()
    job = _select()                  # ours, or the concurrent winner's row
    if inserted_id is None:          # someone else created it: a re-sighting
        job.last_seen_at = func.now()
    return job


def log_impressions(user_id, ranked_jobs):
    """Logs ONE 'impression' event per job in a ranked-results list.

    ranked_jobs is the list rank_jobs() already returns -- each item must
    have at least: title, company, match_score, score_breakdown, and ideally
    the other normalized fields (location/tags/etc) for canonical_jobs to be
    fully populated on first sight.

    Call this every time a user views a ranked list -- it's the auto-logged
    half of the events log.
    """
    logged = 0
    with get_session() as session:
        for job in ranked_jobs:
            canonical = _get_or_create_job(session, job)
            event = Event(
                user_id=user_id,
                job_id=canonical.id,
                event_type="impression",
                match_score=job.get("match_score"),
                score_breakdown=job.get("score_breakdown"),
            )
            session.add(event)
            logged += 1
    return logged


def log_outcome(user_id, company, title, event_type, match_score=None,
                score_breakdown=None, note=None, idempotency_key=None):
    """Logs a manual outcome event (applied / followed_up / interview /
    rejected / offer / save / dismiss / click) for a job identified by
    company + title. Returns the event's id; a repeated idempotency_key logs
    nothing and returns the first one's.

    Raises ValueError for an invalid event_type BEFORE hitting the DB, so the
    caller gets a clear Python error instead of a raw SQL constraint error;
    NotApplied for 'followed_up' where nothing was applied for (it would
    otherwise put an unknown job on the tracker); KeyReused.
    """
    if event_type not in VALID_EVENT_TYPES:
        raise ValueError(
            f"'{event_type}' is not a valid event_type. Must be one of: {VALID_EVENT_TYPES}"
        )

    # Schema first, outside the session: its migrations must never wait on
    # locks this session's own writes hold (memoized: free after the first).
    init_db()
    with get_session() as session:
        company = _company_as_stored(session, company, title)
        if event_type == FOLLOWED_UP and not _applied_for(session, user_id, company, title):
            raise NotApplied("There is no 'applied' event for this job, so there is "
                             "nothing to follow up on.")
        canonical = _get_or_create_job(session, {"company": company, "title": title})
        return add_outcome(session, user_id=user_id, job_id=canonical.id,
                           event_type=event_type, match_score=match_score,
                           score_breakdown=score_breakdown, note=note,
                           idempotency_key=idempotency_key).id


def _company_as_stored(session, company, title):
    """The corpus knows a job by its board's name ("testco"); a person types
    the company's ("TestCo"). Another row for the same job would leave the
    one the agent knows on its list. A job nobody knows keeps what was typed."""
    typed = (company or "").strip()
    return session.execute(text(
        "SELECT company FROM canonical_jobs WHERE normalized_title = :t "
        "AND (lower(company) = lower(:c) OR lower(company_display) = lower(:c)) "
        "ORDER BY company = :c DESC, lower(company) = lower(:c) DESC, id LIMIT 1"),
        {"c": typed, "t": CanonicalJob.normalize_title(title)}).scalar() or typed


def _applied_for(session, user_id, company, title):
    return session.execute(text(
        "SELECT EXISTS (SELECT 1 FROM events e JOIN canonical_jobs j ON j.id = e.job_id "
        "WHERE e.user_id = :u AND e.event_type = 'applied' AND j.company = :c "
        "AND j.normalized_title = :t)"),
        {"u": user_id, "c": (company or "").strip(),
         "t": CanonicalJob.normalize_title(title)}).scalar()


def add_outcome(session, *, user_id, job_id, event_type, match_score=None,
                score_breakdown=None, note=None, idempotency_key=None):
    """An outcome event for a known job, with what follows from it (an
    'applied' queues the follow-up), in the caller's transaction. Returns the
    Event. Of several requests with one idempotency_key, also at the same
    time, the first logs it and the others get that event back."""
    from ..agent.followups import on_event_logged
    if idempotency_key is None:
        event = Event(user_id=user_id, job_id=job_id, event_type=event_type,
                      match_score=match_score, score_breakdown=score_breakdown, note=note)
        session.add(event)
        session.flush()
    else:
        values = {"match_score": match_score, "score_breakdown": score_breakdown, "note": note}
        made = session.execute(
            pg_insert(Event.__table__)
            .values(user_id=user_id, job_id=job_id, event_type=event_type,
                    idempotency_key=idempotency_key,
                    **{k: v for k, v in values.items() if v is not None})
            .on_conflict_do_nothing(index_elements=["user_id", "idempotency_key"],
                                    index_where=text("idempotency_key IS NOT NULL"))
            .returning(Event.__table__.c.id)).scalar()
        event = session.query(Event).filter_by(user_id=user_id,
                                               idempotency_key=idempotency_key).one()
        if made is None:
            if (event.job_id, event.event_type) != (job_id, event_type):
                raise KeyReused("This Idempotency-Key already logged another event.")
            return event
    on_event_logged(session.connection(), user_id=user_id, job_id=job_id,
                    event_id=event.id, event_type=event_type)
    return event
