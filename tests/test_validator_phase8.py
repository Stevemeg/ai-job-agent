"""Phase 8 A.3: ordinary resume action verbs are not tool names in the
bullet validator, and a cover-letter flag the job description names is
categorized "jd_term" (still a flag), listed apart in the Inbox."""
import pytest

from backend.resume_engine import cover_letter
from backend.resume_engine.truthtext import KNOWN_COMPANIES, KNOWN_TOOLS, entity_key
from backend.resume_engine.validate_tailored import (_ACTION_VERBS, SKILL_ALIASES,
                                                     validate_bullet)

# The Coinbase / Meesho drafts of the Phase 7 Groq run (2026-12-02): the
# credit-risk project's tailored bullet started with "Provided".
CREDIT_ORIGINAL = ("• Built a production-grade credit risk platform on the Home Credit Default "
                   "Risk dataset (166K+ applicants) that predicts loan default probability. "
                   "• Explains decisions with SHAP, and lets analysts query applicant data in "
                   "plain English — all deployed via a single Docker command.")


def test_provided_is_no_longer_a_flag():
    r = validate_bullet("Provided SHAP explanations for every loan default prediction.",
                        CREDIT_ORIGINAL, ["SHAP", "Docker"])
    assert r == {"ok": True, "flagged_terms": [], "flagged_numbers": []}


@pytest.mark.parametrize("verb", ["Supported", "Monitored", "Containerized", "Benchmarked",
                                  "Curated", "Wrote", "Explains", "Lets"])
def test_audited_action_verbs_pass_at_the_start_of_a_bullet(verb):
    assert validate_bullet(f"{verb} the data pipeline.", "Built a pipeline.")["ok"]


# Pre-merge audit (2026-12-05): applications 13 and 15 of Part D.
VQA_ORIGINAL = ("• Achieved 33% Top-1 and 65% Top-5 accuracy on the VQA v2 subset; conducted "
                "structured evaluation across answer types (yes/no, number, open-ended) and "
                "documented failure analysis to guide model improvements.")


def test_attained_is_no_longer_a_flag():
    r = validate_bullet("Attained 33% Top-1 and 65% Top-5 accuracy on a VQA v2 subset, "
                        "conducting structured evaluation across answer types and documenting "
                        "failure analysis to guide model improvements.", VQA_ORIGINAL)
    assert r == {"ok": True, "flagged_terms": [], "flagged_numbers": []}


@pytest.mark.parametrize("verb", ["Attained", "Accomplished", "Exceeded", "Outperformed",
                                  "Halved", "Stabilised", "Mitigated", "Optimised", "Utilised",
                                  "Standardised"])
def test_premerge_audited_verbs_pass_at_the_start_of_a_bullet(verb):
    assert validate_bullet(f"{verb} the data pipeline.", "Built a pipeline.")["ok"]


@pytest.mark.parametrize("verb", ["Awarded", "Won", "Certified", "Earned", "Founded",
                                  "Promoted"])
def test_credential_honor_and_position_verbs_are_still_flags(verb):
    r = validate_bullet(f"{verb} for the data pipeline.", "Built a pipeline.")
    assert r["flagged_terms"] == [verb]


def test_no_action_verb_is_a_tool_company_or_taxonomy_name():
    names = {entity_key(n) for n in (*KNOWN_TOOLS, *KNOWN_COMPANIES)}
    names |= {entity_key(n) for n in SKILL_ALIASES}
    names |= {entity_key(a) for forms in SKILL_ALIASES.values() for a in forms}
    assert not {v for v in _ACTION_VERBS if entity_key(v) in names}


def test_a_tool_next_to_a_verb_is_still_flagged():
    r = validate_bullet("Provided Kafka streams for scoring.", CREDIT_ORIGINAL, ["SHAP"])
    assert r["flagged_terms"] == ["Kafka"]


# ---- jd_term ---------------------------------------------------------------------------------
PROFILE = {"name": "T", "skills": [{"skill": "Python"}, {"skill": "Git"}],
           "education": [{"degree": "B.E. Information Science", "college": "X", "years": "2026"}],
           "projects": [{"title": "RAG Copilot", "description": "• Built a RAG pipeline in Python."}]}
JOB = {"title": "Backend Engineer", "company": "gitlab", "company_display": "GitLab",
       "clean_description": "You will work on Gitaly, the Git RPC service, in Go and Ruby."}
LETTER = ["I built a RAG pipeline in Python.",
          "I would help improve Gitaly reliability with Kubernetes and 40 services."]


def test_a_term_the_job_description_names_is_a_jd_term_and_still_a_flag():
    review = cover_letter.letter_review(LETTER, PROFILE, JOB)
    assert review == [{"paragraph": 2, "flags": ["Gitaly", "Kubernetes", "40"],
                       "categories": {"Gitaly": "jd_term", "Kubernetes": "unverified",
                                      "40": "number"}}]
    assert cover_letter.jd_terms(review) == ["Gitaly"]


def test_jd_text_can_be_passed_and_without_it_the_review_is_unchanged():
    job = {k: v for k, v in JOB.items() if k != "clean_description"}
    assert cover_letter.letter_review(LETTER, PROFILE, job) == [
        {"paragraph": 2, "flags": ["Gitaly", "Kubernetes", "40"]}]
    review = cover_letter.letter_review(LETTER, PROFILE, job, jd_text=JOB["clean_description"])
    assert review[0]["categories"]["Gitaly"] == "jd_term"


def test_a_jd_term_still_sets_needs_review():
    from backend.agent.application_graph import needs_review
    review = cover_letter.letter_review(["I would help improve Gitaly reliability."],
                                        PROFILE, JOB)
    assert cover_letter.jd_terms(review) == ["Gitaly"]
    assert needs_review([], review)


def test_the_inbox_lists_jd_terms_apart():
    pytest.importorskip("streamlit")
    from backend.ui.views import inbox
    review = cover_letter.letter_review(LETTER, PROFILE, JOB)
    artifacts = {"cover_letter_docx": {"report": {"ok": False, "paragraphs": review}}}
    assert inbox.flag_lines(artifacts, None) == [
        "Cover letter, paragraph 2: unverified Kubernetes, 40"]
    assert inbox.jd_term_lines(artifacts) == ["Cover letter, paragraph 2: Gitaly"]
    only_jd = {"cover_letter_docx": {"report": {"paragraphs": [
        {"paragraph": 3, "flags": ["Gitaly"], "categories": {"Gitaly": "jd_term"}}]}}}
    assert inbox.flag_lines(only_jd, None) == []
    assert inbox.jd_term_lines(only_jd) == ["Cover letter, paragraph 3: Gitaly"]
