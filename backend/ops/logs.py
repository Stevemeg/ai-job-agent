"""
logs.py -- structured logs for the worker, the scheduler and the API
(Phase 8).

- configure(): one handler on the root logger. LOG_FORMAT=json (the default
  for the services) writes one JSON object per line; LOG_FORMAT=text the
  old "time LEVEL logger: message".
- Context: the worker sets task_id, kind, application_id and thread_id for
  the task it runs (log_context()), and every record logged meanwhile, in
  any module, carries them -- contextvars, so LangGraph's node threads and
  the heartbeat thread see them too when started from that context.
- Secrets never reach a log line: both formatters pass the formatted
  message, the exception text and every context value through redact(),
  which masks the values of GROQ_API_KEY, API_TOKEN, DB_PASSWORD and
  DATABASE_URL's password, every secret registered with register_secret()
  (the Gmail access and refresh tokens and the OAuth client secret, as
  gmail_auth loads them), bearer tokens, Groq / Google token shapes, and
  the login's session ids, CSRF tokens, password hashes and "password"
  fields (backend/auth).
  The worker stores task errors through redact() as well.
"""
from __future__ import annotations

import contextvars
import json
import logging
import os
import re
import sys
import threading
import time
from contextlib import contextmanager
from typing import Iterator

CONTEXT_FIELDS = ("task_id", "kind", "application_id", "thread_id", "worker_id")
_context: contextvars.ContextVar[dict] = contextvars.ContextVar("aja_log_context", default={})

SECRET_ENV_VARS = ("GROQ_API_KEY", "API_TOKEN", "DB_PASSWORD")
MIN_SECRET_LEN = 6
MASK = "[REDACTED]"
_registered: set[str] = set()
_registered_lock = threading.Lock()
# Token shapes worth masking even when their value was never registered.
_PATTERNS = (
    re.compile(r"(?i)\b(bearer)\s+[A-Za-z0-9._~+/=-]{8,}"),
    re.compile(r"\bgsk_[A-Za-z0-9]{16,}"),                     # Groq API keys
    re.compile(r"\bya29\.[A-Za-z0-9._-]{10,}"),                # Google access tokens
    re.compile(r"\b1//[A-Za-z0-9._-]{16,}"),                   # Google refresh tokens
    re.compile(r"\baj[sc]_[A-Za-z0-9_-]{16,}"),                # session ids, CSRF tokens
    re.compile(r"\$argon2(?:id|i|d)\$[A-Za-z0-9+/=,$]+"),      # password hashes
    re.compile(r"""(?i)(["']password["']\s*:)\s*(?:"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')"""),
    re.compile(r"(?i)(postgres(?:ql)?(?:\+\w+)?://[^:/@\s]+:)[^@\s]+(@)"),
)


# ---- context ------------------------------------------------------------------------
@contextmanager
def log_context(**fields) -> Iterator[None]:
    """Add fields (task_id, kind, application_id, thread_id, ...) to every
    record logged inside the block, in this thread and in threads started
    from its context."""
    token = _context.set({**_context.get(), **{k: v for k, v in fields.items()
                                               if v is not None}})
    try:
        yield
    finally:
        _context.reset(token)


def current_context() -> dict:
    return dict(_context.get())


# ---- redaction ----------------------------------------------------------------------
def register_secret(value) -> None:
    """Mask `value` in every log line from now on (ignored if short)."""
    if isinstance(value, str) and len(value.strip()) >= MIN_SECRET_LEN:
        with _registered_lock:
            _registered.add(value.strip())


def _secrets() -> list[str]:
    found = {os.environ.get(name, "").strip() for name in SECRET_ENV_VARS}
    url = os.environ.get("DATABASE_URL") or ""
    m = re.search(r"://[^:/@\s]+:([^@\s]+)@", url)
    if m:
        found.add(m.group(1))
    with _registered_lock:
        found |= _registered
    return sorted((s for s in found if len(s) >= MIN_SECRET_LEN), key=len, reverse=True)


def redact(text) -> str:
    """`text` with every known secret and token shape masked."""
    if text is None:
        return text
    text = str(text)
    for secret in _secrets():
        if secret in text:
            text = text.replace(secret, MASK)
    for pattern in _PATTERNS:
        if pattern.groups == 2:
            text = pattern.sub(lambda m: f"{m.group(1)}{MASK}{m.group(2)}", text)
        elif pattern.groups == 1:
            text = pattern.sub(lambda m: f"{m.group(1)} {MASK}", text)
        else:
            text = pattern.sub(MASK, text)
    return text


# ---- formatters ---------------------------------------------------------------------
def _fields(record: logging.LogRecord) -> dict:
    ctx = {k: v for k, v in current_context().items()}
    for key in CONTEXT_FIELDS:                       # extra={...} wins over context
        if hasattr(record, key):
            ctx[key] = getattr(record, key)
    return ctx


class JsonFormatter(logging.Formatter):
    """One JSON object per record: ts, level, logger, msg, the context
    fields that are set, and exc (the traceback) when there is one."""

    def format(self, record: logging.LogRecord) -> str:
        out = {"ts": time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(record.created))
                     + f".{int(record.msecs):03d}Z",
               "level": record.levelname, "logger": record.name,
               "msg": redact(record.getMessage())}
        for key, value in _fields(record).items():
            out[key] = redact(value) if isinstance(value, str) else value
        if record.exc_info:
            out["exc"] = redact(self.formatException(record.exc_info))
        if record.stack_info:
            out["stack"] = redact(self.formatStack(record.stack_info))
        return json.dumps(out, ensure_ascii=False, default=str)


class TextFormatter(logging.Formatter):
    """The previous format, with the context appended and secrets masked."""

    def __init__(self):
        super().__init__("%(asctime)s %(levelname)s %(name)s: %(message)s")

    def format(self, record: logging.LogRecord) -> str:
        line = super().format(record)
        ctx = _fields(record)
        if ctx:
            line += " [" + " ".join(f"{k}={v}" for k, v in ctx.items()) + "]"
        return redact(line)


def configure(level: str = "INFO", fmt: str | None = None, stream=None) -> logging.Handler:
    """Replace the root logger's handlers with one stream handler in
    LOG_FORMAT (json, the default, or text). Returns the handler."""
    fmt = (fmt or os.environ.get("LOG_FORMAT") or "json").strip().lower()
    if fmt not in ("json", "text"):
        raise ValueError(f"LOG_FORMAT must be json or text; got {fmt!r}")
    handler = logging.StreamHandler(stream or sys.stderr)
    handler.setFormatter(JsonFormatter() if fmt == "json" else TextFormatter())
    root = logging.getLogger()
    for old in list(root.handlers):
        root.removeHandler(old)
    root.addHandler(handler)
    root.setLevel(str(level).upper())
    return handler
