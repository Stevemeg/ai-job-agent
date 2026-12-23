"""
owner.py -- who "you" are in the database: the one users row marked
is_owner. Events, applications and memories hang on its id.

The app has one user. Until v3 that user was looked up by the profile's
email, so a corrected address, or a resume with another one, opened an empty
tracker and let the agent draft the same jobs again. The email is only a
label now: owner_id() writes the current one onto the row and never looks
the user up by it again.

The one time it does: a database without a marked row (from before v3, or
new). The row with the current profile's email is adopted; if there is none,
the row with the most history; if there are no rows, one is made. Other rows
are left as they are, never deleted and never merged. CONFIGURATION.md says
how to pick another one.
"""
from __future__ import annotations

import logging

from sqlalchemy import text

from .db import MIGRATION_LOCK_KEY, get_engine, init_db

log = logging.getLogger(__name__)

NO_EMAIL = "local@user"                # the label while the profile has none

_OWNER = text("SELECT id, email, display_name FROM users WHERE is_owner")
# Impressions and clicks are logged by the thousand without anyone deciding
# anything, so they only break a tie.
_ADOPT = text("""
    SELECT u.id, u.email, u.display_name,
           (SELECT count(*) FROM applications a WHERE a.user_id = u.id)
         + (SELECT count(*) FROM agent_memories m WHERE m.user_id = u.id)
         + (SELECT count(*) FROM events e WHERE e.user_id = u.id
            AND e.event_type NOT IN ('impression', 'click')) AS history
    FROM users u
    ORDER BY u.email = :email DESC, history DESC,
             (SELECT count(*) FROM events e WHERE e.user_id = u.id) DESC, u.id
""")


def owner_id(profile: dict | None, *, create: bool = True) -> int | None:
    """The id of the app's user, whose name and email are `profile`'s. Every
    read and write of "your" data goes through here.

    create=False is for reads: it returns None instead of making the first
    row. So does profile=None (nothing uploaded yet) while no row is marked."""
    init_db()
    profile = profile or {}
    email, name = (profile.get("email") or "").strip(), (profile.get("name") or "").strip()
    with get_engine().connect() as conn:
        row = conn.execute(_OWNER).first()
    if row is not None and _is_labelled(row, email, name):
        return row.id
    if row is None and not (profile or create):
        return None
    with get_engine().begin() as conn:
        # One at a time, and never while another process that just started
        # migrates: it locks the tables that _ADOPT reads, in its own order.
        conn.execute(text("SELECT pg_advisory_xact_lock(:k)"), {"k": MIGRATION_LOCK_KEY})
        row = conn.execute(_OWNER).first() or _adopt(conn, email or NO_EMAIL)
        if row is None:
            if not create:
                return None
            return conn.execute(text(
                "INSERT INTO users (email, display_name, is_owner) "
                "VALUES (:email, :name, true) RETURNING id"),
                {"email": email or NO_EMAIL,
                 "name": name or (email or NO_EMAIL).split("@")[0]}).scalar()
        # An old row may hold the address already (it is unique): this one
        # then keeps the label it has.
        conn.execute(text(
            "UPDATE users SET display_name = COALESCE(NULLIF(:name, ''), display_name), "
            "email = CASE WHEN :email = '' OR EXISTS (SELECT 1 FROM users o "
            "WHERE o.email = :email AND o.id <> :id) THEN email ELSE :email END "
            "WHERE id = :id"), {"id": row.id, "email": email, "name": name})
        return row.id


def _is_labelled(row, email: str, name: str) -> bool:
    return email in ("", row.email) and name in ("", row.display_name)


def _adopt(conn, email: str):
    """Mark the row the database already has for this user, if any."""
    rows = conn.execute(_ADOPT, {"email": email}).all()
    if not rows:
        return None
    conn.execute(text("UPDATE users SET is_owner = true WHERE id = :id"), {"id": rows[0].id})
    others = [r for r in rows[1:] if r.history]
    if others:
        log.warning("users row %d is this app's user from now on. %d other row(s) hold events, "
                    "applications or memories too and are left as they are: %s "
                    "(CONFIGURATION.md, \"The app's user\")", rows[0].id, len(others),
                    ", ".join(f"row {r.id} has {r.history}" for r in others))
    return rows[0]
