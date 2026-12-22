"""Phase 7 E: the drafting prompts (cover letter, the agent's one-call
tailoring, the CLI's per-project tailoring) state the candidate's
education and experience, forbid availability, unlisted performance
figures, unlisted tools and other degree names, and no longer ask for
availability. The prompts are captured through the fake LLM."""
import pytest

from backend.resume_engine import cover_letter, resume_tailor

JOB = {"title": "AI Engineer", "company": "TestCo"}
REQ = {"role_summary": "Build RAG systems.", "must_have_skills": ["RAG"],
       "nice_to_have_skills": [], "key_responsibilities": ["Ship"],
       "keywords_to_include": ["RAG"]}
FORBIDDEN_REQUESTS = ("availability, thanks", "what they'd bring, availability",
                      '"built" -> "deployed production-grade"')


@pytest.fixture
def prompts(fake_llm):
    seen = {}

    def capture(step):
        def fn(prompt, answer):
            seen[step] = prompt
            return answer
        return fn
    for step in ("cover_letter", "tailor_resume", "tailor_bullets"):
        fake_llm.on(step, capture(step))
    return seen


def _all(profile, prompts):
    cover_letter.draft_cover_letter(profile, JOB, REQ, None)
    resume_tailor.tailor_resume_single_call(profile, REQ, None)
    resume_tailor.tailor_project_bullets(profile["projects"][0], REQ, None, profile)
    return prompts


def test_every_drafting_prompt_states_education_and_experience(profile, prompts):
    for step, prompt in _all(profile, prompts).items():
        assert "B.E. AI/ML, Test Institute, 2022 - 2026" in prompt, step
        assert "none listed" in prompt, step                       # no experience in it


def test_listed_experience_reaches_the_prompts(profile, prompts):
    profile = {**profile, "experience": [{"title": "ML Intern", "company": "Acme Analytics",
                                          "duration": "Jun 2025 - Aug 2025"}]}
    for step, prompt in _all(profile, prompts).items():
        assert "ML Intern | Acme Analytics | Jun 2025 - Aug 2025" in prompt, step
    letter = prompts["cover_letter"]
    assert "beyond the experience listed below" in letter
    assert "none is listed" not in letter


def test_the_letter_prompt_forbids_what_the_groq_run_made_up(profile, prompts):
    letter = _all(profile, prompts)["cover_letter"]
    assert "name the degree exactly as given (B.E. AI/ML)" in letter
    assert "never infer one" in letter
    assert "Do NOT mention availability, a start date" in letter
    assert "performance, latency, speed, scale" in letter
    assert "Do NOT add any tool, platform, framework, language or company" in letter
    assert "none is listed; the candidate's evidence is projects" in letter
    # paragraph 3 no longer asks for availability (nor, since Phase 8, for
    # "what they would bring": a concrete fact instead)
    assert "- paragraph 3: brief close -- one concrete thing from the evidence" in letter
    assert "availability" not in letter.split("- paragraph 3:")[1]
    for request in FORBIDDEN_REQUESTS:
        assert request not in letter


def test_the_tailoring_prompts_forbid_the_same_claims(profile, prompts):
    found = _all(profile, prompts)
    for step in ("tailor_resume", "tailor_bullets"):
        prompt = found[step]
        assert '"production-style" is not "production-grade"' in prompt, step
        assert "performance, latency, speed, scale, throughput or user figure" in prompt, step
        assert "Do NOT mention a degree, an employer, availability or a start date" in prompt
        assert "never infer a" in prompt and "different degree" in prompt
        for request in FORBIDDEN_REQUESTS:
            assert request not in prompt, (step, request)


def test_a_profile_without_education_says_so(profile, prompts):
    letter = _all({**profile, "education": []}, prompts)["cover_letter"]
    assert "(none listed)" in letter and "Candidate education (state it exactly as written):\n- none listed" in letter


def test_the_letter_prompt_forbids_unsupported_adjectives(profile, prompts):
    """Phase 8: every Phase 7 letter needed review for adjectives the
    profile doesn't support ("proven", "strong foundations", ...)."""
    letter = _all(profile, prompts)["cover_letter"]
    for word in ('"proven"', '"track record"', '"strong foundation(s)"', '"extensive"',
                 '"expert" / "expertise"', '"passionate about"'):
        assert word in letter, word
    assert "never claim mastery" in letter
    assert "one concrete thing from the evidence" in letter
    assert "what they would bring to the role" not in letter
