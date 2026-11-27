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
"""
from __future__ import annotations

import os

import requests

from .provider import LLMUnavailableError, parse_json_output

GROQ_URL = "https://api.groq.com/openai/v1/chat/completions"
DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
GROQ_TIMEOUT = int(os.environ.get("GROQ_TIMEOUT", "120"))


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
            raise RuntimeError(
                "Groq rate limit reached -- wait a moment and try again.")
        if resp.status_code >= 400:
            raise RuntimeError(
                f"Groq API error {resp.status_code}: {resp.text[:300]}")

        raw = resp.json()["choices"][0]["message"]["content"]
        return parse_json_output(raw)
