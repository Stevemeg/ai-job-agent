"""
openapi.py -- the API's OpenAPI document, and the committed copy of it.

    python -m backend.api.openapi            write docs/openapi.json
    python -m backend.api.openapi --check    exit 1 if that file is stale

The web app's TypeScript client is generated from the committed file
(ADR-002 section 2), so an API change shows up in review as a spec diff. CI
runs --check. The output depends only on the code and the pinned FastAPI
and Pydantic: keys are sorted and line endings are LF on every platform.

build() is FastAPI's document plus what FastAPI can't know: every error is
a Problem (problems.py), and which credentials each operation takes.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

from ..auth.sessions import BACKGROUND_HEADER, COOKIE, CSRF_HEADER
from .auth import PUBLIC, SAFE_METHODS

SPEC_FILE = Path(__file__).resolve().parents[2] / "docs" / "openapi.json"
METHODS = ("get", "put", "post", "delete", "patch")

SECURITY_SCHEMES = {
    "sessionCookie": {
        "type": "apiKey", "in": "cookie", "name": COOKIE,
        "description": "The web app's session, set by POST /v1/auth/login. Every request "
                       f"with it counts as activity, except one with {BACKGROUND_HEADER}: 1, "
                       "for what a page fetches by itself after a live update."},
    "csrfToken": {
        "type": "apiKey", "in": "header", "name": CSRF_HEADER,
        "description": "The session's csrf_token. Requests that change something need it "
                       "next to the session cookie."},
    "bearerToken": {
        "type": "http", "scheme": "bearer",
        "description": "API_TOKEN, for scripts and the command line."},
}


def operations(spec: dict):
    """(METHOD, path, operation) for every operation in a spec."""
    for path, item in spec["paths"].items():
        for method in METHODS:
            if method in item:
                yield method.upper(), path, item[method]


def _security(method: str, path: str) -> list[dict]:
    if (method, path) in PUBLIC:
        return []
    session = {"sessionCookie": []} if method in SAFE_METHODS else {
        "sessionCookie": [], "csrfToken": []}
    return [session, {"bearerToken": []}]


def build(app: Any) -> dict:
    """The document FastAPI serves at /openapi.json (cached on the app)."""
    if app.openapi_schema:
        return app.openapi_schema
    from fastapi.openapi.utils import get_openapi
    from .problems import Problem, problem_doc

    spec = get_openapi(title=app.title, version=app.version, description=app.description,
                       openapi_version=app.openapi_version, routes=app.routes)
    components = spec.setdefault("components", {})
    schemas = components.setdefault("schemas", {})
    schema = Problem.model_json_schema(ref_template="#/components/schemas/{model}",
                                       mode="serialization")
    schemas.update(schema.pop("$defs", {}))
    for member in schema["properties"].values():     # absent, never null
        member.pop("default", None)
    schema["required"] = ["type", "title", "status", "detail"]
    schemas["Problem"] = schema
    components["securitySchemes"] = SECURITY_SCHEMES

    seen: set[str] = set()
    for method, path, op in operations(spec):
        if op["operationId"] in seen:
            raise ValueError(f"operationId {op['operationId']!r} is used twice")
        seen.add(op["operationId"])
        op["security"] = _security(method, path)
        responses = op["responses"]
        if "422" in responses:                       # FastAPI's own error shape
            responses["422"] = problem_doc(422)
        if op["security"]:
            responses["401"] = problem_doc(401)
            if method not in SAFE_METHODS:
                responses["403"] = problem_doc(403)
        responses["default"] = problem_doc("default")
    for name in ("HTTPValidationError", "ValidationError"):
        schemas.pop(name, None)
    app.openapi_schema = spec
    return spec


def render(spec: dict) -> str:
    return json.dumps(spec, indent=2, sort_keys=True, ensure_ascii=False) + "\n"


def current() -> str:
    from .app import app
    return render(build(app))


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="python -m backend.api.openapi",
        description="Write the API's OpenAPI document, or check the committed copy.")
    parser.add_argument("--check", action="store_true",
                        help="exit 1 if the committed file is stale; write nothing")
    parser.add_argument("--file", type=Path, default=SPEC_FILE)
    args = parser.parse_args(argv)

    text = current()
    if not args.check:
        args.file.write_bytes(text.encode("utf-8"))         # bytes: LF on Windows too
        print(f"wrote {args.file}")
        return 0
    try:
        # A checkout may have turned LF into CRLF; that is not a stale spec.
        committed = args.file.read_bytes().decode("utf-8").replace("\r\n", "\n")
    except FileNotFoundError:
        committed = ""
    if committed == text:
        print(f"{args.file.name} is up to date")
        return 0
    print(f"{args.file} does not match the API. Run `python -m backend.api.openapi` and "
          "commit the result.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
