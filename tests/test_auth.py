"""Login and access rules that need no database (ADR-002 sections 4 and 5):
the walk over every operation, the bearer token, origins, trusted proxies,
settings, and the login without a database. Sessions: test_auth_db.py."""
import json
import re

import pytest

pytest.importorskip("fastapi")
from fastapi import Request                            # noqa: E402
from fastapi.testclient import TestClient              # noqa: E402

from backend.api import auth, bind, network, openapi   # noqa: E402
from backend.api.app import app                        # noqa: E402
from backend.auth import passwords, sessions, throttle  # noqa: E402

OPEN = {("GET", "/healthz"), ("POST", "/v1/auth/login")}


def every_operation():
    """(method, url) of every operation in the spec, path parameters filled."""
    for method, path, _ in openapi.operations(app.openapi()):
        yield method, path, re.sub(r"\{[^}]+\}", "1", path)


@pytest.fixture
def anonymous(monkeypatch):
    monkeypatch.delenv("API_TOKEN", raising=False)
    return TestClient(app, base_url="https://localhost")


# ---- every operation is protected ------------------------------------------------------
@pytest.mark.parametrize("token", ["", "s3cret-token"])
def test_no_operation_but_healthz_and_login_answers_without_credentials(anonymous, monkeypatch,
                                                                        token):
    monkeypatch.setenv("API_TOKEN", token)
    walked = set()
    for method, path, url in every_operation():
        if (method, path) in OPEN:
            continue
        for headers in ({}, {"Cookie": "aja_session=ajs_made-up"},
                        {"Authorization": "Bearer wrong"}, {"Authorization": ""}):
            r = anonymous.request(method, url, json={}, headers=headers)
            assert r.status_code == 401, (method, path, headers, r.status_code)
            assert r.headers["www-authenticate"] == "Bearer"
        walked.add((method, path))
    assert len(walked) > 30 and ("GET", "/metrics") in walked and ("GET", "/readyz") in walked


def test_the_open_operations_are_exactly_these_two():
    assert auth.PUBLIC == OPEN
    spec = {(m, p) for m, p, op in openapi.operations(app.openapi()) if op["security"] == []}
    assert spec == OPEN


@pytest.mark.parametrize("path", ["//healthz", "/healthz/", "/%2e/healthz", "/HEALTHZ"])
def test_another_spelling_of_an_open_path_is_not_open(anonymous, path):
    assert anonymous.get(path, follow_redirects=False).status_code in (307, 401, 404)


def test_the_docs_and_the_spec_stay_open_on_the_apis_own_port(anonymous):
    assert anonymous.get("/docs").status_code == 200
    assert anonymous.get("/openapi.json").json()["openapi"].startswith("3.")
    assert anonymous.get("/healthz").status_code == 200


# ---- without a database ----------------------------------------------------------------
def test_without_a_database_the_token_works_and_login_is_503(anonymous, monkeypatch):
    monkeypatch.setenv("API_TOKEN", "s3cret-token")
    assert anonymous.get("/metrics", headers={"Authorization": "Bearer s3cret-token"}
                         ).status_code == 200
    r = anonymous.post("/v1/auth/login", json={"password": "correct horse battery"},
                       headers={"Origin": "https://localhost"})
    assert r.status_code == 503 and "database" in r.json()["detail"]
    # A cookie can't be checked without a database: not logged in.
    assert anonymous.get("/metrics", headers={"Cookie": "aja_session=ajs_x"}).status_code == 401


def test_a_bearer_request_has_no_session(anonymous, monkeypatch):
    monkeypatch.setenv("API_TOKEN", "s3cret-token")
    headers = {"Authorization": "Bearer s3cret-token"}
    assert anonymous.get("/v1/auth/session", headers=headers).status_code == 404
    assert anonymous.post("/v1/auth/logout", headers=headers).status_code == 404


# ---- the login request -----------------------------------------------------------------
@pytest.mark.parametrize("origin", [None, "null", "https://evil.example", "http://localhost",
                                    "https://localhost:8443", "https://localhost.evil.example"])
def test_login_refuses_any_other_origin(anonymous, origin):
    headers = {} if origin is None else {"Origin": origin}
    r = anonymous.post("/v1/auth/login", json={"password": "x" * 12}, headers=headers)
    assert r.status_code == 403


@pytest.mark.parametrize("content, content_type", [
    (b'{"password": "hunter2-SECRET"', "application/json"),            # cut off
    (b'{"password": ["hunter2-SECRET"]}', "application/json"),         # wrong type
    (b'{"password": {"value": "hunter2-SECRET"}}', "application/json"),
    (b'{"pasword": "hunter2-SECRET"}', "application/json"),            # misspelt
    (b'"hunter2-SECRET"', "application/json"),
    (b'password=hunter2-SECRET', "application/x-www-form-urlencoded"),
    (b'{"password": "hunter2-SECRET"}', "text/plain"),
    (json.dumps({"password": "hunter2-SECRET" * 100}).encode(), "application/json"),
])
def test_a_malformed_login_shows_no_trace_of_the_password(anonymous, content, content_type):
    r = anonymous.post("/v1/auth/login", content=content, headers={
        "Origin": "https://localhost", "content-type": content_type})
    assert r.status_code == 422
    assert "hunter2" not in r.text and "SECRET" not in r.text
    assert {k for e in r.json()["errors"] for k in e} == {"loc", "msg", "type"}


# ---- APP_ORIGINS and TRUSTED_PROXIES ---------------------------------------------------
def test_app_origins_are_compared_as_origins(monkeypatch):
    monkeypatch.setenv("APP_ORIGINS", "https://Jobs.Example.com/, http://localhost:5173")
    assert network.origin_allowed("https://jobs.example.com")
    assert network.origin_allowed("https://jobs.example.com:443")
    assert not network.origin_allowed("http://jobs.example.com")
    assert not network.origin_allowed("https://localhost")              # only what is listed


def _address(monkeypatch, peer, forwarded=None, proxies=""):
    monkeypatch.setenv("TRUSTED_PROXIES", proxies)
    headers = [(b"x-forwarded-for", v.encode()) for v in forwarded or []]
    return network.client_address(Request({"type": "http", "client": (peer, 1),
                                           "headers": headers}))


@pytest.mark.parametrize("peer, forwarded, proxies, expected", [
    ("198.51.100.4", ["1.1.1.1"], "", "198.51.100.4"),                    # nobody is trusted
    ("198.51.100.4", ["1.1.1.1"], "10.0.0.0/8", "198.51.100.4"),          # not a proxy
    ("10.0.0.2", ["1.1.1.1"], "10.0.0.0/8", "1.1.1.1"),
    ("10.0.0.2", ["6.6.6.6, 1.1.1.1"], "10.0.0.2", "1.1.1.1"),            # a forged first entry
    ("10.0.0.2", ["6.6.6.6", "1.1.1.1, 10.0.0.9"], "10.0.0.0/8", "1.1.1.1"),
    ("10.0.0.2", ["1.1.1.1, junk"], "10.0.0.0/8", "10.0.0.2"),
    ("10.0.0.2", None, "10.0.0.0/8", "10.0.0.2"),
    ("::ffff:10.0.0.2", ["1.1.1.1"], "10.0.0.0/8", "1.1.1.1"),
    ("2001:db8:1:2:3:4:5:6", None, "", "2001:db8:1:2::/64"),
    ("testclient", ["1.1.1.1"], "10.0.0.0/8", "testclient"),
])
def test_forwarded_headers_count_only_from_trusted_proxies(monkeypatch, peer, forwarded,
                                                           proxies, expected):
    assert _address(monkeypatch, peer, forwarded, proxies) == expected


@pytest.mark.parametrize("name, value", [
    ("APP_ORIGINS", "*"), ("APP_ORIGINS", "jobs.example.com"),
    ("APP_ORIGINS", "https://jobs.example.com/app"), ("TRUSTED_PROXIES", "caddy"),
    ("SESSION_IDLE_HOURS", "soon"), ("SESSION_IDLE_HOURS", "0"),
    ("SESSION_MAX_DAYS", "-1"), ("SESSION_MAX_DAYS", "inf"), ("SESSION_IDLE_HOURS", "nan")])
def test_a_bad_setting_stops_the_start(monkeypatch, name, value):
    assert auth.check_settings() is None
    monkeypatch.setenv(name, value)
    assert name in auth.check_settings()
    with pytest.raises(RuntimeError, match=name):
        with TestClient(app):
            pass


# ---- passwords, tokens, pauses ---------------------------------------------------------
def test_passwords_are_argon2id_and_normalised():
    pytest.importorskip("argon2")
    stored = passwords.hash_password("pass\u00e9 compos\u00e9 123")
    assert stored.startswith("$argon2id$")
    assert passwords.verify(stored, "passe\u0301 compose\u0301 123")    # decomposed accents
    assert not passwords.verify(stored, "passe compose 123")
    assert not passwords.verify("not a hash", "x")


@pytest.mark.parametrize("password, ok", [("x" * 11, False), ("x" * 12, True),
                                          ("e\u0301" * 6, False), ("x" * 1025, False)])
def test_the_minimum_length_is_twelve_characters(password, ok):
    assert (passwords.problem(password) is None) is ok


def test_the_csrf_token_belongs_to_its_session_and_does_not_reveal_it():
    one, two = sessions.csrf_token("ajs_one"), sessions.csrf_token("ajs_two")
    assert one != two and one == sessions.csrf_token("ajs_one")
    assert "one" not in one and one.startswith("ajc_")


def test_pauses_double_up_to_a_minute_and_never_become_a_lockout():
    assert [throttle.client_pause(n) for n in (1, 4, 4.99, 5, 6, 8, 11, 12, 500)] == [
        0, 0, 1, 1, 2, 8, 60, 60, 60]
    assert [throttle.overall_pause(n) for n in (0, 30, 40, 90, 9999)] == [0, 0, 10, 60, 60]


# ---- the bind guard ----------------------------------------------------------------------
def test_a_database_that_cannot_confirm_a_password_does_not_open_the_bind(monkeypatch):
    monkeypatch.setenv("DB_HOST", "127.0.0.1")
    monkeypatch.setenv("DB_PORT", "1")
    monkeypatch.setenv("DB_CONNECT_TIMEOUT", "1")
    problem = bind.refusal("0.0.0.0", {"API_TOKEN": ""})
    assert "can't be confirmed" in problem and "refusing to listen on 0.0.0.0" in problem
    assert bind.refusal("0.0.0.0", {"API_TOKEN": "t"}) is None
    assert bind.refusal("127.0.0.1", {"API_TOKEN": ""}) is None


# ---- the password command ----------------------------------------------------------------
def test_set_password_needs_a_terminal_and_a_database(monkeypatch, capsys):
    from backend.api import set_password
    monkeypatch.setattr("sys.stdin", type("Pipe", (), {"isatty": lambda self: False})())
    assert set_password.main([]) == 2
    assert "needs a terminal" in capsys.readouterr().err
    monkeypatch.setattr("sys.stdin", type("Tty", (), {"isatty": lambda self: True})())
    assert set_password.main([]) == 2
    assert "no database configured" in capsys.readouterr().err


def test_set_password_from_stdin_takes_one_line_and_never_an_argument(monkeypatch, capsys):
    from backend.api import set_password
    assert [set_password._one_line(raw) for raw in (
        b"a long password", b"a long password\n", b"\xef\xbb\xbfa long password\r\n",
        b" spaces count \n", b"two\nlines", b"\xff\xfe", b"")] == [
        "a long password", "a long password", "a long password", " spaces count ",
        None, None, ""]
    monkeypatch.setattr("sys.stdin", type("Tty", (), {"isatty": lambda self: True})())
    assert set_password.main(["--stdin"]) == 2                    # it would echo
    assert "leave it out" in capsys.readouterr().err
    for argv in (["a long password"], ["--password", "a long password"], ["--stdin=secret"]):
        with pytest.raises(SystemExit) as refused:
            set_password.main(argv)
        assert refused.value.code == 2
