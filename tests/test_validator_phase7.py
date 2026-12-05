"""Phase 7 C: the deterministic validator fixes, for resume bullets
(validate_tailored.validate_bullet) AND cover letters
(letter_validator.validate_letter_paragraph). One section per rule:
normalization (the U+2011 bypass from the 2026-11-27 Groq run), number
equivalence, inflation still flagged, known names in any case, and
experience entries in the letter evidence. Pure: no database, no LLM."""
import pytest

from backend.resume_engine import cover_letter, resume_tailor
from backend.resume_engine.letter_validator import validate_letter_paragraph
from backend.resume_engine.truthtext import (normalize_text, number_values,
                                             unverified_numbers)
from backend.resume_engine.validate_tailored import validate_bullet

NBH = "‑"                                     # NON-BREAKING HYPHEN (gpt-oss)

# The real projects' wording, as in the Groq run.
COPILOT = (" • Designed and deployed a Retrieval-Augmented Generation (RAG) system for "
           "clinical Q&A. • Implemented semantic retrieval using Sentence Transformers + "
           "FAISS, indexing 2,500+ medical document. • Integrated Groq-hosted Llama 3.1 "
           "inference with a Streamlit-based frontend, enabling real-time AI-assisted "
           "medical querying with production-style deployment architecture.")
RETINOPATHY = (" • Built a two-stage deep learning pipeline using EfficientNetB0 for binary "
               "DR/No-DR classification (90%+ accuracy) and MobileNetV2+CBAM for 4-level "
               "severity grading (85%+ accuracy).")
CREDIT = (" • Built a production-grade credit risk platform on the Home Credit Default Risk "
          "dataset (166K+ applicants) that predicts loan default probability. • Explains "
          "decisions with SHAP, and lets analysts query applicant data in plain English.")
SKILLS = ["RAG", "FAISS", "Sentence Transformers", "Streamlit", "Git", "Pandas"]
EVIDENCE = " ".join([COPILOT, RETINOPATHY, CREDIT])


def bullet(text, source):
    return validate_bullet(text, source, SKILLS)


def letter(text, **kw):
    return validate_letter_paragraph(text, EVIDENCE, SKILLS, **kw)


# ---- 1. normalization ---------------------------------------------------------------
@pytest.mark.parametrize("hyphen", ["\u2010", "\u2011", "\u2012", "\u2212", "\u00ad"])
def test_every_hyphen_variant_inside_a_word_becomes_a_hyphen(hyphen):
    assert normalize_text(f"AI{hyphen}powered") == "AI-powered"
    assert normalize_text(f"production{hyphen}grade") == "production-grade"


# Pre-merge patch (2026-12-05): an en or em dash is punctuation. In the
# Part D drafts gpt-oss wrote "KPIs\u2014including", which became the one
# unverified term "KPIs-including".
@pytest.mark.parametrize("dash", ["\u2013", "\u2014", "\u2015"])
@pytest.mark.parametrize("written", ["KPIs{d}including", "KPIs {d} including",
                                     "KPIs\u00a0{d}\u00a0including", "KPIs{d}{d}including"])
def test_an_en_or_em_dash_between_words_is_a_spaced_separator(dash, written):
    assert normalize_text(written.format(d=dash)) == "KPIs - including"


@pytest.mark.parametrize("dash", ["\u2013", "\u2014"])
def test_a_dash_between_digits_stays_a_hyphen(dash):
    assert normalize_text(f"2022{dash}2026") == "2022-2026"
    assert normalize_text(f"85{dash}90% accuracy") == "85-90% accuracy"
    assert normalize_text(f"2022 {dash} 2026") == "2022 - 2026"      # spaces as written


def test_a_dash_next_to_one_digit_is_a_separator():
    assert normalize_text("2022\u2013present") == "2022 - present"
    assert normalize_text("Jan 2022 \u2013 Mar 2023") == "Jan 2022 - Mar 2023"


def test_dash_normalization_keeps_line_breaks_and_is_idempotent():
    text = "eight KPIs\u2014\nincluding latency\u2014and 2022\u20132026, AI\u2011powered\u2014"
    once = normalize_text(text)
    assert once == "eight KPIs -\nincluding latency - and 2022-2026, AI-powered -"
    assert normalize_text(once) == once


SENTINEL = (" \u2022 Built an evaluation harness measuring eight KPIs: precision, recall, "
            "hallucination rate, tool success rate and latency percentiles. \u2022 Designed a "
            "RAG pipeline with context-aware answer synthesis.")


@pytest.mark.parametrize("dash", ["\u2013", "\u2014"])
def test_the_part_d_dash_glue_is_two_words_for_both_validators(dash):
    """Applications 12, 14 and 15 of Part D: 'KPIs-including',
    'percentiles-and' and 'synthesis-that' flagged true bullets."""
    written = (f"Designed an evaluation harness that measures eight KPIs{dash}including "
               f"precision, recall, hallucination rate, tool success rate and latency "
               f"percentiles{dash}and answer synthesis{dash}that mirrors the RAG pipeline.")
    assert bullet(written, SENTINEL) == {"ok": True, "flagged_terms": [],
                                         "flagged_numbers": []}
    assert validate_letter_paragraph(written, SENTINEL, ["RAG"])["flagged_terms"] == []


def test_a_hyphenated_compound_is_still_one_term():
    """The real Part D catch (application 14) stays caught when written
    with gpt-oss's non-breaking hyphen."""
    assert bullet("Built a production\u2011ready evaluation harness for KPIs.",
                  SENTINEL)["flagged_terms"] == ["production-ready"]


def test_non_breaking_spaces_and_nfkc():
    assert normalize_text("166 K+ and 2 500  x") == "166 K+ and 2 500  x"
    assert normalize_text("ﬁne-tuned") == "fine-tuned"          # NFKC ligature


def test_the_u2011_bypass_from_the_groq_run_is_caught():
    """Application 7's bullet passed on 2026-11-27 only because gpt-oss
    wrote U+2011: the validator split 'production‑grade' in two."""
    written = (f"Integrated Groq{NBH}hosted Llama 3.1 inference into a Streamlit frontend, "
               f"delivering real{NBH}time AI{NBH}assisted medical queries within a "
               f"production{NBH}grade deployment architecture.")
    ascii_ = written.replace(NBH, "-")
    assert bullet(written, COPILOT) == bullet(ascii_, COPILOT)
    assert bullet(written, COPILOT)["flagged_terms"] == ["production-grade"]


def test_the_letter_rules_see_the_same_text():
    assert letter(f"I built a Kafka{NBH}backed pipeline.")["flagged_terms"] == ["Kafka-backed"]
    assert letter(f"I built a Kafka{NBH}backed pipeline.") == letter(
        "I built a Kafka-backed pipeline.")


def test_model_output_is_stored_normalized(fake_llm, profile):
    fake_llm.on("tailor_resume", lambda prompt, answer: {
        **answer, "projects": [{"title": p["title"], "tailored_bullets": [
            f"Deployed a real{NBH}time pipeline — fast."]} for p in answer["projects"]]})
    fake_llm.on("cover_letter", lambda prompt, answer: {
        "paragraphs": [f"I built a production{NBH}grade system."]})
    tailored = resume_tailor.tailor_resume_single_call(profile, {"role_summary": "x"}, None)
    assert tailored["bullets"][0] == ["Deployed a real-time pipeline - fast."]
    job = {"title": "AI Engineer", "company": "TestCo"}
    assert cover_letter.draft_cover_letter(profile, job, {}, None) == [
        "I built a production-grade system."]


# ---- 2. numbers ------------------------------------------------------------------------
@pytest.mark.parametrize("written", ["166K+", "166k", "166,000", "166000", "166,000+",
                                     "166 K+"])
def test_the_same_number_in_any_form_matches(written):
    text = f"Trained on {written} applicants."
    assert bullet(text, CREDIT)["flagged_numbers"] == []
    assert letter(text)["flagged_numbers"] == []


def test_a_different_number_is_still_flagged():
    assert bullet("Trained on 167,000 applicants.", CREDIT)["flagged_numbers"] == ["167000"]
    assert letter("I cut latency by 40%.")["flagged_numbers"] == ["40%"]


def test_number_words_match_digits_both_ways():
    # "four-level" vs the original's "4-level"; "2-stage" vs "two-stage".
    assert bullet("Graded severity on a four-level scale.", RETINOPATHY)["ok"]
    assert bullet("Built a 2-stage deep learning pipeline.", RETINOPATHY)["ok"]
    assert letter("My four-level severity grading reached 85%+ accuracy.")["ok"]
    # ...but a number word claims nothing on its own.
    assert number_values("one of the two models") == set()
    assert unverified_numbers("one of the two models", "") == []


# ---- 3. inflation stays flagged, rephrasing passes ------------------------------------
def test_production_grade_for_a_production_style_project_is_flagged():
    flagged = bullet("Deployed a production-grade deployment architecture.", COPILOT)
    assert flagged["flagged_terms"] == ["production-grade"]
    # where the original says production-grade, it passes
    assert bullet("Developed a production-grade credit risk platform.", CREDIT)["ok"]


@pytest.mark.parametrize("text,source", [
    ("Constructed a deep-learning pipeline.", RETINOPATHY),           # "deep learning"
    ("Applied EfficientNet-B0 for DR detection.", RETINOPATHY),          # "EfficientNetB0"
    ("Built SHAP-based explanations of each decision.", CREDIT),      # "with SHAP"
    ("Built a credit-risk platform.", CREDIT),                         # "credit risk"
])
def test_hyphenated_rephrasings_of_the_original_pass(text, source):
    assert bullet(text, source)["ok"], bullet(text, source)


def test_a_filler_suffix_needs_its_head_in_the_evidence():
    assert bullet("Built Spark-based pipelines.", CREDIT)["flagged_terms"] == ["Spark-based"]


# ---- 4. known names in any case -----------------------------------------------------------
@pytest.mark.parametrize("text,flagged", [
    ("Integrated the agents with langchain.", ["langchain"]),
    ("Deployed it on kubernetes.", ["kubernetes"]),
    ("Trained models from hugging face.", ["hugging face"]),
    ("Built a langchain-based retriever.", ["langchain-based"]),
])
def test_known_tools_are_caught_in_lower_case(text, flagged):
    assert bullet(text, COPILOT)["flagged_terms"] == flagged
    assert letter(text)["flagged_terms"] == flagged


@pytest.mark.parametrize("text", [
    "The project sparked my interest in retrieval.",
    "I want to spark new ideas and react quickly to feedback.",
    "I used faiss and streamlit.",                       # the candidate's own skills
])
def test_everyday_words_and_own_skills_are_not_flagged(text):
    assert bullet(text, COPILOT)["flagged_terms"] == []
    assert letter(text)["flagged_terms"] == []


def test_capitalized_names_are_unchanged():
    assert bullet("Integrated agents with LangChain.", COPILOT)["flagged_terms"] == ["LangChain"]


# ---- 5. experience entries are evidence ------------------------------------------------------
def test_experience_entries_are_part_of_the_letter_evidence(profile):
    paragraph = "As an ML intern at Acme Analytics, I built Tableau dashboards."
    job = {"title": "AI Engineer", "company": "TestCo"}
    assert cover_letter.letter_review([paragraph], profile, job) == [
        {"paragraph": 1, "flags": ["Acme", "Analytics", "Tableau"]}]
    with_experience = {**profile, "experience": [{
        "title": "ML Intern", "company": "Acme Analytics", "duration": "Jun 2025 - Aug 2025",
        "description": ["Built Tableau dashboards for the sales team."]}]}
    assert cover_letter.letter_review([paragraph], with_experience, job) == []
    assert "Acme Analytics" in cover_letter._profile_evidence_text(with_experience)
    assert cover_letter.experience_entries({"experience": "not a list"}) == []


# ---- the target company, under any of its names ----------------------------------------------
def test_the_target_company_may_be_given_as_display_name_and_slug():
    text = "GitLab hired me. I admire gitlab."
    assert letter(text, target_company=["GitLab", "gitlab"])["flagged_terms"] == []
    assert letter("Google hired me.", target_company=["GitLab", "gitlab"])["flagged_terms"] == [
        "Google"]
