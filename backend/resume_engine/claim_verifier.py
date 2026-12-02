"""
claim_verifier.py -- the semantic claim check (Phase 7), one LLM call per
document, behind a deterministic guard.

The deterministic validators (validate_tailored, letter_validator) catch
unknown names and numbers. They cannot catch a claim made of ordinary
words: "sub-second latency", "a single Git-based deployment" (the
profile says Docker), "a computer science student" (the degree is
Information Science), "available to start immediately". The Groq run of
2026-11-27 made all four.

verify(kind, items, profile, model) asks the model to list every factual
claim the text makes about the candidate -- skills, tools, metrics, degree,
employers, availability, performance -- and to label each SUPPORTED, with
a verbatim quote from the EVIDENCE (evidence_block(): education,
experience, skills, projects), or UNSUPPORTED.

The model's label is not trusted. The GUARD (guard()) is deterministic:
a SUPPORTED claim stands only if its quote, after truthtext normalization
(dashes, spaces, NFKC), whitespace collapsing and case folding, appears
verbatim in the same evidence block, and every number in the claim is in
the quote (by value). Bullet symbols (and the parser's private-use
characters) are ignored on both sides, so a quote may run across two of a
project's bullets; a quote elided with "..." passes only if every
fragment (3+ characters) appears verbatim, in order. Anything else -- no quote, a quote the evidence
doesn't contain, a missing number, an unknown label -- is UNSUPPORTED,
with the reason recorded. Each claim is kept:

  {"id": "p2" | "r1.3", "claim", "category", "label": final label,
   "model_label", "evidence_quote", "reason"}

Unsupported claims are review flags: they set needs_review and are shown
in the Inbox. Nothing is rewritten or dropped.

Item ids: a letter's paragraphs are p1, p2, ...; a resume's bullets are
r<project>.<bullet> (both 1-based), for the projects whose tailored
bullets the resume uses (a project that fell back to its original bullets
needs no check).
"""
from __future__ import annotations

import json
import re
import unicodedata

from .truthtext import normalize_text, number_values

KINDS = ("resume", "letter")
LABELS = ("SUPPORTED", "UNSUPPORTED")
CATEGORIES = ("skill", "tool", "metric", "degree", "employer", "availability",
              "performance", "other")
# The fake LLM (backend/llm/fake_provider.py) files each prompt by these.
MARKERS = {"resume": "Verify the factual claims about the candidate in these RESUME BULLETS",
           "letter": "Verify the factual claims about the candidate in this COVER LETTER"}


class VerifierOutputError(RuntimeError):
    """The model's answer had no usable claims list (the task retries the node)."""


# ---- the evidence ----------------------------------------------------------------------
def _join(*parts) -> str:
    return ", ".join(str(p).strip() for p in parts if p and str(p).strip())


def evidence_block(profile: dict) -> str:
    """Everything the candidate can truthfully claim, as the text the model
    quotes from and the guard checks quotes against."""
    from .profile_facts import experience_entries, strings as _strings
    lines = ["Education:"]
    for e in profile.get("education") or []:
        lines.append("- " + _join(e.get("degree"), e.get("college"), e.get("years"),
                                  f"CGPA {e['cgpa']}" if e.get("cgpa") else None))
    if len(lines) == 1:
        lines.append("- (none listed)")
    lines.append("Experience (jobs and internships):")
    experience = experience_entries(profile)
    for e in experience:
        lines.append("- " + " | ".join(s for s in _strings(e) if s.strip()))
    if not experience:
        lines.append("- (none listed)")
    lines.append("Skills: " + ", ".join(s["skill"] for s in profile.get("skills") or []))
    lines.append("Projects:")
    for p in profile.get("projects") or []:
        lines.append(f"- {p.get('title', '')}: {' '.join(str(p.get('description', '')).split())}")
    return normalize_text("\n".join(lines))


_BULLETS = frozenset("•◦▪‣∙●")


def _comparable(text: str) -> str:
    """Normalized, bullets and private-use characters dropped, whitespace
    collapsed, case-folded."""
    text = normalize_text(str(text or ""))
    text = "".join(" " if ch in _BULLETS or unicodedata.category(ch) == "Co" else ch
                   for ch in text)
    return " ".join(text.split()).casefold()


def quote_in_evidence(quote: str, evidence: str) -> bool:
    """The guard's verbatim test: the quote (or each "..."-separated
    fragment of it, in order, each 3+ characters) is in the evidence."""
    haystack = _comparable(evidence)
    fragments = [f.strip(" \"'.,;:") for f in _comparable(quote).split("...")]
    fragments = [f for f in fragments if f]
    if not fragments or any(len(f) < 3 for f in fragments):
        return False
    pos = 0
    for fragment in fragments:
        i = haystack.find(fragment, pos)
        if i < 0:
            return False
        pos = i + len(fragment)
    return True


# ---- the items ---------------------------------------------------------------------------
def letter_items(paragraphs: list[str]) -> list[tuple[str, str]]:
    return [(f"p{i}", p) for i, p in enumerate(paragraphs or [], 1)]


def resume_items(resume_content: dict, resume_report: list) -> list[tuple[str, str]]:
    """The bullets of every project whose TAILORED bullets the resume uses
    (the validator passed them); original bullets need no check."""
    ok = {r.get("project") for r in resume_report or [] if r.get("ok")}
    items = []
    for i, project in enumerate((resume_content or {}).get("projects") or [], 1):
        if project.get("title") in ok:
            items += [(f"r{i}.{j}", b) for j, b in enumerate(project.get("bullets") or [], 1)]
    return items


# ---- the call ------------------------------------------------------------------------------
def build_prompt(kind: str, items: list[tuple[str, str]], profile: dict) -> str:
    if kind not in KINDS:
        raise ValueError(f"kind must be one of {KINDS}")
    what = "these RESUME BULLETS" if kind == "resume" else "this COVER LETTER"
    text = "\n".join(f"[{item_id}] {normalize_text(t)}" for item_id, t in items)
    return f"""You are a strict fact-checker. {MARKERS[kind]} against the EVIDENCE.
Return ONLY valid JSON.

EVIDENCE (the only facts known about the candidate):
{evidence_block(profile)}

TEXT TO CHECK ({what}):
{text}

Instructions:
1. List EVERY factual claim the text makes about the candidate: skills, tools,
   metrics and numbers, degree and field of study, employers and work
   experience, availability or start dates, performance / latency / scale, and
   any other fact about what the candidate did, built, achieved or has.
   Split a sentence into separate claims when it makes several.
   Do NOT list statements about the employer or the job ("the team needs Go").
2. Label each claim:
   - "SUPPORTED": the EVIDENCE states it, in the same words or a plain
     rephrasing of them ("real-time AI-assisted medical queries" is supported by
     "real-time AI-assisted medical querying"). evidence_quote is ONE exact,
     verbatim, contiguous quote copied from the EVIDENCE section -- never from
     the TEXT TO CHECK -- that states it (no "...", no joining of passages).
   - "UNSUPPORTED": the EVIDENCE does not state it -- including anything
     inferred, exaggerated, or more specific than the EVIDENCE (an added
     adjective such as "strong", "proven", "fast" or "scalable" is a claim of its
     own). evidence_quote is "".
   A skill, tool, language or technique named anywhere in the EVIDENCE -- the
   Skills line or inside a project -- is SUPPORTED: quote where it is named.
3. A degree or field of study, an employer, availability or a start date, and a
   performance, latency or scale figure are SUPPORTED only if the EVIDENCE states
   that exact fact. Being a student or a recent graduate is SUPPORTED by
   quoting the education years.

Return this exact JSON structure:
{{
  "claims": [
    {{"id": "the [id] of the text it is in", "claim": "the claim, briefly",
     "category": "skill|tool|metric|degree|employer|availability|performance|other",
     "label": "SUPPORTED or UNSUPPORTED",
     "evidence_quote": "verbatim quote from the EVIDENCE, or empty"}}
  ]
}}"""


def guard(claim: dict, evidence: str) -> dict:
    """The deterministic check of one model-labelled claim (see the module
    docstring). Returns the stored record, with the final label."""
    text = str(claim.get("claim") or "").strip()
    quote = str(claim.get("evidence_quote") or "").strip()
    model_label = str(claim.get("label") or "").strip().upper()
    category = str(claim.get("category") or "other").strip().lower()
    record = {"id": str(claim.get("id") or ""), "claim": text,
              "category": category if category in CATEGORIES else "other",
              "model_label": model_label, "evidence_quote": quote}
    if model_label != "SUPPORTED":
        reason = ("the model found no evidence" if model_label == "UNSUPPORTED"
                  else f"unknown label {model_label!r}")
        return {**record, "label": "UNSUPPORTED", "reason": reason}
    if not _comparable(quote).strip(" \"'.,;:"):
        return {**record, "label": "UNSUPPORTED", "reason": "no evidence quote"}
    if not quote_in_evidence(quote, evidence):
        return {**record, "label": "UNSUPPORTED",
                "reason": "the quote is not in the profile (verbatim)"}
    missing = number_values(normalize_text(text)) - number_values(normalize_text(quote),
                                                                  words=True)
    if missing:
        return {**record, "label": "UNSUPPORTED",
                "reason": f"the quote lacks the number(s) {', '.join(sorted(missing))}"}
    return {**record, "label": "SUPPORTED", "reason": "quote found in the profile"}


def verify(kind: str, items: list[tuple[str, str]], profile: dict, model) -> list[dict]:
    """One LLM call: every claim of `items`, labelled and guarded. No items,
    no call. Raises VerifierOutputError on an answer without a claims list."""
    if not items:
        return []
    from .resume_tailor import call_ollama
    result = call_ollama(build_prompt(kind, items, profile), model)
    claims = result.get("claims") if isinstance(result, dict) else None
    if not isinstance(claims, list):
        raise VerifierOutputError(
            f"The claim verifier returned no claims list for the {kind} "
            f"(got {json.dumps(result)[:120]}); the task retries this step.")
    evidence = evidence_block(profile)
    ids = {item_id for item_id, _ in items}
    out = []
    for c in claims:
        if not isinstance(c, dict):
            continue
        record = guard(c, evidence)
        if record["id"] not in ids:
            record["id"] = _closest_id(record["claim"], items) or record["id"]
        out.append(record)
    return out


def _closest_id(claim: str, items) -> str | None:
    """An id the model got wrong: the item whose text shares most words."""
    words = set(re.findall(r"[a-z0-9]+", claim.casefold()))
    best, score = None, 0
    for item_id, t in items:
        n = len(words & set(re.findall(r"[a-z0-9]+", normalize_text(t).casefold())))
        if n > score:
            best, score = item_id, n
    return best


def unsupported(claims) -> list[dict]:
    return [c for c in claims or [] if c.get("label") != "SUPPORTED"]
