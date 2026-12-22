"""
python -m backend.api [--host 127.0.0.1] [--port 8000] [--log-level info]

Runs the API with uvicorn, JSON logs (backend.ops.logs; LOG_FORMAT=text
for the old format), and the bind guard (backend/api/bind.py): a host
other than localhost needs API_TOKEN, or this exits 2 without starting.
"""
from __future__ import annotations

import argparse
import sys

EXIT_REFUSED = 2


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m backend.api",
                                     description="Run the job agent's HTTP API.")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    parser.add_argument("--log-level", default="info")
    args = parser.parse_args(argv)

    from .bind import refusal
    problem = refusal(args.host)
    if problem:
        print(f"api: {problem}", file=sys.stderr)
        return EXIT_REFUSED

    from ..ops.logs import configure
    configure(args.log_level)
    import uvicorn
    uvicorn.run("backend.api.app:app", host=args.host, port=args.port,
                log_level=args.log_level.lower(), log_config=None)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
