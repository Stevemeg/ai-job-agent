"""Shared dependencies: profile/jobs loading with proper HTTP errors."""
from __future__ import annotations

import json
from contextlib import contextmanager

from fastapi import HTTPException

from ..config import PROFILE_FILE, JOBS_FILE, SAMPLE_JOBS_FILE, RANKED_FILE


def load_profile() -> dict:
    if not PROFILE_FILE.exists():
        raise HTTPException(404, "No profile found. POST /v1/resumes first.")
    with open(PROFILE_FILE, "r", encoding="utf-8") as f:
        return json.load(f)


def profile_if_any() -> dict | None:
    return load_profile() if PROFILE_FILE.exists() else None


def owner_or_503(what: str) -> int:
    """The app's user, for the endpoints that keep something of theirs. The
    API boots without Postgres; only these need it."""
    try:
        from ..database.db import init_db
        init_db()
    except Exception as exc:                                # noqa: BLE001
        raise HTTPException(503, f"{what} database unavailable ({exc.__class__.__name__}). "
                                 "Set DATABASE_URL or DB_HOST.")
    from ..database.owner import owner_id
    return owner_id(load_profile())


@contextmanager
def needs_database(what: str):
    """A 503 for the block when no database is configured, or when it can't
    be reached. `what` says why one is needed ("Jobs are read from the
    database")."""
    from ..database.corpus import db_configured
    if not db_configured():
        raise HTTPException(503, f"{what}, and none is configured: set DATABASE_URL or "
                                 "DB_HOST and run the worker (python -m backend.worker).")
    from sqlalchemy.exc import SQLAlchemyError
    try:
        yield
    except SQLAlchemyError as exc:
        raise HTTPException(503, f"Database unavailable ({exc.__class__.__name__}). "
                                 f"{what}.") from exc


def load_jobs() -> list[dict]:
    """The job corpus via the single corpus loader: Postgres when configured
    and reachable, else JOBS_FILE (gitignored, local/self-hosted), else the
    committed SAMPLE_JOBS_FILE so cloud deployments that never ran the
    collector still rank/browse out of the box. The JSON path stays cached
    on (path, mtime). Paths are read at call time so tests can monkeypatch
    them on this module."""
    from ..database.corpus import load_corpus
    return load_corpus(jobs_file=JOBS_FILE, sample_file=SAMPLE_JOBS_FILE)


def load_ranked() -> list[dict]:
    if not RANKED_FILE.exists():
        raise HTTPException(
            404, "No rankings yet. POST /v1/rankings to start a ranking run.")
    with open(RANKED_FILE, "r", encoding="utf-8") as f:
        return json.load(f)
