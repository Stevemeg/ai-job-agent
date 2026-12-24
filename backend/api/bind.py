"""
bind.py -- the API never listens beyond localhost without credentials.

Binding 0.0.0.0 -- or any address other people can reach -- needs API_TOKEN
or a login password. If neither can be confirmed (no token, and the
database that would hold the password is missing or down), it is refused:

- `python -m backend.api --host H` (the Docker image and compose use it)
  exits 2 before starting uvicorn;
- `uvicorn backend.api.app:app --host H` (or UVICORN_HOST) fails at
  startup: the app's lifespan reads the host from the command line and
  raises, and uvicorn exits.

Loopback hosts (127.0.0.0/8, ::1, localhost) always may listen; without
credentials every protected route is a 401 there (backend/api/auth.py).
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


def _no_password() -> str | None:
    """Why no login password can be confirmed, or None if one is set."""
    from ..database.corpus import db_configured, probe_database
    if not db_configured():
        return "no database is configured, so there is no login password"
    exc = probe_database()                       # short connect timeout
    if exc is None:
        try:
            from ..auth.passwords import stored_hash
            return None if stored_hash() else "no login password is set"
        except Exception as error:                              # noqa: BLE001
            exc = error
    return ("the database can't be read, so a login password can't be confirmed "
            f"({exc.__class__.__name__})")


def refusal(host: str | None, env: dict | None = None) -> str | None:
    """Why the API must not bind `host`, or None if it may."""
    env = os.environ if env is None else env
    if host is None or is_loopback(host) or (env.get("API_TOKEN") or "").strip():
        return None
    reason = _no_password()
    if reason is None:
        return None
    return (f"refusing to listen on {host} without credentials: API_TOKEN is not set and "
            f"{reason}. Run `python -m backend.api.set_password` (with Compose: `docker "
            "compose run --rm api python -m backend.api.set_password`), or set API_TOKEN "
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
