"""
throttle.py -- slows down password guessing (table login_throttle), in
Postgres so that a restart forgets nothing and every API process counts
together.

Every attempt is counted before the password is checked, so parallel
guesses can't slip through, and a successful login gives it back.

Per client: FREE_ATTEMPTS (5) without waiting, then a pause after each
attempt that doubles from 1 s up to MAX_DELAY_S (60 s). The count fades by
one every CLIENT_FADE_S.

Overall: guesses spread over many addresses raise a shared count. Above
OVERALL_FREE it adds a pause for every client, new ones included, that
grows to the same 60 s.

Nobody is ever locked out: a pause belongs to one client. A shared "one
attempt at a time" gate would limit guessing harder, but a stranger could
hold it and keep the only user out forever. An attempt during a pause is
refused with the time left and doesn't extend it, so whoever waits that
long gets their try. What bounds a large botnet is the hash itself (its
concurrency is limited too, api/routers/auth.py) and the 12 characters.
"""
from __future__ import annotations

from dataclasses import dataclass

FREE_ATTEMPTS = 5
MAX_DELAY_S = 60.0
CLIENT_FADE_S = 600.0
CLIENT_MAX_LEVEL = FREE_ATTEMPTS + 7.0          # where the pause has reached its maximum

OVERALL_KEY = "overall"
OVERALL_FREE = 30.0
OVERALL_FADE_S = 10.0
OVERALL_MAX_LEVEL = OVERALL_FREE + MAX_DELAY_S
STALE_AFTER_DAYS = 1                            # maintenance deletes rows this old

# The key's row, locked, and made if there is none. In one statement: a login
# that succeeds deletes its row, maybe while another one waits for it here.
# clock_timestamp(), not now(): the row lock may have been waited for.
_LOCK = """
    INSERT INTO login_throttle (key) VALUES (:k)
    ON CONFLICT (key) DO UPDATE SET key = EXCLUDED.key
    RETURNING level, GREATEST(EXTRACT(EPOCH FROM clock_timestamp() - updated_at), 0) AS age,
              EXTRACT(EPOCH FROM next_at - clock_timestamp()) AS wait
"""
# One reading of the clock: two would leave a pause of 0 a microsecond long.
_SAVE = """
    UPDATE login_throttle SET level = :level, updated_at = t.at,
           next_at = t.at + make_interval(secs => :pause)
    FROM (SELECT clock_timestamp() AS at) t
    WHERE key = :k
"""


@dataclass(frozen=True)
class Verdict:
    allowed: bool
    retry_after_s: float = 0.0


def client_pause(level: float) -> float:
    """The pause after an attempt that brought a client to `level`. Rounded:
    the count fades continuously, so five quick attempts add up to 4.99."""
    attempts = round(level)
    return min(MAX_DELAY_S, 2.0 ** (attempts - FREE_ATTEMPTS)) if attempts >= FREE_ATTEMPTS else 0.0


def overall_pause(level: float) -> float:
    return min(MAX_DELAY_S, max(0.0, level - OVERALL_FREE))


def _locked(conn, key: str, fade_s: float) -> tuple[float, float | None]:
    from sqlalchemy import text
    row = conn.execute(text(_LOCK), {"k": key}).mappings().one()
    level = max(0.0, float(row["level"]) - float(row["age"]) / fade_s)
    return level, None if row["wait"] is None else float(row["wait"])


def _save(conn, key: str, level: float, pause: float = 0.0) -> None:
    from sqlalchemy import text
    conn.execute(text(_SAVE), {"k": key, "level": level, "pause": pause})


def attempt(client: str) -> Verdict:
    """Count one login attempt from `client`, or refuse it for now."""
    from ..database.db import get_engine, init_db
    init_db()
    key = f"client:{client}"
    with get_engine().begin() as conn:          # always the client's row first
        level, wait = _locked(conn, key, CLIENT_FADE_S)
        if wait is not None and wait > 0:
            return Verdict(False, wait)
        overall, _ = _locked(conn, OVERALL_KEY, OVERALL_FADE_S)
        pressure = overall_pause(overall)
        if pressure > 0 and wait is None:       # a new client: a pause first
            _save(conn, key, level, pressure)
            return Verdict(False, pressure)
        level = min(CLIENT_MAX_LEVEL, level + 1)
        overall = min(OVERALL_MAX_LEVEL, overall + 1)
        _save(conn, key, level, max(client_pause(level), overall_pause(overall)))
        _save(conn, OVERALL_KEY, overall)
    return Verdict(True)


def give_back(client: str, *, forget: bool) -> None:
    """Undo an attempt. `forget` (after a successful login) clears the
    client's count; otherwise (the password was never checked) only this
    attempt is taken back."""
    from sqlalchemy import text
    from ..database.db import get_engine
    key = f"client:{client}"
    with get_engine().begin() as conn:
        level, _ = _locked(conn, key, CLIENT_FADE_S)
        if forget:
            conn.execute(text("DELETE FROM login_throttle WHERE key = :k"), {"k": key})
        else:
            _save(conn, key, max(0.0, level - 1))
        overall, _ = _locked(conn, OVERALL_KEY, OVERALL_FADE_S)
        _save(conn, OVERALL_KEY, max(0.0, overall - 1))
