"""The response models for what the agent stores as JSON (schemas.Stored):
older and odd shapes pass through as they are, and the spec leaves nothing
of them untyped."""
import json

import pytest

pytest.importorskip("fastapi")

from pydantic import ValidationError                   # noqa: E402

from backend.api import openapi                        # noqa: E402
from backend.api import schemas                        # noqa: E402

CLAIM = {"id": "p1", "claim": "Built a RAG pipeline", "category": "skill",
         "label": "SUPPORTED", "model_label": "SUPPORTED", "evidence_quote": "RAG pipeline",
         "reason": "quote found in the profile"}
V1_RESUME = {"ok": False, "projects": [{"project": "P", "ok": False, "flagged": ["Kafka"]}]}
V1_LETTER = {"ok": False, "paragraphs": [{"paragraph": 2, "flags": ["Kafka", "40%"]}]}
RESUME = {**V1_RESUME, "claims": [CLAIM]}
LETTER = {"ok": False, "claims": [], "paragraphs": [
    {"paragraph": 2, "flags": ["Kafka", "40%"],
     "categories": {"Kafka": "jd_term", "40%": "number"}}]}
EDITED = {"ok": True, "projects": [{"project": "P", "ok": True, "flagged": [], "edited": True}],
          "claims": []}
PACKET = {
    "application_id": 1, "version": 2, "approval_id": 3, "approved_at": "2026-12-23 10:00:00+00:00",
    "job": {"job_id": 4, "title": "AI Engineer", "company": "Acme", "company_slug": "acme",
            "location": None, "apply_link": None, "match_score": 41.5, "summary": "",
            "must_have_skills": ["RAG"]},
    "why_match": {"strong_matches": ["RAG"], "likely_matches": []}, "gaps": ["Flask"],
    "documents": {"resume_docx": {"path": "data/1/resume.docx", "sha256": "ab"}},
    "validator": {"needs_review": True, "resume": RESUME, "cover_letter": None},
    "contact_email": None, "next_step": "Open apply_link."}


def _through(model, value):
    return json.loads(model.model_validate(value).model_dump_json())


@pytest.mark.parametrize("model, value", [
    (schemas.ResumeReport, V1_RESUME), (schemas.ResumeReport, RESUME),
    (schemas.ResumeReport, EDITED), (schemas.LetterReport, V1_LETTER),
    (schemas.LetterReport, LETTER), (schemas.ValidatorReports, {}),
    (schemas.ValidatorReports, {"resume": RESUME}),
    (schemas.ValidatorReports, {"resume": None, "cover_letter": LETTER}),
    (schemas.StoredEdits, {"cover_letter_paragraphs": ["a"], "acknowledged_flags": [
        {"document": "cover_letter", "paragraph": 1, "flags": ["Kafka"]}]}),
    (schemas.StoredEdits, {"resume_bullets": {"P": ["a"]}, "acknowledged_flags": [
        {"document": "resume", "project": "P", "flags": ["Kafka"]}]}),
    (schemas.MemoryEffects, {"boost": 2.0, "memories": [
        {"id": 1, "kind": "title_prefer", "value": "ai", "provenance": "stated", "weight": 2.0}]}),
    (schemas.ApplicationPacket, PACKET),
    # A key this version doesn't know.
    (schemas.LetterReport, {**LETTER, "tone": {"score": 1}}),
])
def test_what_is_stored_comes_back_unchanged(model, value):
    assert _through(model, value) == value


def test_a_report_is_taken_for_the_right_document():
    def info(kind, report):
        made = schemas.ApplicationArtifactInfo.model_validate({
            "kind": kind, "sha256": "ab", "created_at": "2026-12-23T10:00:00Z",
            "download_url": "/x", "report": report})
        return type(made.report)
    assert info("resume_docx", V1_RESUME) is schemas.ResumeReport
    assert info("cover_letter_txt", V1_LETTER) is schemas.LetterReport
    assert info("jd_requirements", None) is type(None)


def test_what_the_model_wrote_into_a_packet_never_breaks_the_page():
    def job(**changes):
        return _through(schemas.PacketJob, {**PACKET["job"], **changes})
    assert job(must_have_skills="RAG")["must_have_skills"] == ["RAG"]
    assert job(must_have_skills=["RAG", {"name": "SQL"}, 3])["must_have_skills"] == [
        "RAG", "{'name': 'SQL'}", "3"]
    assert job(summary=["Build", "ship"])["summary"] == "['Build', 'ship']"
    with pytest.raises(ValidationError):               # not a packet: shown as missing
        schemas.ApplicationPacket.model_validate({"hello": "world"})


def test_the_spec_leaves_none_of_it_untyped():
    """Nothing free-form in what the review screens read: the web app's
    types come from here, and `unknown` there means a cast."""
    from backend.api.app import app
    components = openapi.build(app)["components"]["schemas"]

    def untyped(schema, path):
        if "$ref" in schema:
            name = schema["$ref"].rsplit("/", 1)[1]
            if name not in seen:
                seen.add(name)
                yield from untyped(components[name], name)
            return
        kinds = {"type", "enum", "const", "anyOf", "allOf", "oneOf"}
        if not kinds & set(schema):
            yield path
        for name, member in schema.get("properties", {}).items():
            yield from untyped(member, f"{path}.{name}")
        for member in schema.get("anyOf", []) + schema.get("oneOf", []):
            yield from untyped(member, path)
        if schema.get("type") == "array":
            yield from untyped(schema.get("items", {}), f"{path}[]")
        if schema.get("type") == "object":
            extra = schema.get("additionalProperties")
            if extra is True or (extra is None and "properties" not in schema):
                yield path
            elif extra:
                yield from untyped(extra, f"{path}{{}}")

    seen = set()
    for name in ("ApplicationDetail", "ApplicationSummary", "JobDetail", "JobPage", "ParseResult",
                 "Profile", "DecisionRequest", "FlaggedText", "RankedJob"):
        # A job or internship keeps keys this version doesn't know.
        found = [p for p in untyped({"$ref": f"#/x/{name}"}, name)
                 if p not in ("Experience",)]
        assert found == [], name
    assert {"Claim", "PacketJob", "MatchExplanation", "ParseConfidence"} <= seen


def test_the_spec_promises_no_key_that_a_stored_report_can_lack():
    """A `default` in the spec makes the web app's generated type say that the
    key is always there."""
    from backend.api.app import app
    components = openapi.build(app)["components"]["schemas"]
    for model in schemas.Stored.__subclasses__():
        schema = components[model.__name__]
        optional = {n for n, f in model.model_fields.items() if not f.is_required()}
        assert not optional & set(schema.get("required", [])), model.__name__
        assert not [n for n, p in schema["properties"].items() if "default" in p], model.__name__
