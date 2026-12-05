"""
profile_facts.py -- the candidate's education and experience as the prompts
state them (Phase 7), and the experience entries the evidence reads.

The drafting prompts get the degree, college and years and the experience
explicitly, so the model never has to infer them (the Groq run of
2026-11-27 called an Information Science student a "computer science
student"). Since Phase 8 the resume parser extracts experience entries
({"title", "company", "dates", "location", "bullets"}), and the profile
editor (Review & Edit, PUT /v1/profile) adds or corrects them.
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


_HEADER_KEYS = (("title", "role", "position"),
                ("company", "organization", "organisation", "employer"),
                ("dates", "duration", "years"), ("location",))
_BULLET_KEYS = ("bullets", "description", "highlights", "responsibilities")


def experience_bullets(entry: dict) -> list[str]:
    """An entry's bullets: a "bullets" list (the parser's and the
    editor's), or a description string with "•" separators."""
    out = []
    for key in _BULLET_KEYS:
        for s in strings(entry.get(key)):
            out += [" ".join(b.split()) for b in s.split("•") if b.strip()]
    return out


def experience_fields(entry: dict) -> dict:
    """An entry in the parser's shape, whatever keys it used: {"title",
    "company", "dates", "location", "bullets"} (missing fields "")."""
    out = {}
    for name, keys in zip(("title", "company", "dates", "location"), _HEADER_KEYS):
        out[name] = next((" ".join(entry[k].split()) for k in keys
                          if isinstance(entry.get(k), str) and entry[k].strip()), "")
    out["bullets"] = experience_bullets(entry)
    return out


def experience_line(entry: dict) -> str:
    """One experience entry as one line: "Title | Company | Dates |
    Location" (then any other text fields), and its bullets after a colon,
    each after a "•" -- so the claim verifier reads each bullet as its own
    evidence item (Phase 8)."""
    header, used = [], set()
    for keys in _HEADER_KEYS:
        for key in keys:
            value = entry.get(key)
            if isinstance(value, str) and value.strip():
                header.append(" ".join(value.split()))
                used.add(key)
                break
    used.update(_BULLET_KEYS)
    header += [" ".join(s.split()) for k, v in entry.items() if k not in used
               for s in strings(v) if s.strip()]
    bullets = experience_bullets(entry)
    line = " | ".join(header)
    if bullets:
        line = (line + ": " if line else "") + " ".join(f"• {b}" for b in bullets)
    return line


def experience_text(profile: dict) -> str:
    """One line per experience entry (experience_line), or "none listed
    (the candidate's evidence is their projects)"."""
    lines = ["- " + experience_line(e) for e in experience_entries(profile)]
    lines = [line for line in lines if line != "- "]
    return ("\n".join(lines) if lines
            else "- none listed (the candidate's evidence is their projects)")
