"""
problems.py -- one error format for the whole API (ADR-002 section 7).

Every error is application/problem+json (RFC 9457, which replaced RFC 7807
with the same shape and media type):

    {"type": "about:blank", "title": "Conflict", "status": 409,
     "detail": "A scan is already in progress."}

`detail` is always a string. Structured data sits next to it, in top-level
members:

    code            for the few errors a client must tell apart from others
                    with the same status (see ProblemCode)
    errors          a request that fails validation: [{loc, msg, type}]
    flags           an edit the truthfulness validators refused
    application_id  the application a job already has (409)
    ready, checks   GET /readyz when it is not ready (503)

`errors` carries only loc, msg and type. Pydantic also reports `input` (the
submitted value) and `ctx`; echoing those would send a mistyped password
back, so they are dropped here, in the one place that builds the response.

Routers keep raising HTTPException(status, "text"); ProblemError adds
members. A crash is a 500 with a fixed text: the exception goes to the log
(the server prints its traceback), never to the client.
"""
from __future__ import annotations

from http import HTTPStatus
from typing import Any, Literal

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, ConfigDict, Field
from pydantic.json_schema import SkipJsonSchema
from starlette.exceptions import HTTPException

from .schemas import FlaggedText

PROBLEM_JSON = "application/problem+json"
INTERNAL_ERROR = "Internal server error. The server's log has the details."
MAX_ERRORS_IN_DETAIL = 3

# no_password: a login (401) before any password was set on the server.
# csrf: a session's request (403) without its valid CSRF token; the web app
# reads the session again and retries.
ProblemCode = Literal["no_password", "csrf"]


# ---- the shape (documented in the OpenAPI spec) --------------------------------------
class FieldError(BaseModel):
    """One invalid part of a request."""
    loc: list[str | int]           # where: ["body", "version"]
    msg: str
    type: str                      # pydantic's error type: "missing", "int_parsing", ...


class Problem(BaseModel):
    """An error (RFC 9457 problem details)."""
    model_config = ConfigDict(extra="allow")

    type: str = "about:blank"
    title: str = Field(description="The HTTP status in words.")
    status: int
    detail: str = Field(description="What went wrong, for a person to read.")
    code: ProblemCode | SkipJsonSchema[None] = Field(
        None, description="Set where a client must tell this error from others with the same "
                          "status. no_password: no login password is set on the server. csrf: "
                          "the CSRF token is missing or not this session's.")
    errors: list[FieldError] | SkipJsonSchema[None] = Field(
        None, description="A request that failed validation: what was invalid.")
    flags: list[FlaggedText] | SkipJsonSchema[None] = Field(
        None, description="A flagged edit: the claims the validators could not verify, per "
                          "paragraph or project. Resend with acknowledge_flags to keep them.")
    application_id: int | SkipJsonSchema[None] = Field(
        None, description="The application the job already has.")


class ProblemError(HTTPException):
    """An HTTPException whose problem carries extra top-level members."""

    def __init__(self, status_code: int, detail: str, *, headers: dict | None = None,
                 **members: Any):
        super().__init__(status_code, detail, headers=headers)
        self.members = members


def status_title(status: int) -> str:
    try:
        return HTTPStatus(status).phrase
    except ValueError:
        return "Error"


def problem_response(status: int, detail: Any = None, *, headers: Any = None,
                     **members: Any) -> Response:
    if status in (204, 304) or status < 200:                # no body allowed
        return Response(status_code=status, headers=headers)
    title = status_title(status)
    body = {**members, "type": "about:blank", "title": title, "status": status,
            "detail": detail if isinstance(detail, str) and detail else title}
    return JSONResponse(body, status_code=status, headers=headers, media_type=PROBLEM_JSON)


# ---- handlers ------------------------------------------------------------------------
def field_errors(exc: RequestValidationError) -> list[dict]:
    return [{"loc": list(e.get("loc") or ()), "msg": str(e.get("msg") or ""),
             "type": str(e.get("type") or "")} for e in exc.errors()]


def _validation_detail(errors: list[dict]) -> str:
    shown = "; ".join(f"{'.'.join(str(part) for part in e['loc'])}: {e['msg']}"
                      for e in errors[:MAX_ERRORS_IN_DETAIL])
    more = len(errors) - MAX_ERRORS_IN_DETAIL
    return "Invalid request: " + shown + (f"; and {more} more" if more > 0 else "") + "."


async def _http_exception(_request: Request, exc: HTTPException) -> Response:
    return problem_response(exc.status_code, exc.detail, headers=exc.headers,
                            **getattr(exc, "members", {}))


async def _validation_error(_request: Request, exc: RequestValidationError) -> Response:
    errors = field_errors(exc)
    return problem_response(422, _validation_detail(errors), errors=errors)


async def _unhandled(_request: Request, _exc: Exception) -> Response:
    # Starlette re-raises the exception after this response: the server logs
    # its traceback (secrets masked by backend.ops.logs).
    return problem_response(500, INTERNAL_ERROR)


def install(app: FastAPI) -> None:
    app.add_exception_handler(HTTPException, _http_exception)
    app.add_exception_handler(RequestValidationError, _validation_error)
    app.add_exception_handler(Exception, _unhandled)


# ---- OpenAPI -------------------------------------------------------------------------
def problem_doc(status: int | str) -> dict:
    title = "Any other error" if status == "default" else status_title(int(status))
    return {"description": title,
            "content": {PROBLEM_JSON: {"schema": {"$ref": "#/components/schemas/Problem"}}}}


def problems(*statuses: int) -> dict:
    """`responses=` for a route: the errors it answers with (every operation
    also documents its common ones, see openapi.py)."""
    return {status: problem_doc(status) for status in statuses}
