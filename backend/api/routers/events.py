"""GET /v1/events: Server-Sent Events that say what changed (backend/api/
changes.py). FastAPI writes the format, sends a comment after 15 idle
seconds to keep the connection open, and tells proxies not to buffer.

The first line is a comment too. Firefox and Safari report a stream as open
only once something has arrived, which would otherwise be that ping."""
from __future__ import annotations

import time
from typing import AsyncIterable, AsyncIterator

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.sse import EventSourceResponse, ServerSentEvent

from ...auth import sessions
from ..auth import unauthorized
from ..changes import RESYNC, Subscriber, feed
from ..deps import needs_database
from ..problems import problems
from ..schemas import ChangeEvent

router = APIRouter(tags=["events"])

SESSION_CHECK_S = 15.0                 # how late an expired session's stream may end
LISTEN_TIMEOUT_S = 3.0


def _unavailable(detail: str) -> HTTPException:
    return HTTPException(503, detail, headers={"Retry-After": "5"})


def _is_live(id_hash: str) -> bool:
    """Whether the session still is valid. A database that can't say counts
    as no: the client reconnects, and is authenticated again."""
    from sqlalchemy.exc import DBAPIError
    try:
        return sessions.is_live(id_hash)
    except DBAPIError:
        return False


def _create_triggers() -> None:
    from ...database.db import init_db
    with needs_database("Live updates come from the database"):
        init_db()


async def open_stream(request: Request) -> AsyncIterator[Subscriber]:
    """The request's Subscriber, listening before the response starts (so a
    client that sees the stream open misses nothing after that), removed
    when the response ends for whatever reason."""
    await run_in_threadpool(_create_triggers)
    session = getattr(request.state, "session", None)       # None: the bearer token
    subscriber = feed.subscribe(session.id_hash if session else None)
    if subscriber is None:
        raise _unavailable("The API is shutting down.")
    try:
        if not await run_in_threadpool(feed.wait_until_listening, LISTEN_TIMEOUT_S):
            raise _unavailable("Live updates are unavailable: the database can't be reached.")
        # A logout between the authentication and subscribe() went unheard.
        if session and not await run_in_threadpool(_is_live, session.id_hash):
            raise unauthorized("The session has expired; log in again.")
        yield subscriber
    finally:
        feed.unsubscribe(subscriber)


@router.get("/events", response_class=EventSourceResponse, responses=problems(503))
async def stream_events(subscriber: Subscriber = Depends(open_stream)
                        ) -> AsyncIterable[ChangeEvent]:
    """Changes to tasks and applications, as they are committed: events named
    `task`, `application` and `resync`, each with a ChangeEvent as its data.
    Read the row through its normal endpoint; on `resync`, and whenever the
    stream (re)connects, refetch what is on screen. The stream ends when its
    session ends; it doesn't count as activity in the session."""
    # The return type above is for the spec: ServerSentEvent adds the name.
    yield ServerSentEvent(comment="open")
    check_at = time.monotonic() + SESSION_CHECK_S
    while not subscriber.closed:
        await subscriber.wait(check_at - time.monotonic())
        changes = subscriber.take()
        # After a lost connection a logout may have gone unheard too.
        if RESYNC in changes or time.monotonic() >= check_at:
            if subscriber.session and not await run_in_threadpool(_is_live, subscriber.session):
                return
            check_at = time.monotonic() + SESSION_CHECK_S
        for change in changes:
            if subscriber.closed:
                return
            yield ServerSentEvent(event=change.type,
                                  data=ChangeEvent(type=change.type, id=change.id))
