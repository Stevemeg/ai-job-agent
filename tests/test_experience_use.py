"""Phase 8 A.4: the experience the parser extracts from the internship
fixture reaches the drafting prompts, the cover-letter validator, the
claim verifier's evidence and the rendered resume."""
from pathlib import Path

import pytest

from backend.resume_engine import claim_verifier as cv
from backend.resume_engine import cover_letter, profile_facts, resume_tailor
from backend.resume_engine.truthtext import normalize_text
from backend.resume_parser.experience_extractor import extract_experience

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "resumes" / "internship_resume.txt"
EXPERIENCE = extract_experience(FIXTURE.read_text(encoding="utf-8"))
JOB = {"title": "ML Engineer", "company": "testco", "company_display": "TestCo"}
REQ = {"role_summary": "Build ML services.", "must_have_skills": ["Python"],
       "nice_to_have_skills": [], "key_responsibilities": ["Ship"],
       "keywords_to_include": ["Python"]}
LINE = ("Machine Learning Intern | Acme Analytics Pvt. Ltd. | Jun 2025 – Aug 2025 | Bengaluru: "
        "• Built a ticket classification service in Python and FastAPI that tagged 12,000+ "
        "support tickets. • Reduced manual triage time by 30% with a confidence threshold "
        "and a review queue.")


@pytest.fixture
def intern(profile):
    return {**profile, "experience": EXPERIENCE}


def test_an_entry_is_one_line_with_its_bullets(intern):
    assert profile_facts.experience_line(EXPERIENCE[0]) == LINE
    assert profile_facts.experience_text(intern).splitlines()[0] == "- " + LINE
    # Other shapes still read: a description string, other key names.
    assert profile_facts.experience_line({"role": "Intern", "employer": "Zeta",
                                          "description": " • Did A. • Did B."}) == (
        "Intern | Zeta: • Did A. • Did B.")


def test_the_prompts_carry_the_internship(intern, fake_llm):
    seen = {}
    for step in ("cover_letter", "tailor_resume", "tailor_bullets"):
        fake_llm.on(step, lambda prompt, answer, step=step: seen.setdefault(step, prompt)
                    and answer)
    cover_letter.draft_cover_letter(intern, JOB, REQ, None)
    resume_tailor.tailor_resume_single_call(intern, REQ, None)
    resume_tailor.tailor_project_bullets(intern["projects"][0], REQ, None, intern)
    for step, prompt in seen.items():
        assert "Machine Learning Intern | Acme Analytics Pvt. Ltd." in prompt, step
        assert "Computer Vision Intern | Gamma Robotics | May 2024 - July 2024" in prompt, step
    assert "beyond the experience listed below" in seen["cover_letter"]


def test_the_letter_validator_accepts_the_internship_and_only_with_it(profile, intern):
    paragraph = ("As a Machine Learning Intern at Acme Analytics I built a ticket "
                 "classification service in FastAPI that tagged 12,000+ support tickets.")
    assert cover_letter.letter_review([paragraph], intern, JOB) == []
    [flagged] = cover_letter.letter_review([paragraph], profile, JOB)
    assert {"Acme", "FastAPI", "12000+"} <= set(flagged["flags"])


def test_the_claim_verifier_quotes_the_internship(intern):
    evidence = cv.evidence_block(intern)
    # (normalized, as all evidence is: the en dash is "-")
    assert "Experience (jobs and internships):\n- " + normalize_text(LINE) in evidence

    def guard(claim, quote):
        return cv.guard({"id": "p1", "claim": claim, "label": "SUPPORTED",
                         "evidence_quote": quote}, evidence, ["TestCo"])

    assert guard("interned at Acme Analytics as a Machine Learning Intern",
                 "Machine Learning Intern | Acme Analytics Pvt. Ltd.")["label"] == "SUPPORTED"
    assert guard("cut manual triage time by 30%",
                 "Reduced manual triage time by 30%")["label"] == "SUPPORTED"
    # Fragments from two bullets of the entry are two evidence items.
    r = guard("built a ticket classifier with a review queue",
              "Built a ticket classification service ... a review queue")
    assert r["reason"] == "the quote is not in the profile (verbatim)"
    # The company name alone, from the header item: fine.
    assert guard("worked at Gamma Robotics", "Gamma Robotics")["label"] == "SUPPORTED"


def test_the_resume_renders_the_experience_verbatim_and_only_when_there_is_some(profile, intern):
    projects = [{"title": "P", "duration": "", "bullets": ["Built P."]}]
    content = resume_tailor.assemble_resume_content(intern, JOB, REQ, projects, ["Python"])
    assert content["experience"] == [
        {k: e[k] for k in ("title", "company", "dates", "location", "bullets")}
        for e in EXPERIENCE]
    plain = resume_tailor.assemble_resume_content(profile, JOB, REQ, projects, ["Python"])
    assert "experience" not in plain
    assert list(plain) == ["candidate", "education", "skills", "projects", "target_role",
                           "target_company", "jd_summary"]
