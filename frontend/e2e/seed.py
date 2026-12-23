"""Made-up data for the browser tests: the profile, the jobs and the
applications of docs/design/u3/screens. For a throwaway stack only.

    LLM_PROVIDER=fake docker compose run --rm --no-deps -T worker python - < frontend/e2e/seed.py

Runs in the worker's image and goes through the agent's own graph, with
prepared answers of the fake language model: the checks, the marks and the
files are real. Load it again before each browser; it starts over.
"""
import json
import os
import sys

from sqlalchemy import text

from backend.agent import application_graph as graph
from backend.agent import store
from backend.agent.checkpoint import run_thread
from backend.config import PROFILE_FILE
from backend.database.db import get_engine, init_db
from backend.llm.fake_provider import CONTROL
from backend.services import scoring

PROFILE = {
    "name": "Asha Example", "email": "asha@example.com", "phone": "+91 90000 00000",
    "linkedin": None, "github": "https://github.com/example",
    "skills": [{"skill": name, "category": "Other", "domain": "General"} for name in (
        "Python", "PyTorch", "FastAPI", "FAISS", "RAG", "SQL", "Docker", "scikit-learn")],
    "education": [{"degree": "B.E. Computer Science", "college": "Sahyadri Institute of Technology",
                   "years": "2022–2026", "cgpa": "8.1"}],
    "projects": [
        {"title": "Clinic Notes Assistant", "duration": "Jan to May 2026", "description":
            "• Question answering over clinic notes, with cited sources. "
            "• Hybrid BM25 + FAISS retrieval over 1,200 de-identified documents. "
            "• Raised answer accuracy from 71% to 84% on a 200-question test set. "
            "• FastAPI backend, shipped as a Docker image."},
        {"title": "Agent Planner", "duration": "Jun to Aug 2026", "description":
            "• Planner routes tasks across five agents, with a verifier that sends weak answers back. "
            "• Wrote 140 tests around the planner and its retry rules."},
        {"title": "Crop Price Forecaster", "duration": "Aug to Nov 2025", "description":
            "• Gradient boosting models on six years of market prices, with a mean error of 6.2%. "
            "• Published a weekly forecast page in Streamlit."},
    ],
    "experience": [],
}

# The language model may only be the fake one, and the profile only this one:
# nobody's own data is ever written over.
if os.environ.get("LLM_PROVIDER") != "fake":
    sys.exit("LLM_PROVIDER is not fake: this is not a throwaway stack.")
if PROFILE_FILE.exists():
    found = json.loads(PROFILE_FILE.read_text(encoding="utf-8"))
    if found.get("name") != PROFILE["name"]:
        sys.exit(f"{PROFILE_FILE} is somebody's own profile: this is not a throwaway stack.")

DESCRIPTION = """\
You will build study tools that answer a student’s question from their own textbook, and show \
the page the answer came from. The team is six people, and ships every two weeks.

You have written Python that other people run, and you have worked with a language model API. \
Experience with evaluation or with LangGraph is a plus. New graduates are welcome.

<b>This is not bold</b> <img src=x onerror="console.error('the description ran')">"""

# title, company, location, score parts
JOBS = [
    ("AI Engineer", "Kaveri Health", "Bengaluru", (0.375, 0.45, 0.25, 0.21)),
    ("Machine Learning Engineer", "Northlane Robotics", "Bengaluru", (0.3, 0.44, 0.3, 0.28)),
    ("Applied AI Engineer", "Tessera Labs", "Hyderabad", (0.25, 0.41, 0.3, 0.27)),
    ("NLP Engineer", "Orrin Systems", "Pune", (0.225, 0.4, 0.27, 0.26)),
    ("GenAI Developer", "Lantern Learning", "Chennai", (0.2, 0.37, 0.3, 0.3)),
    ("Backend Engineer, ML Platform", "Halden Cloud", "Remote, India", (0.2, 0.36, 0.28, 0.26)),
    ("Data Scientist", "Marram Foods", "Bengaluru", (0.175, 0.35, 0.25, 0.25)),
    ("Python Developer", "Civic Grid", "Mumbai", (0.175, 0.33, 0.24, 0.23)),
    ("Search Engineer", "Rivulet", "Bengaluru", (0.175, 0.31, 0.22, 0.22)),
    ("Data Engineer", "Plumb Analytics", "Chennai", (0.15, 0.3, 0.2, 0.2)),
]
TITLES = ("Data Analyst", "Software Engineer", "Platform Engineer", "QA Engineer")
PLACES = ("Bengaluru", "Hyderabad", "Pune", "Chennai", "Mumbai", "Berlin, Germany")
JOBS += [(f"{TITLES[i % 4]} {i + 1}", f"Example Works {i + 1}", PLACES[i % 6],
          (0.1, 0.25 - i / 400, 0.1, 0.1)) for i in range(60)]

INTRO = ("I am applying for the {title} role at {company}. I finished a B.E. in Computer Science "
         "this year, and most of my project work has been in retrieval and question answering over "
         "documents{more}.")
PROJECT = ("In Clinic Notes Assistant I combined BM25 and FAISS retrieval over 1,200 de-identified "
           "documents, and raised answer accuracy from 71% to 84% on a 200-question test set. I built "
           "the service with FastAPI and packaged it in Docker.")
THANKS = "I would be glad to walk you through any of this work. Thank you for reading."
AGENTS = ("I have also run large-scale agent systems in production, including a planner that routes "
          "work between five agents. I would like to bring that experience to MedGraph.")
CLUSTERS = "I have also deployed services on Kubernetes with Terraform, and I follow your MedGraph work."


def claim(item, said, quote="", category="skill"):
    return {"id": item, "claim": said, "category": category, "evidence_quote": quote,
            "label": "SUPPORTED" if quote else "UNSUPPORTED", "reason": ""}


INTRO_CLAIMS = [claim("p1", "B.E. in Computer Science", "B.E. Computer Science", "degree"),
                claim("p1", "Built question answering over documents",
                      "Question answering over clinic notes, with cited sources.")]
PROJECT_CLAIMS = [
    claim("p2", "BM25 and FAISS retrieval over 1,200 documents",
          "Hybrid BM25 + FAISS retrieval over 1,200 de-identified documents."),
    claim("p2", "Accuracy from 71% to 84%",
          "Raised answer accuracy from 71% to 84% on a 200-question test set.", "metric"),
    claim("p2", "FastAPI service in Docker", "FastAPI backend, shipped as a Docker image.")]
AGENT_CLAIMS = [
    claim("p3", "Ran large-scale agent systems in production", category="performance"),
    claim("p3", "A planner that routes work between five agents",
          "Planner routes tasks across five agents, with a verifier that sends weak answers back.")]
RESUME_CLAIMS = [
    claim("r1.1", "BM25 and FAISS retrieval",
          "Hybrid BM25 + FAISS retrieval over 1,200 de-identified documents."),
    claim("r1.2", "Accuracy from 71% to 84%",
          "Raised answer accuracy from 71% to 84% on a 200-question test set.", "metric"),
    claim("r1.3", "FastAPI service in Docker", "FastAPI backend, shipped as a Docker image."),
    claim("r3.1", "Mean error of 6.2%",
          "Gradient boosting models on six years of market prices, with a mean error of 6.2%.",
          "metric")]
BULLETS = {
    "Clinic Notes Assistant": [
        "Built hybrid BM25 and FAISS retrieval over 1,200 de-identified clinic documents.",
        "Raised answer accuracy from 71% to 84% on a 200-question test set.",
        "Served answers with cited sources through a FastAPI backend, shipped as a Docker image."],
    # Refused: the profile says nothing of Kubernetes.
    "Agent Planner": ["Planner routes tasks across five agents on Kubernetes."],
    "Crop Price Forecaster": [
        "Trained gradient boosting models on six years of market prices, with a mean error of 6.2%.",
        "Published a weekly forecast page in Streamlit."],
}
# company -> what the letter has between its second and its last paragraph
DRAFTS = {
    "Kaveri Health": ([AGENTS], AGENT_CLAIMS),
    "Northlane Robotics": ([], []),
    "Tessera Labs": ([AGENTS.replace(" to MedGraph", " to your team")], AGENT_CLAIMS),
    "Halden Cloud": ([CLUSTERS], []),
    "Rivulet": ([], []),
    "Marram Foods": ([], []),
}


def slug(company):
    return company.lower().replace(" ", "-")


def draft(application_id, title, company):
    """The agent's own graph, up to the gate where it waits for a person."""
    extra, extra_claims = DRAFTS[company]
    more = ", which is what your clinical search team describes" if company == "Kaveri Health" else ""
    letter = [INTRO.format(title=title, company=company, more=more), PROJECT, *extra, THANKS]
    CONTROL.on("cover_letter", lambda *_: {"paragraphs": letter})
    CONTROL.on("verify_letter_claims",
               lambda *_: {"claims": INTRO_CLAIMS + PROJECT_CLAIMS + extra_claims})
    CONTROL.on("verify_resume_claims", lambda *_: {"claims": RESUME_CLAIMS})
    CONTROL.on("tailor_resume", lambda _, answer: {**answer, "projects": [
        {"title": name, "tailored_bullets": bullets} for name, bullets in BULLETS.items()]})
    run_thread(graph.build_application_graph(), store.application_thread(application_id),
               {"application_id": application_id})


def decide(application_id, decision, reason=None):
    with get_engine().begin() as conn:
        approval_id = conn.execute(text(
            "INSERT INTO approvals (application_id, decision, reason, source, application_version) "
            "VALUES (:id, :decision, :reason, 'user', 1) RETURNING id"),
            {"id": application_id, "decision": decision, "reason": reason}).scalar()
    graph.run_decision_task({"application_id": application_id, "approval_id": approval_id})


init_db()
PROFILE_FILE.parent.mkdir(parents=True, exist_ok=True)
PROFILE_FILE.write_text(json.dumps(PROFILE, indent=2, ensure_ascii=False), encoding="utf-8")
PROFILE_HASH, KEY = scoring.profile_hash(PROFILE), scoring.cache_key()

with get_engine().begin() as conn:
    conn.execute(text("""
        DELETE FROM canonical_jobs; DELETE FROM rankings; DELETE FROM login_throttle;
        DELETE FROM agent_memories;
        DELETE FROM tasks WHERE status <> 'running'"""))
    user_id = conn.execute(text(
        "INSERT INTO users (email, display_name) VALUES (:email, :name) "
        "ON CONFLICT (email) DO UPDATE SET display_name = EXCLUDED.display_name RETURNING id"),
        {"email": PROFILE["email"], "name": PROFILE["name"]}).scalar()
    job_ids, scores = {}, []
    for title, company, location, parts in JOBS:
        about = DESCRIPTION + ("\n\nOur product is MedGraph." if company in DRAFTS else "")
        job = {"title": title, "clean_description": about, "tags": ["python"], "seniority": None}
        job_ids[company] = conn.execute(text("""
            INSERT INTO canonical_jobs (company, company_display, title, normalized_title, location,
                                        clean_description, tags, apply_link, source, first_seen_at)
            VALUES (:slug, :company, :title, lower(:title), :location, :clean_description, :tags,
                    'https://jobs.example/' || :slug, 'ats', now() - interval '2 days')
            RETURNING id"""), {**job, "slug": slug(company), "company": company,
                               "location": location}).scalar()
        breakdown = dict(zip(scoring.BREAKDOWN_KEYS, parts))
        scores.append((job_ids[company], scoring.score_input_hash(job), scoring.Scored(
            passed=True, score_breakdown=breakdown,
            match_score=round(100 * sum(scoring.WEIGHTS[k] * v for k, v in breakdown.items()), 2),
            explanation={"strong_matches": ["Python", "RAG", "FastAPI", "FAISS"],
                         "likely_matches": ["PyTorch"],
                         "missing_skills": ["SQL", "Docker", "scikit-learn"]})))
    scoring.save_scores(conn, PROFILE_HASH, KEY, scores)
    conn.execute(text("""
        INSERT INTO tasks (kind, concurrency_key, status, attempts, started_at, finished_at,
                           created_at, result)
        VALUES ('scan', 'scan:default', 'succeeded', 1, now() - interval '64 minutes',
                now() - interval '60 minutes', now() - interval '65 minutes', :result)"""),
        {"result": json.dumps({
            "inserted": 41, "updated": 7, "changed": 7, "skipped_unchanged": 900, "scored": 48,
            "sources_ok": 30, "sources_failed": [], "duration_s": 212.5,
            "formula_version": "test"})})
    applications = {}
    match_scores = {job_id: scored.match_score for job_id, _, scored in scores}
    for title, company, *_ in JOBS:
        if company not in DRAFTS and company not in ("Orrin Systems", "Plumb Analytics"):
            continue
        # Without a task: the worker must not draft them.
        applications[company] = title, conn.execute(store._INSERT_APPLICATION, {
            "user_id": user_id, "job_id": job_ids[company], "profile_hash": PROFILE_HASH,
            "cache_key": KEY, "match_score": match_scores[job_ids[company]], "posting": None,
            "memory_effects": None}).scalar()
scoring.record_ranking(PROFILE_HASH, KEY)

for company in DRAFTS:
    title, application_id = applications[company]
    draft(application_id, title, company)
decide(applications["Rivulet"][1], "approve")
decide(applications["Marram Foods"][1], "decline", "Too far from what I want to do")
store.set_status(applications["Orrin Systems"][1], "drafting")
store.set_status(applications["Plumb Analytics"][1], "failed",
                 error="LLMUnavailableError: the language model did not answer")
print(f"{len(JOBS)} jobs, {len(applications)} applications")
