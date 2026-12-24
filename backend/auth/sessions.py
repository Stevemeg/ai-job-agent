"""
sessions.py -- server-side login sessions (table auth_sessions).

- The browser holds a random 256-bit id in a cookie. The table stores only
  its SHA-256: a leaked backup holds no usable session. (A plain hash is
  enough for a random id; there is nothing to guess.)
- The CSRF token is an HMAC keyed with the session id. It is bound to its
  session without being stored, and it doesn't reveal the id.
- A session ends SESSION_IDLE_HOURS (12) after its last request, and
  SESSION_MAX_DAYS (7) after the login whatever happens. Both are checked
  when a session is read, so a changed setting applies to open sessions
  too. The daily maintenance task deletes expired rows.
- A request the page made by itself, because a live update told it to, says
  so with X-Background-Refresh: 1 and doesn't count as activity. Otherwise a
  tab left open would keep its session alive for as long as tasks change.
  Leaving the header out is what every other request does, so it can shorten
  a session and never extend one.
- last_seen_at is written at most once a minute, so idle expiry can come up
  to a minute early.

Ids and tokens carry a prefix that backend/ops/logs.py masks in every log
line.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import os
import secrets
from dataclasses import dataclass
from datetime import datetime, timedelta

COOKIE = "aja_session"
CSRF_HEADER = "X-CSRF-Token"
BACKGROUND_HEADER = "X-Background-Refresh"
ID_PREFIX, CSRF_PREFIX = "ajs_", "ajc_"
TOUCH_INTERVAL_S = 60
MIN_IDLE_S = 5 * 60                    # well above TOUCH_INTERVAL_S

_ALIVE = ("created_at > now() - make_interval(secs => :max_s) "
          "AND last_seen_at > now() - make_interval(secs => :idle_s)")


@dataclass(frozen=True)
class Session:
    id_hash: str
    csrf_token: str
    created_at: datetime
    expires_at: datetime               # the absolute expiry
    idle_expires_at: datetime          # unless another request comes first


class PasswordChanged(Exception):
    """The password changed between its check and the session's creation."""


# ---- settings ------------------------------------------------------------------------
def _seconds(name: str, default: float, unit_s: int, minimum_s: int) -> float:
    raw = (os.environ.get(name) or "").strip()
    try:
        seconds = (float(raw) if raw else default) * unit_s
    except ValueError:
        raise ValueError(f"{name} must be a number; got {raw!r}") from None
    if not minimum_s <= seconds <= 366 * 86400:            # also refuses nan and inf
        raise ValueError(f"{name} must be between {minimum_s / unit_s:.3g} and "
                         f"{366 * 86400 // unit_s}; got {raw!r}")
    return seconds


def idle_seconds() -> float:
    return _seconds("SESSION_IDLE_HOURS", 12, 3600, MIN_IDLE_S)


def max_age_seconds() -> float:
    return _seconds("SESSION_MAX_DAYS", 7, 86400, MIN_IDLE_S)


def _limits() -> dict:
    return {"idle_s": idle_seconds(), "max_s": max_age_seconds()}


# ---- ids and tokens ------------------------------------------------------------------
def id_hash(session_id: str) -> str:
    return hashlib.sha256(session_id.encode("utf-8")).hexdigest()


def csrf_token(session_id: str) -> str:
    mac = hmac.new(session_id.encode("utf-8"), b"csrf", hashlib.sha256).digest()
    return CSRF_PREFIX + base64.urlsafe_b64encode(mac).decode("ascii").rstrip("=")


def _session(session_id: str, row) -> Session:
    return Session(id_hash=id_hash(session_id), csrf_token=csrf_token(session_id),
                   created_at=row["created_at"],
                   expires_at=row["created_at"] + timedelta(seconds=max_age_seconds()),
                   idle_expires_at=row["last_seen_at"] + timedelta(seconds=idle_seconds()))


# ---- the table -----------------------------------------------------------------------
def create(verified_hash: str, replaces: str | None = None) -> tuple[str, Session]:
    """A new session, always with a new id: (the id for the cookie, the
    session). `verified_hash` is the password hash the login was checked
    against; if it changed meanwhile, PasswordChanged. `replaces`: the
    session id the browser sent with the login, deleted here."""
    from sqlalchemy import text
    from ..database.db import get_engine
    session_id = ID_PREFIX + secrets.token_urlsafe(32)
    with get_engine().begin() as conn:
        current = conn.execute(text("SELECT password_hash FROM auth_credentials "
                                    "WHERE id = 1 FOR SHARE")).scalar()
        if current != verified_hash:
            raise PasswordChanged
        if replaces:
            conn.execute(text("DELETE FROM auth_sessions WHERE id_hash = :h"),
                         {"h": id_hash(replaces)})
        row = conn.execute(text("INSERT INTO auth_sessions (id_hash) VALUES (:h) "
                                "RETURNING created_at, last_seen_at"),
                           {"h": id_hash(session_id)}).mappings().one()
    return session_id, _session(session_id, row)


def lookup(session_id: str, *, activity: bool = True) -> Session | None:
    """The live session with this id, or None. Counts as activity in it,
    unless the caller says otherwise."""
    from sqlalchemy import text
    from ..database.db import get_engine, init_db
    init_db()
    h = id_hash(session_id)
    with get_engine().begin() as conn:
        row = conn.execute(text(
            "SELECT created_at, last_seen_at, last_seen_at < now() - "
            f"make_interval(secs => :touch) AS stale FROM auth_sessions "
            f"WHERE id_hash = :h AND {_ALIVE}"),
            {"h": h, "touch": TOUCH_INTERVAL_S, **_limits()}).mappings().first()
        if row is None:
            return None
        if activity and row["stale"]:
            # Checked again in the UPDATE: of many requests at once, one writes.
            touched = conn.execute(text(
                "UPDATE auth_sessions SET last_seen_at = now() WHERE id_hash = :h "
                "AND last_seen_at < now() - make_interval(secs => :touch) "
                "RETURNING created_at, last_seen_at"),
                {"h": h, "touch": TOUCH_INTERVAL_S}).mappings().first()
            row = touched or row
    return _session(session_id, row)


def is_live(id_hash_: str) -> bool:
    """Whether the session is still valid. Unlike lookup(), this is not
    activity: an open event stream doesn't keep a session alive."""
    from sqlalchemy import text
    from ..database.db import get_engine
    with get_engine().connect() as conn:
        return conn.execute(text(f"SELECT 1 FROM auth_sessions WHERE id_hash = :h AND {_ALIVE}"),
                            {"h": id_hash_, **_limits()}).first() is not None


def delete(id_hash_: str) -> None:
    from sqlalchemy import text
    from ..database.db import get_engine
    with get_engine().begin() as conn:
        conn.execute(text("DELETE FROM auth_sessions WHERE id_hash = :h"), {"h": id_hash_})


def expired_where() -> tuple[str, dict]:
    """The WHERE clause (and parameters) of expired rows, for maintenance."""
    return f"NOT ({_ALIVE})", _limits()
