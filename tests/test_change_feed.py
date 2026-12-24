"""The feed behind GET /v1/events without a database: what one stream has
waiting, and which notifications reach it (backend/api/changes.py)."""
import asyncio
import json
import logging
import threading

import pytest

pytest.importorskip("fastapi")

from backend.api import changes                        # noqa: E402
from backend.api.changes import RESYNC, Change, ChangeFeed, Subscriber   # noqa: E402


def _run(test):
    asyncio.run(test())


def _message(schema="mine", type="task", id=1):
    return json.dumps({"schema": schema, "type": type, "id": id})


def test_a_stream_gets_changes_in_order_and_a_waiting_one_only_once():
    async def test():
        stream = Subscriber(None)
        for change in (Change("task", 2), Change("application", 7), Change("task", 2),
                       Change("task", 1)):
            stream.offer(change)
        await stream.wait(5)
        assert stream.take() == [Change("task", 2), Change("application", 7), Change("task", 1)]
        assert stream.take() == []
        stream.offer(Change("task", 2))                    # sent before: news again
        assert stream.take() == [Change("task", 2)]
    _run(test)


def test_overflow_becomes_one_resync_and_the_stream_goes_on():
    async def test():
        stream = Subscriber(None)
        for i in range(changes.QUEUE_SIZE):
            stream.offer(Change("task", i))
        assert len(stream._waiting) == changes.QUEUE_SIZE
        for i in range(10_000):
            stream.offer(Change("application", i))
            assert len(stream._waiting) <= changes.QUEUE_SIZE      # bounded
        assert stream.take() == [RESYNC]
        stream.offer(Change("task", 5))
        assert stream.take() == [Change("task", 5)]
    _run(test)


def test_wait_returns_on_a_change_from_another_thread_on_close_and_on_timeout():
    async def test():
        stream, loop = Subscriber(None), asyncio.get_running_loop()
        started = loop.time()
        await stream.wait(0.05)
        assert loop.time() - started < 2 and stream.take() == []
        threading.Timer(0.05, stream.offer, [Change("task", 1)]).start()
        await asyncio.wait_for(stream.wait(30), 5)
        assert stream.take() == [Change("task", 1)]
        threading.Timer(0.05, stream.close).start()
        await asyncio.wait_for(stream.wait(30), 5)
        assert stream.closed
        stream.offer(Change("task", 2))
        assert stream.take() == []
    _run(test)


def test_only_this_schemas_messages_reach_the_streams(caplog):
    async def test():
        feed = ChangeFeed()
        stream = feed.subscribe(None)
        feed.dispatch(_message(schema="other"), "mine")
        feed.dispatch(_message(type="application", id=3), "mine")
        feed.dispatch(_message(type="a later version's type"), "mine")
        for garbage in ("", "not json", "[]", "{}", '"text"', "7"):
            feed.dispatch(garbage, "mine")
        assert stream.take() == [Change("application", 3)]
    with caplog.at_level(logging.WARNING):
        _run(test)
    assert "unknown format" in caplog.text


def test_a_deleted_session_ends_its_own_streams_only():
    async def test():
        feed = ChangeFeed()
        mine, also_mine, other, bearer = (feed.subscribe(s) for s in ("a", "a", "b", None))
        feed.dispatch(_message(type="session", id="a"), "mine")
        assert [s.closed for s in (mine, also_mine, other, bearer)] == [True, True, False, False]
        assert other.take() == bearer.take() == []             # never forwarded
    _run(test)


def test_shutdown_ends_every_stream_and_refuses_new_ones():
    async def test():
        feed = ChangeFeed()
        streams = [feed.subscribe(None) for _ in range(3)]
        feed.close_streams()
        assert all(s.closed for s in streams)
        assert feed.subscribe(None) is None and feed.wait_until_listening(0) is False
        feed.open()
        assert feed.subscribe(None) is not None
    _run(test)


def test_the_keep_alive_is_15_seconds():
    import fastapi.routing
    from backend.api.routers import events
    assert fastapi.routing._PING_INTERVAL == events.SESSION_CHECK_S == 15.0


def test_events_need_a_database(api_client):
    r = api_client().get("/v1/events")
    assert r.status_code == 503 and "DATABASE_URL" in r.json()["detail"]
