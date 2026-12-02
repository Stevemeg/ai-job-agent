"""
bind.py -- the API never listens beyond localhost without API_TOKEN
(Phase 8).

Without API_TOKEN every mutating endpoint is open (backend/api/auth.py), so
binding 0.0.0.0 -- or any address other people can reach -- is refused:

- `python -m backend.api --host H` (the Docker image and compose use it)
  exits 2 before starting uvicorn;
- `uvicorn backend.api.app:app --host H` (or UVICORN_HOST) fails at
  startup: the app's lifespan reads the host from the command line and
  raises, and uvicorn exits.

Loopback hosts (127.0.0.0/8, ::1, localhost) need no token.
"""
from __future__ import annotations

import ipaddress
import os

LOOPBACK_NAMES = {"localhost", "ip6-localhost", "ip6-loopback"}


def is_loopback(host: str | None) -> bool:
    host = (host or "").strip().strip("[]").lower()
    if host in LOOPBACK_NAMES:
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False                     # a hostname: it may resolve anywhere


def refusal(host: str | None, env: dict | None = None) -> str | None:
    """Why the API must not bind `host`, or None if it may."""
    env = os.environ if env is None else env
    if host is None or is_loopback(host) or (env.get("API_TOKEN") or "").strip():
        return None
    return (f"refusing to listen on {host}: without API_TOKEN every mutating endpoint "
            "(decisions included) is open to anyone who can reach it. Set API_TOKEN "
            "(e.g. python -c \"import secrets; print(secrets.token_urlsafe(32))\"), "
            "or bind 127.0.0.1.")


def host_from_argv(argv: list[str], env: dict | None = None) -> str | None:
    """The --host given to uvicorn on its command line (or UVICORN_HOST),
    else None (uvicorn's default is 127.0.0.1)."""
    env = os.environ if env is None else env
    for i, arg in enumerate(argv):
        if arg == "--host" and i + 1 < len(argv):
            return argv[i + 1]
        if arg.startswith("--host="):
            return arg.split("=", 1)[1]
    return env.get("UVICORN_HOST") or None
