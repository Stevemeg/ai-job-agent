"""
auth.py -- who may call the API (ADR-002 sections 4 and 5).

One dependency, require_auth, guards the whole app: app.py installs it on
the FastAPI object, so a new route is protected without anyone remembering
to. Only PUBLIC is open. (/docs and /openapi.json are not operations; they
stay open on the API's own port and are never proxied.)

A request passes with either of:

- "Authorization: Bearer <API_TOKEN>", for scripts. A request with this
  header is judged by it alone: a wrong token is a 401 even with a valid
  session cookie. It needs no CSRF token, because browsers never attach the
  header by themselves. With API_TOKEN unset no token is valid.
- the session cookie from POST /v1/auth/login. A request that changes
  something also needs the session's CSRF token in X-CSRF-Token, else 403.
  It counts as activity in the session, except when the page made it by
  itself (X-Background-Refresh) or it opens the event stream.

Nothing configured means nothing passes: without a token and a password
every protected route is a 401, on localhost too.
"""
from __future__ import annotations

import hmac
import logging
import os
from contextlib import contextmanager

from fastapi import HTTPException, Request

from ..auth import sessions
from .problems import ProblemError

log = logging.getLogger(__name__)

PUBLIC = frozenset({("GET", "/healthz"), ("POST", "/v1/auth/login")})
SAFE_METHODS = frozenset({"GET", "HEAD", "OPTIONS"})
# A page opens it by itself too, and an EventSource can't send headers.
EVENT_STREAM = "/v1/events"


def api_token() -> str:
    return (os.environ.get("API_TOKEN") or "").strip()


def check_settings() -> str | None:
    """A configuration error that would otherwise show up as a 500 on some
    later request, or None. The launcher and the app check it at startup."""
    from . import network
    try:
        sessions.idle_seconds()
        sessions.max_age_seconds()
        network.app_origins()
        network.trusted_proxies()
    except ValueError as exc:
        return str(exc)
    return None


def unauthorized(detail: str, **members: str) -> HTTPException:
    return ProblemError(401, detail, headers={"WWW-Authenticate": "Bearer"}, **members)


def _same(supplied: str, expected: str) -> bool:
    return hmac.compare_digest(supplied.encode("utf-8"), expected.encode("utf-8"))


def _check_bearer(header: str) -> None:
    expected = api_token()
    scheme, _, supplied = header.partition(" ")
    if not expected or scheme.lower() != "bearer" or not _same(supplied.strip(), expected):
        raise unauthorized("Invalid bearer token.")


@contextmanager
def database_or_503(what: str):
    """A database error in the block becomes a 503 that names no internals."""
    from sqlalchemy.exc import DBAPIError
    try:
        yield
    except DBAPIError as exc:
        log.warning("auth: database error (%s)", exc.__class__.__name__)
        raise HTTPException(503, f"Database unavailable: {what}. Try again shortly.") from None


def live_session(session_id: str, *, activity: bool = True) -> sessions.Session | None:
    """The session, None if it isn't valid, or a 503 when the configured
    database can't say."""
    from ..database.corpus import db_configured
    if not db_configured():
        return None
    with database_or_503("the session can't be checked"):
        return sessions.lookup(session_id, activity=activity)


def require_auth(request: Request) -> None:
    """The app-wide dependency (read at request time, so a changed
    API_TOKEN applies without a restart)."""
    # The exact path: any other spelling of a public one needs credentials.
    if (request.method, request.scope["path"]) in PUBLIC:
        return
    header = request.headers.get("authorization")
    if header is not None:
        return _check_bearer(header)
    session_id = request.cookies.get(sessions.COOKIE)
    by_itself = (sessions.BACKGROUND_HEADER in request.headers
                 or request.scope["path"] == EVENT_STREAM)
    session = live_session(session_id, activity=not by_itself) if session_id else None
    if session is None:
        raise unauthorized("The session has expired; log in again." if session_id else
                           "Log in, or send API_TOKEN as a bearer token.")
    if request.method not in SAFE_METHODS and not _same(
            request.headers.get(sessions.CSRF_HEADER, ""), session.csrf_token):
        raise ProblemError(403, f"Missing or invalid CSRF token: send the session's "
                                f"csrf_token in the {sessions.CSRF_HEADER} header.", code="csrf")
    request.state.session = session


def current_session(request: Request) -> sessions.Session:
    """The session behind the request; 404 for a bearer request, which has none."""
    session = getattr(request.state, "session", None)
    if session is None:
        raise HTTPException(404, "This request used the bearer token; there is no session.")
    return session
