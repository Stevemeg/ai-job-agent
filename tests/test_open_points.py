"""What counts as an open point (backend/agent/open_points.py): the number in
the list and the marks beside the text come from this one function."""
from backend.agent.open_points import open_points


def _claim(place, text, label="UNSUPPORTED", **more):
    return {"id": place, "claim": text, "label": label, **more}


LETTER = {"ok": False,
          "claims": [_claim("p3", "Ran agent systems in production"), _claim("p1", "B.E.", "SUPPORTED"),
                     _claim("p2", "Knows Rust")],
          "paragraphs": [{"paragraph": 3, "flags": ["MedGraph", "40%", "Kafka"],
                          "categories": {"MedGraph": "jd_term", "40%": "number",
                                         "Kafka": "unverified"}}]}
RESUME = {"ok": False,
          "claims": [_claim("r2.1", "Sub-second latency"), _claim("r1.3", "Led a team"),
                     _claim("r1.1", "Built RAG", "SUPPORTED")],
          "projects": [{"project": "Kept", "ok": False, "flagged": ["Spark"], "edited": True},
                       {"project": "Refused", "ok": False, "flagged": ["enterprise-grade"]},
                       {"project": "Fine", "ok": True, "flagged": [], "edited": True}]}


def _short(points):
    return [(p["document"], p["kind"], p["text"],
             p["paragraph"] or p["project_title"] or (p["project"], p["bullet"])) for p in points]


def test_claims_flags_and_posting_names_in_reading_order():
    assert _short(open_points(RESUME, LETTER)) == [
        ("cover_letter", "claim", "Knows Rust", 2),
        ("cover_letter", "claim", "Ran agent systems in production", 3),
        ("cover_letter", "flag", "40%", 3),
        ("cover_letter", "flag", "Kafka", 3),
        ("cover_letter", "posting_name", "MedGraph", 3),
        ("resume", "claim", "Led a team", (1, 3)),
        ("resume", "claim", "Sub-second latency", (2, 1)),
        # Edited and kept. "Refused" is not in the resume, so its flag isn't here.
        ("resume", "flag", "Spark", "Kept")]


def test_a_claim_says_why_it_has_no_support():
    why = "the claim names Rust, which the profile does not"
    [said, unsaid] = open_points(None, {"claims": [_claim("p1", "Knows Rust", reason=why),
                                                   _claim("p2", "Knows Go", reason="")]})
    assert (said["reason"], unsaid["reason"]) == (why, None)


def test_nothing_drafted_or_nothing_wrong_has_none():
    assert open_points(None, None) == []
    assert open_points({"ok": True, "projects": [], "claims": []},
                       {"ok": True, "paragraphs": [], "claims": []}) == []


def test_reports_from_before_v2_and_places_that_make_no_sense():
    old = {"ok": False, "paragraphs": [{"paragraph": 1, "flags": ["Kafka"]}]}
    assert _short(open_points(None, old)) == [("cover_letter", "flag", "Kafka", 1)]
    odd = {"ok": False, "paragraphs": [], "claims": [
        _claim("", "Somewhere"), _claim("paragraph 2", "Elsewhere"), _claim("p1", "Here")]}
    points = open_points(None, odd)
    assert [p["text"] for p in points] == ["Here", "Somewhere", "Elsewhere"]
    assert [p["paragraph"] for p in points] == [1, None, None]
