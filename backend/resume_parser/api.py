"""
api.py -- single clean entry point for resume parsing.

WHY: build_candidate_profile() in resume_parser.py hardcodes a relative
"../datasets/..." path that only works from inside backend/. This wrapper
resolves paths via backend.config so callers (Streamlit UI today, FastAPI
tomorrow) can parse a PDF from anywhere without knowing internals.
Existing extractor modules are reused untouched.
"""
from __future__ import annotations

import json
import shutil
from pathlib import Path
from typing import Any

from ..config import SKILLS_DB, PROFILE_FILE
from .text_cleaner import clean_resume_text
from .entity_extractor import extract_name, extract_email, extract_phone
from .education_extractor import extract_education
from .project_extractor import extract_projects
from .experience_extractor import extract_experience


def parse_resume_pdf(pdf_path: str | Path) -> dict:
    """Parse a resume PDF into a candidate profile dict. Pure -- no writes."""
    # PyMuPDF and pandas load here, not at import: save_profile() (the
    # profile editor, PUT /v1/profile) needs neither.
    from .resume_parser import (extract_text_from_pdf, extract_links_from_pdf,
                                classify_links)
    from .skill_extractor import load_skills_database, extract_skills
    raw_text = extract_text_from_pdf(str(pdf_path))
    if raw_text.startswith("Error:"):
        raise ValueError(f"Could not read PDF: {raw_text}")

    cleaned = clean_resume_text(raw_text)
    linkedin, github = classify_links(extract_links_from_pdf(str(pdf_path)))
    skills_df = load_skills_database(str(SKILLS_DB))

    return {
        "name": extract_name(cleaned),
        "email": extract_email(cleaned),
        "phone": extract_phone(cleaned),
        "linkedin": linkedin,
        "github": github,
        "skills": extract_skills(cleaned, skills_df),
        "education": extract_education(cleaned),
        "projects": extract_projects(cleaned),
        # Phase 8: jobs and internships ({title, company, dates, location,
        # bullets}); corrected in Review & Edit or PUT /v1/profile.
        "experience": extract_experience(cleaned),
    }


# What the profile's schema fills in for a skill that doesn't say.
_SKILL_DEFAULTS = {"category": "Other", "domain": "General"}


def _meaning(value: Any) -> Any:
    """`value` without the differences that mean nothing: space around a
    text, the order of keys, and whether an empty field is "", null, [] or
    left out. A list's items all count, empty ones included: removing one
    is an edit the user can see."""
    if isinstance(value, str):
        return value.strip()
    if isinstance(value, dict):
        parts = {k: _meaning(v) for k, v in value.items()}
        return {k: v for k, v in parts.items() if v not in (None, "", [], {})}
    if isinstance(value, list):
        return [_meaning(v) for v in value]
    return value


def same_profile(a: dict, b: dict) -> bool:
    """Whether two profiles say the same."""
    def meaning(profile: dict) -> dict:
        skills = [{**_SKILL_DEFAULTS, **s} if isinstance(s, dict) else s
                  for s in profile.get("skills") or []]
        return _meaning({**profile, "skills": skills})
    return meaning(a) == meaning(b)


def _stored(path: Path) -> dict | None:
    try:
        stored = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):                 # no file, or not readable JSON
        return None
    return stored if isinstance(stored, dict) else None


def save_profile(profile: dict, path: str | Path | None = None) -> Path:
    """Persist a profile, backing up any existing one to <name>.bak first.

    A profile that says the same as the stored one (same_profile) is not
    written. Every job's score belongs to the exact stored profile
    (scoring.profile_hash), so rewriting it in another form would outdate
    them all -- and push the real previous version out of the backup.

    Default path resolves at CALL time (not import time) so tests can
    monkeypatch PROFILE_FILE on this module without touching real data."""
    path = Path(path) if path is not None else Path(PROFILE_FILE)
    stored = _stored(path)
    if stored is not None and same_profile(stored, profile):
        return path
    if path.exists():
        shutil.copy2(path, path.with_suffix(path.suffix + ".bak"))
    with open(path, "w", encoding="utf-8") as f:
        json.dump(profile, f, ensure_ascii=False, indent=4)
    return path
