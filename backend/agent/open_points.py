"""
open_points.py -- what is still open in an application's documents: the one
definition behind the number in the list ("2 to check"), the marks beside the
text and the approve button.

An open point is something in the current documents that the profile does not
back up:

  claim         a claim the verifier found no support for (either document)
  flag          a word or number the letter validator could not verify, or one
                in resume bullets a person edited and chose to keep
  posting_name  such a word that the job posting itself uses (jd_term): fine
                when it means the employer's product

A rewritten project that the validator refused is not one: the resume has the
original bullets instead, so the flagged words are not in it. (It does set
needs_review, because the reader should know.)

Everything comes from the reports stored with the files, so it always
describes the version they belong to.
"""
from __future__ import annotations

import re
from typing import Any

_PLACE = re.compile(r"p(\d+)|r(\d+)\.(\d+)")


def _claims(report: dict, document: str) -> list[dict]:
    from ..resume_engine.claim_verifier import unsupported
    points = []
    for claim in unsupported(report.get("claims")):
        place = _PLACE.fullmatch(str(claim.get("id") or ""))
        paragraph, project, bullet = (int(n) if n else None for n in place.groups()) \
            if place else (None, None, None)
        points.append({"kind": "claim", "document": document, "text": claim.get("claim") or "",
                       "paragraph": paragraph, "project": project, "bullet": bullet,
                       "project_title": None, "reason": claim.get("reason") or None})
    return points


def open_points(resume: Any, cover_letter: Any) -> list[dict]:
    """Every open point of the two stored reports (None: no such document
    yet), the letter's first, each document's in reading order. `paragraph`,
    `project` and `bullet` count from 1; a kept flag of an edited project
    has its title instead, because its report does."""
    letter = _claims(cover_letter or {}, "cover_letter")
    for review in (cover_letter or {}).get("paragraphs") or []:
        categories = review.get("categories") or {}
        letter += [{"kind": "posting_name" if categories.get(flag) == "jd_term" else "flag",
                    "document": "cover_letter", "text": flag, "paragraph": review["paragraph"],
                    "project": None, "bullet": None, "project_title": None}
                   for flag in review.get("flags") or []]
    order = ("claim", "flag", "posting_name")
    letter.sort(key=lambda p: (p["paragraph"] is None, p["paragraph"], order.index(p["kind"])))

    points = _claims(resume or {}, "resume")
    points.sort(key=lambda p: (p["project"] is None, p["project"], p["bullet"]))
    points += [{"kind": "flag", "document": "resume", "text": flag, "paragraph": None,
                "project": None, "bullet": None, "project_title": review["project"]}
               for review in (resume or {}).get("projects") or []
               if review.get("edited") and not review["ok"]
               for flag in review.get("flagged") or []]
    return letter + points
