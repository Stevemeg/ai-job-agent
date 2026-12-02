"""Phase 8 A.4: the profile editor (Review & Edit) adds and corrects
education and experience. The row helpers (backend/ui/views/profile_form.py)
need no Streamlit; the form itself runs through Streamlit's AppTest where
Streamlit is installed (skipped per test otherwise, like the other views)."""
import json

import pytest

from backend.ui.views import profile_form

INTERN = {"title": "ML Intern", "company": "Acme Analytics", "dates": "Jun 2025 - Aug 2025",
          "location": "Bengaluru", "bullets": ["Built a ticket classifier.", "Wrote tests."]}


def test_rows_show_every_entry_plus_a_blank_one(profile):
    rows = profile_form.education_rows(profile)
    assert rows == [{"degree": "B.E. AI/ML", "college": "Test Institute",
                     "years": "2022 - 2026", "cgpa": "8.0"},
                    {"degree": "", "college": "", "years": "", "cgpa": ""}]
    exp = profile_form.experience_rows({**profile, "experience": [INTERN]})
    assert exp[0] == {"title": "ML Intern", "company": "Acme Analytics",
                      "dates": "Jun 2025 - Aug 2025", "location": "Bengaluru",
                      "bullets_text": "Built a ticket classifier.\nWrote tests."}
    assert exp[1]["title"] == "" and len(exp) == 2
    assert len(profile_form.experience_rows(profile)) == 1     # just the blank one


def test_saving_rows_drops_empty_ones_and_splits_bullets():
    assert profile_form.experience_from_form([
        {"title": " ML  Intern ", "company": "Acme Analytics", "dates": "Jun 2025 - Aug 2025",
         "location": "Bengaluru", "bullets_text": "• Built a ticket classifier.\n\n- Wrote tests."},
        {"title": "", "company": "", "dates": "2024", "location": "", "bullets_text": "  "},
    ]) == [INTERN]
    assert profile_form.education_from_form([
        {"degree": "B.E.", "college": "X", "years": "2026", "cgpa": None},
        {"degree": "", "college": "", "years": "", "cgpa": ""}]) == [
        {"college": "X", "degree": "B.E.", "cgpa": "", "years": "2026"}]


def test_parser_shapes_and_other_key_names_edit_the_same_way():
    rows = profile_form.experience_rows({"experience": [
        {"role": "Analyst", "employer": "Zeta", "description": " • Did A. • Did B."}]})
    assert rows[0]["title"] == "Analyst" and rows[0]["company"] == "Zeta"
    assert rows[0]["bullets_text"] == "Did A.\nDid B."


SCRIPT = '''
import json, os
import streamlit as st
from backend.ui.views import review
review.render(json.loads(open(os.environ["PROFILE_EDITOR_TEST"], encoding="utf-8").read()))
'''


def test_the_form_adds_an_internship_and_a_second_degree(tmp_path, monkeypatch, profile):
    pytest.importorskip("streamlit")
    from streamlit.testing.v1 import AppTest
    from backend.resume_parser import api as parser_api
    source = tmp_path / "profile_in.json"
    source.write_text(json.dumps({**profile, "custom_key": "kept"}), encoding="utf-8")
    saved = tmp_path / "candidate_profile.json"
    monkeypatch.setattr(parser_api, "PROFILE_FILE", saved)
    monkeypatch.setenv("PROFILE_EDITOR_TEST", str(source))
    script = tmp_path / "editor_app.py"
    script.write_text(SCRIPT, encoding="utf-8")

    at = AppTest.from_file(str(script), default_timeout=30).run()
    assert not at.exception
    at.text_input(key="ed_d_1").input("PUC")
    at.text_input(key="ed_c_1").input("Test PU College")
    at.text_input(key="xp_t_0").input("ML Intern")
    at.text_input(key="xp_c_0").input("Acme Analytics")
    at.text_input(key="xp_d_0").input("Jun 2025 - Aug 2025")
    at.text_input(key="xp_l_0").input("Bengaluru")
    at.text_area(key="xp_b_0").input("Built a ticket classifier.\nWrote tests.")
    at.button[0].click().run()
    assert not at.exception

    out = json.loads(saved.read_text(encoding="utf-8"))
    assert out["experience"] == [INTERN]
    assert [e["degree"] for e in out["education"]] == ["B.E. AI/ML", "PUC"]
    assert out["projects"][0]["title"] == profile["projects"][0]["title"]
    assert out["custom_key"] == "kept"
