"""
network.py -- which web origins may log in, and who a request comes from.

APP_ORIGINS      the origins the web app is served from, comma-separated.
                 POST /v1/auth/login needs one of them in its Origin header
                 (browsers always send it on a POST), so no other site can
                 log a visitor in.
TRUSTED_PROXIES  the reverse proxies in front of the API: IP addresses or
                 CIDR ranges, comma-separated. X-Forwarded-For is believed
                 only from these; from anyone else it is ignored, because a
                 client could write any address there and get a new login
                 throttle with every request.
"""
from __future__ import annotations

import ipaddress
import os
from urllib.parse import urlsplit

from fastapi import Request

# Caddy with its local certificate, and the Vite dev server.
DEFAULT_APP_ORIGINS = "https://localhost,http://localhost:5173"
_DEFAULT_PORTS = {"http": 80, "https": 443}


def _entries(name: str, default: str = "") -> list[str]:
    raw = (os.environ.get(name) or "").strip() or default
    return [part.strip() for part in raw.split(",") if part.strip()]


# ---- origins -------------------------------------------------------------------------
def _origin(value: str) -> str:
    """scheme://host[:port] as a browser writes it; ValueError if it isn't one."""
    parts = urlsplit(value)
    if parts.scheme not in _DEFAULT_PORTS or not parts.hostname or parts.username \
            or parts.path not in ("", "/") or parts.query or parts.fragment \
            or "*" in parts.netloc:
        raise ValueError(f"not an origin: {value!r}")
    host = f"[{parts.hostname}]" if ":" in parts.hostname else parts.hostname
    port = parts.port
    return f"{parts.scheme}://{host}" + (
        f":{port}" if port and port != _DEFAULT_PORTS[parts.scheme] else "")


def app_origins() -> set[str]:
    try:
        return {_origin(entry) for entry in _entries("APP_ORIGINS", DEFAULT_APP_ORIGINS)}
    except ValueError as exc:
        raise ValueError(f"APP_ORIGINS must list origins such as https://jobs.example.com "
                         f"({exc})") from None


def origin_allowed(origin: str | None) -> bool:
    try:
        return bool(origin) and _origin(origin) in app_origins()
    except ValueError:                                     # "null", a malformed one
        return False


# ---- client addresses ----------------------------------------------------------------
def _address(value: str):
    try:
        ip = ipaddress.ip_address(value.strip().strip("[]"))
    except ValueError:
        return None
    return getattr(ip, "ipv4_mapped", None) or ip


def trusted_proxies() -> list:
    try:
        return [ipaddress.ip_network(entry, strict=False)
                for entry in _entries("TRUSTED_PROXIES")]
    except ValueError as exc:
        raise ValueError(f"TRUSTED_PROXIES must list IP addresses or CIDR ranges "
                         f"({exc})") from None


def client_address(request: Request) -> str:
    """The address to throttle: the peer, or, behind a trusted proxy, the
    nearest address in X-Forwarded-For that isn't one. IPv6 counts by /64,
    which is what one subscriber gets."""
    peer = request.client.host if request.client else "unknown"
    ip = _address(peer)
    if ip is None:
        return peer                                        # a socket path, a test client
    proxies = trusted_proxies()
    hops = [hop for header in request.headers.getlist("x-forwarded-for")
            for hop in header.split(",")]
    while hops and any(ip in network for network in proxies):
        previous = _address(hops.pop())                    # the right-most: added last
        if previous is None:
            break
        ip = previous
    if ip.version == 6:
        return str(ipaddress.ip_network((ip, 64), strict=False))
    return str(ip)
