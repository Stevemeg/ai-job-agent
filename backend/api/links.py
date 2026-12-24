"""
links.py -- links from job postings, before a client turns one into <a>.

Postings come from third parties. An apply_link leaves the API only if it
is http(s): "javascript:..." and the like become null, in every response
(ADR-002, security notes).
"""
from __future__ import annotations

import re
from typing import Annotated, Any, Optional

from pydantic import BeforeValidator

# A host must follow. No control characters: browsers drop tabs and newlines
# from a URL, so they could hide what it really is.
_HTTP = re.compile(r"(?i)https?://[^\x00-\x20\x7f\\/?#]+[^\x00-\x1f\x7f]*")


def http_link(value: Any) -> str | None:
    """`value` if it is an http(s) URL, else None."""
    if not isinstance(value, str):
        return None
    value = value.strip()
    return value if _HTTP.fullmatch(value) else None


def with_safe_links(value: Any) -> Any:
    """A copy of free-form JSON (an application's packet) in which every
    "apply_link" went through http_link()."""
    if isinstance(value, dict):
        return {k: http_link(v) if k == "apply_link" else with_safe_links(v)
                for k, v in value.items()}
    if isinstance(value, list):
        return [with_safe_links(v) for v in value]
    return value


HttpLink = Annotated[Optional[str], BeforeValidator(http_link)]
