"""Groq provider -- hosted inference for deployment.

MODEL CHOICE: openai/gpt-oss-120b.
- Groq shut down v1's llama-3.3-70b-versatile on 2026-08-16 (requests now
  get 404 model_not_found) and names openai/gpt-oss-120b as its
  replacement (https://console.groq.com/docs/deprecations).
- Listed in Groq's PRODUCTION tier (not preview -- preview models "may be
  discontinued at short notice" per Groq's docs), verified against
  https://console.groq.com/docs/models on 2026-11-27.
- The largest production model: the tailoring prompts demand strict JSON
  and precise constraint-following ("do NOT add tools not in the
  original"). openai/gpt-oss-20b is the cheaper production alternative.
- Supports response_format json_object, eliminating the markdown-fence
  failure mode entirely. It is a reasoning model: Groq returns the
  reasoning in a separate `reasoning` field, so `content` is the JSON
  answer alone; reasoning tokens count as completion tokens (and toward
  the tokens-per-minute limit).
Override without code changes: GROQ_MODEL in Streamlit Secrets or env.

REASONING EFFORT (Phase 7): Groq's reasoning page lists low / medium /
high for openai/gpt-oss-20b and -120b (and none / default / low / medium /
high for qwen/qwen3.x). GROQ_REASONING_EFFORT (default "low") is sent as
`reasoning_effort` to those model families only; "default" leaves it out
(Groq's default, medium for gpt-oss). The drafting prompts ask for
extraction and rewriting, not deep reasoning, and every reasoning token
counts against the tokens-per-minute budget.

RATE LIMITS (Phase 7):
- A 429 raises LLMRateLimitedError carrying the wait Groq states (the
  larger of the Retry-After header and the "try again in 11.1s" in its
  message). A worker defers the task by that wait without using up an
  attempt (backend.taskqueue.defer); the UI shows the message as before.
- GROQ_TPM (default 8000, the free tier's limit for gpt-oss-120b; 0 turns
  it off) feeds the shared token bucket in backend/llm/limiter.py, so the
  workers stay under the limit instead of finding it: every call reserves
  its estimate first and settles to the response's actual usage.
  GROQ_LIMITER_MAX_SLEEP_S (default 30) is the longest wait slept inside a
  call; a longer one raises LLMRateLimitedError like a 429.
"""
from __future__ import annotations

import logging
import os
import re

import requests

from . import limiter as token_limiter
from . import usage as llm_usage
from .provider import LLMRateLimitedError, LLMUnavailableError, parse_json_output

log = logging.getLogger(__name__)

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
GROQ_TIMEOUT = int(os.environ.get("GROQ_TIMEOUT", "120"))
DEFAULT_TPM = 8000
DEFAULT_REASONING_EFFORT = "low"
REASONING_EFFORTS = ("low", "medium", "high", "none", "default")
REASONING_MODEL_PREFIXES = ("openai/gpt-oss", "qwen/qwen3")
DEFAULT_429_WAIT_S = 10.0          # a 429 that states no wait
RATE_LIMIT_MESSAGE = "Groq rate limit reached -- wait a moment and try again."


def _setting(name: str, default: str | None = None) -> str | None:
    """Streamlit Secrets first (deployment), then the environment."""
    try:
        import streamlit as st
        try:
            if name in st.secrets:
                return str(st.secrets[name])
        except Exception:
            pass
    except ImportError:
        pass
    return os.environ.get(name, default)


def _configured_model() -> str:
    return _setting("GROQ_MODEL", DEFAULT_GROQ_MODEL)


def reasoning_effort(model: str) -> str | None:
    """The reasoning_effort to send for `model`: GROQ_REASONING_EFFORT for
    the reasoning model families, None for other models or "default"."""
    value = (_setting("GROQ_REASONING_EFFORT") or DEFAULT_REASONING_EFFORT).strip().lower()
    if value not in REASONING_EFFORTS:
        raise ValueError(f"GROQ_REASONING_EFFORT must be one of "
                         f"{', '.join(REASONING_EFFORTS)}; got {value!r}")
    if value == "default" or not str(model).startswith(REASONING_MODEL_PREFIXES):
        return None
    return value


def _int_setting(name: str, default: int) -> int:
    raw = (_setting(name) or "").strip()
    try:
        return int(raw) if raw else default
    except ValueError:
        raise ValueError(f"{name} must be an integer; got {raw!r}") from None


def _float_setting(name: str, default: float) -> float:
    raw = (_setting(name) or "").strip()
    try:
        return float(raw) if raw else default
    except ValueError:
        raise ValueError(f"{name} must be a number; got {raw!r}") from None


def limiter_for(model: str):
    """The shared tokens-per-minute limiter for `model` (a no-op without a
    database or with GROQ_TPM=0)."""
    return token_limiter.limiter_for(
        f"groq:{model}", _int_setting("GROQ_TPM", DEFAULT_TPM),
        max_sleep_s=_float_setting("GROQ_LIMITER_MAX_SLEEP_S",
                                   token_limiter.DEFAULT_MAX_SLEEP_S),
        label="Groq")


_DURATION = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")


def parse_duration_s(value: str | None) -> float | None:
    """Groq's durations ("11.145s", "1m26.4s", "500ms", "2h3m") or a bare
    number of seconds, in seconds; None if unreadable."""
    if value is None:
        return None
    value = str(value).strip()
    try:
        return float(value)
    except ValueError:
        pass
    parts = _DURATION.findall(value)
    if not parts or "".join(n + u for n, u in parts) != value.replace(" ", ""):
        return None
    scale = {"ms": 0.001, "s": 1.0, "m": 60.0, "h": 3600.0}
    return sum(float(n) * scale[u] for n, u in parts)


_TRY_AGAIN = re.compile(r"try again in ([0-9hms.]+)", re.IGNORECASE)


def rate_limit_wait_s(resp) -> float:
    """How long a 429 asks us to wait: the larger of Retry-After and the
    "Please try again in 11.145s" of Groq's message."""
    waits = []
    header = parse_duration_s(resp.headers.get("retry-after"))
    if header is not None:
        waits.append(header)
    m = _TRY_AGAIN.search(resp.text or "")
    if m:
        stated = parse_duration_s(m.group(1).rstrip("."))
        if stated is not None:
            waits.append(stated)
    return max(waits) if waits else DEFAULT_429_WAIT_S


def _remaining_tokens(resp) -> float | None:
    try:
        return float(resp.headers.get("x-ratelimit-remaining-tokens"))
    except (TypeError, ValueError):
        return None


class GroqProvider:
    name = "groq"

    def __init__(self, api_key: str):
        from ..ops.logs import register_secret
        register_secret(api_key)          # e.g. from Streamlit Secrets, not the env
        self._api_key = api_key

    def generate(self, prompt: str, model: str | None = None):
        model = model or _configured_model()
        payload = {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.3,                     # matches Ollama setting
            "response_format": {"type": "json_object"},
        }
        effort = reasoning_effort(model)
        if effort:
            payload["reasoning_effort"] = effort
        limiter = limiter_for(model)
        reservation = limiter.acquire(prompt)
        try:
            resp = requests.post(
                GROQ_URL, json=payload, timeout=GROQ_TIMEOUT,
                headers={"Authorization": f"Bearer {self._api_key}"})
        except requests.exceptions.ConnectionError:
            limiter.settle(reservation, used=0)
            raise LLMUnavailableError(
                "Could not reach the Groq API -- check the network "
                "connection of the deployment.")
        except requests.exceptions.Timeout:
            limiter.settle(reservation)            # it may have run: keep it spent
            raise RuntimeError(
                f"Groq did not respond within {GROQ_TIMEOUT}s -- try again.")

        remaining = _remaining_tokens(resp)
        if resp.status_code != 200:
            limiter.settle(reservation, used=0, remaining=remaining)
        if resp.status_code == 401:
            raise LLMUnavailableError(
                "Groq rejected the API key (401). Add a valid GROQ_API_KEY "
                "in Streamlit Secrets (Manage app → Settings → Secrets).")
        if resp.status_code == 429:
            wait = rate_limit_wait_s(resp)
            log.warning("Groq 429 for %s: retry in %.1fs", model, wait)
            raise LLMRateLimitedError(RATE_LIMIT_MESSAGE, wait)
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Groq API error {resp.status_code}: {resp.text[:300]}")

        body = resp.json()
        usage = body.get("usage") or {}
        limiter.settle(reservation, used=usage.get("total_tokens"),
                       completion=usage.get("completion_tokens"), remaining=remaining)
        details = usage.get("completion_tokens_details") or {}
        log.info("Groq %s: %s prompt + %s completion tokens (%s reasoning)", model,
                 usage.get("prompt_tokens"), usage.get("completion_tokens"),
                 details.get("reasoning_tokens"))
        llm_usage.record("groq", model, prompt, prompt_tokens=usage.get("prompt_tokens"),
                         completion_tokens=usage.get("completion_tokens"),
                         reasoning_tokens=details.get("reasoning_tokens"),
                         total_tokens=usage.get("total_tokens"))
        raw = body["choices"][0]["message"]["content"]
        return parse_json_output(raw)
