"""
passwords.py -- the one login password, stored as an argon2id hash.

`python -m backend.api.set_password` sets it, on the host: there is no
sign-up page, because on a fresh install whoever found one first could
claim it. auth_credentials holds a single row (id 1).

Passwords are normalised (Unicode NFKC) before hashing, so the same
password typed on another keyboard or operating system still matches.
"""
from __future__ import annotations

import unicodedata

MIN_LENGTH = 12
MAX_LENGTH = 1024                      # hashing cost must not depend on the caller

_READ = "SELECT password_hash FROM auth_credentials WHERE id = 1"


def _hasher():
    # argon2-cffi's defaults: argon2id, RFC 9106's low-memory profile
    # (64 MiB, 3 passes, 4 lanes); about 50 ms.
    from argon2 import PasswordHasher
    return PasswordHasher()


def normalize(password: str) -> str:
    return unicodedata.normalize("NFKC", password)


def problem(password: str) -> str | None:
    """Why `password` can't be used, or None."""
    length = len(normalize(password))
    if length < MIN_LENGTH:
        return f"the password must have at least {MIN_LENGTH} characters"
    if length > MAX_LENGTH:
        return f"the password must have at most {MAX_LENGTH} characters"
    return None


def hash_password(password: str) -> str:
    return _hasher().hash(normalize(password))


def verify(password_hash: str, password: str) -> bool:
    from argon2.exceptions import InvalidHashError, VerificationError
    try:
        return _hasher().verify(password_hash, normalize(password))
    except (VerificationError, InvalidHashError):
        return False


# ---- the stored one ------------------------------------------------------------------
def stored_hash() -> str | None:
    """The password's hash, or None if no password is set."""
    from sqlalchemy import text
    from ..database.db import get_engine, init_db
    init_db()
    with get_engine().connect() as conn:
        return conn.execute(text(_READ)).scalar()


def set_password(password: str) -> int:
    """Store a new password and delete every session, in one transaction:
    a session of the old password never outlives it. Returns the number of
    sessions deleted. ValueError if the password is unusable."""
    why = problem(password)
    if why:
        raise ValueError(why)
    from sqlalchemy import text
    from ..database.db import get_engine, init_db
    init_db()
    new = hash_password(password)
    with get_engine().begin() as conn:
        # The row lock makes a login in progress finish first or see the
        # new hash (sessions.create); either way its session is not kept.
        conn.execute(text("""
            INSERT INTO auth_credentials (id, password_hash) VALUES (1, :h)
            ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash,
                                           changed_at = now()"""), {"h": new})
        return conn.execute(text("DELETE FROM auth_sessions")).rowcount
