"""Login sessions against a real Postgres (ADR-002 sections 4 and 5): the
cookie, expiry, CSRF, the login throttle, and the password command."""
import getpass
import hashlib
import os
import subprocess
import sys
import threading

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")
pytest.importorskip("argon2")

from sqlalchemy import text                            # noqa: E402

from backend.api import bind, openapi                  # noqa: E402
from backend.api.app import app                        # noqa: E402
from backend.api.routers import auth as auth_router    # noqa: E402
from backend.auth import passwords, sessions, throttle  # noqa: E402
from backend.database import db                        # noqa: E402

from conftest import TEST_PASSWORD, log_in             # noqa: E402

pytestmark = pytest.mark.db
WRONG = "not the password"


def _sql(pg, sql, **params):
    with pg.begin() as conn:
        result = conn.execute(text(sql), params)
        return result.all() if result.returns_rows else result.rowcount


def _age(pg, **shift):
    """Move timestamps of every session into the past: _age(pg, last_seen_at="13 hours")."""
    for column, interval in shift.items():
        _sql(pg, f"UPDATE auth_sessions SET {column} = {column} - CAST(:i AS interval)",
             i=interval)


def _refused(c):
    return c.get("/v1/auth/session").status_code == 401


# ---- the session -------------------------------------------------------------------------
def test_login_sets_a_locked_down_cookie_and_stores_only_its_hash(browser, pg):
    c = browser()
    assert _refused(c)
    r = log_in(c)
    assert r.status_code == 200 and r.headers["cache-control"] == "no-store"
    cookie = r.headers["set-cookie"]
    attributes = {part.strip().lower() for part in cookie.split(";")[1:]}
    assert attributes == {"httponly", "secure", "samesite=lax", "path=/", "max-age=604800"}
    session_id = c.cookies["aja_session"]
    assert len(session_id) >= 4 + 43 and session_id not in r.text           # 256 random bits
    [(stored,)] = _sql(pg, "SELECT id_hash FROM auth_sessions")
    assert stored == hashlib.sha256(session_id.encode()).hexdigest()
    dump = str(_sql(pg, "SELECT * FROM auth_sessions")) + str(
        _sql(pg, "SELECT * FROM auth_credentials"))
    for secret in (session_id, r.json()["csrf_token"], TEST_PASSWORD):
        assert secret not in dump
    info = c.get("/v1/auth/session")
    assert info.json()["csrf_token"] == r.json()["csrf_token"]              # after a reload
    assert info.headers["cache-control"] == "no-store"


def test_every_login_issues_a_new_id_and_ends_the_one_it_replaces(browser, pg):
    c = browser()
    c.cookies.set("aja_session", "ajs_planted-by-someone-else", domain="localhost.local")
    log_in(c)
    first = c.cookies.get("aja_session", domain="localhost.local")
    assert first != "ajs_planted-by-someone-else"
    c2 = browser()
    c2.headers["Cookie"] = f"aja_session={first}"
    assert c2.get("/v1/auth/session").status_code == 200
    second = c2.post("/v1/auth/login", json={"password": TEST_PASSWORD}).cookies["aja_session"]
    assert second != first
    assert _refused(c2)                                    # still sends the replaced one
    assert _sql(pg, "SELECT COUNT(*) FROM auth_sessions") == [(1,)]


def test_two_browsers_have_separate_sessions(browser):
    one, two = browser(), browser()
    log_in(one), log_in(two)
    assert one.post("/v1/auth/logout").status_code == 204
    assert _refused(one) and not _refused(two)


def test_logout_deletes_the_row_so_the_old_cookie_is_worthless(browser, pg):
    c = browser()
    log_in(c)
    stolen = c.cookies["aja_session"]
    r = c.post("/v1/auth/logout")
    assert r.status_code == 204 and "max-age=0" in r.headers["set-cookie"].lower()
    assert "aja_session" not in c.cookies
    assert _sql(pg, "SELECT COUNT(*) FROM auth_sessions") == [(0,)]
    thief = browser()
    thief.headers["Cookie"] = f"aja_session={stolen}"
    assert _refused(thief)


def test_idle_and_absolute_expiry(browser, pg, monkeypatch):
    c = browser()
    log_in(c)
    _age(pg, last_seen_at="11 hours 59 minutes")
    assert not _refused(c)                                 # and that was activity
    _age(pg, last_seen_at="11 hours 59 minutes")
    assert not _refused(c)
    _age(pg, last_seen_at="12 hours 1 minute")
    assert _refused(c)

    log_in(c)
    _age(pg, created_at="6 days 23 hours")
    assert not _refused(c)
    _age(pg, created_at="2 hours")                         # active, but too old
    assert _refused(c)

    log_in(c)
    monkeypatch.setenv("SESSION_IDLE_HOURS", "1")
    _age(pg, last_seen_at="61 minutes")
    assert _refused(c)
    monkeypatch.setenv("SESSION_IDLE_HOURS", "12")
    assert not _refused(c)
    monkeypatch.setenv("SESSION_MAX_DAYS", "0.5")
    _age(pg, created_at="13 hours")
    assert _refused(c)


def test_last_seen_is_written_at_most_once_a_minute(browser, pg):
    c = browser()
    log_in(c)

    def last_seen():
        return _sql(pg, "SELECT last_seen_at, xmin::text FROM auth_sessions")[0]
    before = last_seen()
    for _ in range(3):
        assert not _refused(c)
    assert last_seen() == before                           # not even rewritten
    _age(pg, last_seen_at="61 seconds")
    aged = last_seen()
    assert not _refused(c)
    after = last_seen()
    assert after[0] > aged[0]
    assert not _refused(c) and last_seen() == after


def test_what_a_page_fetches_by_itself_never_extends_the_session(browser, pg):
    c = browser()
    log_in(c)
    by_itself = {"X-Background-Refresh": "1"}

    def last_seen():
        return _sql(pg, "SELECT last_seen_at FROM auth_sessions")[0][0]

    _age(pg, last_seen_at="11 hours 58 minutes")
    aged = last_seen()
    marked = c.get("/v1/auth/session", headers=by_itself)
    assert marked.status_code == 200 and last_seen() == aged     # it works, and leaves no trace
    ends = marked.json()["idle_expires_at"]
    for headers in ({"X-Background-Refresh": "0"}, {"x-background-refresh": ""}):
        assert c.get("/v1/overview", headers=headers).status_code == 200
    assert last_seen() == aged                                   # whatever its value

    # The same request without the header, and one that changes something.
    seen = c.get("/v1/auth/session")
    assert seen.json()["idle_expires_at"] > ends and last_seen() > aged
    _age(pg, last_seen_at="11 hours")
    aged = last_seen()
    assert c.delete("/v1/memories/1").status_code == 404 and last_seen() > aged

    # Marked requests alone don't keep it alive, and can't bring it back.
    _age(pg, last_seen_at="11 hours 59 minutes")
    assert c.get("/v1/auth/session", headers=by_itself).status_code == 200
    _age(pg, last_seen_at="2 minutes")
    assert c.get("/v1/auth/session", headers=by_itself).status_code == 401
    assert _refused(c)


# ---- CSRF and the bearer token -----------------------------------------------------------
def test_a_change_needs_the_sessions_own_csrf_token(browser):
    c, other = browser(), browser()
    log_in(c)
    others_token = log_in(other).json()["csrf_token"]
    mine = c.headers["X-CSRF-Token"]
    body = {"company": "X", "title": "Y", "event_type": "nope"}         # 422 once past auth
    for token in (None, "", "wrong", others_token, mine[:-1], mine + "x"):
        c.headers.pop("X-CSRF-Token", None)
        if token is not None:
            c.headers["X-CSRF-Token"] = token
        r = c.post("/v1/tracker/events", json=body)
        assert r.status_code == 403 and r.json()["code"] == "csrf", token
        assert c.get("/v1/auth/session").status_code == 200             # a read needs none
        assert c.post("/v1/auth/logout").status_code == 403
    c.headers["X-CSRF-Token"] = mine
    assert c.post("/v1/tracker/events", json=body).status_code == 422


def test_every_operation_that_changes_something_checks_the_csrf_token(browser):
    c = browser()
    log_in(c)
    del c.headers["X-CSRF-Token"]
    checked = 0
    for method, path, op in openapi.operations(app.openapi()):
        if method == "GET" or path == "/v1/auth/login":
            continue
        r = c.request(method, path.replace("{application_id}", "1").replace("{memory_id}", "1"),
                      json={})
        assert r.status_code == 403, (method, path, r.status_code)
        checked += 1
    assert checked >= 14


def test_a_bearer_request_is_judged_by_its_header_alone(browser, monkeypatch):
    c = browser()
    log_in(c)
    del c.headers["X-CSRF-Token"]
    monkeypatch.setenv("API_TOKEN", "s3cret-token")
    body = {"company": "X", "title": "Y", "event_type": "nope"}
    good, wrong = ({"Authorization": f"Bearer {t}"} for t in ("s3cret-token", "wrong"))
    assert c.post("/v1/tracker/events", json=body, headers=good).status_code == 422   # no CSRF
    assert c.get("/v1/auth/session").status_code == 200
    assert c.get("/v1/auth/session", headers=wrong).status_code == 401    # the cookie is valid
    monkeypatch.delenv("API_TOKEN")
    assert c.get("/v1/auth/session", headers=good).status_code == 401     # no token is valid


# ---- the password ------------------------------------------------------------------------
def test_changing_the_password_ends_every_session(browser, pg):
    one, two = browser(), browser()
    log_in(one), log_in(two)
    assert passwords.set_password("another long password") == 2
    assert _refused(one) and _refused(two)
    assert log_in(one).status_code == 401
    assert log_in(one, "another long password").status_code == 200


def test_a_login_that_races_a_password_change_gets_no_session(browser, pg, monkeypatch):
    c = browser()
    real = passwords.verify

    def verify(stored, password):
        ok = real(stored, password)
        passwords.set_password("another long password")          # right after the check
        return ok
    monkeypatch.setattr(passwords, "verify", verify)
    assert log_in(c).status_code == 401
    assert _sql(pg, "SELECT COUNT(*) FROM auth_sessions") == [(0,)]


def test_without_a_password_nobody_can_log_in(browser, pg):
    c = browser()
    _sql(pg, "DELETE FROM auth_credentials")
    r = log_in(c, "")
    assert r.status_code == 422
    r = log_in(c)
    assert r.status_code == 401 and "set_password" in r.json()["detail"]
    assert r.json()["code"] == "no_password"


def test_the_set_password_command(browser, monkeypatch, capsys):
    from backend.api import set_password
    c = browser()
    log_in(c)
    monkeypatch.setattr("sys.stdin", type("Tty", (), {"isatty": lambda self: True})())

    def answers(*given):
        replies = iter(given)
        monkeypatch.setattr(getpass, "getpass", lambda prompt: next(replies))
    answers("too short")
    assert set_password.main([]) == 1
    assert "at least 12 characters" in capsys.readouterr().err
    answers("a new long password", "a new long passwrod")
    assert set_password.main([]) == 1
    assert "don't match" in capsys.readouterr().err
    assert not _refused(c)                                        # nothing changed so far
    answers("a new long password", "a new long password")
    assert set_password.main([]) == 0
    out = capsys.readouterr()
    assert "Sessions ended: 1" in out.out and "a new long password" not in out.out + out.err
    assert _refused(c) and log_in(c, "a new long password").status_code == 200

    def cannot_hide(prompt):
        import warnings
        warnings.warn("Can not control echo on the terminal.", getpass.GetPassWarning)
        return "typed in the open"
    monkeypatch.setattr(getpass, "getpass", cannot_hide)
    assert set_password.main([]) == 2
    assert "can't hide" in capsys.readouterr().err


def test_the_set_password_command_reads_a_pipe(browser, monkeypatch, capsys):
    import io
    from types import SimpleNamespace
    from backend.api import set_password
    c = browser()
    log_in(c)

    def pipe(raw):
        monkeypatch.setattr("sys.stdin", SimpleNamespace(isatty=lambda: False,
                                                         buffer=io.BytesIO(raw)))
        return set_password.main(["--stdin"])
    assert pipe(b"too short\n") == 1 and pipe(b"two lines of\na password") == 1
    assert "nothing changed" in capsys.readouterr().err
    assert not _refused(c)
    assert pipe("a piped p\u00e4ssword\n".encode()) == 0
    out = capsys.readouterr()
    assert "Sessions ended: 1" in out.out and "piped" not in out.out + out.err
    assert _refused(c) and log_in(c, "a piped p\u00e4ssword").status_code == 200


def test_a_password_lets_the_api_listen_beyond_localhost(browser, pg):
    browser()
    assert bind.refusal("0.0.0.0", {}) is None
    _sql(pg, "DELETE FROM auth_credentials")
    assert "no login password is set" in bind.refusal("0.0.0.0", {})


def test_the_database_going_down_is_a_503_for_cookies_only(browser, monkeypatch):
    from sqlalchemy import create_engine
    c = browser()
    log_in(c)
    monkeypatch.setenv("API_TOKEN", "s3cret-token")
    down = create_engine("postgresql+psycopg2://u:p@127.0.0.1:1/x")
    monkeypatch.setattr(db, "_engine", down)
    r = c.get("/v1/auth/session")
    assert r.status_code == 503 and "127.0.0.1" not in r.text
    assert log_in(c).status_code == 503
    assert c.get("/v1/rankings/status", headers={"Authorization": "Bearer wrong"}
                 ).status_code == 401
    assert c.get("/v1/auth/session", headers={"Authorization": "Bearer s3cret-token"}
                 ).status_code == 404                                  # past auth


# ---- the throttle ------------------------------------------------------------------------
def _failed_before(pg, attempts, client="203.0.113.7"):
    """`client` has failed `attempts` times and has waited since."""
    _sql(pg, "INSERT INTO login_throttle (key, level, next_at) VALUES (:k, :n, now()) "
             "ON CONFLICT (key) DO UPDATE SET level = :n, updated_at = now(), next_at = now()",
         k=f"client:{client}", n=attempts)


def _wait(pg, seconds):
    """What waiting does to the throttle's rows."""
    _sql(pg, "UPDATE login_throttle SET next_at = next_at - make_interval(secs => :s), "
             "updated_at = updated_at - make_interval(secs => :s)", s=seconds)


def test_guessing_slows_down_and_the_user_gets_in_after_the_wait(browser, pg):
    c = browser()
    pause = "SELECT EXTRACT(EPOCH FROM next_at - updated_at)::float FROM login_throttle " \
            "WHERE key LIKE 'client:%'"
    for expected in (0, 0, 0, 0, 1):                        # five tries, then pauses
        assert log_in(c, WRONG).status_code == 401
        assert _sql(pg, pause) == [(expected,)]
    _failed_before(pg, 8)
    assert log_in(c, WRONG).status_code == 401
    r = log_in(c)                                           # the right password, too early
    assert r.status_code == 429 and 10 <= int(r.headers["retry-after"]) <= 16
    assert "aja_session" not in c.cookies
    _wait(pg, int(r.headers["retry-after"]))
    assert log_in(c).status_code == 200
    assert _sql(pg, pause) == []                            # and the count starts over


def test_two_logins_from_one_address_at_once(browser, pg):
    """The first login to succeed takes the address's row away, which the
    second one is waiting for: a 500 before."""
    _failed_before(pg, 2)
    answers = []
    second = threading.Thread(target=lambda: answers.append(throttle.attempt("203.0.113.7")))
    with pg.begin() as first:
        row = "FROM login_throttle WHERE key = 'client:203.0.113.7'"
        first.execute(text(f"SELECT level {row} FOR UPDATE"))
        second.start()
        waits = "SELECT count(*) FROM pg_stat_activity WHERE wait_event_type = 'Lock' " \
                "AND datname = current_database() AND query LIKE '%login_throttle%'"
        for _ in range(100):
            if _sql(pg, waits) == [(1,)]:
                break
            second.join(0.1)
        else:
            pytest.fail("the second login never waited")
        first.execute(text(f"DELETE {row}"))
    second.join(10)
    assert answers == [throttle.Verdict(True)]
    levels = dict(_sql(pg, "SELECT key, round(level) FROM login_throttle"))
    assert levels["client:203.0.113.7"] == 1                # counted from the start


def test_trying_during_the_pause_does_not_extend_it(browser, pg):
    c = browser()
    _failed_before(pg, 9)
    assert log_in(c, WRONG).status_code == 401
    before = _sql(pg, "SELECT next_at FROM login_throttle WHERE key LIKE 'client:%'")
    for _ in range(4):
        assert log_in(c, WRONG).status_code == 429
    assert _sql(pg, "SELECT next_at FROM login_throttle WHERE key LIKE 'client:%'") == before


def test_the_pause_never_grows_beyond_a_minute(browser, pg):
    c = browser()
    _failed_before(pg, 12)
    assert log_in(c, WRONG).status_code == 401
    r = log_in(c)
    assert r.status_code == 429 and 55 <= int(r.headers["retry-after"]) <= 60
    _wait(pg, 60)
    assert log_in(c).status_code == 200


def test_the_limit_survives_a_restart(browser, pg):
    """The count is in Postgres: another process, started after the
    failures, refuses the same client."""
    c = browser()
    _failed_before(pg, 9)
    assert log_in(c, WRONG).status_code == 401                         # now paused for 32 s
    [(schema,)] = _sql(pg, "SELECT current_schema()")
    out = subprocess.run(
        [sys.executable, "-c", "from backend.auth import throttle\n"
         "print(throttle.attempt('203.0.113.7').allowed, throttle.attempt('192.0.2.1').allowed)"],
        env={**os.environ, "PGOPTIONS": f"-csearch_path={schema}"}, capture_output=True,
        text=True, timeout=60)
    assert out.stdout.split() == ["False", "True"], out.stderr


def test_one_clients_pause_does_not_hold_up_another(browser, pg, monkeypatch):
    attacker, user = browser("198.51.100.66"), browser("203.0.113.7")
    _failed_before(pg, 11, "198.51.100.66")
    assert log_in(attacker, WRONG).status_code == 401
    assert log_in(attacker).status_code == 429
    assert log_in(user).status_code == 200
    # An address made up in X-Forwarded-For is not a new client...
    attacker.headers["X-Forwarded-For"] = "192.0.2.99"
    assert log_in(attacker, WRONG).status_code == 429
    # ...unless a trusted proxy says so.
    monkeypatch.setenv("TRUSTED_PROXIES", "198.51.100.66")
    assert log_in(attacker, WRONG).status_code == 401


def test_guessing_from_many_addresses_slows_everyone_but_locks_nobody_out(browser, pg):
    _sql(pg, "INSERT INTO login_throttle (key, level) VALUES ('overall', :n)",
         n=throttle.OVERALL_FREE)                           # 30 addresses have guessed already
    assert log_in(browser("198.51.100.31"), WRONG).status_code == 401
    _sql(pg, "UPDATE login_throttle SET level = 50, updated_at = clock_timestamp() "
             "WHERE key = 'overall'")
    assert log_in(browser("198.51.100.32"), WRONG).status_code == 429
    user = browser("203.0.113.7")
    r = log_in(user)
    assert r.status_code == 429 and 1 <= int(r.headers["retry-after"]) <= 60
    # The attack goes on while the user waits; the wait is still enough.
    _sql(pg, "UPDATE login_throttle SET next_at = clock_timestamp() "
             "WHERE key = 'client:203.0.113.7'")
    _sql(pg, "UPDATE login_throttle SET level = 90, updated_at = clock_timestamp() "
             "WHERE key = 'overall'")
    assert log_in(browser("198.51.100.200"), WRONG).status_code == 429
    assert log_in(user).status_code == 200


def test_parallel_guesses_cannot_slip_past_the_count(browser, pg, monkeypatch):
    checked = []
    _failed_before(pg, 9)                                   # one try, then 32 s
    monkeypatch.setattr(passwords, "verify", lambda *a: checked.append(1) and False)
    clients = [browser() for _ in range(12)]
    codes = _in_parallel([lambda c=c: log_in(c, WRONG).status_code for c in clients])
    assert codes.count(401) == len(checked) == 1
    assert codes.count(429) == 11


def _in_parallel(calls):
    results = [None] * len(calls)

    def run(i):
        results[i] = calls[i]()
    threads = [threading.Thread(target=run, args=(i,)) for i in range(len(calls))]
    [t.start() for t in threads]
    [t.join(30) for t in threads]
    return results


def test_only_a_few_passwords_are_hashed_at_once(browser, pg, monkeypatch):
    running, peak, lock, release = [0], [0], threading.Lock(), threading.Event()

    def slow(*_a):
        with lock:
            running[0] += 1
            peak[0] = max(peak[0], running[0])
        release.wait(10)
        with lock:
            running[0] -= 1
        return False
    monkeypatch.setattr(passwords, "verify", slow)
    monkeypatch.setattr(auth_router, "HASH_WAIT_S", 0.3)
    clients = [browser(f"203.0.113.{i}") for i in range(1, 7)]
    threading.Timer(3, release.set).start()
    responses = _in_parallel([lambda c=c: log_in(c, WRONG) for c in clients])
    codes = sorted(r.status_code for r in responses)
    assert peak[0] == auth_router.MAX_CONCURRENT_HASHES
    assert codes == [401] * 2 + [503] * 4
    assert all(r.headers["retry-after"] for r in responses if r.status_code == 503)
    # An attempt that was never checked isn't counted.
    levels = dict(_sql(pg, "SELECT key, round(level) FROM login_throttle"))
    assert sorted(v for k, v in levels.items() if k != "overall") == [0, 0, 0, 0, 1, 1]
    assert levels["overall"] == 2


# ---- maintenance -------------------------------------------------------------------------
def test_maintenance_prunes_expired_sessions_and_old_throttle_rows(browser, pg):
    from backend.ops import retention
    for _ in range(3):
        log_in(browser())
    hashes = [h for (h,) in _sql(pg, "SELECT id_hash FROM auth_sessions")]
    _sql(pg, "UPDATE auth_sessions SET last_seen_at = now() - interval '13 hours' "
             "WHERE id_hash = :h", h=hashes[0])
    _sql(pg, "UPDATE auth_sessions SET created_at = now() - interval '8 days' "
             "WHERE id_hash = :h", h=hashes[1])
    _sql(pg, "INSERT INTO login_throttle (key, updated_at) VALUES "
             "('client:old', now() - interval '2 days'), ('client:new', now())")
    dry = retention.run(dry_run=True)["freed"]
    assert (dry["auth_sessions"], dry["login_throttle"]) == (2, 1)
    assert _sql(pg, "SELECT COUNT(*) FROM auth_sessions") == [(3,)]
    freed = retention.run()["freed"]
    assert (freed["auth_sessions"], freed["login_throttle"]) == (2, 1)
    assert _sql(pg, "SELECT id_hash FROM auth_sessions") == [(hashes[2],)]


def test_sessions_expire_on_read_even_if_maintenance_never_ran(browser, pg):
    c = browser()
    log_in(c)
    _age(pg, last_seen_at="13 hours")
    assert sessions.lookup(c.cookies["aja_session"]) is None
    assert _sql(pg, "SELECT COUNT(*) FROM auth_sessions") == [(1,)]
