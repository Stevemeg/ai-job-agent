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
characters) are ignored on both sides, so a contiguous quote may run
across two of a project's bullets. A quote elided with "..." passes only
if every fragment (3+ characters) appears verbatim, in order, inside ONE
evidence item (evidence_items(): one bullet, one sentence, or one line
such as the education entry or the Skills line), so "Reduced ... latency"
can't stitch a claim together from two unrelated bullets (Phase 8).
Finally (Phase 8), the CLAIM's own text goes through the cover-letter
term validator (letter_validator.validate_letter_paragraph) against the
evidence: a claim that names a tool, product or company the profile
doesn't is UNSUPPORTED even when its quote is real ("sub-second latency
with Kafka" quoted from "Reduced ... latency"). The target company is not
such a name. Anything else -- no quote, a quote the evidence doesn't
contain, a missing number, an unverified name, an unknown label -- is
UNSUPPORTED, with the reason recorded. Each claim is kept:

  {"id": "p2" | "r1.3", "claim", "category", "label": final label,
   "model_label", "evidence_quote", "reason"}

Unsupported claims are review flags: they set needs_review and are shown
in the Inbox. Nothing is rewritten or dropped.

Statements of intent or motivation ("I will apply...", "I am eager to...",
"I look forward to...") are not claims (Phase 8 D0: they were the largest
group of false review flags in the Phase 8 measurement), but a fact inside
one is, and availability or a start date always is.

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
    from .profile_facts import experience_entries, experience_line
    lines = ["Education:"]
    for e in profile.get("education") or []:
        lines.append("- " + _join(e.get("degree"), e.get("college"), e.get("years"),
                                  f"CGPA {e['cgpa']}" if e.get("cgpa") else None))
    if len(lines) == 1:
        lines.append("- (none listed)")
    lines.append("Experience (jobs and internships):")
    experience = experience_entries(profile)
    for e in experience:
        lines.append("- " + experience_line(e))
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


_ITEM_SPLIT = re.compile("[" + "".join(sorted(_BULLETS)) + "-]")
# A sentence ends at . ! ? after a lower-case letter, a digit or a closing
# bracket, before an upper-case start: "B.E. Information" and "Llama 3.1"
# stay whole.
_SENTENCE_SPLIT = re.compile(r"(?<=[a-z0-9)%+\]][.!?])\s+(?=[A-Z(\"'])")


def evidence_items(evidence: str) -> list[str]:
    """The evidence block cut into items, comparable form: each line
    (an education or experience entry, the Skills line, a project), each
    bullet of a line, and each sentence of a bullet. An elided quote's
    fragments must all come from one of them."""
    items = []
    for line in normalize_text(str(evidence or "")).splitlines():
        for piece in _ITEM_SPLIT.split(line):
            for sentence in _SENTENCE_SPLIT.split(piece):
                item = _comparable(sentence).strip(" -:")
                if item:
                    items.append(item)
    return items


def _in_order(fragments: list[str], haystack: str) -> bool:
    pos = 0
    for fragment in fragments:
        i = haystack.find(fragment, pos)
        if i < 0:
            return False
        pos = i + len(fragment)
    return True


def quote_in_evidence(quote: str, evidence: str) -> bool:
    """The guard's verbatim test: the quote is in the evidence; or, elided
    with "...", every fragment (3+ characters) is, in order, inside ONE
    evidence item (evidence_items())."""
    fragments = [f.strip(" \"'.,;:") for f in _comparable(quote).split("...")]
    fragments = [f for f in fragments if f]
    if not fragments or any(len(f) < 3 for f in fragments):
        return False
    if len(fragments) == 1:
        return fragments[0] in _comparable(evidence)
    return any(_in_order(fragments, item) for item in evidence_items(evidence))


def unverified_names(claim: str, evidence: str, targets=()) -> list[str]:
    """The tools, products and companies the claim's text names that the
    evidence doesn't (the cover-letter term validator, Phase 6/7 rules;
    the target company's names are not flagged)."""
    from .letter_validator import validate_letter_paragraph
    return validate_letter_paragraph(claim, evidence, (),
                                     target_company=list(targets or ()))["flagged_terms"]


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
   Do NOT list statements of intent, motivation or interest -- what the
   candidate will, would, hopes to or wants to do, is eager or excited to do,
   or looks forward to ("I will apply...", "I am eager to...", "I look forward
   to...", "I would bring..."): they are not facts. But DO list any fact such a
   sentence states about the candidate ("I am eager to apply the RAG pipeline I
   built" claims the candidate built a RAG pipeline), and availability or a
   start date is always a claim ("I can start immediately").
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


def guard(claim: dict, evidence: str, targets=()) -> dict:
    """The deterministic check of one model-labelled claim (see the module
    docstring); `targets` are the target company's names, which a claim
    may mention. Returns the stored record, with the final label."""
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
    names = unverified_names(text, evidence, targets)
    if names:
        return {**record, "label": "UNSUPPORTED",
                "reason": f"the claim names {', '.join(names)}, which the profile does not"}
    return {**record, "label": "SUPPORTED", "reason": "quote found in the profile"}


def verify(kind: str, items: list[tuple[str, str]], profile: dict, model,
           job: dict | None = None) -> list[dict]:
    """One LLM call: every claim of `items`, labelled and guarded (`job`
    names the target company, which a claim may mention). No items, no
    call. Raises VerifierOutputError on an answer without a claims list."""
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
    targets = ()
    if job:
        from .cover_letter import company_names
        targets = company_names(job)
    ids = {item_id for item_id, _ in items}
    out = []
    for c in claims:
        if not isinstance(c, dict):
            continue
        record = guard(c, evidence, targets)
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
