"""
python -m backend.api.set_password

Sets (or changes) the password for POST /v1/auth/login. Run it on the
server: with Compose, `docker compose exec api python -m backend.api.set_password`.

It asks twice, without echo, and takes the password from nowhere else: an
argument would end up in the shell history and the process list. Changing
the password ends every session. Exit codes: 0 done, 1 password not
accepted (nothing changed), 2 can't run (no terminal, no database).
"""
from __future__ import annotations

import argparse
import getpass
import sys
import warnings

from ..auth import passwords


def _ask(prompt: str) -> str:
    with warnings.catch_warnings():
        # getpass falls back to reading WITH echo, and only warns.
        warnings.simplefilter("error", getpass.GetPassWarning)
        return getpass.getpass(prompt)


def main(argv: list[str] | None = None) -> int:
    argparse.ArgumentParser(
        prog="python -m backend.api.set_password",
        description="Set the web app's login password. Ends every session.").parse_args(argv)
    if not sys.stdin.isatty():
        print("set_password: needs a terminal to read the password without echo",
              file=sys.stderr)
        return 2
    from ..worker import check_database
    problem = check_database()
    if problem:
        print(f"set_password: {problem}", file=sys.stderr)
        return 2
    try:
        password = _ask(f"New password (at least {passwords.MIN_LENGTH} characters): ")
        why = passwords.problem(password)
        if why:
            print(f"set_password: {why}; nothing changed", file=sys.stderr)
            return 1
        if _ask("Repeat it: ") != password:
            print("set_password: the two don't match; nothing changed", file=sys.stderr)
            return 1
    except getpass.GetPassWarning:
        print("set_password: this terminal can't hide the password", file=sys.stderr)
        return 2
    except (KeyboardInterrupt, EOFError):
        print("\nset_password: cancelled; nothing changed", file=sys.stderr)
        return 1
    ended = passwords.set_password(password)
    print(f"Password set. Sessions ended: {ended}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
