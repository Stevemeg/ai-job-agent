"""Resume upload/parse + profile CRUD. Thin adapters only.

Phase 8: the profile carries `experience` (jobs and internships), and
PUT /v1/profile/education and PUT /v1/profile/experience replace just that
list -- the API side of the profile editor. Every PUT needs the API_TOKEN
when one is set."""
from __future__ import annotations

import tempfile
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, UploadFile

from ..auth import require_token
from ..deps import load_profile
from ..problems import problems
from ..schemas import Education, Experience, ParseResult, Profile

router = APIRouter(tags=["profile"])


@router.post("/resumes", response_model=ParseResult, responses=problems(413),
             dependencies=[Depends(require_token)])
async def upload_resume(file: UploadFile):
    """Parse a resume PDF. Saves the profile (backing up any existing one)
    and returns it with parse-confidence so clients can drive a review step."""
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(422, "Only PDF resumes are supported.")
    contents = await file.read()
    if len(contents) > 10 * 1024 * 1024:            # audit fix: size cap
        raise HTTPException(413, "Resume PDF larger than 10 MB.")
    # Heavy import (PyMuPDF/pandas) deferred so the API boots without them.
    from ...resume_parser.api import parse_resume_pdf, save_profile
    from ...analysis.parse_confidence import compute_parse_confidence

    tmp_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".pdf", delete=False) as tmp:
            tmp.write(contents)
            tmp_path = Path(tmp.name)
        profile = parse_resume_pdf(tmp_path)
    except ValueError as exc:
        raise HTTPException(422, str(exc))
    finally:
        if tmp_path:
            tmp_path.unlink(missing_ok=True)

    save_profile(profile)
    return {"profile": profile,
            "parse_confidence": compute_parse_confidence(profile)}


@router.get("/profile", response_model=Profile, responses=problems(404))
def get_profile():
    return load_profile()


@router.put("/profile", response_model=Profile, dependencies=[Depends(require_token)])
def put_profile(profile: Profile):
    """Save a user-corrected profile (the API equivalent of Review & Edit)."""
    from ...resume_parser.api import save_profile
    data = profile.model_dump()
    save_profile(data)
    return data


def _replace(key: str, items: list) -> dict:
    from ...resume_parser.api import save_profile
    profile = load_profile()                       # 404 before any resume
    profile[key] = [item.model_dump() for item in items]
    save_profile(profile)                          # every other key as it was
    return profile


@router.put("/profile/education", response_model=Profile, responses=problems(404),
            dependencies=[Depends(require_token)])
def put_education(education: list[Education]):
    """Replace the profile's education entries (add one, correct one)."""
    return _replace("education", education)


@router.put("/profile/experience", response_model=Profile, responses=problems(404),
            dependencies=[Depends(require_token)])
def put_experience(experience: list[Experience]):
    """Replace the profile's jobs and internships ({title, company, dates,
    location, bullets}). The drafting prompts, the validators and the claim
    verifier read them; the resume renders them as written."""
    return _replace("experience", experience)
