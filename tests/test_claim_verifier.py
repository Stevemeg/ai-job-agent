"""The claim verifier (backend/resume_engine/claim_verifier.py), without a
database: the labelled fixture replayed through the fake LLM (the real
Groq verifier's recorded answers), the deterministic guard, the prompt and
the Inbox lines. Run with -s for the fixture table."""
import json
from pathlib import Path

import pytest

from backend.llm import fake_provider
from backend.resume_engine import claim_verifier as cv

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "claim_verifier" / "cases.json"
DATA = json.loads(FIXTURE.read_text(encoding="utf-8"))
PROFILE, CASES, RECORDED = DATA["profile"], DATA["cases"], DATA["recorded"]
STEP = {"letter": "verify_letter_claims", "resume": "verify_resume_claims"}


def _items(case):
    if case["document"] == "letter":
        return cv.letter_items([case["text"]])
    return [(f"r1.{j}", b) for j, b in enumerate(case["bullets"], 1)]


def _replayed(case, fake_llm):
    fake_llm.on(STEP[case["document"]], lambda prompt, answer: RECORDED[case["id"]])
    return cv.verify(case["document"], _items(case), PROFILE, None)


def _caught(case, claims):
    return any(any(k in c["claim"].lower() for k in case["catch"])
               for c in cv.unsupported(claims))


# ---- the labelled fixture ---------------------------------------------------------------
def test_the_fixture_has_the_four_groq_misses_and_clean_statements():
    misses = [c["id"] for c in CASES if c["kind"] == "miss"]
    assert misses == ["miss-sub-second-latency", "miss-git-based-deployment",
                      "miss-computer-science", "miss-start-immediately"]
    assert sum(c["kind"] == "clean" for c in CASES) >= 8
    # Phase 8 D0: statements of intent are clean (not claims).
    assert {"clean-intent-apply", "clean-intent-eager", "clean-intent-forward"} <= {
        c["id"] for c in CASES if c["kind"] == "clean"}
    assert set(RECORDED) == {c["id"] for c in CASES}
    assert DATA["recorded_with"]["model"] == "openai/gpt-oss-120b"


def test_replayed_verifier_catches_all_four_misses_and_flags_no_clean_statement(fake_llm):
    rows, caught, false_flags = [], 0, 0
    for case in CASES:
        claims = _replayed(case, fake_llm)
        bad = cv.unsupported(claims)
        if case["kind"] == "miss":
            caught += _caught(case, claims)
            rows.append((case["id"], "caught" if _caught(case, claims) else "MISSED",
                         [c["claim"] for c in bad]))
        else:
            false_flags += len(bad)
            rows.append((case["id"], f"{len(claims)} claims, {len(bad)} flagged",
                         [c["claim"] for c in bad]))
    print("\n[claim-verifier] replayed", DATA["recorded_with"])
    for row in rows:
        print("  ", *row)
    assert caught == 4
    assert false_flags == 0
    assert fake_llm.calls["verify_letter_claims"] == sum(c["document"] == "letter"
                                                         for c in CASES)


def test_each_miss_is_flagged_for_the_right_reason(fake_llm):
    case = next(c for c in CASES if c["id"] == "miss-computer-science")
    [degree] = [c for c in _replayed(case, fake_llm) if "computer science" in c["claim"].lower()]
    assert degree["label"] == "UNSUPPORTED" and degree["category"] == "degree"


# ---- the guard ------------------------------------------------------------------------------
EVIDENCE = cv.evidence_block(PROFILE)


def _guard(claim, label="SUPPORTED", quote=""):
    return cv.guard({"id": "p1", "claim": claim, "category": "performance",
                     "label": label, "evidence_quote": quote}, EVIDENCE)


def test_a_supported_claim_with_a_verbatim_quote_stands():
    r = _guard("indexed 2,500 medical documents", quote="indexing 2,500+ medical document")
    assert (r["label"], r["model_label"]) == ("SUPPORTED", "SUPPORTED")


@pytest.mark.parametrize("quote", [
    "delivering sub-second query latency",                   # invented
    "indexing 25,000+ medical documents",                    # altered
    "Designed and deployed a RAG system on Kubernetes",      # extended
])
def test_the_guard_rejects_fake_quotes(quote):
    r = _guard("sub-second latency", quote=quote)
    assert r["label"] == "UNSUPPORTED"
    assert r["reason"] == "the quote is not in the profile (verbatim)"


def test_the_guard_rejects_a_quote_that_lacks_the_claims_number():
    r = _guard("indexed 10,000 documents", quote="indexing 2,500+ medical document")
    assert r["label"] == "UNSUPPORTED" and "10000" in r["reason"]


@pytest.mark.parametrize("label,quote,reason", [
    ("UNSUPPORTED", "", "the model found no evidence"),
    ("SUPPORTED", "", "no evidence quote"),
    ("MAYBE", "indexing 2,500+ medical document", "unknown label 'MAYBE'"),
])
def test_anything_but_a_quoted_supported_claim_is_unsupported(label, quote, reason):
    assert _guard("a claim", label, quote)["reason"] == reason
    assert _guard("a claim", label, quote)["label"] == "UNSUPPORTED"


def test_quotes_compare_after_normalization_case_and_bullets():
    assert _guard("production style", quote="PRODUCTION‑STYLE deployment architecture")[
        "label"] == "SUPPORTED"
    # Across two of a project's bullets (the "•" between them is ignored).
    assert _guard("predicts and explains", quote=(
        "predicts loan default probability. Explains decisions with SHAP"))["label"] == "SUPPORTED"
    # Elided: every fragment verbatim and in order...
    assert _guard("semantic retrieval with FAISS", quote=(
        "Implemented semantic retrieval using ... FAISS"))["label"] == "SUPPORTED"
    # ...not out of order, and no trivial fragments.
    assert _guard("x", quote="Explains decisions with SHAP ... Home Credit Default Risk")[
        "label"] == "UNSUPPORTED"
    assert _guard("x", quote="a ... b")["label"] == "UNSUPPORTED"


# ---- Phase 8: the claim's own names, and elided quotes from one item -------------------------
LATENCY_PROFILE = {
    "education": [{"degree": "B.E. Information Science", "college": "Example Institute",
                   "years": "2022 - 2026"}],
    "skills": [{"skill": "Python"}, {"skill": "Redis"}],
    "projects": [{"title": "Search API", "description": (
        "• Reduced p95 search latency by adding a Redis cache in front of the index. "
        "• Wrote load tests for the API.")}]}
LATENCY_EVIDENCE = cv.evidence_block(LATENCY_PROFILE)


def test_a_real_quote_does_not_save_a_claim_that_names_an_unlisted_tool():
    # The quote is real (both fragments in one bullet), so before Phase 8
    # the claim stood; it names Kafka, which the profile never does.
    r = cv.guard({"id": "p2", "claim": "sub-second latency with Kafka", "category": "performance",
                  "label": "SUPPORTED", "evidence_quote": "Reduced ... latency"},
                 LATENCY_EVIDENCE)
    assert cv.quote_in_evidence("Reduced ... latency", LATENCY_EVIDENCE)
    assert r["label"] == "UNSUPPORTED"
    assert r["reason"] == "the claim names Kafka, which the profile does not"
    assert r["model_label"] == "SUPPORTED"


def test_a_claim_naming_only_profile_tools_still_stands():
    r = cv.guard({"id": "p2", "claim": "reduced search latency with a Redis cache",
                  "label": "SUPPORTED", "evidence_quote": "Reduced p95 search latency ... Redis cache"},
                 LATENCY_EVIDENCE)
    assert (r["label"], r["reason"]) == ("SUPPORTED", "quote found in the profile")


def test_unlisted_names_are_caught_in_any_case_and_the_target_company_is_not_one():
    claim = {"id": "p3", "claim": "cut latency for Acme with kafka streams",
             "label": "SUPPORTED", "evidence_quote": "Reduced p95 search latency"}
    assert cv.guard(claim, LATENCY_EVIDENCE)["reason"] == (
        "the claim names Acme, kafka, which the profile does not")
    assert cv.guard(claim, LATENCY_EVIDENCE, targets=["Acme"])["reason"] == (
        "the claim names kafka, which the profile does not")


def test_elided_fragments_must_come_from_one_evidence_item():
    # Each fragment is in the evidence, but in two different bullets.
    quote = "Implemented semantic retrieval ... Streamlit-based frontend"
    assert not cv.quote_in_evidence(quote, EVIDENCE)
    assert _guard("semantic retrieval behind a Streamlit frontend", quote=quote)[
        "reason"] == "the quote is not in the profile (verbatim)"
    # Two sentences of one line are two items as well; one sentence is one.
    assert not cv.quote_in_evidence("Reduced ... load tests", LATENCY_EVIDENCE)
    assert cv.quote_in_evidence("Integrated ... Streamlit-based frontend", EVIDENCE)
    # A contiguous quote is checked against the whole block, as before.
    assert cv.quote_in_evidence("medical document. Integrated Groq-hosted", EVIDENCE)


def test_evidence_items_split_lines_bullets_and_sentences_but_not_abbreviations():
    items = cv.evidence_items(EVIDENCE)
    assert "b.e. information science, example institute of technology, 2022 - 2026, cgpa 8.2" \
        in items
    assert any(i.startswith("integrated groq-hosted llama 3.1 inference") for i in items)
    assert "medical ai copilot (rag-based clinical assistant)" in items
    assert not any(i.startswith("1 inference") for i in items)


def test_verify_passes_the_target_company_to_the_guard(fake_llm):
    fake_llm.on("verify_letter_claims", lambda prompt, answer: {"claims": [
        {"id": "p1", "claim": "built RAG for clinical Q&A, as TestCo does", "label": "SUPPORTED",
         "evidence_quote": "Designed and deployed a Retrieval-Augmented Generation (RAG) system"}]})
    items = [("p1", "I built RAG.")]
    [without] = cv.verify("letter", items, PROFILE, None)
    [with_job] = cv.verify("letter", items, PROFILE, None, job={"company": "testco",
                                                              "company_display": "TestCo"})
    assert without["label"] == "UNSUPPORTED" and "TestCo" in without["reason"]
    assert with_job["label"] == "SUPPORTED"


# ---- the call -------------------------------------------------------------------------------
def test_no_items_means_no_call(fake_llm):
    assert cv.verify("resume", [], PROFILE, None) == []
    assert sum(fake_llm.calls.values()) == 0


def test_an_answer_without_a_claims_list_raises(fake_llm):
    fake_llm.on("verify_letter_claims", lambda prompt, answer: {"verdict": "fine"})
    with pytest.raises(cv.VerifierOutputError):
        cv.verify("letter", [("p1", "I built RAG.")], PROFILE, None)


def test_a_wrong_item_id_is_mapped_to_the_closest_item(fake_llm):
    fake_llm.on("verify_letter_claims", lambda prompt, answer: {"claims": [
        {"id": "paragraph 2", "claim": "available to start immediately",
         "label": "UNSUPPORTED", "evidence_quote": ""}]})
    claims = cv.verify("letter", [("p1", "I built a RAG system."),
                                  ("p2", "I can start immediately.")], PROFILE, None)
    assert [c["id"] for c in claims] == ["p2"]


def test_the_prompt_carries_the_evidence_and_the_text(fake_llm):
    prompt = cv.build_prompt("letter", [("p1", "I am a B.E. student.")], PROFILE)
    assert fake_provider.classify(prompt) == "verify_letter_claims"
    assert fake_provider.classify(cv.build_prompt("resume", [("r1.1", "x")], PROFILE)) == \
        "verify_resume_claims"
    assert "B.E. Information Science, Example Institute of Technology, 2022 - 2026" in prompt
    assert "Experience (jobs and internships):\n- (none listed)" in prompt
    assert "[p1] I am a B.E. student." in prompt
    # Phase 8 D0: intentions are not claims, facts inside them and availability are.
    assert "Do NOT list statements of intent, motivation or interest" in prompt
    assert "availability or a\n   start date is always a claim" in prompt
    assert "DO list any fact such a\n   sentence states about the candidate" in prompt


def test_experience_entries_are_in_the_evidence_block():
    profile = {**PROFILE, "experience": [{"title": "ML Intern", "company": "Acme Analytics",
                                          "duration": "Jun 2025 - Aug 2025"}]}
    assert "- ML Intern | Acme Analytics | Jun 2025 - Aug 2025" in cv.evidence_block(profile)


def test_resume_items_cover_only_the_tailored_projects():
    content = {"projects": [{"title": "A", "bullets": ["a1", "a2"]},
                            {"title": "B", "bullets": ["b1"]}]}
    report = [{"project": "A", "ok": True}, {"project": "B", "ok": False}]
    assert cv.resume_items(content, report) == [("r1.1", "a1"), ("r1.2", "a2")]
