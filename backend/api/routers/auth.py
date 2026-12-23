"""Login and logout for the web app (ADR-002 section 4). Scripts use the
bearer token instead and need none of this.

The password is set on the host with `python -m backend.api.set_password`.
"""
from __future__ import annotations

import logging
import math
import threading

from fastapi import APIRouter, Depends, HTTPException, Request, Response

from ...auth import passwords, sessions, throttle
from ..auth import current_session, database_or_503, unauthorized
from ..network import client_address, origin_allowed
from ..problems import problems
from ..schemas import LoginRequest, SessionInfo

log = logging.getLogger(__name__)

router = APIRouter(prefix="/auth", tags=["auth"])

# Each argon2 check takes 64 MiB and some 50 ms of CPU: a burst of logins
# must not be able to use up the machine.
MAX_CONCURRENT_HASHES = 2
HASH_WAIT_S = 2.0
_hashing = threading.BoundedSemaphore(MAX_CONCURRENT_HASHES)


def _check_origin(request: Request) -> None:
    if not origin_allowed(request.headers.get("origin")):
        raise HTTPException(403, "Logins are accepted only from the web app's own origin "
                                 "(APP_ORIGINS).")


def _info(session: sessions.Session, response: Response) -> dict:
    response.headers["Cache-Control"] = "no-store"          # holds the CSRF token
    return {"csrf_token": session.csrf_token, "created_at": session.created_at,
            "expires_at": session.expires_at, "idle_expires_at": session.idle_expires_at}


@router.post("/login", response_model=SessionInfo, dependencies=[Depends(_check_origin)],
             responses=problems(401, 403, 429, 503))
def login(body: LoginRequest, request: Request, response: Response):
    """Check the password and start a session, always with a new id. The
    session id goes into an HttpOnly cookie; the CSRF token comes back in
    the body, for the X-CSRF-Token header of every request that changes
    something. 429 with Retry-After when there were too many attempts."""
    from ...database.corpus import db_configured
    if not db_configured():
        raise HTTPException(503, "Logging in needs a database, and none is configured "
                                 "(DATABASE_URL or DB_HOST).")
    with database_or_503("logging in needs it"):
        session_id, session = _log_in(body.password.get_secret_value(),
                                      client_address(request),
                                      request.cookies.get(sessions.COOKIE))
    response.set_cookie(sessions.COOKIE, session_id, max_age=int(sessions.max_age_seconds()),
                        path="/", secure=True, httponly=True, samesite="lax")
    return _info(session, response)


def _log_in(password: str, client: str, replaces: str | None) -> tuple[str, sessions.Session]:
    stored = passwords.stored_hash()
    if stored is None:
        raise unauthorized("No password is set. Run `python -m backend.api.set_password` "
                           "on the server.", code="no_password")
    verdict = throttle.attempt(client)               # counted before it is checked
    if not verdict.allowed:
        wait = math.ceil(verdict.retry_after_s)
        raise HTTPException(429, f"Too many login attempts. Try again in {wait} s.",
                            headers={"Retry-After": str(wait)})
    if not _hashing.acquire(timeout=HASH_WAIT_S):
        throttle.give_back(client, forget=False)
        raise HTTPException(503, "Too many logins at once. Try again shortly.",
                            headers={"Retry-After": "2"})
    try:
        correct = passwords.verify(stored, password)
    finally:
        _hashing.release()
    if not correct:
        log.warning("login failed from %s", client)
        raise unauthorized("Wrong password.")
    try:
        created = sessions.create(stored, replaces=replaces)
    except sessions.PasswordChanged:
        raise unauthorized("The password was just changed. Log in again.") from None
    throttle.give_back(client, forget=True)
    log.info("login from %s", client)
    return created


@router.post("/logout", status_code=204, responses=problems(404))
def logout(response: Response, session: sessions.Session = Depends(current_session)):
    """End the session: its row is deleted, so the cookie is worthless."""
    sessions.delete(session.id_hash)
    response.delete_cookie(sessions.COOKIE, path="/", secure=True, httponly=True,
                           samesite="lax")


@router.get("/session", response_model=SessionInfo, responses=problems(404))
def get_session(response: Response, session: sessions.Session = Depends(current_session)):
    """The current session, with its CSRF token (a page reload loses the one
    from the login). 401 means: log in."""
    return _info(session, response)
