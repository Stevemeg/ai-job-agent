"""
notes.py -- the sentences the agent writes into events.note, and reading
them again.

An event has no column for the version of the documents or for the reason
of a decision: both are in its note, next to an application number that a
timeline shouldn't show. read() takes them apart, so that no reader (the
API's, or a screen's) parses English of its own. The writers and the
patterns are side by side here because they must not drift apart, and the
databases of v2 hold the same sentences.
"""
from __future__ import annotations

import re
from typing import NamedTuple


def drafted(application_id: int, *, needs_review: bool) -> str:
    return (f"Agent drafted a tailored resume and cover letter (application #{application_id}"
            f"{', needs review' if needs_review else ''}); "
            "awaiting your approval, nothing was sent.")


def approved(application_id: int, version: int, reason: str | None = None) -> str:
    return (f"Approved application #{application_id} (version {version}); "
            "the packet is ready -- nothing was sent or submitted."
            + (f" Reason: {reason}" if reason else ""))


def declined(application_id: int, version: int, reason: str | None = None) -> str:
    return (f"Declined application #{application_id} (version {version})"
            + (f": {reason}" if reason else "."))


def expired(application_id: int, version: int, reason: str | None = None) -> str:
    return (f"Application #{application_id} (version {version}) "
            f"expired: {reason or 'no decision in time.'}")


def applied(application_id: int, version: int, note: str | None = None) -> str:
    return (f"Applied with application #{application_id} (version {version})."
            + (f" {note}" if note else ""))


class Read(NamedTuple):
    version: int | None        # the documents' version, if the note names one
    your_note: str | None      # what a person wrote: a reason, or a note


_VERSION = r"application #\d+ \(version (?P<version>\d+)\)"
_WRITTEN = [re.compile(pattern, re.DOTALL) for pattern in (
    r"Agent drafted a tailored resume and cover letter \(application #\d+(, needs review)?\); "
    r"awaiting your approval, nothing was sent\.",
    rf"Approved {_VERSION}; the packet is ready -- nothing was sent or submitted\."
    r"( Reason: (?P<said>.+))?",
    rf"Declined {_VERSION}(\.|: (?P<said>.+))",
    r"Application #\d+ \(version (?P<version>\d+)\) expired: .+",
    rf"Applied with {_VERSION}\.( (?P<said>.+))?",
)]


def read(note: str | None) -> Read:
    """What an event's note says. A note the agent didn't write is the
    person's own, whole."""
    if not note:
        return Read(None, None)
    for pattern in _WRITTEN:
        found = pattern.fullmatch(note)
        if found:
            named = found.groupdict()
            version = named.get("version")
            return Read(int(version) if version else None, named.get("said"))
    return Read(None, note)
