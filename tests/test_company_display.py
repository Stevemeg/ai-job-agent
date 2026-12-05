"""Phase 7 F: company display names. canonical_jobs.company stays the ATS
slug (the key); the display name -- Greenhouse's company_name, else the
source config's map, else the slug -- is what letters, Re: lines, packets,
follow-ups and the Inbox show, with titles trimmed. No database here (the
corpus and API side is tests/test_company_display_db.py)."""
import pytest

from backend.agent import followups, packet
from backend.job_scraper import ats_collector
from backend.job_scraper.company_names import COMPANY_DISPLAY_NAMES, display_name
from backend.resume_engine import cover_letter, resume_tailor

JOB = {"title": "  Backend Engineer, Analytics (Golang)   ", "company": "gitlab",
       "company_display": "GitLab"}


@pytest.mark.parametrize("slug,stored,expected", [
    ("gitlab", "GitLab", "GitLab"),                  # stored wins
    ("doordashusa", "DoorDash  USA ", "DoorDash USA"),
    ("sarvam", None, "Sarvam AI"),                   # the source config's map
    ("SARVAM", "", "Sarvam AI"),
    ("zyphra", None, "zyphra"),                      # slug fallback
    (None, None, ""),
])
def test_display_name(slug, stored, expected):
    assert display_name(slug, stored) == expected


def test_every_configured_slug_has_a_display_name():
    slugs = {s for _, s in ats_collector.default_sources()}
    assert slugs <= set(COMPANY_DISPLAY_NAMES)


def test_the_collector_captures_the_display_name(monkeypatch):
    payloads = {
        "greenhouse": {"jobs": [{"title": "AI Engineer", "company_name": "GitLab",
                                 "location": {"name": "Remote, India"}, "id": 1,
                                 "absolute_url": "u", "content": "<p>d</p>"}]},
        "lever": [{"text": "ML Engineer", "id": "x", "categories": {"location": "Bengaluru"},
                   "descriptionPlain": "d", "hostedUrl": "u"}],
        "ashby": {"jobs": [{"title": "ML Engineer", "id": "y", "location": "Bengaluru",
                            "descriptionPlain": "d", "jobUrl": "u"}]},
    }
    monkeypatch.setattr(ats_collector, "_board",
                        lambda label, slug, url, *a, **k: payloads[label])
    assert ats_collector.fetch_greenhouse_jobs("gitlab")[0]["company_display"] == "GitLab"
    assert ats_collector.fetch_lever_jobs("cred")[0]["company_display"] == "CRED"
    assert ats_collector.fetch_ashby_jobs("sarvam")[0]["company_display"] == "Sarvam AI"
    assert ats_collector.fetch_ashby_jobs("newco")[0]["company_display"] is None
    job = ats_collector.fetch_ashby_jobs("sarvam")[0]
    assert job["company"] == "sarvam"                # the key is unchanged


def test_the_letter_uses_the_display_name_and_a_trimmed_title(profile, fake_llm):
    seen = {}
    fake_llm.on("cover_letter", lambda prompt, answer: seen.setdefault("p", prompt) and answer)
    cover_letter.draft_cover_letter(profile, JOB, {}, None)
    assert "Target role: Backend Engineer, Analytics (Golang) at GitLab\n" in seen["p"]
    text = cover_letter.cover_letter_text(["Hello."], profile, JOB)
    assert "Re: Backend Engineer, Analytics (Golang) -- GitLab\n" in text
    payload = cover_letter._docx_payload(["Hello."], profile, JOB)
    assert (payload["target_company"], payload["target_role"]) == (
        "GitLab", "Backend Engineer, Analytics (Golang)")
    content = resume_tailor.assemble_resume_content(profile, JOB, {}, [], [])
    assert (content["target_company"], content["target_role"]) == (
        "GitLab", "Backend Engineer, Analytics (Golang)")


def test_without_a_display_name_the_slug_is_used(profile):
    job = {"title": "AI Engineer", "company": "TestCo"}
    assert "Re: AI Engineer -- TestCo\n" in cover_letter.cover_letter_text(["x"], profile, job)
    assert cover_letter.company_names(job) == ["TestCo"]


SARVAM = {"title": "AI Engineer", "company": "sarvam", "company_display": "Sarvam AI"}


@pytest.mark.parametrize("paragraph,job", [
    ("GitLab's tenant scale work fits my retrieval project.", JOB),
    ("I would bring my RAG work to gitlab.", JOB),
    ("Sarvam AI builds speech models; I built RAG systems.", SARVAM),
    ("I admire sarvam and its models.", SARVAM),
])
def test_the_letter_validator_accepts_display_name_and_slug(profile, paragraph, job):
    assert cover_letter.letter_review([paragraph], profile, job) == []


def test_another_company_is_still_flagged(profile):
    assert cover_letter.letter_review(["I admire GitLab's work."], profile, SARVAM) == [
        {"paragraph": 1, "flags": ["GitLab"]}]


def test_packets_and_follow_ups_use_the_display_name():
    app = {"id": 7, "job_id": 3, "title": "Backend Engineer", "company": "gitlab",
           "company_display": "GitLab", "location": "Remote, India", "apply_link": "u",
           "match_score": 24.99, "needs_review": False}
    body = packet.build_packet(app=app, approval={"application_version": 1, "id": 1,
                                                  "decided_at": "t"},
                               artifacts={}, explanation={}, jd_requirements={},
                               contact=None)
    assert (body["job"]["company"], body["job"]["company_slug"]) == ("GitLab", "gitlab")
    assert followups.paragraphs_for(app)[0].startswith(
        "I recently applied for the Backend Engineer role at GitLab ")
    assert followups.paragraphs_for({**app, "company_display": None})[0].endswith(
        "at gitlab and wanted to follow up on my application.")


def test_the_inbox_shows_the_display_name():
    pytest.importorskip("streamlit")      # the Inbox is a Streamlit view
    from backend.ui.views import inbox
    line = inbox.follow_up_line({"title": "Backend Engineer", "company": "gitlab",
                                 "company_display": "GitLab", "location": "Remote, India"})
    assert line.startswith("Backend Engineer at GitLab (Remote, India)")
