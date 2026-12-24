"""Resume upload/parse + profile CRUD. Thin adapters only.

Phase 8: the profile carries `experience` (jobs and internships), and
PUT /v1/profile/education and PUT /v1/profile/experience replace just that
list -- the API side of the profile editor.

v3: every answer that carries the profile has its version in the ETag
header. A PUT that sends it back in If-Match is refused (412) when the
profile is another one by then, so two tabs can't undo each other's saves.
Without the header the last save wins, as before (scripts)."""
from __future__ import annotations

import re
import tempfile
import threading
from pathlib import Path
from typing import Annotated, Any, Callable

from fastapi import APIRouter, Header, HTTPException, Response, UploadFile

from ..deps import load_profile, profile_if_any
from ..problems import problems
from ..schemas import Education, Experience, ParseResult, Profile

router = APIRouter(tags=["profile"])

MAX_RESUME_BYTES = 10 * 1024 * 1024
# A PDF starts with this; readers accept some bytes before it, within the
# first 1024.
PDF_SIGNATURE = b"%PDF-"
# PyMuPDF must not run in two threads at once.
_parsing = threading.Lock()
# A save reads the stored profile, checks its version and writes the new one:
# one step, with nobody else's in between.
_saving = threading.Lock()

# javascript:, data:, mailto: ... An address without a scheme is as good as
# it was (scripts send linkedin.com/in/...).
_OTHER_SCHEME = re.compile(r"\s*(?!https?:)[a-z][a-z0-9+-]*:", re.IGNORECASE)

_ETAG = {200: {"headers": {"ETag": {
    "description": "The version of this profile. Send it back in If-Match to save only "
                   "if nobody else did in the meantime.",
    "schema": {"type": "string"}}}}}
IfMatch = Annotated[str | None, Header(
    description="Save only if this is still the profile's ETag, else 412. Without it the "
                "last save wins.")]


def _version(profile: dict) -> str:
    from ...services.scoring import profile_hash
    return f'"{profile_hash(profile)[:32]}"'


def _save(response: Response, change: Callable[[], dict], if_match: str | None = None) -> dict:
    """Store what `change` returns, unless If-Match names an older profile."""
    from ...resume_parser.api import save_profile
    with _saving:
        if if_match is not None:
            stored = profile_if_any()
            wanted = {tag.strip() for tag in if_match.split(",")}
            if stored is None or not wanted & {"*", _version(stored)}:
                raise HTTPException(412, "The profile was changed since you read it. Read it "
                                         "again, and save your changes on top of it.")
        profile = change()
        save_profile(profile)
        # Of what is stored: saving the same again doesn't rewrite the file.
        response.headers["ETag"] = _version(profile_if_any() or profile)
    return profile


@router.post("/resumes", response_model=ParseResult, responses={**_ETAG, **problems(413)})
def upload_resume(file: UploadFile, response: Response):
    """Parse a resume PDF. Saves the profile (backing up any existing one)
    and returns it with parse-confidence so clients can drive a review step.
    A file without skills, projects and experience is a 422, and the profile
    stays as it was."""
    # Not async: this runs in a worker thread, so a slow parse holds up
    # nobody else's request.
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(422, "Only PDF resumes are supported.")
    contents = file.file.read(MAX_RESUME_BYTES + 1)
    if len(contents) > MAX_RESUME_BYTES:
        raise HTTPException(413, "Resume PDF larger than 10 MB.")
    if PDF_SIGNATURE not in contents[:1024]:
        raise HTTPException(422, "This file is not a PDF, whatever its name says.")
    from ...analysis.parse_confidence import compute_parse_confidence
    with _parsing:
        parsed = _parse(contents)
    if not any(parsed.get(part) for part in ("skills", "projects", "experience")):
        # Most likely pictures of text. It must not replace a real profile.
        raise HTTPException(422, "No skills, projects or experience were found in this file. "
                                 "A scanned resume is a picture: upload one with real text.")
    profile = _save(response, lambda: parsed)
    return {"profile": profile, "parse_confidence": compute_parse_confidence(profile)}


def _parse(contents: bytes) -> dict:
    # Heavy import (PyMuPDF/pandas) deferred so the API boots without them.
    from ...resume_parser.api import parse_resume_pdf

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp.write(contents)
            tmp_path = Path(tmp.name)
        return parse_resume_pdf(tmp_path)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    finally:
        if tmp_path:
            tmp_path.unlink(missing_ok=True)


@router.get("/profile", response_model=Profile, responses={**_ETAG, **problems(404)})
def get_profile(response: Response):
    with _saving:                                  # never half of a save
        profile = load_profile()
    response.headers["ETag"] = _version(profile)
    return profile


@router.put("/profile", response_model=Profile, responses={**_ETAG, **problems(412)})
def put_profile(profile: Profile, response: Response, if_match: IfMatch = None):
    """Save a user-corrected profile (the API equivalent of Review & Edit)."""
    for field in ("linkedin", "github"):
        if _OTHER_SCHEME.match(getattr(profile, field) or ""):
            raise HTTPException(422, f"The {field} link has to start with https:// or http://.")
    return _save(response, profile.model_dump, if_match)


def _with(key: str, items: list) -> Callable[[], dict]:
    """The stored profile with this list, and every other key as it is.
    404 before any resume."""
    def change() -> dict[str, Any]:
        return {**load_profile(), key: [item.model_dump() for item in items]}
    return change


@router.put("/profile/education", response_model=Profile, responses={**_ETAG, **problems(404, 412)})
def put_education(education: list[Education], response: Response, if_match: IfMatch = None):
    """Replace the profile's education entries (add one, correct one)."""
    return _save(response, _with("education", education), if_match)


@router.put("/profile/experience", response_model=Profile,
            responses={**_ETAG, **problems(404, 412)})
def put_experience(experience: list[Experience], response: Response, if_match: IfMatch = None):
    """Replace the profile's jobs and internships ({title, company, dates,
    location, bullets}). The drafting prompts, the validators and the claim
    verifier read them; the resume renders them as written."""
    return _save(response, _with("experience", experience), if_match)
