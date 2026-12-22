"""
review.py -- Review & Edit step between parsing and analysis.

The parser is imperfect, so the user confirms/fixes extracted data BEFORE
any scores or recommendations are computed. Per-section parse-confidence
badges tell them where to look; warnings quote the exact suspect item.

Edits rebuild the same candidate_profile.json schema the whole pipeline
already consumes -- no downstream changes needed. Skill categories/domains
are preserved for kept skills; user-added skills get a neutral category.

Phase 8 (the profile editor): every education entry is editable, plus a
blank row to add one, and so is the experience (jobs and internships) the
parser extracted, plus a blank entry; empty rows are dropped
(profile_form.py). Profile keys the form doesn't edit are kept.
"""
from __future__ import annotations

import re

import streamlit as st

from backend.analysis.parse_confidence import compute_parse_confidence
# resume_parser.api pulls in PyMuPDF (fitz) -- deferred into render()'s
# submit branch so it doesn't load at Streamlit boot for every tab/page.
from .. import theme
from . import profile_form


def _conf_pill(pct: float) -> str:
    variant = "green" if pct >= 85 else "amber" if pct >= 60 else "red"
    return f'<span class="uja-pill {variant}">{pct:.0f}% confident</span>'


def _bullets_to_text(description: str) -> str:
    bullets = [b.strip() for b in re.split("•", description or "") if b.strip()]
    return "\n".join(bullets)


def _text_to_description(text: str) -> str:
    bullets = [line.strip().lstrip("-•").strip()
               for line in text.splitlines() if line.strip()]
    return " • " + " • ".join(bullets) if bullets else ""


def render(profile: dict) -> None:
    conf = compute_parse_confidence(profile)

    st.title("Review what we extracted")
    st.markdown(f'<p class="uja-muted">Overall parse confidence: '
                f'<b>{conf["overall"]:.0f}%</b>. Fix anything wrong below — '
                'accurate input means accurate recommendations.</p>',
                unsafe_allow_html=True)

    all_warnings = [w for s in conf["sections"].values() for w in s["warnings"]]
    if all_warnings:
        with st.expander(f"⚠️ {len(all_warnings)} thing(s) to double-check",
                         expanded=True):
            for w in all_warnings:
                st.markdown(f"- {w}")

    with st.form("review_form"):
        # ---- Contact ----
        st.markdown("#### Contact " + _conf_pill(
            conf["sections"]["Contact"]["confidence"]), unsafe_allow_html=True)
        c1, c2 = st.columns(2)
        with c1:
            name = st.text_input("Name", profile.get("name") or "")
            email = st.text_input("Email", profile.get("email") or "")
            phone = st.text_input("Phone", profile.get("phone") or "")
        with c2:
            linkedin = st.text_input("LinkedIn", profile.get("linkedin") or "")
            github = st.text_input("GitHub", profile.get("github") or "")

        # ---- Skills ----
        st.markdown("#### Skills " + _conf_pill(
            conf["sections"]["Skills"]["confidence"]), unsafe_allow_html=True)
        existing = {s["skill"]: s for s in profile.get("skills", [])}
        skills_text = st.text_area(
            "One skill per line (add missing ones, delete wrong ones)",
            "\n".join(existing.keys()), height=180)

        # ---- Education (every entry, plus a blank row to add one) ----
        st.markdown("#### Education " + _conf_pill(
            conf["sections"]["Education"]["confidence"]), unsafe_allow_html=True)
        edu_rows = profile_form.education_rows(profile)
        edited_education = []
        for i, edu in enumerate(edu_rows):
            if i == len(edu_rows) - 1:
                st.markdown('<p class="uja-muted">Add another (leave empty to skip):</p>',
                            unsafe_allow_html=True)
            e1, e2 = st.columns(2)
            with e1:
                degree = st.text_input("Degree", edu["degree"], key=f"ed_d_{i}")
                college = st.text_input("Institution", edu["college"], key=f"ed_c_{i}")
            with e2:
                years = st.text_input("Years", edu["years"], key=f"ed_y_{i}")
                cgpa = st.text_input("CGPA / GPA", edu["cgpa"], key=f"ed_g_{i}")
            edited_education.append({"degree": degree, "college": college,
                                     "years": years, "cgpa": cgpa})

        # ---- Experience (Phase 8: jobs and internships) ----
        st.markdown("#### Experience (jobs and internships)")
        st.markdown('<p class="uja-muted">The cover letters and the claim check use '
                    'these exactly as written; the resume lists them as they are. One '
                    'bullet per line; an empty entry is removed.</p>',
                    unsafe_allow_html=True)
        exp_rows = profile_form.experience_rows(profile)
        edited_experience = []
        for i, job in enumerate(exp_rows):
            st.markdown("**Add an entry**" if i == len(exp_rows) - 1 else f"**Entry {i + 1}**")
            x1, x2 = st.columns(2)
            with x1:
                title = st.text_input("Title / role", job["title"], key=f"xp_t_{i}")
                company = st.text_input("Company", job["company"], key=f"xp_c_{i}")
            with x2:
                dates = st.text_input("Dates", job["dates"], key=f"xp_d_{i}")
                location = st.text_input("Location", job["location"], key=f"xp_l_{i}")
            bullets_text = st.text_area("What you did", job["bullets_text"], height=100,
                                        key=f"xp_b_{i}")
            edited_experience.append({"title": title, "company": company, "dates": dates,
                                      "location": location, "bullets_text": bullets_text})

        # ---- Projects ----
        st.markdown("#### Projects " + _conf_pill(
            conf["sections"]["Projects"]["confidence"]), unsafe_allow_html=True)
        st.markdown('<p class="uja-muted">One bullet per line. Empty title = '
                    'project removed.</p>', unsafe_allow_html=True)
        edited_projects = []
        for i, p in enumerate(profile.get("projects", [])):
            st.markdown(f"**Project {i + 1}**")
            pc1, pc2 = st.columns([3, 1])
            with pc1:
                title = st.text_input("Title", p.get("title") or "",
                                      key=f"pt_{i}")
            with pc2:
                duration = st.text_input("Duration", p.get("duration") or "",
                                         key=f"pd_{i}")
            bullets_text = st.text_area(
                "Bullets", _bullets_to_text(p.get("description", "")),
                height=140, key=f"pb_{i}", label_visibility="collapsed")
            edited_projects.append((title, duration, bullets_text))

        submitted = st.form_submit_button("Save & Analyze →", type="primary",
                                          use_container_width=True)

    if submitted:
        from backend.resume_parser.api import save_profile
        skills = []
        for line in skills_text.splitlines():
            skill = line.strip()
            if not skill:
                continue
            kept = existing.get(skill)
            skills.append(kept or {"skill": skill, "category": "Other",
                                   "domain": "General"})

        projects = [
            {"title": t.strip(), "duration": d.strip(),
             "description": _text_to_description(b)}
            for t, d, b in edited_projects if t.strip()
        ]

        updated = {
            "name": name.strip(), "email": email.strip(),
            "phone": phone.strip(),
            "linkedin": linkedin.strip() or None,
            "github": github.strip() or None,
            "skills": skills,
            "education": profile_form.education_from_form(edited_education),
            "projects": projects,
            "experience": profile_form.experience_from_form(edited_experience),
        }
        # Keys this form doesn't edit are kept as they were.
        save_profile({**{k: v for k, v in profile.items() if k not in updated}, **updated})
        st.cache_data.clear()          # profile changed -> recompute analysis
        st.session_state.profile_just_parsed = True
        st.session_state.stage = "dashboard"
        st.rerun()
