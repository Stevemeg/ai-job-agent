"""
limiter.py -- a tokens-per-minute limiter for a hosted LLM, shared by every
process (workers, API, UI) through one Postgres row per (provider, model).

Groq limits tokens per minute per model (the free tier: 8,000 for
openai/gpt-oss-120b) as a token bucket that refills continuously; its
x-ratelimit-reset-tokens header is the deficit divided by limit/60. This
limiter keeps the same bucket in the llm_rate_limits table:

    level(now) = min(capacity, level + seconds since updated_at * capacity / 60)

- acquire(prompt): reserve the call's estimate (prompt tokens, about
  len/3.5, plus the bucket's moving average of completion tokens). With
  enough level the reservation is taken under SELECT ... FOR UPDATE, so
  two workers can never both spend the same tokens. Otherwise the wait
  until the bucket holds the estimate is computed: a wait up to
  max_sleep_s is slept here and the bucket checked again; a longer one
  raises LLMRateLimitedError(retry_after_s=wait), which a worker turns into
  a deferral of its task (no attempt used up).
- settle(reservation, used, completion, remaining): after the response,
  the reservation is corrected to the ACTUAL usage the provider reported
  (refund or extra charge; the level may go negative), clamped to the
  provider's own x-ratelimit-remaining-tokens, and the completion average
  updated. A 429 settles with used=0.

On only when a database is configured and reachable (corpus.db_available())
and the capacity is > 0: the database-less demo makes the same calls as
before. A database error inside the limiter is logged and the call goes
ahead unlimited (fail-open): a broken limiter must not stop drafting, and
Groq's own 429 still protects the account.
"""
from __future__ import annotations

import logging
import math
import time
from dataclasses import dataclass

from .provider import LLMRateLimitedError

log = logging.getLogger(__name__)

CHARS_PER_TOKEN = 3.5            # conservative for English prompts (refunded after)
DEFAULT_EST_COMPLETION = 1000.0  # until the bucket has seen a real completion
EST_COMPLETION_WEIGHT = 0.3      # moving average: new = (1-w)*old + w*actual
DEFAULT_MAX_SLEEP_S = 30.0

_ENSURE = """
    INSERT INTO llm_rate_limits (bucket, capacity, level, est_completion)
    VALUES (:b, :cap, :cap, :est) ON CONFLICT (bucket) DO NOTHING
"""
_LOCK = """
    SELECT level, capacity, est_completion,
           GREATEST(EXTRACT(EPOCH FROM now() - updated_at), 0) AS elapsed
    FROM llm_rate_limits WHERE bucket = :b FOR UPDATE
"""
_SAVE = """
    UPDATE llm_rate_limits SET capacity = :cap, level = :level,
           est_completion = :est, updated_at = now()
    WHERE bucket = :b
"""


def estimate_prompt_tokens(prompt: str) -> int:
    return math.ceil(len(prompt or "") / CHARS_PER_TOKEN)


@dataclass
class Reservation:
    bucket: str
    tokens: float                # what acquire() took from the bucket
    waited_s: float = 0.0        # slept in acquire() before it was granted


class NullLimiter:
    """No limit (no database, or capacity 0)."""
    enabled = False

    def acquire(self, prompt: str) -> Reservation | None:
        return None

    def settle(self, reservation, used=None, completion=None, remaining=None) -> None:
        return None


class TokenLimiter:
    enabled = True

    def __init__(self, bucket: str, capacity: int, *, max_sleep_s: float = DEFAULT_MAX_SLEEP_S,
                 label: str = "LLM"):
        if capacity <= 0:
            raise ValueError("capacity must be > 0")
        self.bucket = bucket
        self.capacity = int(capacity)
        self.rate = self.capacity / 60.0          # tokens per second
        self.max_sleep_s = max(0.0, float(max_sleep_s))
        self.label = label

    # ---- the shared row ----------------------------------------------------
    def _locked(self, conn):
        from sqlalchemy import text
        conn.execute(text(_ENSURE), {"b": self.bucket, "cap": self.capacity,
                                     "est": DEFAULT_EST_COMPLETION})
        row = conn.execute(text(_LOCK), {"b": self.bucket}).mappings().one()
        level = min(float(self.capacity),
                    float(row["level"]) + float(row["elapsed"]) * self.rate)
        return level, float(row["est_completion"])

    def _save(self, conn, level: float, est: float) -> None:
        from sqlalchemy import text
        conn.execute(text(_SAVE), {"b": self.bucket, "cap": self.capacity,
                                   "level": level, "est": est})

    def _engine(self):
        from ..database.db import get_engine, init_db
        init_db()
        return get_engine()

    def try_reserve(self, prompt_tokens: float) -> tuple[bool, float, float]:
        """One look at the bucket for a call of `prompt_tokens` plus the
        bucket's completion average: (True, 0, cost) with the cost taken,
        or (False, seconds until the bucket holds it, cost). A cost above
        the capacity waits for a full bucket."""
        with self._engine().begin() as conn:
            level, est = self._locked(conn)
            cost = min(float(prompt_tokens) + est, float(self.capacity))
            if level >= cost:
                self._save(conn, level - cost, est)
                return True, 0.0, cost
            self._save(conn, level, est)
            return False, (cost - level) / self.rate, cost

    # ---- the calls -----------------------------------------------------------
    def acquire(self, prompt: str) -> Reservation | None:
        """Reserve the call's estimate, sleeping up to max_sleep_s at a time;
        raises LLMRateLimitedError when the wait is longer. None (no limit)
        if the database fails."""
        waited = 0.0
        try:
            prompt_tokens = estimate_prompt_tokens(prompt)
            while True:
                granted, wait, cost = self.try_reserve(prompt_tokens)
                if granted:
                    if waited:
                        log.info("%s limiter: waited %.1fs for %d tokens (%s)", self.label,
                                 waited, cost, self.bucket)
                    return Reservation(self.bucket, cost, waited)
                wait += 0.05
                if wait > self.max_sleep_s:
                    raise LLMRateLimitedError(
                        f"{self.label} rate limit reached -- wait a moment and try again "
                        f"(the shared tokens-per-minute budget frees up in {wait:.0f}s).",
                        wait)
                time.sleep(wait)
                waited += wait
        except LLMRateLimitedError:
            raise
        except Exception:                                   # noqa: BLE001
            log.warning("%s limiter unavailable; calling without it", self.label,
                        exc_info=True)
            return None

    def settle(self, reservation: Reservation | None, used: float | None = None,
               completion: float | None = None, remaining: float | None = None) -> None:
        """Correct the reservation to the call's actual usage (`used`; None
        keeps the reservation as spent), clamp to the provider's remaining
        tokens, and update the completion average. Never raises."""
        if reservation is None:
            return
        try:
            with self._engine().begin() as conn:
                level, est = self._locked(conn)
                if used is not None:
                    level += reservation.tokens - float(used)
                if remaining is not None:
                    level = min(level, float(remaining))
                if completion is not None:
                    est = ((1 - EST_COMPLETION_WEIGHT) * est
                           + EST_COMPLETION_WEIGHT * float(completion))
                self._save(conn, level, est)
        except Exception:                                   # noqa: BLE001
            log.warning("%s limiter: could not settle a reservation", self.label,
                        exc_info=True)


def limiter_for(bucket: str, capacity: int, *, max_sleep_s: float = DEFAULT_MAX_SLEEP_S,
                label: str = "LLM"):
    """A TokenLimiter when capacity > 0 and a database is configured and
    reachable, else a NullLimiter."""
    if capacity <= 0:
        return NullLimiter()
    try:
        from ..database import corpus
        if not corpus.db_available():
            return NullLimiter()
    except Exception:                                       # noqa: BLE001
        return NullLimiter()                                # no DB drivers: demo mode
    return TokenLimiter(bucket, capacity, max_sleep_s=max_sleep_s, label=label)
