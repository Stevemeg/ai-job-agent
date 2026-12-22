"""The Groq provider without the network: 429 handling (the stated wait,
carried on LLMRateLimitedError), reasoning_effort, and the limiter being a
no-op without a database. requests.post is replaced; nothing leaves the
machine."""
import pytest

from backend.llm import groq_provider, limiter
from backend.llm.provider import LLMRateLimitedError

GROQ_VARS = ("GROQ_MODEL", "GROQ_REASONING_EFFORT", "GROQ_TPM", "GROQ_LIMITER_MAX_SLEEP_S")


class Resp:
    def __init__(self, status=200, body=None, headers=None, text=""):
        self.status_code = status
        self._body = body
        self.headers = headers or {}
        self.text = text

    def json(self):
        return self._body


def ok(content='{"ok": true}', total=120, completion=40):
    return Resp(200, {"choices": [{"message": {"content": content}}],
                      "usage": {"prompt_tokens": total - completion,
                                "completion_tokens": completion, "total_tokens": total}},
                {"x-ratelimit-remaining-tokens": "7000"})


@pytest.fixture
def groq(monkeypatch):
    for var in GROQ_VARS:
        monkeypatch.delenv(var, raising=False)
    sent, replies = [], []

    def post(url, json=None, timeout=None, headers=None):
        sent.append(json)
        return replies.pop(0)
    monkeypatch.setattr(groq_provider.requests, "post", post)
    return sent, replies, groq_provider.GroqProvider("test-key")


def test_a_429_raises_rate_limited_with_the_wait_groq_states(groq):
    sent, replies, provider = groq
    replies.append(Resp(429, headers={"retry-after": "12"}, text=(
        '{"error":{"message":"Rate limit reached for model `openai/gpt-oss-120b` on '
        'tokens per minute (TPM): Limit 8000, Used 7456, Requested 2030. '
        'Please try again in 11.145s. Need more tokens?"}}')))
    with pytest.raises(LLMRateLimitedError) as exc:
        provider.generate("hello")
    assert exc.value.retry_after_s == 12.0                 # the larger of the two
    assert isinstance(exc.value, RuntimeError)             # the UI's handling is unchanged
    assert str(exc.value) == groq_provider.RATE_LIMIT_MESSAGE


def test_the_message_wait_wins_when_it_is_longer(groq):
    _, replies, provider = groq
    replies.append(Resp(429, headers={"retry-after": "3"},
                        text="Please try again in 1m2.5s."))
    with pytest.raises(LLMRateLimitedError) as exc:
        provider.generate("hello")
    assert exc.value.retry_after_s == 62.5


def test_a_429_without_a_stated_wait_uses_the_default(groq):
    _, replies, provider = groq
    replies.append(Resp(429, text="slow down"))
    with pytest.raises(LLMRateLimitedError) as exc:
        provider.generate("hello")
    assert exc.value.retry_after_s == groq_provider.DEFAULT_429_WAIT_S


@pytest.mark.parametrize("value,seconds", [
    ("11.145s", 11.145), ("1m26.4s", 86.4), ("500ms", 0.5), ("2h3m", 7380.0),
    ("12", 12.0), ("7.5", 7.5), ("soon", None), ("", None), (None, None)])
def test_groq_durations(value, seconds):
    assert groq_provider.parse_duration_s(value) == seconds


def test_reasoning_effort_low_by_default_for_gpt_oss(groq):
    sent, replies, provider = groq
    replies.append(ok())
    assert provider.generate("hello") == {"ok": True}
    assert sent[0]["model"] == "openai/gpt-oss-120b"
    assert sent[0]["reasoning_effort"] == "low"
    assert sent[0]["response_format"] == {"type": "json_object"}


@pytest.mark.parametrize("model,effort,expected", [
    ("openai/gpt-oss-20b", None, "low"),
    ("openai/gpt-oss-120b", "high", "high"),
    ("qwen/qwen3.8-27b", "none", "none"),
    ("openai/gpt-oss-120b", "default", None),      # Groq's own default (medium)
    ("llama-3.1-8b-instant", None, None),           # not a reasoning model
    ("llama-3.1-8b-instant", "high", None),
])
def test_reasoning_effort_per_model(groq, monkeypatch, model, effort, expected):
    sent, replies, provider = groq
    monkeypatch.setenv("GROQ_MODEL", model)
    if effort:
        monkeypatch.setenv("GROQ_REASONING_EFFORT", effort)
    replies.append(ok())
    provider.generate("hello")
    assert sent[0]["model"] == model
    assert sent[0].get("reasoning_effort") == expected


def test_an_unknown_reasoning_effort_is_refused(groq, monkeypatch):
    sent, _, provider = groq
    monkeypatch.setenv("GROQ_REASONING_EFFORT", "extreme")
    with pytest.raises(ValueError, match="GROQ_REASONING_EFFORT"):
        provider.generate("hello")
    assert sent == []                                      # refused before the call


def test_without_a_database_the_limiter_is_a_no_op(groq):
    # Non-db tests run with DB_HOST/DATABASE_URL removed (conftest).
    assert isinstance(groq_provider.limiter_for("openai/gpt-oss-120b"), limiter.NullLimiter)
    _, replies, provider = groq
    replies.append(ok())
    assert provider.generate("hello") == {"ok": True}


def test_groq_tpm_zero_turns_the_limiter_off(monkeypatch):
    monkeypatch.setenv("GROQ_TPM", "0")
    assert isinstance(groq_provider.limiter_for("m"), limiter.NullLimiter)
    monkeypatch.setenv("GROQ_TPM", "lots")
    with pytest.raises(ValueError, match="GROQ_TPM"):
        groq_provider.limiter_for("m")


def test_other_errors_are_unchanged(groq):
    _, replies, provider = groq
    replies.append(Resp(404, text='{"error":{"code":"model_not_found"}}'))
    with pytest.raises(RuntimeError, match="Groq API error 404") as exc:
        provider.generate("hello")
    assert not isinstance(exc.value, LLMRateLimitedError)
