"""
python -m backend.api.set_password [--stdin]

Sets (or changes) the password for POST /v1/auth/login. Run it on the
server: with Compose, `docker compose run --rm api python -m
backend.api.set_password` (`run`, because the API doesn't start before it has
a password or a token).

It asks twice, without echo. With --stdin, for scripts and CI, it reads the
password from standard input instead: one line, a trailing newline is not
part of it.

    printf '%s' "$PASSWORD" | python -m backend.api.set_password --stdin

There is no way to pass it as an argument: that would end up in the shell
history and the process list. Changing the password ends every session. Exit
codes: 0 done, 1 password not accepted (nothing changed), 2 can't run (no
terminal, no database).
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


def _one_line(raw: bytes) -> str | None:
    """The password on standard input, or None if that isn't one line of
    UTF-8. PowerShell may put a byte-order mark before it."""
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        return None
    text = text.removesuffix("\n").removesuffix("\r")
    return None if "\n" in text or "\r" in text else text


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m backend.api.set_password",
        description="Set the web app's login password. Ends every session.")
    parser.add_argument("--stdin", action="store_true",
                        help="read the password from standard input (one line), for scripts")
    from_stdin = parser.parse_args(argv).stdin
    if from_stdin and sys.stdin.isatty():
        print("set_password: --stdin reads a pipe; leave it out to be asked instead",
              file=sys.stderr)
        return 2
    if not from_stdin and not sys.stdin.isatty():
        print("set_password: needs a terminal to read the password without echo "
              "(a script can pipe it in with --stdin)", file=sys.stderr)
        return 2
    from ..worker import check_database
    problem = check_database()
    if problem:
        print(f"set_password: {problem}", file=sys.stderr)
        return 2
    if from_stdin:
        password = _one_line(sys.stdin.buffer.read(4 * passwords.MAX_LENGTH + 8))
        why = "standard input is not one line of UTF-8" if password is None else \
            passwords.problem(password)
        if why:
            print(f"set_password: {why}; nothing changed", file=sys.stderr)
            return 1
        return _store(password)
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
    return _store(password)


def _store(password: str) -> int:
    ended = passwords.set_password(password)
    print(f"Password set. Sessions ended: {ended}.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
