"""Phase 8 B.6: GROQ_API_KEY, API_TOKEN and the Gmail tokens never appear
in a log line -- not on the normal paths, and not when a service echoes a
secret back in an error -- in either log format; and the API refuses to
listen beyond localhost without API_TOKEN."""
import io
import json
import logging
import time
from pathlib import Path

import pytest

from backend.ops import logs

GROQ_KEY = "gsk_" + "Q" * 20 + "SECRETgroqKEY" + "7" * 19          # a key's shape
API_TOKEN = "tok-SECRET-api-token-0123456789"
ACCESS = "ya29.SECRETaccessTOKEN-abcdefghijklmnop"
REFRESH = "1//0gSECRETrefreshTOKEN-abcdefghijklmnop"
CLIENT_SECRET = "GOCSPX-SECRETclientSECRET123"
SECRETS = (GROQ_KEY, API_TOKEN, ACCESS, REFRESH, CLIENT_SECRET)


@pytest.fixture
def captured(monkeypatch):
    """Every log record (DEBUG and up, every logger) in both formats."""
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    monkeypatch.setenv("API_TOKEN", API_TOKEN)
    root = logging.getLogger()
    saved = (list(root.handlers), root.level)
    json_buf, text_buf = io.StringIO(), io.StringIO()
    logs.configure("DEBUG", "json", stream=json_buf)
    text_handler = logging.StreamHandler(text_buf)
    text_handler.setFormatter(logs.TextFormatter())
    root.addHandler(text_handler)
    for name in ("urllib3", "requests", "httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.DEBUG)
    yield lambda: json_buf.getvalue() + text_buf.getvalue()
    for h in list(root.handlers):
        root.removeHandler(h)
    for h in saved[0]:
        root.addHandler(h)
    root.setLevel(saved[1])


def _assert_clean(output: str):
    for secret in SECRETS:
        assert secret not in output, f"a secret leaked into the logs: {secret[:8]}..."


class _Resp:
    def __init__(self, status, body=None, text="", headers=None):
        self.status_code, self._body, self.text = status, body or {}, text
        self.headers = headers or {}

    def json(self):
        return self._body


def test_groq_calls_and_errors_never_log_the_key(captured, monkeypatch):
    import requests
    from backend.llm import groq_provider
    from backend.llm.provider import LLMRateLimitedError, LLMUnavailableError
    monkeypatch.setenv("GROQ_TPM", "0")
    provider = groq_provider.GroqProvider(GROQ_KEY)
    sent = []
    answers = iter([
        _Resp(200, {"choices": [{"message": {"content": '{"ok": true}'}}],
                    "usage": {"prompt_tokens": 5, "completion_tokens": 3,
                              "total_tokens": 8}}),
        _Resp(401, text="invalid api key"),
        _Resp(429, text="Rate limit reached. Please try again in 1.5s.",
              headers={"retry-after": "2"}),
        # A misbehaving proxy that echoes the request headers back:
        _Resp(502, text=f"bad gateway; you sent Authorization: Bearer {GROQ_KEY}"),
    ])

    def fake_post(url, json=None, timeout=None, headers=None):
        sent.append(headers["Authorization"])
        logging.getLogger("urllib3.connectionpool").debug("POST %s headers=%s", url, headers)
        return next(answers)
    monkeypatch.setattr(requests, "post", fake_post)
    log = logging.getLogger("backend.worker")
    assert provider.generate("Extract requirements from this Job Description:\nx") == {"ok": True}
    for expected in (LLMUnavailableError, LLMRateLimitedError, RuntimeError):
        with pytest.raises(expected) as caught:
            provider.generate("prompt")
        log.exception("task 7 (application) attempt 1/3 raised %s", caught.value)
    assert sent == [f"Bearer {GROQ_KEY}"] * 4          # the key was really used
    output = captured()
    _assert_clean(output)
    assert "[REDACTED]" in output                       # the echoes were caught


def test_api_requests_with_and_without_the_token_never_log_it(captured):
    from fastapi.testclient import TestClient
    from backend.api.app import app
    c = TestClient(app)
    assert c.post("/v1/agent/runs", headers={"Authorization": "Bearer wrong"}).status_code == 401
    r = c.post("/v1/agent/runs", headers={"Authorization": f"Bearer {API_TOKEN}"})
    assert r.status_code in (409, 503)                    # past auth
    logging.getLogger("backend.api").warning("auth header was %s", f"Bearer {API_TOKEN}")
    _assert_clean(captured())


def test_gmail_token_refresh_and_its_errors_never_log_the_tokens(captured, tmp_path,
                                                                  monkeypatch):
    from backend.integrations import gmail_auth
    client = tmp_path / "client.json"
    client.write_text(json.dumps({"installed": {"client_id": "id.apps.example",
                                                "client_secret": CLIENT_SECRET}}),
                      encoding="utf-8")
    token = tmp_path / "token.json"
    token.write_text(json.dumps({"access_token": "ya29.OLDtokenOLDtokenOLD",
                                 "refresh_token": REFRESH, "scope": gmail_auth.SCOPE,
                                 "expires_at": time.time() - 10}), encoding="utf-8")
    monkeypatch.setenv("GMAIL_CREDENTIALS_FILE", str(client))
    monkeypatch.setenv("GMAIL_TOKEN_FILE", str(token))

    class Http:
        def __init__(self, answers):
            self.answers = iter(answers)

        def post(self, url, data=None, timeout=None):
            logging.getLogger("urllib3.connectionpool").debug("POST %s data=%s", url, data)
            return next(self.answers)

        def request(self, method, url, headers=None, **kw):
            logging.getLogger("urllib3.connectionpool").debug("%s %s %s", method, url, headers)
            return _Resp(200, {"drafts": []})

    session = gmail_auth._BearerSession(Http([_Resp(200, {"access_token": ACCESS,
                                                          "expires_in": 3600})]))
    session.request("GET", "https://gmail.googleapis.com/gmail/v1/users/me/drafts")
    assert json.loads(token.read_text(encoding="utf-8"))["access_token"] == ACCESS
    # Google refusing the refresh, with the refresh token echoed in its body:
    token.write_text(json.dumps({"access_token": ACCESS, "refresh_token": REFRESH,
                                 "scope": gmail_auth.SCOPE, "expires_at": 0}),
                     encoding="utf-8")
    failing = gmail_auth._BearerSession(Http([_Resp(400, text=f"invalid_grant {REFRESH}")]))
    with pytest.raises(gmail_auth.GmailAuthError) as caught:
        failing.request("GET", "https://gmail.googleapis.com/gmail/v1/users/me/drafts")
    logging.getLogger("backend.agent.application_graph").error("email_draft failed: %s",
                                                               caught.value)
    output = captured()
    _assert_clean(output)
    assert "[REDACTED]" in output


def test_redact_masks_env_secrets_registered_values_and_token_shapes(monkeypatch):
    monkeypatch.setenv("API_TOKEN", API_TOKEN)
    monkeypatch.setenv("DATABASE_URL", "postgresql+psycopg2://app:S3cretPassw0rd@db:5432/x")
    logs.register_secret("my-registered-secret")
    out = logs.redact(f"{API_TOKEN} / Bearer abcdefgh12345 / {GROQ_KEY} / {ACCESS} / {REFRESH}"
                      " / postgresql://u:pw123456@h/db / my-registered-secret / S3cretPassw0rd")
    for leaked in (API_TOKEN, "abcdefgh12345", GROQ_KEY, ACCESS, REFRESH, "pw123456",
                   "my-registered-secret", "S3cretPassw0rd"):
        assert leaked not in out
    assert logs.redact("nothing to hide here") == "nothing to hide here"
    logs.register_secret("abc")                         # too short to be a secret
    assert logs.redact("abc") == "abc"


def test_the_worker_stores_task_errors_with_secrets_masked(monkeypatch):
    from backend.worker import _format_error
    monkeypatch.setenv("GROQ_API_KEY", GROQ_KEY)
    try:
        raise RuntimeError(f"proxy echoed Authorization: Bearer {GROQ_KEY}")
    except RuntimeError as exc:
        stored = _format_error(exc)
    assert GROQ_KEY not in stored and "RuntimeError: proxy echoed" in stored


# ---- the bind guard ----------------------------------------------------------------------
@pytest.mark.parametrize("host, token, refused", [
    ("127.0.0.1", "", False), ("localhost", "", False), ("::1", "", False),
    ("127.0.0.53", "", False), ("0.0.0.0", "", True), ("::", "", True),
    ("192.168.1.20", "", True), ("api.example.com", "", True),
    ("0.0.0.0", API_TOKEN, False), (None, "", False),
])
def test_only_localhost_binds_without_a_token(host, token, refused):
    from backend.api.bind import refusal
    assert (refusal(host, {"API_TOKEN": token}) is not None) is refused


def test_the_launcher_refuses_before_starting_uvicorn(monkeypatch, capsys):
    import sys
    from types import SimpleNamespace
    from backend.api import __main__ as launcher
    started = []
    # A stand-in uvicorn (CI's install has none): run() records the host.
    monkeypatch.setitem(sys.modules, "uvicorn",
                        SimpleNamespace(run=lambda *a, **kw: started.append(kw["host"])))
    root = logging.getLogger()
    saved = list(root.handlers)
    try:
        monkeypatch.delenv("API_TOKEN", raising=False)
        assert launcher.main(["--host", "0.0.0.0"]) == launcher.EXIT_REFUSED
        assert "refusing to listen on 0.0.0.0" in capsys.readouterr().err
        assert started == []
        assert launcher.main(["--host", "127.0.0.1"]) == 0
        monkeypatch.setenv("API_TOKEN", API_TOKEN)
        assert launcher.main(["--host", "0.0.0.0"]) == 0
        assert started == ["127.0.0.1", "0.0.0.0"]
    finally:
        for h in list(root.handlers):
            root.removeHandler(h)
        for h in saved:
            root.addHandler(h)


def test_a_direct_uvicorn_run_on_0000_fails_at_startup(monkeypatch):
    from fastapi.testclient import TestClient
    from backend.api.app import app
    from backend.api.bind import host_from_argv
    assert host_from_argv(["uvicorn", "backend.api.app:app", "--host", "0.0.0.0"], {}) == "0.0.0.0"
    assert host_from_argv(["uvicorn", "x", "--host=10.0.0.5"], {}) == "10.0.0.5"
    assert host_from_argv(["uvicorn", "x"], {"UVICORN_HOST": "0.0.0.0"}) == "0.0.0.0"
    monkeypatch.delenv("API_TOKEN", raising=False)
    monkeypatch.setattr("sys.argv", ["uvicorn", "backend.api.app:app", "--host", "0.0.0.0"])
    with pytest.raises(RuntimeError, match="refusing to listen on 0.0.0.0"):
        with TestClient(app):                           # runs the lifespan
            pass
    monkeypatch.setenv("API_TOKEN", API_TOKEN)
    with TestClient(app) as c:
        assert c.get("/healthz").status_code == 200


def test_compose_accepts_a_password_instead_of_the_token_and_binds_loopback():
    """The token is optional; the launcher refuses when neither is there."""
    yaml = pytest.importorskip("yaml")
    compose = Path(__file__).resolve().parents[1] / "docker-compose.yml"
    services = yaml.safe_load(compose.read_text(encoding="utf-8"))["services"]
    assert services["api"]["environment"]["API_TOKEN"] == "${API_TOKEN:-}"
    assert services["api"]["command"].startswith("python -m backend.api ")
    for name, service in services.items():
        for port in service.get("ports") or []:
            assert port.startswith("127.0.0.1:"), (name, port)


def test_compose_trusts_only_caddys_fixed_address_and_keeps_it_from_the_database():
    yaml = pytest.importorskip("yaml")
    compose = Path(__file__).resolve().parents[1] / "docker-compose.yml"
    services = yaml.safe_load(compose.read_text(encoding="utf-8"))["services"]
    address = services["web"]["networks"]["edge"]["ipv4_address"]
    assert services["api"]["environment"]["TRUSTED_PROXIES"] == f"${{TRUSTED_PROXIES:-{address}}}"
    assert list(services["web"]["networks"]) == ["edge"]
    assert [name for name, service in services.items()
            if "edge" in (service.get("networks") or [])] == ["api", "web"]


def test_compose_gives_the_api_and_the_worker_the_same_shared_settings():
    """The API shows what the worker acts on (locations, the token budget),
    and the worker deletes the sessions the API considers expired."""
    yaml = pytest.importorskip("yaml")
    compose = Path(__file__).resolve().parents[1] / "docker-compose.yml"
    services = yaml.safe_load(compose.read_text(encoding="utf-8"))["services"]
    api, worker = services["api"]["environment"], services["worker"]["environment"]
    for name in ("AGENT_LOCATIONS", "AGENT_ACCEPT_GLOBAL_REMOTE", "AGENT_DAILY_TOKEN_BUDGET",
                 "AGENT_FOLLOW_UP_DAYS", "SESSION_IDLE_HOURS", "SESSION_MAX_DAYS"):
        assert api[name] == worker[name], name


# ---- the login ----------------------------------------------------------------------------
def test_session_ids_csrf_tokens_password_hashes_and_password_fields_are_masked():
    from backend.auth import sessions
    session_id = sessions.ID_PREFIX + "A" * 43
    csrf = sessions.csrf_token(session_id)
    argon = "$argon2id$v=19$m=65536,t=3,p=4$c29tZXNhbHQ$aGFzaGhhc2hoYXNo"
    out = logs.redact(f"cookie aja_session={session_id}; X-CSRF-Token: {csrf}; {argon}; "
                      '{"password": "correct horse \\" battery", "next": "/jobs"} '
                      "{'password': 'correct horse battery'}")
    for leaked in (session_id, "AAAA", csrf[4:], "aGFzaGhh", "horse", "battery"):
        assert leaked not in out, leaked
    assert '"next": "/jobs"' in out


@pytest.mark.db
def test_logins_never_log_the_password_the_session_or_the_csrf_token(captured, browser):
    """Every way a login can go, with SQLAlchemy logging its statements and
    parameters, and with uvicorn-style and careless request logging."""
    from conftest import TEST_PASSWORD, log_in
    for name in ("sqlalchemy.engine", "sqlalchemy.pool"):
        logging.getLogger(name).setLevel(logging.DEBUG)
    try:
        c = browser()
        wrong = "hunter2-hunter2-hunter2"
        assert log_in(c, wrong).status_code == 401
        malformed = c.post("/v1/auth/login", content=b'{"password": "' + wrong.encode())
        assert malformed.status_code == 422
        r = log_in(c)
        assert r.status_code == 200
        session_id, csrf = c.cookies["aja_session"], r.json()["csrf_token"]
        logging.getLogger("backend.api").warning("request headers: %s", dict(r.request.headers))
        logging.getLogger("backend.api").warning("request body: %s", r.request.content.decode())
        assert c.get("/v1/auth/session").status_code == 200
        c.headers["X-CSRF-Token"] = csrf + "x"
        refused = c.post("/v1/auth/logout")
        assert refused.status_code == 403
        logging.getLogger("backend.api").warning("request headers: %s",
                                                 dict(refused.request.headers))
        c.headers["X-CSRF-Token"] = csrf
        assert c.post("/v1/auth/logout").status_code == 204
    finally:
        for name in ("sqlalchemy.engine", "sqlalchemy.pool"):
            logging.getLogger(name).setLevel(logging.NOTSET)
    output = captured()
    _assert_clean(output)
    assert "auth_sessions" in output and "login failed from 203.0.113.7" in output
    for secret in (TEST_PASSWORD, wrong, session_id, csrf, "$argon2id$v="):
        assert secret not in output, secret[:12]
