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

RATE LIMITS (Phase 7): a 429 raises LLMRateLimitedError carrying the wait
Groq states (the larger of the Retry-After header and the "try again in
11.1s" in its message). A worker defers the task by that wait without
using up an attempt (backend.taskqueue.defer); the UI shows the message as
before.
"""
from __future__ import annotations

import logging
import os
import re

import requests

from .provider import LLMRateLimitedError, LLMUnavailableError, parse_json_output

log = logging.getLogger(__name__)

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
GROQ_TIMEOUT = int(os.environ.get("GROQ_TIMEOUT", "120"))
DEFAULT_429_WAIT_S = 10.0          # a 429 that states no wait
RATE_LIMIT_MESSAGE = "Groq rate limit reached -- wait a moment and try again."


def _configured_model() -> str:
    try:
        import streamlit as st
        try:
            if "GROQ_MODEL" in st.secrets:
                return st.secrets["GROQ_MODEL"]
        except Exception:
            pass
    except ImportError:
        pass
    return os.environ.get("GROQ_MODEL", DEFAULT_GROQ_MODEL)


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


class GroqProvider:
    name = "groq"

    def __init__(self, api_key: str):
        self._api_key = api_key

    def generate(self, prompt: str, model: str | None = None):
        payload = {
            "model": model or _configured_model(),
            "messages": [{"role": "user", "content": prompt}],
            "temperature": 0.3,                     # matches Ollama setting
            "response_format": {"type": "json_object"},
        }
        try:
            resp = requests.post(
                GROQ_URL, json=payload, timeout=GROQ_TIMEOUT,
                headers={"Authorization": f"Bearer {self._api_key}"})
        except requests.exceptions.ConnectionError:
            raise LLMUnavailableError(
                "Could not reach the Groq API -- check the network "
                "connection of the deployment.")
        except requests.exceptions.Timeout:
            raise RuntimeError(
                f"Groq did not respond within {GROQ_TIMEOUT}s -- try again.")

        if resp.status_code == 401:
            raise LLMUnavailableError(
                "Groq rejected the API key (401). Add a valid GROQ_API_KEY "
                "in Streamlit Secrets (Manage app → Settings → Secrets).")
        if resp.status_code == 429:
            wait = rate_limit_wait_s(resp)
            log.warning("Groq 429 for %s: retry in %.1fs", payload["model"], wait)
            raise LLMRateLimitedError(RATE_LIMIT_MESSAGE, wait)
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Groq API error {resp.status_code}: {resp.text[:300]}")

        raw = resp.json()["choices"][0]["message"]["content"]
        return parse_json_output(raw)
