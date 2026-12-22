"""Pre-merge patch (2026-12-05): the resume parser joins a word a PDF line
break split at a hyphen. The real profile of the Part D run read "evaluating
gen- erated images" and "to mini- mize hallucinations"; the claim verifier
rejected a true claim's quote ("generated images") as not in the profile, in
four of the five drafts. Fixture: tests/fixtures/resumes/hyphenated_resume.txt
(text as PyMuPDF returns it). Pure: no database, no PDF library, no LLM."""
from pathlib import Path

import pytest

from backend.resume_engine.claim_verifier import evidence_block, quote_in_evidence
from backend.resume_parser.project_extractor import extract_projects
from backend.resume_parser.text_cleaner import clean_resume_text, join_line_break_hyphens

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "resumes" / "hyphenated_resume.txt"


@pytest.fixture(scope="module")
def projects():
    return {p["title"]: p["description"]
            for p in extract_projects(clean_resume_text(FIXTURE.read_text(encoding="utf-8")))}


def test_split_words_are_joined(projects):
    gan = projects["Synthetic Data Generation for Medical Imaging"]
    copilot = projects["Medical AI Copilot (RAG-based Clinical Assistant)"]
    assert "evaluating generated images against real samples" in gan
    assert "to minimize hallucinations" in copilot
    vqa = projects["Visual Question Answering"]
    assert "HuggingFace Transformers on the VQA v2 subset" in vqa
    for text in projects.values():
        assert "- " not in text.replace(" - ", "")       # no "gen- erated" left


def test_compound_hyphens_at_a_line_break_stay(projects):
    copilot = projects["Medical AI Copilot (RAG-based Clinical Assistant)"]
    assert "a RAG-based retrieval pipeline with a Streamlit-based frontend" in copilot
    assert "a data-driven evaluation suite" in copilot
    assert "from COVID-19-related scans" in projects["Visual Question Answering"]


@pytest.mark.parametrize("text, expected", [
    ("evaluating gen-\nerated images", "evaluating generated images"),
    ("evaluating gen- \n erated images", "evaluating generated images"),
    ("PyTorch and HuggingFace Trans-\nformers.", "PyTorch and HuggingFace Transformers."),
    ("a RAG-\nbased pipeline", "a RAG-based pipeline"),                  # capital before
    ("a Streamlit-\nbased frontend", "a Streamlit-based frontend"),      # compound suffix
    ("from COVID-19-\nrelated scans", "from COVID-19-related scans"),    # digit before
    ("Retrieval-\nAugmented Generation", "Retrieval-\nAugmented Generation"),  # upper case next
    ("2022-\n2026", "2022-\n2026"),                                      # a digit next
    ("Built a pipeline -\nscaled it", "Built a pipeline -\nscaled it"),  # a spaced dash
    ("no hyphen\nhere", "no hyphen\nhere"),
])
def test_join_line_break_hyphens(text, expected):
    assert join_line_break_hyphens(text) == expected


def test_the_part_d_quote_is_found_in_the_parsed_profile(projects):
    """The claim guard's verbatim test passes on the parsed text, as it
    failed on the Part D profile's "gen- erated"."""
    profile = {"skills": [{"skill": "Python"}],
               "projects": [{"title": t, "description": d} for t, d in projects.items()]}
    quote = "evaluating generated images against real samples using SSIM"
    assert quote_in_evidence(quote, evidence_block(profile))
    broken = {**profile, "projects": [{"title": "Synthetic Data", "description":
                                       "• evaluating gen- erated images against real samples "
                                       "using SSIM"}]}
    assert not quote_in_evidence(quote, evidence_block(broken))
