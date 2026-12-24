"""
changes.py -- what changed in Postgres, for the open GET /v1/events streams
(ADR-002 section 6).

Triggers on tasks, applications, events and agent_memories NOTIFY in the writer's transaction
(database/db.py), so a change is heard once it is committed and never when
it is rolled back. One thread per API process holds one LISTEN connection
and hands every notification to each open stream (Subscriber).

- A notification names the row, not its contents: {schema, type, id}. The
  channel is shared by the whole database, so other schemas' are dropped.
- A stream keeps a bounded set of changes it hasn't sent yet. A change that
  is already waiting isn't added twice: the client reads the row after it
  hears of it. When the set is full, one `resync` ("refetch everything")
  replaces it.
- NOTIFY is not a log. After a lost connection the thread reconnects, and
  every stream gets a `resync`.
- Deleted login sessions (logout, a new password, maintenance) come over
  the same channel, from any process, and end their streams.

The thread starts with the first stream and ends with the app.
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import signal
import threading
from dataclasses import dataclass
from typing import Callable

log = logging.getLogger(__name__)

QUEUE_SIZE = 100                       # changes waiting per stream
RETRY_MIN_S, RETRY_MAX_S = 0.5, 5.0    # between attempts to reconnect
POLL_S = 0.5                           # how often the thread looks up from the socket
# A peer that vanished without closing the connection is noticed in 30 s.
TCP_KEEPALIVE = {"keepalives": 1, "keepalives_idle": 15, "keepalives_interval": 5,
                 "keepalives_count": 3}


# What a stream reports. "session" is on the channel too, but ends streams.
KINDS = ("task", "application", "tracker", "memory")


@dataclass(frozen=True)
class Change:
    type: str                          # one of KINDS, or resync
    id: int | None = None


RESYNC = Change("resync")


class Subscriber:
    """One open stream. The listener thread fills it; the stream empties it
    on its event loop."""

    def __init__(self, session: str | None):
        self.session = session         # the id_hash of its login; None: bearer token
        self._loop = asyncio.get_running_loop()
        self._arrived = asyncio.Event()
        self._lock = threading.Lock()
        self._waiting: dict[Change, None] = {}              # in order, without repeats
        self._closed = False

    @property
    def closed(self) -> bool:
        return self._closed

    def offer(self, change: Change) -> None:
        with self._lock:
            if self._closed or RESYNC in self._waiting or change in self._waiting:
                return                 # a waiting resync covers whatever comes next
            wake = not self._waiting
            if change == RESYNC or len(self._waiting) >= QUEUE_SIZE:
                self._waiting.clear()
                change = RESYNC
            self._waiting[change] = None
        if wake:
            self._wake()

    def close(self) -> None:
        with self._lock:
            self._closed = True
        self._wake()

    def _wake(self) -> None:
        try:
            self._loop.call_soon_threadsafe(self._arrived.set)
        except RuntimeError:           # the loop is gone, and the client with it
            pass

    async def wait(self, timeout: float) -> None:
        """Until something arrives or the stream is closed, at most `timeout`."""
        try:
            await asyncio.wait_for(self._arrived.wait(), max(timeout, 0))
        except asyncio.TimeoutError:
            pass

    def take(self) -> list[Change]:
        """What is waiting; the stream sends it."""
        with self._lock:
            taken, self._waiting = list(self._waiting), {}
        self._arrived.clear()
        return taken


class ChangeFeed:
    """The process's listener thread and its open streams."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: set[Subscriber] = set()
        self._closing = False
        self._thread: threading.Thread | None = None
        self._stop = threading.Event()
        self._listening = threading.Event()
        self._retry_now = threading.Event()

    # ---- streams ---------------------------------------------------------------------
    def subscribe(self, session: str | None) -> Subscriber | None:
        """A new stream's Subscriber, or None while the app shuts down. Call
        it before wait_until_listening(): nothing is missed in between."""
        subscriber = Subscriber(session)
        with self._lock:
            if self._closing:
                return None
            self._subscribers.add(subscriber)
        return subscriber

    def unsubscribe(self, subscriber: Subscriber) -> None:
        with self._lock:
            self._subscribers.discard(subscriber)

    def _streams(self) -> list[Subscriber]:
        with self._lock:
            return list(self._subscribers)

    def publish(self, change: Change) -> None:
        for subscriber in self._streams():
            subscriber.offer(change)

    def end_session(self, session: str) -> None:
        for subscriber in self._streams():
            if subscriber.session == session:
                subscriber.close()

    def close_streams(self) -> None:
        """End every stream and accept no new one: the app is shutting down."""
        with self._lock:
            self._closing = True
        for subscriber in self._streams():
            subscriber.close()

    # ---- the listener ----------------------------------------------------------------
    def wait_until_listening(self, timeout: float) -> bool:
        """Start the listener if needed. False if Postgres can't be reached
        within `timeout`. Blocks: not for the event loop."""
        with self._lock:
            if self._closing:
                return False
            if self._thread is not None and self._thread.is_alive():
                if not self._listening.is_set():
                    self._retry_now.set()                   # someone is waiting for it
            else:
                self._retry_now.clear()
                self._stop = threading.Event()
                self._thread = threading.Thread(target=self._listen, args=(self._stop,),
                                                name="change-listener", daemon=True)
                self._thread.start()
        return self._listening.wait(timeout)

    def _listen(self, stop: threading.Event) -> None:
        import psycopg
        from ..agent.checkpoint import conninfo
        from ..database.db import CHANGE_CHANNEL
        was_listening, warned, delay = False, False, RETRY_MIN_S
        while not stop.is_set():
            try:
                with psycopg.connect(conninfo(), autocommit=True, **TCP_KEEPALIVE,
                                     application_name=f"aja-events:{os.getpid()}") as conn:
                    schema = conn.execute("SELECT current_schema()").fetchone()[0]
                    conn.execute(f"LISTEN {CHANGE_CHANNEL}")
                    self._listening.set()
                    if was_listening:
                        log.info("events: listening again; streams resync")
                        self.publish(RESYNC)
                    was_listening, warned, delay = True, False, RETRY_MIN_S
                    while not stop.is_set():
                        for notification in conn.notifies(timeout=POLL_S):
                            self.dispatch(notification.payload, schema)
            except Exception as exc:                        # noqa: BLE001 (never dies)
                if not warned:                              # once per outage
                    log.warning("events: no connection to listen on (%s); retrying",
                                exc.__class__.__name__)
                warned = True
            finally:
                self._listening.clear()
            self._retry_now.wait(0 if stop.is_set() else delay)
            self._retry_now.clear()
            delay = min(delay * 2, RETRY_MAX_S)

    def dispatch(self, payload: str, schema: str) -> None:
        try:
            message = json.loads(payload)
            if message["schema"] != schema:
                return
            kind, key = message["type"], message["id"]
        except (ValueError, KeyError, TypeError):
            log.warning("events: ignored a notification in an unknown format")
            return
        if kind == "session":
            self.end_session(key)
        elif kind in KINDS:
            self.publish(Change(kind, key))

    # ---- the app's lifetime ----------------------------------------------------------
    def open(self) -> None:
        with self._lock:
            self._closing = False

    def stop(self) -> None:
        """End the streams and the listener. Blocks for up to POLL_S or so."""
        self.close_streams()
        with self._lock:
            thread, self._thread = self._thread, None
        self._stop.set()
        self._retry_now.set()
        if thread is not None:
            thread.join(timeout=POLL_S + 2)


feed = ChangeFeed()


def close_streams_on_signals(loop: asyncio.AbstractEventLoop) -> Callable[[], None]:
    """End the streams as soon as the process is told to stop; returns a
    function that undoes this. uvicorn runs the app's shutdown only once
    every response is finished, and a stream never finishes by itself. Its
    own signal handler still runs, right after. (Off the main thread, as in
    tests, there are no signals to handle.)"""
    if threading.current_thread() is not threading.main_thread():
        return lambda: None
    signals = [getattr(signal, name) for name in ("SIGTERM", "SIGINT", "SIGBREAK")
               if hasattr(signal, name)]
    previous = {}

    def handle(number, frame):
        try:                           # on the loop: a handler must not wait for a lock
            loop.call_soon_threadsafe(feed.close_streams)
        except RuntimeError:           # already closed
            pass
        if callable(previous.get(number)):
            previous[number](number, frame)

    for number in signals:
        previous[number] = signal.signal(number, handle)

    def restore() -> None:
        for number, handler in previous.items():
            if signal.getsignal(number) is handle:
                signal.signal(number, handler)
    return restore
