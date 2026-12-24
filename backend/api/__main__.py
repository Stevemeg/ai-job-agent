"""
python -m backend.api [--host 127.0.0.1] [--port 8000] [--log-level info]

Runs the API with uvicorn, JSON logs (backend.ops.logs; LOG_FORMAT=text
for the old format), and the bind guard (backend/api/bind.py): a host
other than localhost needs API_TOKEN or a login password, or this exits 2
without starting. So does an invalid setting (backend/api/auth.py).
"""
from __future__ import annotations

import argparse
import sys

EXIT_REFUSED = 2
# On SIGTERM, how long unfinished requests may take before they are
# cancelled. Event streams end at once (changes.py); this is for one whose
# client stopped reading. Docker kills the process after 10 s.
SHUTDOWN_TIMEOUT_S = 4


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m backend.api",
                                     description="Run the job agent's HTTP API.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--log-level", default="info")
    args = parser.parse_args(argv)

    from .auth import check_settings
    from .bind import refusal
    problem = check_settings() or refusal(args.host)
    if problem:
        print(f"api: {problem}", file=sys.stderr)
        return EXIT_REFUSED

    from ..ops.logs import configure
    configure(args.log_level)
    import uvicorn
    uvicorn.run("backend.api.app:app", host=args.host, port=args.port,
                log_level=args.log_level.lower(), log_config=None,
                # Forwarded headers are read in api/network.py, and only from
                # TRUSTED_PROXIES; uvicorn would trust any local peer.
                proxy_headers=False,
                timeout_graceful_shutdown=SHUTDOWN_TIMEOUT_S)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
