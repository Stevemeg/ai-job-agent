"""
profile_facts.py -- the candidate's education and experience as the prompts
state them (Phase 7), and the experience entries the evidence reads.

The drafting prompts get the degree, college and years and the experience
explicitly, so the model never has to infer them (the Groq run of
2026-11-27 called an Information Science student a "computer science
student"). The resume parser doesn't extract experience yet, so it is
usually "none listed".
"""
from __future__ import annotations


def experience_entries(profile: dict) -> list[dict]:
    """The profile's work experience (internships included), as a list of
    dicts. An entry may use any of title/role/position,
    company/organization/employer, duration/dates/years, location and
    description/bullets (a string or a list)."""
    entries = profile.get("experience") or []
    return [e for e in entries if isinstance(e, dict)] if isinstance(entries, list) else []


def strings(value) -> list[str]:
    """Every string in a value (nested lists and dicts flattened)."""
    if isinstance(value, str):
        return [value]
    if isinstance(value, (list, tuple)):
        return [s for v in value for s in strings(v)]
    if isinstance(value, dict):
        return [s for v in value.values() for s in strings(v)]
    return []


def _join(*parts) -> str:
    return ", ".join(str(p).strip() for p in parts if p and str(p).strip())


def education_text(profile: dict) -> str:
    """One line per education entry: degree, college, years (or "none listed")."""
    lines = [f"- {_join(e.get('degree'), e.get('college'), e.get('years'))}"
             for e in profile.get("education") or [] if isinstance(e, dict)]
    lines = [line for line in lines if line != "- "]
    return "\n".join(lines) if lines else "- none listed"


def degree_names(profile: dict) -> list[str]:
    return [str(e["degree"]).strip() for e in profile.get("education") or []
            if isinstance(e, dict) and str(e.get("degree") or "").strip()]


def experience_text(profile: dict) -> str:
    """One line per experience entry, or "none listed (the candidate's
    evidence is their projects)"."""
    lines = ["- " + " | ".join(s.strip() for s in strings(e) if s.strip())
             for e in experience_entries(profile)]
    lines = [line for line in lines if line != "- "]
    return ("\n".join(lines) if lines
            else "- none listed (the candidate's evidence is their projects)")
