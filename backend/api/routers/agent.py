"""Agent endpoints: start an agent run, review what it drafted, and decide
(Phase 5). Nothing here sends, uploads or applies; the files only
download, and an approval prepares a packet (and at most a Gmail DRAFT)
for the person to apply with.

- POST /v1/agent/runs queues an "agent_run" (202): refresh the ranking,
  triage the best new jobs, dispatch one application per job. 409 while a
  run is queued or running, or with no candidate profile; 503 without a
  (reachable) database. AGENT_ENABLED only gates the runs scans chain --
  a manual run is always allowed.
- GET /v1/agent/runs/latest: the latest run's state, and once done, its
  result (what was triaged and dispatched).
- GET /v1/applications: the applications, newest first (?status= filters;
  ?status=awaiting_approval is best score first; ?sort=score|newest;
  ?open=true is what the inbox lists).
- GET /v1/applications/{id}: status, score, validator reports, artifacts,
  and (Phase 5) why it matched, the documents' text, the packet, the
  actions taken and every decision.
- GET /v1/applications/{id}/artifacts/{kind}: download one file.
- POST /v1/applications/{id}/decision (202): approve / decline / edit the
  version you reviewed. 409 unless it is awaiting approval at that version
  (or that version was already decided); 422 for an edit the validator
  flags unless acknowledge_flags=true. Applied by the worker.

- POST /v1/applications/{id}/applied: you applied yourself. Logged as the
  tracker does, with the same follow-up.
- POST /v1/applications/{id}/decision/retry (202, Phase 8): re-drive the
  latest decision when its task died after the decision was applied (the
  error is on the application); it resumes where it stopped, exactly once.
  409 when nothing failed or it is being applied right now.
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, JSONResponse

from ...services import ranking
from ..deps import needs_database
from ..links import with_safe_links
from ..problems import ProblemError, problems
from ..schemas import (AgentRunStatus, AppliedNote, ApplicationApplied, ApplicationDetail,
                       ApplicationPacket, ApplicationRetried,
                       ApplicationSummary, DecisionAccepted, DecisionRequest,
                       FailedDecision, FollowUpDue)

router = APIRouter(tags=["agent"])

NO_DB_DETAIL = (
    "The agent runs on the durable task queue, which needs a database. Set "
    "DATABASE_URL or DB_HOST and run the worker (python -m backend.worker).")

MEDIA_TYPES = {
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".txt": "text/plain; charset=utf-8",
    ".json": "application/json",
}


def _require_queue() -> None:
    if not ranking.queue_configured():
        raise HTTPException(503, NO_DB_DETAIL)


def _db_unavailable(exc: Exception) -> HTTPException:
    return HTTPException(503, f"Database unavailable ({exc.__class__.__name__}); "
                              "the agent's tables can't be reached.")


# ---- runs -------------------------------------------------------------------------

@router.post("/agent/runs", response_model=AgentRunStatus, status_code=202,
             responses=problems(409, 503))
def start_agent_run():
    _require_queue()
    if ranking.load_profile_if_present() is None:
        raise HTTPException(409, "No candidate profile, so nothing to triage for. "
                                 "POST /v1/resumes first.")
    from sqlalchemy.exc import SQLAlchemyError
    from ...agent import run_graph
    from ...database.corpus import CorpusUnavailable, require_database
    from ...taskqueue import ConcurrencyConflict, get_task
    try:
        require_database()             # short-timeout probe, not a hang
        task = get_task(run_graph.request_agent_run(trigger="api"))
    except ConcurrencyConflict:
        raise HTTPException(409, "An agent run is already in progress.")
    except (CorpusUnavailable, SQLAlchemyError) as exc:
        raise _db_unavailable(exc)
    return run_graph.agent_run_status(task)


@router.get("/agent/runs/latest", response_model=AgentRunStatus,
            responses=problems(503))
def get_latest_agent_run():
    _require_queue()
    from sqlalchemy.exc import SQLAlchemyError
    from ...agent import run_graph
    try:
        return run_graph.agent_run_status(run_graph.latest_agent_run_task())
    except SQLAlchemyError as exc:
        raise _db_unavailable(exc)


# ---- applications -------------------------------------------------------------------

def _download_url(application_id: int, kind: str) -> str:
    return f"/v1/applications/{application_id}/artifacts/{kind}"


def _detail(app: dict) -> dict:
    from ...agent import store
    from ...agent.open_points import open_points
    from ...services.task_status import describe
    artifacts = []
    reports = {}
    rows = store.get_artifacts(app["id"])
    for a in rows:
        path = Path(a["path"])
        artifacts.append({"kind": a["kind"], "sha256": a["sha256"],
                          "size_bytes": path.stat().st_size if path.is_file() else None,
                          "created_at": a["created_at"],
                          "download_url": _download_url(app["id"], a["kind"]),
                          "report": a["report"]})
        reports[a["kind"]] = a["report"]
    task = store.application_task(app["id"])
    task_info = None
    if task is not None:
        state, detail = describe(task)
        task_info = {"task_id": task["id"], "state": state, "detail": detail,
                     "attempts": task["attempts"], "max_attempts": task["max_attempts"]}
    validator = {}
    if "resume_docx" in reports:
        validator["resume"] = reports["resume_docx"]
    if "cover_letter_txt" in reports or "cover_letter_docx" in reports:
        validator["cover_letter"] = reports.get("cover_letter_docx",
                                                reports.get("cover_letter_txt"))
    from ...agent import decisions, followups
    packet = None
    packet_artifact = next((a for a in rows if a["kind"] == "packet"), None)
    if packet_artifact is not None:
        try:
            packet = ApplicationPacket.model_validate(with_safe_links(json.loads(
                Path(packet_artifact["path"]).read_text(encoding="utf-8"))))
        except (OSError, ValueError):      # (a ValidationError is a ValueError)
            packet = None                  # the file is gone or isn't a packet
    documents = _documents(app["id"])
    points = open_points(reports.get("resume_docx"), reports.get("cover_letter_docx"))
    titles = [p["title"] for p in (documents or {}).get("resume_projects") or []]
    for point in points:                   # an edited project's report has its title only
        if point["project_title"] in titles:
            point["project"] = titles.index(point["project_title"]) + 1
    return {**app, "artifacts": artifacts, "validator": validator, "task": task_info,
            "points": points, "open_points": len(points),
            "match": decisions.explanation(app) or None,
            "documents": documents, "packet": packet,
            "actions": decisions.list_actions(app["id"]),
            "follow_up_days": followups._follow_up_days(),
            "approvals": decisions.list_approvals(app["id"])}


def _documents(application_id: int) -> dict | None:
    """The current version's text, from the application's checkpoint (None
    before drafting, or if the checkpointer can't be read)."""
    from ...agent import application_graph
    try:
        return application_graph.documents(application_graph.current_state(application_id))
    except Exception:                                       # noqa: BLE001
        return None


@router.get("/applications", response_model=list[ApplicationSummary],
            responses=problems(503))
def list_applications(status: Optional[str] = Query(None),
                      only_open: bool = Query(False, alias="open", description=(
                          "Only those with something left to do: being drafted, waiting for "
                          "a decision, approved but not applied for yet, or failed.")),
                      limit: int = Query(50, ge=1, le=500),
                      offset: int = Query(0, ge=0),
                      sort: Optional[str] = Query(None, pattern="^(score|newest)$")):
    _require_queue()
    from sqlalchemy.exc import SQLAlchemyError
    from ...agent import store
    from ...database.db import APPLICATION_STATUSES
    if status is not None and status not in APPLICATION_STATUSES:
        raise HTTPException(422, f"status must be one of {', '.join(APPLICATION_STATUSES)}")
    # The inbox (awaiting approval) is best-first; everything else newest-first.
    sort = sort or ("score" if status == "awaiting_approval" else "newest")
    try:
        return store.list_applications(status=status, only_open=only_open, limit=limit,
                                       offset=offset, sort=sort)
    except SQLAlchemyError as exc:
        raise _db_unavailable(exc)


@router.get("/applications/{application_id}", response_model=ApplicationDetail,
            responses=problems(404, 503))
def get_application(application_id: int):
    _require_queue()
    from sqlalchemy.exc import SQLAlchemyError
    from ...agent import store
    try:
        app = store.get_application(application_id)
        if app is None:
            raise HTTPException(404, f"No application {application_id}.")
        return _detail(app)
    except SQLAlchemyError as exc:
        raise _db_unavailable(exc)


@router.get("/applications/{application_id}/artifacts/{kind}",
            response_class=FileResponse,
            responses={200: {"content": {
                media_type.split(";")[0]: {"schema": {"type": "string", "format": "binary"}}
                for media_type in MEDIA_TYPES.values()}}, **problems(404, 503)})
def download_artifact(application_id: int, kind: str):
    _require_queue()
    from sqlalchemy.exc import SQLAlchemyError
    from ...agent import store
    from ...database.db import ARTIFACT_KINDS
    if kind not in ARTIFACT_KINDS:
        raise HTTPException(404, f"Unknown artifact kind {kind!r} (one of "
                                 f"{', '.join(ARTIFACT_KINDS)}).")
    try:
        if store.get_application(application_id) is None:
            raise HTTPException(404, f"No application {application_id}.")
        artifact = next((a for a in store.get_artifacts(application_id)
                         if a["kind"] == kind), None)
    except SQLAlchemyError as exc:
        raise _db_unavailable(exc)
    if artifact is None:
        raise HTTPException(404, f"Application {application_id} has no {kind} yet.")
    path = Path(artifact["path"])
    if not path.is_file():
        raise HTTPException(404, f"The {kind} file for application {application_id} "
                                 "is no longer on disk.")
    if kind == "packet":
        # The one file with a link in it: the same rule as for a response. A
        # packet with a bad link is not the stored file, so it has no SHA-256.
        try:
            packet = json.loads(path.read_text(encoding="utf-8"))
        except ValueError:
            packet = None
        if with_safe_links(packet) != packet:
            return JSONResponse(with_safe_links(packet), headers={
                "Content-Disposition":
                    f'attachment; filename="application-{application_id}-{path.name}"'})
    return FileResponse(path, media_type=MEDIA_TYPES.get(path.suffix.lower(),
                                                         "application/octet-stream"),
                        filename=f"application-{application_id}-{path.name}",
                        headers={"X-Artifact-SHA256": artifact["sha256"]})


@router.post("/applications/{application_id}/retry", response_model=ApplicationRetried,
             status_code=202, responses=problems(404, 409, 503))
def retry_application(application_id: int):
    """Draft again after a failure, from the last checkpoint: LLM calls that
    finished are not repeated. 409 unless the application is `failed` (a
    failed decision has its own retry)."""
    from ...agent import store
    with needs_database("Applications are kept in the database"):
        try:
            return store.retry_application(application_id)
        except store.ApplicationNotFound as exc:
            raise HTTPException(404, str(exc)) from None
        except store.NotFailed as exc:
            raise HTTPException(409, str(exc)) from None


@router.get("/decisions/failed", response_model=list[FailedDecision], responses=problems(503))
def list_failed_decisions(limit: int = Query(50, ge=1, le=500)):
    """Decisions that could not be carried out, newest first: retry one with
    POST /v1/applications/{application_id}/decision/retry."""
    from ...agent import decisions
    with needs_database("Decisions are kept in the database"):
        return decisions.failed_decisions(limit)


@router.get("/follow-ups/due", response_model=list[FollowUpDue], responses=problems(503))
def list_follow_ups_due():
    """Applications sent AGENT_FOLLOW_UP_DAYS ago without a logged reply,
    oldest first, with the follow-up email's draft if there is one."""
    from ...agent import followups
    with needs_database("Follow-ups are kept in the database"):
        return followups.list_follow_ups_due()


@router.post("/applications/{application_id}/decision", response_model=DecisionAccepted,
             status_code=202, responses=problems(404, 409, 422, 503))
def decide_application(application_id: int, body: DecisionRequest):
    """Record a decision on the version you reviewed and queue the worker
    task that applies it (one transaction). Nothing is sent or submitted:
    approve prepares the packet (and at most a Gmail draft)."""
    _require_queue()
    from sqlalchemy.exc import SQLAlchemyError
    from ...agent import decisions
    from ...database.corpus import CorpusUnavailable, require_database
    try:
        require_database()
        return decisions.submit_decision(
            application_id, action=body.action, version=body.version,
            reason=body.reason, edits=body.edits,
            acknowledge_flags=body.acknowledge_flags)
    except decisions.FlaggedEdit as exc:
        raise ProblemError(422, str(exc), flags=exc.flags)
    except decisions.DecisionError as exc:
        raise HTTPException(exc.status_code, str(exc))
    except (CorpusUnavailable, SQLAlchemyError) as exc:
        raise _db_unavailable(exc)


@router.post("/applications/{application_id}/applied", response_model=ApplicationApplied,
             responses=problems(404, 409, 503))
def mark_applied(application_id: int, body: Optional[AppliedNote] = None):
    """You applied for this job yourself, with these files. Logged as the
    tracker logs it (POST /v1/tracker/events with `applied`), with the version
    of the files and your note, so the same follow-up is due
    AGENT_FOLLOW_UP_DAYS later. Saying it again changes
    nothing. 409 unless the application was approved."""
    from ...agent import followups, store
    with needs_database("Applications are kept in the database"):
        try:
            return followups.mark_applied(application_id, (body and body.note) or None)
        except store.ApplicationNotFound as exc:
            raise HTTPException(404, str(exc)) from None
        except followups.NotApplicable as exc:
            raise HTTPException(409, str(exc)) from None


@router.post("/applications/{application_id}/decision/retry",
             response_model=DecisionAccepted, status_code=202,
             responses=problems(404, 409, 503))
def retry_decision(application_id: int):
    """Re-drive the latest decision of an application whose decision task
    died after the decision was applied (e.g. Gmail was down while the
    draft was made). One new task resumes the graph where it stopped; the
    packet and the Gmail draft stay exactly-once. Nothing is sent."""
    _require_queue()
    from sqlalchemy.exc import SQLAlchemyError
    from ...agent import decisions
    from ...database.corpus import CorpusUnavailable, require_database
    try:
        require_database()
        return decisions.retry_decision(application_id)
    except decisions.DecisionError as exc:
        raise HTTPException(exc.status_code, str(exc))
    except (CorpusUnavailable, SQLAlchemyError) as exc:
        raise _db_unavailable(exc)
