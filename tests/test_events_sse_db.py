"""GET /v1/events through a real uvicorn and a real Postgres. Run with -s to
see what arrived when."""
import http.client
import json
import os
import queue
import signal
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from types import SimpleNamespace

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")
pytest.importorskip("psycopg")
uvicorn = pytest.importorskip("uvicorn")

from sqlalchemy import text                            # noqa: E402

from backend import taskqueue                          # noqa: E402
from backend.auth import passwords                     # noqa: E402
from conftest import TEST_API_TOKEN, TEST_PASSWORD     # noqa: E402

pytestmark = pytest.mark.db

ROOT = Path(__file__).resolve().parents[1]
BEARER = {"Authorization": f"Bearer {TEST_API_TOKEN}"}
END = "end"                                            # the response finished properly


class Stream:
    """An open GET /v1/events, read by a thread into a queue."""

    def __init__(self, port, headers):
        self.conn = http.client.HTTPConnection("127.0.0.1", port, timeout=60)
        self.conn.request("GET", "/v1/events", headers=headers)
        self.response = self.conn.getresponse()
        self.status = self.response.status
        self.got = queue.Queue()
        if self.status == 200:
            assert self.response.getheader("Content-Type").startswith("text/event-stream")
            assert self.response.getheader("X-Accel-Buffering") == "no"
            opened = time.monotonic()
            threading.Thread(target=self._read, daemon=True).start()
            # At once: Firefox and Safari fire `open` when something arrives.
            line, at = self.next()
            assert line == ": open" and at - opened < 2

    def _read(self):
        name = data = None
        try:
            while line := self.response.readline():
                line = line.decode().rstrip("\n")
                if line.startswith(":"):
                    self.got.put((line, time.monotonic()))
                elif line.startswith("event: "):
                    name = line[7:]
                elif line.startswith("data: "):
                    data = json.loads(line[6:])
                elif not line and data is not None:
                    assert set(data) == {"type", "id"} and data["type"] == name
                    self.got.put(((name, data["id"]), time.monotonic()))
                    name = data = None
            self.got.put((END, time.monotonic()))
        except Exception as exc:                        # noqa: BLE001
            self.got.put((f"broken: {exc!r}", time.monotonic()))

    def next(self, timeout=5):
        """(what, when) of the next event, comment or the end."""
        try:
            return self.got.get(timeout=timeout)
        except queue.Empty:
            raise AssertionError(f"nothing arrived within {timeout} s") from None

    def close(self):
        self.response.close()
        self.conn.close()


def _request(port, method, path, headers, body=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=30)
    try:
        conn.request(method, path, body=None if body is None else json.dumps(body),
                     headers={"Content-Type": "application/json", **headers})
        r = conn.getresponse()
        return r.status, r.headers, r.read()
    finally:
        conn.close()


def _log_in(port):
    """The headers of a logged-in browser."""
    status, headers, body = _request(port, "POST", "/v1/auth/login",
                                     {"Origin": "https://localhost"}, {"password": TEST_PASSWORD})
    assert status == 200, body
    return {"Cookie": headers["Set-Cookie"].split(";")[0],
            "X-CSRF-Token": json.loads(body)["csrf_token"]}


@pytest.fixture
def server(agent_db, monkeypatch):
    """The app in a uvicorn on its own thread and port."""
    from backend.api.app import app
    from backend.api.changes import feed
    for var in ("APP_ORIGINS", "TRUSTED_PROXIES", "SESSION_IDLE_HOURS", "SESSION_MAX_DAYS"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setenv("API_TOKEN", TEST_API_TOKEN)
    passwords.set_password(TEST_PASSWORD)
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=0, log_config=None,
                                           proxy_headers=False))
    thread = threading.Thread(target=server.run)
    thread.start()
    deadline = time.monotonic() + 20
    while not server.started:
        assert thread.is_alive() and time.monotonic() < deadline
        time.sleep(0.02)
    port = server.servers[0].sockets[0].getsockname()[1]
    streams = []

    def stream(headers=BEARER):
        streams.append(Stream(port, headers))
        return streams[-1]
    try:
        yield SimpleNamespace(port=port, stream=stream, feed=feed, pg=agent_db)
    finally:
        feed.close_streams()                           # what the signal handler does
        server.should_exit = True
        thread.join(15)
        [s.close() for s in streams]
    assert not thread.is_alive()


def _until(condition, timeout=5):
    deadline = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < deadline
        time.sleep(0.02)


def test_a_committed_change_arrives_a_rolled_back_one_and_a_heartbeat_never(server):
    s = server.stream()
    assert s.status == 200
    print()

    def expect(what, change):
        t0 = time.monotonic()
        result = change()
        event, at = s.next()
        print(f"[sse] {what}: {event} after {(at - t0) * 1000:.0f} ms")
        assert at - t0 < 2
        return result, event
    task_id, event = expect("INSERT committed", lambda: taskqueue.enqueue("rank", {}))
    assert event == ("task", task_id)
    _, event = expect("claimed by a worker", lambda: taskqueue.claim("w1", ["rank"], 30))
    assert event == ("task", task_id)

    # Neither of these may arrive: the next event is the one after them.
    with server.pg.connect() as conn:
        conn.execute(text("INSERT INTO tasks (kind) VALUES ('scan')"))
        conn.rollback()
    for _ in range(3):
        assert taskqueue.heartbeat(task_id, "w1", 30)
    with server.pg.begin() as conn:                    # another schema on the same channel
        conn.execute(text("SELECT pg_notify('aja_changes', "
                          "'{\"schema\": \"other\", \"type\": \"task\", \"id\": 999}')"))
    _, event = expect("a rollback, 3 heartbeats, another schema, then a commit",
                      lambda: taskqueue.complete(task_id, "w1", {}))
    assert event == ("task", task_id)
    time.sleep(1)
    assert s.got.empty()
    print("[sse] nothing else arrived")


def test_an_application_change_reaches_every_stream(server):
    streams = [server.stream(), server.stream(_log_in(server.port))]
    with server.pg.begin() as conn:
        app_id = conn.execute(text("""
            WITH u AS (INSERT INTO users (email) VALUES ('a@example.com') RETURNING id),
                 j AS (INSERT INTO canonical_jobs (company, title, normalized_title)
                       VALUES ('c', 'T', 't') RETURNING id)
            INSERT INTO applications (user_id, job_id, profile_hash, cache_key, thread_id)
            SELECT u.id, j.id, 'p', 'k', 'application:1' FROM u, j RETURNING id""")).scalar()
    assert [s.next()[0] for s in streams] == [("application", app_id)] * 2
    listeners = [t for t in threading.enumerate() if t.name == "change-listener"]
    assert len(listeners) == 1                         # one thread and connection for both


def test_killing_the_listeners_connection_gives_resync(server):
    s = server.stream()
    with server.pg.begin() as conn:
        killed = conn.execute(text(
            "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = :n "
            "AND datname = current_database()"), {"n": f"aja-events:{os.getpid()}"}).scalars().all()
    t0 = time.monotonic()
    assert killed == [True]
    event, at = s.next(10)
    print(f"\n[sse] the listener's connection was terminated: {event} after {at - t0:.2f} s")
    assert event == ("resync", None)
    task_id = taskqueue.enqueue("rank", {})
    event, at = s.next()
    print(f"[sse] and the same stream goes on: {event}")
    assert event == ("task", task_id)


def test_a_burst_larger_than_the_queue_gives_resync(server):
    s = server.stream()
    with server.pg.begin() as conn:
        conn.execute(text("INSERT INTO tasks (kind) SELECT 'rank' FROM generate_series(1, 5000)"))
    got = [s.next()[0]]
    while ("resync", None) not in got:
        got.append(s.next()[0])
    time.sleep(1)
    while not s.got.empty():
        got.append(s.got.get()[0])
    print(f"\n[sse] 5000 changes in one commit: {len(got)} events, "
          f"{got.count(('resync', None))} of them resync")
    assert len(got) < 5000
    task_id = taskqueue.enqueue("rank", {})            # and the stream goes on
    assert s.next()[0] == ("task", task_id)


def test_logout_and_a_new_password_close_the_sessions_streams(server):
    first, second = _log_in(server.port), _log_in(server.port)
    mine, other, bearer = server.stream(first), server.stream(second), server.stream()
    t0 = time.monotonic()
    assert _request(server.port, "POST", "/v1/auth/logout", first)[0] == 204
    event, at = mine.next()
    print(f"\n[sse] logout: the stream ended after {(at - t0) * 1000:.0f} ms")
    assert event == END and at - t0 < 2
    assert server.stream(first).status == 401
    assert other.got.empty() and bearer.got.empty()

    t0 = time.monotonic()
    passwords.set_password(TEST_PASSWORD)              # as another process would
    event, at = other.next()
    print(f"[sse] new password: the other session's stream ended after {(at - t0) * 1000:.0f} ms")
    assert event == END and at - t0 < 2
    task_id = taskqueue.enqueue("rank", {})
    assert bearer.next()[0] == ("task", task_id)       # not a session's stream


def test_an_expired_sessions_stream_ends_and_an_idle_one_is_kept_open(server, monkeypatch):
    import fastapi.routing
    from backend.api.routers import events
    # 15 s in production (test_change_feed.py).
    monkeypatch.setattr(events, "SESSION_CHECK_S", 1.0)
    monkeypatch.setattr(fastapi.routing, "_PING_INTERVAL", 0.7)
    expiring, alive = _log_in(server.port), _log_in(server.port)
    s, kept = server.stream(expiring), server.stream(alive)
    assert s.next()[0] == kept.next()[0] == ": ping"
    from backend.auth.sessions import id_hash
    seen = "SELECT last_seen_at FROM auth_sessions WHERE id_hash = :h"
    alive_hash = id_hash(alive["Cookie"].split("=", 1)[1])
    with server.pg.begin() as conn:
        conn.execute(text("UPDATE auth_sessions SET last_seen_at = now() - interval '13 hours' "
                          "WHERE id_hash = :h"), {"h": id_hash(expiring["Cookie"].split("=", 1)[1])})
        conn.execute(text("UPDATE auth_sessions SET last_seen_at = now() - interval '2 hours' "
                          "WHERE id_hash = :h"), {"h": alive_hash})
        before = conn.execute(text(seen), {"h": alive_hash}).scalar()
    event, at = s.next()
    while event == ": ping":
        event, at = s.next()
    assert event == END
    time.sleep(1.5)                                    # another check of the live one
    pings = [kept.got.get()[0] for _ in range(kept.got.qsize())]
    assert pings and set(pings) == {": ping"}
    with server.pg.connect() as conn:                  # a stream isn't activity
        assert conn.execute(text(seen), {"h": alive_hash}).scalar() == before


def test_opening_a_stream_is_not_activity_either(server):
    headers = _log_in(server.port)
    with server.pg.begin() as conn:
        aged = conn.execute(text("UPDATE auth_sessions SET last_seen_at = now() - "
                                 "interval '2 hours' RETURNING last_seen_at")).scalar()
    stream = server.stream({"Cookie": headers["Cookie"]})
    assert stream.status == 200
    with server.pg.connect() as conn:
        assert conn.execute(text("SELECT last_seen_at FROM auth_sessions")).scalar() == aged


def test_a_client_that_leaves_is_forgotten(server):
    s = server.stream()
    assert len(server.feed._subscribers) == 1
    s.conn.sock and s.conn.sock.shutdown(socket.SHUT_RDWR)
    s.close()
    _until(lambda: not server.feed._subscribers)


def test_a_stream_needs_credentials_and_a_reachable_database(server, monkeypatch, caplog):
    assert server.stream({}).status == 401
    assert server.stream({"Cookie": "aja_session=ajs_unknown"}).status == 401
    from backend.agent import checkpoint
    from backend.api.routers import events
    server.feed.stop()
    server.feed.open()
    real, down, calls = checkpoint.conninfo, [True], []

    def conninfo():
        calls.append(1)
        return "postgresql://nobody@127.0.0.1:1/x?connect_timeout=2" if down else real()
    monkeypatch.setattr(checkpoint, "conninfo", conninfo)
    monkeypatch.setattr(events, "LISTEN_TIMEOUT_S", 0.2)
    for _ in range(2):
        refused = server.stream()
        assert refused.status == 503 and refused.response.getheader("Retry-After")
    assert not server.feed._subscribers
    _until(lambda: len(calls) > 1, 15)                     # it keeps trying
    down.clear()
    monkeypatch.setattr(events, "LISTEN_TIMEOUT_S", 15.0)
    assert server.stream().status == 200                   # and comes back by itself
    assert caplog.text.count("no connection to listen on") == 1        # said once


def test_sigterm_ends_open_streams_and_the_process(agent_db, tmp_path):
    """The real launcher in its own process. Windows has no SIGTERM to send:
    there it is CTRL+BREAK, which uvicorn handles the same way."""
    passwords.set_password(TEST_PASSWORD)
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = probe.getsockname()[1]
    env = {k: v for k, v in os.environ.items()
           if k not in ("APP_ORIGINS", "TRUSTED_PROXIES", "SESSION_IDLE_HOURS",
                        "SESSION_MAX_DAYS")}
    env.update(API_TOKEN=TEST_API_TOKEN, LOG_FORMAT="text", PYTHONUNBUFFERED="1")
    log = open(tmp_path / "api.log", "w", encoding="utf-8")
    flags = {"creationflags": subprocess.CREATE_NEW_PROCESS_GROUP} if os.name == "nt" else {}
    proc = subprocess.Popen([sys.executable, "-m", "backend.api", "--port", str(port)], cwd=ROOT,
                            env=env, stdout=log, stderr=subprocess.STDOUT, **flags)

    def output():
        return (tmp_path / "api.log").read_text(encoding="utf-8")

    def up():
        assert proc.poll() is None, output()
        try:
            return _request(port, "GET", "/healthz", {})[0] == 200
        except OSError:
            return False
    try:
        _until(up, 60)
        streams = [Stream(port, BEARER), Stream(port, _log_in(port))]
        task_id = taskqueue.enqueue("rank", {})
        assert [s.next()[0] for s in streams] == [("task", task_id)] * 2
        t0 = time.monotonic()
        proc.send_signal(signal.CTRL_BREAK_EVENT if os.name == "nt" else signal.SIGTERM)
        ends = [s.next(10) for s in streams]
        code = proc.wait(20)
        took = time.monotonic() - t0
        print(f"\n[sse] {'CTRL+BREAK' if os.name == 'nt' else 'SIGTERM'} with 2 open streams: "
              f"they ended after {max(at for _, at in ends) - t0:.2f} s, the process exited "
              f"after {took:.2f} s (code {code})")
        assert [event for event, _ in ends] == [END] * 2, output()     # not cut off
        assert took < 5, output()
        assert "Application shutdown complete" in output()
        assert "timeout graceful shutdown exceeded" not in output()
    finally:
        if proc.poll() is None:
            proc.kill()
        log.close()
