"""The shared tokens-per-minute limiter (backend/llm/limiter.py) against a
real Postgres: reservations settle to actual usage, the provider's
remaining tokens clamp the bucket, long waits raise LLMRateLimitedError,
short ones are slept, and two PROCESSES see one bucket."""
import json
import os
import subprocess
import sys
import textwrap
import time
from pathlib import Path

import pytest

pytest.importorskip("sqlalchemy")

from sqlalchemy import text                       # noqa: E402

from backend.llm import groq_provider, limiter    # noqa: E402
from backend.llm.provider import LLMRateLimitedError   # noqa: E402

pytestmark = pytest.mark.db
ROOT = Path(__file__).resolve().parents[1]


def _row(pg, bucket):
    with pg.connect() as conn:
        return conn.execute(text("SELECT * FROM llm_rate_limits WHERE bucket = :b"),
                            {"b": bucket}).mappings().one()


def _set_level(pg, bucket, level):
    with pg.begin() as conn:
        conn.execute(text("UPDATE llm_rate_limits SET level = :l, updated_at = now() "
                          "WHERE bucket = :b"), {"b": bucket, "l": level})


def _prompt(tokens):
    return "x" * int(tokens * limiter.CHARS_PER_TOKEN)


def test_a_reservation_settles_to_the_actual_usage(pg):
    lim = limiter.TokenLimiter("t:settle", 6000, max_sleep_s=0)
    res = lim.acquire(_prompt(1000))           # + the default completion estimate
    assert res is not None
    assert res.tokens == 1000 + limiter.DEFAULT_EST_COMPLETION
    # (the bucket refills at 100 tokens/s meanwhile, so windows, not equality)
    assert 4000 <= _row(pg, "t:settle")["level"] <= 4300
    lim.settle(res, used=500, completion=300)
    row = _row(pg, "t:settle")
    assert 5500 <= row["level"] <= 5800                     # 1,500 refunded
    assert row["est_completion"] == pytest.approx(0.7 * 1000 + 0.3 * 300)
    # A call that used MORE than it reserved leaves the bucket lower.
    res = lim.acquire(_prompt(100))
    lim.settle(res, used=res.tokens + 2000)
    assert _row(pg, "t:settle")["level"] < 5500 - 2000


def test_the_providers_remaining_tokens_clamp_the_bucket(pg):
    lim = limiter.TokenLimiter("t:clamp", 8000, max_sleep_s=0)
    res = lim.acquire(_prompt(100))
    lim.settle(res, used=150, remaining=400)
    assert _row(pg, "t:clamp")["level"] == pytest.approx(400, abs=5)


def test_a_long_wait_raises_rate_limited_without_reserving(pg):
    lim = limiter.TokenLimiter("t:wait", 600, max_sleep_s=0)    # 10 tokens/s
    assert lim.acquire(_prompt(10)) is not None                 # takes the whole bucket
    with pytest.raises(LLMRateLimitedError) as exc:
        lim.acquire(_prompt(10))
    assert 55 <= exc.value.retry_after_s <= 61                  # 600 tokens at 10/s
    assert _row(pg, "t:wait")["level"] < 10                     # nothing taken


def test_a_short_wait_is_slept_then_granted(pg):
    lim = limiter.TokenLimiter("t:sleep", 6000, max_sleep_s=5)  # 100 tokens/s
    lim.settle(lim.acquire(_prompt(0)), used=0)                 # creates the row
    cost = limiter.DEFAULT_EST_COMPLETION
    _set_level(pg, "t:sleep", cost - 60)                        # 0.6s short
    started = time.monotonic()
    res = lim.acquire(_prompt(0))
    assert res is not None and res.waited_s > 0
    assert 0.4 <= time.monotonic() - started < 5


def test_a_database_error_lets_the_call_through(pg, monkeypatch):
    lim = limiter.TokenLimiter("t:broken", 6000, max_sleep_s=0)

    def broken():
        raise RuntimeError("database is down")
    monkeypatch.setattr(lim, "_engine", broken)
    assert lim.acquire("hello") is None                         # fail-open
    lim.settle(None, used=10)                                   # and settle is a no-op


CHILD = textwrap.dedent("""
    import json, sys
    sys.path.insert(0, sys.argv[1])
    from backend.llm import limiter
    lim = limiter.TokenLimiter("groq:shared", 6000, max_sleep_s=0)
    res = lim.acquire("x" * int(4000 * limiter.CHARS_PER_TOKEN))
    print(json.dumps({"granted": res is not None, "tokens": res and res.tokens}))
""")


def test_two_processes_share_one_bucket(pg, monkeypatch):
    """The 'two workers' case: another process reserves 5,000 of 6,000
    tokens; this process then has to wait for its 2,000, which a
    per-process limiter would have granted at once."""
    with pg.connect() as conn:
        schema = conn.execute(text("SELECT current_schema()")).scalar()
    env = dict(os.environ, PGOPTIONS=f"-csearch_path={schema}", PYTHONUNBUFFERED="1")
    out = subprocess.run([sys.executable, "-c", CHILD, str(ROOT)], env=env,
                         capture_output=True, text=True, timeout=120)
    assert out.returncode == 0, out.stderr
    child = json.loads(out.stdout.strip().splitlines()[-1])
    assert child == {"granted": True, "tokens": 5000.0}

    lim = limiter.TokenLimiter("groq:shared", 6000, max_sleep_s=0)
    with pytest.raises(LLMRateLimitedError) as exc:
        lim.acquire(_prompt(1000))                              # 1,000 + 1,000 estimate
    assert 2 <= exc.value.retry_after_s <= 11                   # ~1,000 short at 100/s


def test_the_groq_provider_reserves_and_settles_through_the_bucket(pg, monkeypatch):
    for var in ("GROQ_MODEL", "GROQ_REASONING_EFFORT", "GROQ_LIMITER_MAX_SLEEP_S"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("GROQ_TPM", "6000")
    monkeypatch.setenv("GROQ_LIMITER_MAX_SLEEP_S", "0")
    calls = []

    class Resp:
        status_code = 200
        headers = {"x-ratelimit-remaining-tokens": "5900"}
        text = ""

        def json(self):
            return {"choices": [{"message": {"content": '{"a": 1}'}}],
                    "usage": {"prompt_tokens": 80, "completion_tokens": 220,
                              "total_tokens": 300}}

    def post(url, json=None, timeout=None, headers=None):
        calls.append(json)
        return Resp()
    monkeypatch.setattr(groq_provider.requests, "post", post)
    provider = groq_provider.GroqProvider("test-key")
    assert provider.generate("hello") == {"a": 1}
    bucket = "groq:openai/gpt-oss-120b"
    row = _row(pg, bucket)
    assert row["capacity"] == 6000
    assert 5700 <= row["level"] <= 5900                         # actual usage: 300
    assert row["est_completion"] == pytest.approx(0.7 * 1000 + 0.3 * 220)

    _set_level(pg, bucket, 0)                                   # someone used it all
    with pytest.raises(LLMRateLimitedError):
        provider.generate("hello")
    assert len(calls) == 1                                      # never sent
