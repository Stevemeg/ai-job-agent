"""
limits.py -- the largest request body the API reads.

FastAPI reads a request's body before it runs the dependencies, so an
upload is received before the credentials are checked. This caps what a
caller without credentials can make the API receive and spool. The one
large body is a resume (10 MB, api/routers/profile.py) plus its multipart
framing. Over the cap: 413, as a problem like every other error.
"""
from __future__ import annotations

from starlette.exceptions import HTTPException

from .problems import problem_response

MAX_BODY_BYTES = 11 * 1024 * 1024
TOO_LARGE = f"The request body is larger than {MAX_BODY_BYTES // (1024 * 1024)} MB."


class BodyLimitMiddleware:
    def __init__(self, app, max_bytes: int = MAX_BODY_BYTES):
        self.app, self.max_bytes = app, max_bytes

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        declared = dict(scope["headers"]).get(b"content-length", b"")
        if declared.isdigit() and int(declared) > self.max_bytes:
            return await problem_response(413, TOO_LARGE)(scope, receive, send)
        received = 0

        async def counted():
            nonlocal received
            message = await receive()
            received += len(message.get("body", b""))
            if received > self.max_bytes:                   # a chunked body
                raise HTTPException(413, TOO_LARGE)
            return message

        await self.app(scope, counted, send)
