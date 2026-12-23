"""Phase 8 A.4: the resume parser extracts experience entries (company,
title, dates, location, bullets) from the internship fixture
(tests/fixtures/resumes/internship_resume.txt: two layouts, one EXPERIENCE
section before PROJECTS and one INTERNSHIPS section after them), and the
project extractor no longer reads an INTERNSHIPS section as a project."""
from pathlib import Path

import pytest

from backend.resume_parser.experience_extractor import extract_experience
from backend.resume_parser.project_extractor import extract_projects

FIXTURE = Path(__file__).resolve().parent / "fixtures" / "resumes" / "internship_resume.txt"
TEXT = FIXTURE.read_text(encoding="utf-8")

EXPECTED = [
    {"title": "Machine Learning Intern", "company": "Acme Analytics Pvt. Ltd.",
     "dates": "Jun 2025 – Aug 2025", "location": "Bengaluru",
     "bullets": ["Built a ticket classification service in Python and FastAPI that tagged "
                 "12,000+ support tickets.",
                 "Reduced manual triage time by 30% with a confidence threshold and a "
                 "review queue."]},
    {"title": "Data Science Intern", "company": "Beta Labs", "dates": "Jan 2025 - Mar 2025",
     "location": "Remote",
     "bullets": ["Cleaned and analysed survey data with Pandas and built dashboards in "
                 "Streamlit."]},
    {"title": "Computer Vision Intern", "company": "Gamma Robotics",
     "dates": "May 2024 - July 2024", "location": "",
     "bullets": ["Labelled 5,000 images for a defect detector.",
                 "Trained a baseline detector and reported its precision."]},
]


def test_the_fixture_internships_are_extracted():
    assert extract_experience(TEXT) == EXPECTED


def test_an_internships_section_after_projects_is_not_a_project():
    assert [p["title"] for p in extract_projects(TEXT)] == [
        "Medical AI Copilot (RAG-based Clinical Assistant)", "Diabetic Retinopathy Detection"]


@pytest.mark.parametrize("header, expected", [
    ("Software Engineering Intern at Delta Systems (06/2024 - Present)",
     {"title": "Software Engineering Intern", "company": "Delta Systems",
      "dates": "06/2024 - Present", "location": ""}),
    ("Delta Systems — Research Assistant — Summer 2024",
     {"title": "Research Assistant", "company": "Delta Systems", "dates": "Summer 2024",
      "location": ""}),
    ("Analyst, Epsilon Capital, Mumbai, 2023 - 2024",
     {"title": "Analyst", "company": "Epsilon Capital", "dates": "2023 - 2024",
      "location": "Mumbai"}),
])
def test_one_line_headers(header, expected):
    [entry] = extract_experience(f"WORK EXPERIENCE\n{header}\n• Did one thing.\nSKILLS\nPython")
    assert {k: entry[k] for k in expected} == expected
    assert entry["bullets"] == ["Did one thing."]


def test_paragraph_descriptions_and_entries_without_bullets():
    text = ("Professional Experience\n"
            "Data Analyst | Zeta Corp\n2021 - 2022\n"
            "Built weekly reports for the sales team in Excel and SQL.\n"
            "Intern | Eta Labs\n2020 - 2021\n"
            "Education\nB.E.")
    assert extract_experience(text) == [
        {"title": "Data Analyst", "company": "Zeta Corp", "dates": "2021 - 2022",
         "location": "", "bullets": ["Built weekly reports for the sales team in Excel and SQL."]},
        {"title": "Intern", "company": "Eta Labs", "dates": "2020 - 2021", "location": "",
         "bullets": []}]


def test_no_experience_section_means_no_entries():
    assert extract_experience("PROJECTS\nA\n• Built A.\nSKILLS\nPython") == []


def test_a_real_pdf_with_an_internship_parses_end_to_end(tmp_path):
    """The fixture as a real PDF (PyMuPDF writes it, one line per text
    line), through parse_resume_pdf: experience, projects and education."""
    pymupdf = pytest.importorskip("pymupdf")
    pytest.importorskip("pandas")
    from backend.resume_parser.api import parse_resume_pdf
    doc = pymupdf.open()
    page = doc.new_page(width=1000, height=1400)
    y = 40
    for line in TEXT.splitlines():
        page.insert_text((40, y), line, fontsize=9, fontname="china-s")  # Unicode font
        y += 13
    path = tmp_path / "internship_resume.pdf"
    doc.save(path)
    profile = parse_resume_pdf(path)
    assert [(e["title"], e["company"], e["dates"]) for e in profile["experience"]] == [
        (e["title"], e["company"], e["dates"]) for e in EXPECTED]
    assert profile["experience"][0]["bullets"] == EXPECTED[0]["bullets"]
    assert [p["title"] for p in profile["projects"]] == [
        "Medical AI Copilot (RAG-based Clinical Assistant)", "Diabetic Retinopathy Detection"]
    assert profile["education"][0]["degree"] == "B.E. Information Science"
