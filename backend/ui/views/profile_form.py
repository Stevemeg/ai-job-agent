"""
profile_form.py -- the profile editor's education and experience rows
(Phase 8), without Streamlit so they are testable anywhere.

Review & Edit shows every education and experience entry plus one blank
row to add another; a row left empty is dropped on save. Experience rows
are {title, company, dates, location, bullets} (the parser's shape, the
same as PUT /v1/profile/experience), with the bullets edited one per line.
"""
from __future__ import annotations

from backend.resume_engine.profile_facts import experience_entries, experience_fields

EDUCATION_FIELDS = ("degree", "college", "years", "cgpa")
EXPERIENCE_FIELDS = ("title", "company", "dates", "location")


def _text(value) -> str:
    return " ".join(str(value).split()) if value is not None else ""


def education_rows(profile: dict) -> list[dict]:
    """Every education entry (as strings) and one blank row."""
    rows = [{f: _text(e.get(f)) for f in EDUCATION_FIELDS}
            for e in profile.get("education") or [] if isinstance(e, dict)]
    return rows + [{f: "" for f in EDUCATION_FIELDS}]


def education_from_form(rows: list[dict]) -> list[dict]:
    """The entries to save: rows with anything filled in, in the
    profile's education shape."""
    out = []
    for row in rows:
        entry = {f: _text(row.get(f)) for f in ("college", "degree", "cgpa", "years")}
        if any(entry.values()):
            out.append(entry)
    return out


def experience_rows(profile: dict) -> list[dict]:
    """Every experience entry ({title, company, dates, location,
    bullets_text}) and one blank row."""
    rows = []
    for e in experience_entries(profile):
        fields = experience_fields(e)
        rows.append({**{f: fields[f] for f in EXPERIENCE_FIELDS},
                     "bullets_text": "\n".join(fields["bullets"])})
    return rows + [{**{f: "" for f in EXPERIENCE_FIELDS}, "bullets_text": ""}]


def experience_from_form(rows: list[dict]) -> list[dict]:
    """The entries to save: one bullet per non-empty line (a leading "•"
    or "-" dropped); a row without title, company or bullets is dropped."""
    out = []
    for row in rows:
        bullets = [_text(line).lstrip("•-").strip()
                   for line in str(row.get("bullets_text") or "").splitlines()]
        entry = {**{f: _text(row.get(f)) for f in EXPERIENCE_FIELDS},
                 "bullets": [b for b in bullets if b]}
        if entry["title"] or entry["company"] or entry["bullets"]:
            out.append(entry)
    return out
