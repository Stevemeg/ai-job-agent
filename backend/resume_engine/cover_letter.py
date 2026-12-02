"""
cover_letter.py -- Ollama-powered cover letter generation.

Same pipeline shape as resume_tailor.py: pick a ranked job, extract JD
requirements via Mistral, then draft a short cover letter grounded ONLY in
the candidate's real profile. Every paragraph passes through the same
hallucination validator used for tailored resumes -- flagged paragraphs are
reported so you can review before sending.

Steps, callable one at a time (the agent graph runs each as its own node):

  draft_cover_letter(profile, job, jd_requirements, model)   1 LLM call
  validate_letter(paragraphs, profile) / letter_review(...)  no LLM
  render_cover_letter(paragraphs, output_path, profile, job) .txt or .docx

generate_for_job() chains them (plus extract_jd_requirements) for the UI.

The truthfulness check is the cover-letter validator
(letter_validator.py) for every letter -- the UI, this CLI and the agent's
drafts, edits and follow-ups: sentence-starting words and lower-case
hyphenated words aren't flagged on their capital or hyphen alone, known
names that start a sentence are. Resume bullets keep the bullet validator
(validate_tailored.validate_bullet).

Run from project root:
    python -m backend.resume_engine.cover_letter --rank 1
    python -m backend.resume_engine.cover_letter --rank 3 --txt-only
"""
import argparse
import json
import re
import sys
from pathlib import Path
from ..config import DATA_DIR, PROFILE_FILE, RANKED_FILE
from .resume_tailor import (call_ollama, extract_jd_requirements,
                            DEFAULT_MODEL, OllamaUnavailableError,
                            DocxRenderError, _run_node)
from .letter_validator import validate_letter_paragraph
from .profile_facts import (degree_names, education_text, experience_entries,
                            experience_text, strings as _strings)
from .truthtext import normalize_text

DOCX_SCRIPT = Path(__file__).resolve().parent / "generate_cover_letter_docx.js"


def company_name(job):
    """The company as a letter names it: its display name (Phase 7), else
    the stored company (the board slug, or whatever a caller passed)."""
    return " ".join(str(job.get("company_display") or job.get("company") or "").split())


def company_names(job):
    """Every name the target company goes by (display name and slug): a
    letter may use either."""
    names = [company_name(job), str(job.get("company") or "").strip()]
    return [n for i, n in enumerate(names) if n and n not in names[:i]]


def job_title(job):
    return " ".join(str(job.get("title") or "").split())


def _profile_evidence_text(profile):
    """Everything the candidate can truthfully claim, as one search string:
    name, skills, education, projects and (Phase 7) experience entries."""
    parts = [profile.get("name", "")]
    parts += [s["skill"] for s in profile.get("skills", [])]
    for e in profile.get("education", []):
        parts += [e.get("college", ""), e.get("degree", ""), e.get("years", ""),
                  e.get("cgpa", "")]
    for p in profile.get("projects", []):
        parts += [p.get("title", ""), p.get("description", "")]
    for e in experience_entries(profile):
        parts += _strings(e)
    return " ".join(str(p) for p in parts if p)


def draft_cover_letter(profile, job, jd_requirements, model):
    """Ask the model for 3 short body paragraphs grounded in the real
    profile: its education and experience are stated, never inferred, and
    availability, unlisted performance figures, unlisted tools and other
    degree names are forbidden (Phase 7), and so are adjectives and
    superlatives the evidence doesn't state ("proven", "extensive",
    "expert", ...: Phase 8, after every Phase 7 letter used some)."""
    projects_text = "\n".join(
        f"- {p['title']}: {p['description'][:400]}"
        for p in profile.get("projects", []))
    skills_text = ", ".join(s["skill"] for s in profile.get("skills", []))
    role_summary = (jd_requirements or {}).get("role_summary", "")
    must_have = (jd_requirements or {}).get("must_have_skills", [])
    degrees = " / ".join(degree_names(profile)) or "none listed"
    experience_rule = ("Do NOT claim any work experience, internship or employer beyond "
                       "the experience listed below."
                       if experience_entries(profile) else
                       "Do NOT claim professional work experience, an internship or an "
                       "employer -- none is listed; the candidate's evidence is projects.")

    prompt = f"""You are an expert career coach writing a cover letter body for a new
graduate applying to a specific role. Return ONLY valid JSON.

STRICT RULES -- violations make the letter fraudulent:
1. Use ONLY the skills, projects, metrics, education and experience listed below.
   Do NOT add any tool, platform, framework, language or company that is not
   listed.
2. {experience_rule}
3. Education: name the degree exactly as given ({degrees}). Never name another
   degree or field of study, and never infer one (no "computer science" unless
   that is the degree given).
4. Do NOT mention availability, a start date, a notice period or relocation.
5. Do NOT claim any performance, latency, speed, scale, throughput, uptime or
   user figure unless it is written in the evidence below.
6. Keep it specific and concrete: name the actual projects and real metrics.
7. No cliches like "I am writing to express my interest" -- open with substance.
8. No adjectives or superlatives about the candidate that the evidence does not
   state: never "proven", "track record", "strong foundation(s)", "extensive",
   "expert" / "expertise", "deep experience", "passionate about", "rigorous",
   "highly skilled", and never claim mastery, leadership or seniority. State
   what the candidate did instead: the project, the tools, the result, as the
   evidence states it.

Target role: {job_title(job)} at {company_name(job)}
Role summary: {role_summary}
Role must-have skills: {json.dumps(must_have)}

Candidate education (state it exactly as written):
{education_text(profile)}

Candidate experience (jobs and internships):
{experience_text(profile)}

Candidate skills: {skills_text}

Candidate projects (the ONLY permitted evidence):
{projects_text}

Write 3 short paragraphs (2-3 sentences each):
- paragraph 1: who the candidate is (their degree as given) + the single strongest
  reason they fit THIS role, as a fact from the evidence
- paragraph 2: 1-2 specific projects with real metrics that prove the fit
- paragraph 3: brief close -- one concrete thing from the evidence they would apply
  in this role (a project, tool or result, stated plainly), and thanks

Return this exact JSON structure:
{{
  "paragraphs": ["paragraph 1", "paragraph 2", "paragraph 3"]
}}"""
    result = call_ollama(prompt, model)
    if result and isinstance(result.get("paragraphs"), list):
        # Normalized as stored and validated (truthtext: dashes, spaces).
        return [normalize_text(p) for p in result["paragraphs"]
                if isinstance(p, str) and p.strip()]
    return None


def validate_letter(paragraphs, profile, job=None):
    """Run each paragraph through the cover-letter validator
    (letter_validator.py). `job` gives it the target company, which a
    letter may name. Role words are filtered by the caller (letter_review,
    the CLI). Returns list of per-paragraph results.
    """
    evidence = _profile_evidence_text(profile)
    skills = [s["skill"] for s in profile.get("skills", [])]
    targets = company_names(job or {})
    return [validate_letter_paragraph(p, evidence, skills, target_company=targets)
            for p in paragraphs]


def letter_review(paragraphs, profile, job, jd_text=None):
    """The truthfulness review a reader acts on: [{"paragraph": n,
    "flags": [...]}] for each paragraph with unverified claims. Company and
    role words are not flags (a letter must name them).

    Phase 8: when the job description is known (`jd_text`, else the job's
    clean_description), each entry also has "categories": {flag:
    "jd_term" | "unverified" | "number"}. A jd_term is a flagged term the
    JOB DESCRIPTION names (the employer's product, a tool it asks for): it
    is still a flag -- the letter may be claiming the candidate used it --
    but the Inbox lists it apart from terms that come from nowhere. The
    DB-less UI passes no JD text, so its review is unchanged."""
    from .validate_tailored import Evidence
    expected = {*(n.lower() for n in company_names(job)), *(
        w.lower() for w in re.findall(r"[A-Za-z]+", job.get("title") or ""))}
    jd = jd_text if jd_text is not None else (job or {}).get("clean_description")
    jd_evidence = Evidence(normalize_text(jd)) if isinstance(jd, str) and jd.strip() else None
    review = []
    for i, r in enumerate(validate_letter(paragraphs, profile, job), 1):
        terms = [t for t in r["flagged_terms"] if t.lower() not in expected]
        flags = terms + r["flagged_numbers"]
        if not flags:
            continue
        entry = {"paragraph": i, "flags": flags}
        if jd_evidence is not None:
            entry["categories"] = {
                **{t: "jd_term" if jd_evidence.verifies(t) else "unverified" for t in terms},
                **{n: "number" for n in r["flagged_numbers"]}}
        review.append(entry)
    return review


def jd_terms(review) -> list[str]:
    """The flags of a letter_review that are jd_term."""
    return [f for r in review or [] for f, c in (r.get("categories") or {}).items()
            if c == "jd_term"]


def cover_letter_text(paragraphs, profile, job):
    """The plain-text letter: contact lines, subject, body, sign-off."""
    letter_lines = [profile.get("name", ""), profile.get("email", ""),
                    profile.get("phone", ""), "",
                    f"Re: {job_title(job)} -- {company_name(job)}",
                    "", "Dear Hiring Team,", ""]
    for p in paragraphs:
        letter_lines += [p, ""]
    letter_lines += ["Sincerely,", profile.get("name", "")]
    return "\n".join(letter_lines)


def _docx_payload(paragraphs, profile, job):
    return {
        "candidate": {"name": profile.get("name", ""),
                      "email": profile.get("email", ""),
                      "phone": profile.get("phone", ""),
                      "linkedin": profile.get("linkedin", "")},
        "target_role": job_title(job),
        "target_company": company_name(job),
        "paragraphs": paragraphs,
    }


def render_cover_letter(paragraphs, output_path, profile, job):
    """Write the letter to output_path and return the path: a .docx via
    the Node generator, anything else as plain text. For a .docx, raises
    FileNotFoundError if node is not on PATH and DocxRenderError (a
    RuntimeError, with the generator's .stderr) if the generator fails."""
    output_path = Path(output_path)
    if output_path.suffix.lower() == ".docx":
        result = _run_node(DOCX_SCRIPT, _docx_payload(paragraphs, profile, job),
                           output_path)
        if result.returncode != 0:
            raise DocxRenderError(
                f"docx generation failed: {result.stderr[:400]}", result.stderr)
    else:
        with open(output_path, "w", encoding="utf-8") as f:
            f.write(cover_letter_text(paragraphs, profile, job))
    return output_path


def default_letter_path(job, suffix, output_dir=None):
    """<output_dir, default DATA_DIR>/cover_letter_<company>_<title><suffix>."""
    safe_company = re.sub(r'[^\w]', '_', (job.get('company') or 'company').lower())
    safe_title = re.sub(r'[^\w]', '_', (job.get('title') or 'role').lower())[:30]
    return (Path(output_dir) if output_dir else DATA_DIR) / \
        f"cover_letter_{safe_company}_{safe_title}{suffix}"


def generate_for_job(profile, job, jd_text, model=DEFAULT_MODEL,
                     make_docx=True, output_dir=None):
    """Full cover-letter pipeline for one job -- entry point for the UI and
    future API. Returns (docx_or_txt_path, paragraphs, review) where review
    is a list of {"paragraph": n, "flags": [...]} for unverified claims
    (company/role mentions excluded -- a letter must name them). Files go
    to output_dir (default DATA_DIR); the .txt is always written, and is
    what is returned if the .docx can't be made.

    Raises OllamaUnavailableError or RuntimeError."""
    jd_requirements = extract_jd_requirements(jd_text or "", model)
    paragraphs = draft_cover_letter(profile, job, jd_requirements, model)
    if not paragraphs:
        raise RuntimeError("The model did not return usable paragraphs -- "
                           "try again (LLM output is non-deterministic).")
    review = letter_review(paragraphs, profile, job)
    txt_path = render_cover_letter(
        paragraphs, default_letter_path(job, ".txt", output_dir), profile, job)
    if not make_docx:
        return txt_path, paragraphs, review
    try:
        docx_path = render_cover_letter(
            paragraphs, default_letter_path(job, ".docx", output_dir), profile, job)
    except (FileNotFoundError, DocxRenderError):
        return txt_path, paragraphs, review        # no node -> .txt still valid
    return docx_path, paragraphs, review


def main():
    parser = argparse.ArgumentParser(description="Generate a tailored cover letter")
    parser.add_argument("--rank", type=int, default=1, help="Rank of the job (1=top match)")
    parser.add_argument("--model", default=DEFAULT_MODEL,
                        help="Override the provider's default model "
                             "(Ollama locally, Groq when GROQ_API_KEY is set)")
    parser.add_argument("--txt-only", action="store_true",
                        help="Skip .docx generation, write .txt only")
    args = parser.parse_args()

    with open(PROFILE_FILE, "r", encoding="utf-8") as f:
        profile = json.load(f)
    with open(DATA_DIR / "jobs.json", "r", encoding="utf-8") as f:
        jobs = json.load(f)

    if RANKED_FILE.exists():
        print(f"Loading ranked list from {RANKED_FILE}...")
        with open(RANKED_FILE, "r", encoding="utf-8") as f:
            ranked = json.load(f)
    else:
        print("No saved ranked list found -- ranking inline (this may take a moment)...")
        from ..matching_engine.matcher import rank_jobs
        ranked = rank_jobs(profile, jobs, candidate_is_fresher=True)

    if args.rank < 1 or args.rank > len(ranked):
        print(f"ERROR: rank must be between 1 and {len(ranked)}")
        sys.exit(1)
    job = ranked[args.rank - 1]

    # Look up the full JD text (ranked entries don't carry it)
    title_norm = " ".join((job.get("title") or "").lower().split())
    company = (job.get("company") or "").lower().strip()
    full_job = next(
        (j for j in jobs
         if (j.get("company") or "").lower().strip() == company
         and " ".join((j.get("title") or "").lower().split()) == title_norm),
        None)
    jd_text = full_job.get("clean_description", "") if full_job else ""

    print(f"\nCover letter for: {job['title']} @ {job['company']}")

    print("Step 1/3: Extracting JD requirements via Ollama...")
    jd_requirements = extract_jd_requirements(jd_text, args.model)

    print("Step 2/3: Drafting cover letter...")
    paragraphs = draft_cover_letter(profile, job, jd_requirements, args.model)
    if not paragraphs:
        print("ERROR: Ollama did not return usable paragraphs. Try again or use --model.")
        sys.exit(1)

    # Truthfulness review -- report, don't auto-rewrite. A cover letter
    # legitimately mentions the company/role, so those terms are expected
    # flags; everything else deserves a human look.
    print("\nTruthfulness check (company/role mentions are expected flags):")
    expected = {job.get("company", "").lower(), *(
        w.lower() for w in re.findall(r"[A-Za-z]+", job.get("title", "")))}
    any_real_flag = False
    for i, r in enumerate(validate_letter(paragraphs, profile, job), 1):
        real_flags = [t for t in r["flagged_terms"] if t.lower() not in expected]
        if real_flags or r["flagged_numbers"]:
            any_real_flag = True
            print(f"  Paragraph {i}: REVIEW -- unverified terms {real_flags}, "
                  f"numbers {r['flagged_numbers']}")
        else:
            print(f"  Paragraph {i}: OK")
    if any_real_flag:
        print("  -> Edit the flagged claims before sending.")

    safe_company = re.sub(r'[^\w]', '_', job.get('company', 'company').lower())
    safe_title = re.sub(r'[^\w]', '_', job.get('title', 'role').lower())[:30]

    txt_path = DATA_DIR / f"cover_letter_{safe_company}_{safe_title}.txt"
    render_cover_letter(paragraphs, txt_path, profile, job)
    print(f"\nStep 3/3: Saved {txt_path}")

    if not args.txt_only:
        docx_path = DATA_DIR / f"cover_letter_{safe_company}_{safe_title}.docx"
        try:
            render_cover_letter(paragraphs, docx_path, profile, job)
        except DocxRenderError as exc:
            print(f"WARNING: docx generation failed: {exc.stderr}")
            print("(.txt version was still saved above)")
        else:
            print(f"Saved {docx_path}")

    print("\nDone. Review the truthfulness flags above before sending.")


if __name__ == "__main__":
    try:
        main()
    except OllamaUnavailableError as exc:
        print(f"ERROR: {exc}")
        sys.exit(1)
