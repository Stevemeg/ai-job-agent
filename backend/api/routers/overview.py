"""The start page's numbers in one request (backend/services/overview.py)."""
from __future__ import annotations

from fastapi import APIRouter

from ..deps import needs_database
from ..problems import problems
from ..schemas import Overview

router = APIRouter(tags=["overview"])


@router.get("/overview", response_model=Overview, responses=problems(503))
def get_overview():
    """Applications by status, the latest scan and agent run, the queue,
    the worker and the scheduler, and today's token budget."""
    from ...services.overview import overview
    with needs_database("The overview is read from the database"):
        return overview()
