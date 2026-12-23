"""
store.py -- the agent's reads and writes: triage, the applications rows,
their artifacts, the 'drafted' event and the approval expiry task. Plain
SQL over the app's SQLAlchemy engine; every write is one short
transaction.
"""
from __future__ import annotations

from typing import Any

from sqlalchemy import bindparam, text
from sqlalchemy.dialects.postgresql import JSONB

from ..database.db import APPLICATION_DONE_STATUSES, get_engine, init_db
from .locations import LocationPolicy, job_eligibility
from .titles import TitlePolicy

APPLICATION_KIND = "application"
APPLICATION_MAX_ATTEMPTS = 3
# Phase 5: an application nobody decided on within AGENT_APPROVAL_TTL_DAYS
# expires (one task per documents version).
APPROVAL_EXPIRY_KIND = "approval_expiry"
APPROVAL_EXPIRY_MAX_ATTEMPTS = 3
# Statuses persist() may (re-)draft from: never after a decision.
_DRAFTABLE = ("queued", "drafting", "awaiting_approval")

# Events that take a job off the agent's list for good.
EXCLUDING_EVENTS = ("applied", "dismiss", "declined")


def application_thread(application_id: int) -> str:
    return f"application:{application_id}"


def application_idempotency_key(application_id: int) -> str:
    return f"application:{application_id}"


def expiry_idempotency_key(application_id: int, version: int) -> str:
    return f"expiry:{application_id}:{version}"


def _approval_ttl_days() -> int:
    from .settings import AgentSettings, settings_from_env
    try:
        return settings_from_env().approval_ttl_days
    except ValueError:            # a malformed value never blocks a draft
        return AgentSettings().approval_ttl_days


def enqueue_expiry(application_id: int, version: int, *, conn: Any,
                   ttl_days: int | None = None) -> int:
    """Queue the "approval_expiry" task for this version, due in
    AGENT_APPROVAL_TTL_DAYS (database clock), in the caller's transaction.
    Keyed "expiry:<application_id>:<version>": once per version."""
    from .. import taskqueue
    days = _approval_ttl_days() if ttl_days is None else ttl_days
    due = conn.execute(text("SELECT now() + make_interval(days => :d)"),
                       {"d": days}).scalar()
    return taskqueue.enqueue(
        APPROVAL_EXPIRY_KIND, {"application_id": application_id, "version": version},
        idempotency_key=expiry_idempotency_key(application_id, version),
        run_after=due, max_attempts=APPROVAL_EXPIRY_MAX_ATTEMPTS, conn=conn)


# --------------------------------------------------------------------------
# triage
# --------------------------------------------------------------------------
_TRIAGE = text("""
    SELECT s.job_id, s.match_score, j.title, j.company, j.location, j.postings,
           j.apply_link
    FROM job_scores s
    JOIN canonical_jobs j ON j.id = s.job_id
    WHERE s.profile_hash = :profile_hash
      AND s.cache_key = :cache_key
      AND s.passed
      AND s.match_score >= :min_score
      AND j.content_hash IS NOT NULL
      AND j.last_seen_at >= now() - make_interval(days => :max_age_days)
      AND NOT EXISTS (SELECT 1 FROM applications a
                      WHERE a.user_id = :user_id AND a.job_id = s.job_id)
      AND NOT EXISTS (SELECT 1 FROM events e
                      WHERE e.user_id = :user_id AND e.job_id = s.job_id
                        AND e.event_type IN :excluding)
    ORDER BY s.match_score DESC, s.job_id
""").bindparams(bindparam("excluding", expanding=True))


def triage(*, user_id: int, profile_hash: str, cache_key: str,
           min_score: float, max_age_days: int, cap: int,
           policy: LocationPolicy | None = None,
           title_policy: TitlePolicy | None = None,
           memories: Any = None,
           stats: dict | None = None) -> list[dict]:
    """The jobs to draft for, best first: scored for THIS profile under
    THIS cache key, passed the gates, score >= min_score, seen within
    max_age_days, no application yet, no applied/dismiss/declined event,
    in a location the policy accepts (locations.py; default: the
    AGENT_LOCATIONS defaults, no global remote), and a title the seniority
    filter keeps (titles.py; default: AGENT_EXCLUDE_TITLE_WORDS' default
    list). Ties keep job id order. At most `cap`.

    `memories` (a memory.MemorySet, Phase 6): a job an active *_avoid
    memory matches is left out, and *_prefer memories add a bounded boost
    to the ORDER key (match_score + boost) of the jobs that are left. The
    boost only reorders jobs already over min_score; every candidate keeps
    its real match_score.

    Each candidate carries the posting its application will use
    (`posting`, None for the job's own location), the resulting
    `location` and `apply_link`, and `memory_effects` (the boosting
    memories, or None). `stats`, if given, gets the whole sum: `considered`
    jobs passed the score gate; each rule left out {"location": n,
    "title": n, "memory": n} of them; `over_cap` passed every rule and are
    over the cap. considered = location + title + memory + over_cap +
    len(result)."""
    if stats is not None:
        stats.update(considered=0, location=0, title=0, memory=0, over_cap=0)
    cap = max(cap, 0)
    if cap == 0 and stats is None:
        return []
    policy = policy or LocationPolicy()
    title_policy = title_policy or TitlePolicy()
    init_db()
    with get_engine().connect() as conn:
        rows = conn.execute(_TRIAGE, {
            "profile_hash": profile_hash, "cache_key": cache_key,
            "min_score": min_score, "max_age_days": max_age_days,
            "user_id": user_id, "excluding": list(EXCLUDING_EVENTS)}).mappings()
        # Every row is read, even past the cap: the order may still change
        # (a *_prefer boost) and the exclusion counts cover every job.
        picked = []                       # (order key, SQL position, candidate)
        for position, r in enumerate(rows):
            if stats is not None:
                stats["considered"] += 1
            fit = job_eligibility(r["location"], r["postings"], policy)
            if not fit.eligible:
                if stats is not None:
                    stats["location"] += 1
                continue
            if not title_policy.keeps(r["title"]):
                if stats is not None:
                    stats["title"] += 1
                continue
            posting = fit.posting or {}
            location = posting.get("location") or r["location"]
            job = {"company": r["company"], "title": r["title"], "location": location}
            effects = None
            if memories is not None:
                if memories.avoided_by(**job) is not None:
                    if stats is not None:
                        stats["memory"] += 1
                    continue
                effects = memories.effects(**job)
            score = float(r["match_score"])
            picked.append((score + (effects["boost"] if effects else 0.0), position, {
                "job_id": r["job_id"], "match_score": score,
                "title": r["title"], "company": r["company"],
                "location": location,
                "apply_link": posting.get("apply_link") or r["apply_link"],
                "location_match": fit.match, "posting": fit.posting,
                "memory_effects": effects}))
    picked.sort(key=lambda p: (-p[0], p[1]))
    if stats is not None:
        stats["over_cap"] = max(len(picked) - cap, 0)
    return [c for _, _, c in picked[:cap]]


# --------------------------------------------------------------------------
# dispatch: the applications row and its task, in one transaction
# --------------------------------------------------------------------------
_INSERT_APPLICATION = text("""
    INSERT INTO applications (id, user_id, job_id, profile_hash, cache_key,
                              match_score, status, thread_id, posting, memory_effects)
    SELECT n, :user_id, :job_id, :profile_hash, :cache_key, :match_score,
           'queued', 'application:' || n, :posting, :memory_effects
    FROM (SELECT nextval(pg_get_serial_sequence('applications', 'id')) AS n) AS seq
    ON CONFLICT (user_id, job_id) DO NOTHING
    RETURNING id
""").bindparams(bindparam("posting", type_=JSONB(none_as_null=True)),
                bindparam("memory_effects", type_=JSONB(none_as_null=True)))


def dispatch(*, user_id: int, job_id: int, match_score: float,
             profile_hash: str, cache_key: str,
             posting: dict | None = None,
             memory_effects: dict | None = None) -> dict | None:
    """Create the application and enqueue its "application" task (key
    "application:<id>") in ONE transaction: both commit or neither does.
    `posting`: the posting triage matched (its location and apply_link
    become the application's), None for the job's own. `memory_effects`:
    the memories that boosted it in triage (None: none). None if (user,
    job) already has an application."""
    from .. import taskqueue
    init_db()
    with get_engine().begin() as conn:
        application_id = conn.execute(_INSERT_APPLICATION, {
            "user_id": user_id, "job_id": job_id, "match_score": match_score,
            "profile_hash": profile_hash, "cache_key": cache_key,
            "posting": posting, "memory_effects": memory_effects}).scalar()
        if application_id is None:
            return None
        task_id = taskqueue.enqueue(
            APPLICATION_KIND, {"application_id": application_id},
            idempotency_key=application_idempotency_key(application_id),
            max_attempts=APPLICATION_MAX_ATTEMPTS, conn=conn)
    return {"application_id": application_id, "task_id": task_id,
            "job_id": job_id, "match_score": match_score}


# --------------------------------------------------------------------------
# the application graph's reads and writes
# --------------------------------------------------------------------------
_LOAD = text("""
    SELECT a.id, a.user_id, a.job_id, a.status, a.match_score, a.profile_hash,
           a.cache_key, j.title, j.company, j.company_display,
           COALESCE(a.posting->>'location', j.location) AS location,
           COALESCE(a.posting->>'apply_link', j.apply_link) AS apply_link,
           j.clean_description, j.tags, j.seniority
    FROM applications a JOIN canonical_jobs j ON j.id = a.job_id
    WHERE a.id = :id
""")


class ApplicationNotFound(LookupError):
    pass


def load_application(application_id: int) -> dict:
    init_db()
    with get_engine().connect() as conn:
        row = conn.execute(_LOAD, {"id": application_id}).mappings().first()
    if row is None:
        raise ApplicationNotFound(f"application {application_id} does not exist")
    out = _named(dict(row))
    out["match_score"] = None if row["match_score"] is None else float(row["match_score"])
    out["tags"] = list(row["tags"] or [])
    return out


def _named(app: dict) -> dict:
    """Phase 7: the company's display name (stored, else the source
    config's, else the slug) and the title trimmed. `company` stays the
    slug."""
    from ..job_scraper.company_names import display_name
    app["company_display"] = display_name(app.get("company"), app.get("company_display"))
    app["title"] = " ".join(str(app.get("title") or "").split())
    return app


def set_status(application_id: int, status: str, *, error: str | None = None,
               only_if_not_done: bool = False) -> bool:
    """Move an application to `status`. only_if_not_done: leave an
    application whose drafting finished (APPLICATION_DONE_STATUSES) alone.
    True if a row changed."""
    sql = ("UPDATE applications SET status = :status, error = :error, "
           "updated_at = now() WHERE id = :id")
    if only_if_not_done:
        sql += " AND status NOT IN :done"
    stmt = text(sql)
    params: dict[str, Any] = {"status": status, "error": error, "id": application_id}
    if only_if_not_done:
        stmt = stmt.bindparams(bindparam("done", expanding=True))
        params["done"] = list(APPLICATION_DONE_STATUSES)
    init_db()
    with get_engine().begin() as conn:
        return conn.execute(stmt, params).rowcount > 0


_LOCK_APPLICATION = text("""
    SELECT status, user_id, job_id, match_score, profile_hash, cache_key, version
    FROM applications WHERE id = :id FOR UPDATE
""")

_UPSERT_ARTIFACT = text("""
    INSERT INTO application_artifacts (application_id, kind, path, sha256, report)
    VALUES (:application_id, :kind, :path, :sha256, :report)
    ON CONFLICT (application_id, kind) DO UPDATE SET
        path = EXCLUDED.path, sha256 = EXCLUDED.sha256,
        report = EXCLUDED.report, created_at = now()
""").bindparams(bindparam("report", type_=JSONB(none_as_null=True)))

_SCORE_BREAKDOWN = text("""
    SELECT score_breakdown FROM job_scores
    WHERE job_id = :job_id AND profile_hash = :profile_hash AND cache_key = :cache_key
""")

_DRAFTED_EVENT = text("""
    INSERT INTO events (user_id, job_id, event_type, match_score, score_breakdown,
                        note, source)
    VALUES (:user_id, :job_id, 'drafted', :match_score, :score_breakdown, :note,
            'agent')
""").bindparams(bindparam("score_breakdown", type_=JSONB(none_as_null=True)))


class NotDraftable(RuntimeError):
    """persist() on an application that was already decided on."""


def persist(application_id: int, artifacts: dict[str, dict], *,
            needs_review: bool, version: int) -> bool:
    """One transaction: upsert every artifact by (application_id, kind),
    move the application to awaiting_approval at `version` with its
    needs_review flag, queue that version's approval expiry, and -- on the
    first draft only -- log ONE 'drafted' event with the score snapshot.
    The row is locked first. Setting (not incrementing) the version and
    keying the expiry on it make a retried persist (the worker died after
    this committed) change nothing more. Returns True if this call logged
    the event. NotDraftable once the application was decided on."""
    if version < 1:
        raise ValueError(f"a drafted version is >= 1, not {version!r}")
    init_db()
    with get_engine().begin() as conn:
        app = conn.execute(_LOCK_APPLICATION, {"id": application_id}).mappings().first()
        if app is None:
            raise ApplicationNotFound(f"application {application_id} does not exist")
        if app["status"] not in _DRAFTABLE:
            raise NotDraftable(f"application {application_id} is {app['status']}; "
                               "its documents can no longer change")
        first = app["status"] not in APPLICATION_DONE_STATUSES
        for kind, artifact in artifacts.items():
            conn.execute(_UPSERT_ARTIFACT, {
                "application_id": application_id, "kind": kind,
                "path": artifact["path"], "sha256": artifact["sha256"],
                "report": artifact.get("report")})
        conn.execute(text(
            "UPDATE applications SET status = 'awaiting_approval', error = NULL, "
            "needs_review = :needs_review, version = :version, updated_at = now() "
            "WHERE id = :id"),
            {"needs_review": needs_review, "version": version, "id": application_id})
        enqueue_expiry(application_id, version, conn=conn)
        if first:
            breakdown = conn.execute(_SCORE_BREAKDOWN, {
                "job_id": app["job_id"], "profile_hash": app["profile_hash"],
                "cache_key": app["cache_key"]}).scalar()
            conn.execute(_DRAFTED_EVENT, {
                "user_id": app["user_id"], "job_id": app["job_id"],
                "match_score": app["match_score"], "score_breakdown": breakdown,
                "note": (f"Agent drafted a tailored resume and cover letter "
                         f"(application #{application_id}"
                         f"{', needs review' if needs_review else ''}); "
                         "awaiting your approval, nothing was sent.")})
    return first


# --------------------------------------------------------------------------
# reads for the API
# --------------------------------------------------------------------------
# The latest decision of each application, and the last task that carries it
# out (a retry is a new task). A finished task may have been pruned since.
_LAST_DECISIONS = """
    last_decision AS (
        SELECT DISTINCT ON (application_id) id, application_id, decision, source,
               application_version, decided_at
        FROM approvals ORDER BY application_id, application_version DESC, id DESC),
    decision_task AS (
        SELECT DISTINCT ON (payload ->> 'approval_id') payload ->> 'approval_id' AS approval_id,
               id AS task_id, status
        FROM tasks WHERE kind = 'application_decision'
        ORDER BY payload ->> 'approval_id', id DESC)
"""
# You said you applied for it. An older event is about something else: a job
# can be on the tracker before the agent drafts for it.
_APPLIED = ("e.user_id = a.user_id AND e.job_id = a.job_id AND e.event_type = 'applied' "
            "AND e.created_at >= a.created_at")
_REPORT = ("(SELECT r.report FROM application_artifacts r "
           "WHERE r.application_id = a.id AND r.kind = '{kind}')")
_LIST = f"""
    WITH {_LAST_DECISIONS}
    SELECT a.id, a.user_id, a.job_id, a.status, a.match_score, a.profile_hash,
           a.cache_key, a.thread_id, a.error, a.needs_review, a.version,
           a.memory_effects, a.follow_up_due, a.created_at, a.updated_at,
           j.title, j.company, j.company_display,
           COALESCE(a.posting->>'location', j.location) AS location,
           COALESCE(a.posting->>'apply_link', j.apply_link) AS apply_link,
           d.decision, d.source AS decision_source, d.decided_at,
           d.application_version AS decision_version, t.status AS decision_task,
           (SELECT min(e.created_at) FROM events e WHERE {_APPLIED}) AS applied_at,
           {_REPORT.format(kind="resume_docx")} AS resume_report,
           {_REPORT.format(kind="cover_letter_docx")} AS letter_report
    FROM applications a JOIN canonical_jobs j ON j.id = a.job_id
    LEFT JOIN last_decision d ON d.application_id = a.id
    LEFT JOIN decision_task t ON t.approval_id = CAST(d.id AS TEXT)
"""
# What the inbox lists: being drafted, waiting for a decision, approved but
# not applied for yet, or failed.
_OPEN = f"""(
    a.status IN ('queued', 'drafting', 'awaiting_approval', 'failed')
    OR (a.status IN ('approved', 'ready_to_apply', 'email_drafted')
        AND NOT EXISTS (SELECT 1 FROM events e WHERE {_APPLIED})))"""
# Waiting for a person: a decision that is still being carried out, or that
# failed halfway, has been made.
_WAITING = """
    SELECT COUNT(*) FROM applications a
    WHERE a.status = 'awaiting_approval' AND NOT EXISTS (
        SELECT 1 FROM approvals d
        WHERE d.application_id = a.id AND d.application_version = a.version)
"""


def _application(row) -> dict:
    from .open_points import open_points
    out = _named(dict(row))
    out["match_score"] = None if row["match_score"] is None else float(row["match_score"])
    out["open_points"] = len(open_points(out.pop("resume_report"), out.pop("letter_report")))
    decision = {"decision": out.pop("decision"), "version": out.pop("decision_version"),
                "source": out.pop("decision_source"), "decided_at": out.pop("decided_at")}
    task = out.pop("decision_task")
    decision["state"] = ("applying" if task in ("queued", "running") else
                         "failed" if task == "dead" else "done")
    out["last_decision"] = decision if decision["decision"] is not None else None
    return out


def waiting_for_you(conn: Any) -> int:
    """How many applications wait for a decision nobody has made yet."""
    return int(conn.execute(text(_WAITING)).scalar())


LIST_ORDERS = {
    "newest": "a.created_at DESC, a.id DESC",
    "score": "a.match_score DESC NULLS LAST, a.id",
}


def list_applications(*, status: str | None = None, only_open: bool = False, limit: int = 50,
                      offset: int = 0, sort: str = "newest") -> list[dict]:
    """Newest first, or best score first (sort="score"). only_open: those
    with something left to do (_OPEN)."""
    if sort not in LIST_ORDERS:
        raise ValueError(f"sort must be one of {', '.join(LIST_ORDERS)}")
    where, params = [], {"limit": limit, "offset": offset}
    if status is not None:
        where.append("a.status = :status")
        params["status"] = status
    if only_open:
        where.append(_OPEN)
    sql = _LIST + (" WHERE " + " AND ".join(where) if where else "")
    sql += f" ORDER BY {LIST_ORDERS[sort]} LIMIT :limit OFFSET :offset"
    init_db()
    with get_engine().connect() as conn:
        return [_application(r) for r in conn.execute(text(sql), params).mappings()]


def get_application(application_id: int) -> dict | None:
    init_db()
    with get_engine().connect() as conn:
        row = conn.execute(text(_LIST + " WHERE a.id = :id"),
                           {"id": application_id}).mappings().first()
    return _application(row) if row is not None else None


def get_artifacts(application_id: int) -> list[dict]:
    init_db()
    with get_engine().connect() as conn:
        rows = conn.execute(text(
            "SELECT kind, path, sha256, report, created_at "
            "FROM application_artifacts WHERE application_id = :id ORDER BY kind"),
            {"id": application_id}).mappings().all()
    return [dict(r) for r in rows]


def application_task(application_id: int) -> dict | None:
    """The latest task that drafts this application: the original one, or
    the last retry (retry_application)."""
    from .. import taskqueue
    init_db()
    with get_engine().connect() as conn:
        task_id = conn.execute(text(
            "SELECT id FROM tasks WHERE idempotency_key = :k "
            "OR idempotency_key LIKE :retries ORDER BY id DESC LIMIT 1"),
            {"k": application_idempotency_key(application_id),
             "retries": retry_idempotency_key(application_id, "%")}).scalar()
    return taskqueue.get_task(task_id) if task_id is not None else None


# --------------------------------------------------------------------------
# re-driving a draft that failed
# --------------------------------------------------------------------------
class NotFailed(RuntimeError):
    """retry_application() on an application that did not fail."""


def retry_idempotency_key(application_id: int, n: int | str) -> str:
    return f"{application_idempotency_key(application_id)}:retry:{n}"


def retry_application(application_id: int) -> dict:
    """Queue one more "application" task for a `failed` application: its
    graph resumes at the step that failed (checkpoint.run_thread), so a
    finished LLM call is not repeated. The status becomes `queued` in the
    same transaction and the row is locked first, so of two retries at once
    the second finds nothing failed. Raises ApplicationNotFound or
    NotFailed."""
    from .. import taskqueue
    init_db()
    with get_engine().begin() as conn:
        app = conn.execute(_LOCK_APPLICATION, {"id": application_id}).mappings().first()
        if app is None:
            raise ApplicationNotFound(f"No application {application_id}.")
        if app["status"] != "failed":
            raise NotFailed(f"Only a failed application can be retried; application "
                            f"{application_id} is {app['status']}.")
        n = 1 + conn.execute(text(
            "SELECT COALESCE(MAX(CAST(payload ->> 'retry' AS INTEGER)), 0) FROM tasks "
            "WHERE kind = :kind AND payload ->> 'application_id' = :id"),
            {"kind": APPLICATION_KIND, "id": str(application_id)}).scalar()
        conn.execute(text("UPDATE applications SET status = 'queued', error = NULL, "
                          "updated_at = now() WHERE id = :id"), {"id": application_id})
        task_id = taskqueue.enqueue(
            APPLICATION_KIND, {"application_id": application_id, "retry": n},
            idempotency_key=retry_idempotency_key(application_id, n),
            max_attempts=APPLICATION_MAX_ATTEMPTS, conn=conn)
    return {"application_id": application_id, "task_id": task_id, "retry": n}
