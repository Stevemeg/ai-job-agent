"""Made-up data for the browser tests: the profile, the jobs, the applications
and the tracker of docs/design/u3/screens and u4/screens. For a throwaway
stack only.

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
from backend.agent import followups, memory, store
from backend.agent.checkpoint import run_thread
from backend.agent.settings import AgentSettings
from backend.config import PROFILE_FILE
from backend.database.corpus import upsert_jobs
from backend.database.db import get_engine, init_db
from backend.database.events import log_outcome
from backend.database.owner import owner_id
from backend.llm.fake_provider import CONTROL
from backend.services import scoring

PROFILE = {
    "name": "Asha Example", "email": "asha@example.com", "phone": "+91 90000 00000",
    "linkedin": None, "github": "https://github.com/example",
    "skills": [{"skill": name, "category": category, "domain": domain} for name, category, domain in (
        ("Python", "Programming", "General"), ("PyTorch", "Deep Learning", "AI"),
        ("FastAPI", "Backend", "Software"), ("FAISS", "Vector Database", "AI"),
        ("RAG", "Generative AI", "AI"), ("SQL", "Programming", "General"),
        ("Docker", "DevOps", "Software"), ("scikit-learn", "Machine Learning", "AI"))],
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
    # On the tracker.
    ("Data Analyst", "Quillon Retail", "Hyderabad", (0.17, 0.34, 0.23, 0.24)),
    ("Machine Learning Engineer", "Ridgeline Mobility", "Bengaluru", (0.15, 0.3, 0.19, 0.2)),
    ("Python Developer", "Fernhill Labs", "Pune", (0.15, 0.3, 0.18, 0.2)),
    ("AI Engineer", "Sorrel Bank", "Mumbai", (0.15, 0.3, 0.17, 0.2)),
    ("Backend Engineer", "Tarn Software", "Chennai", (0.15, 0.29, 0.17, 0.2)),
    ("Research Engineer", "Osprey Vision", "Bengaluru", (0.17, 0.33, 0.2, 0.22)),
    ("Analytics Engineer", "Marram Foods", "Chennai", (0.15, 0.29, 0.15, 0.2)),
    ("Technical Support Engineer", "Dovetail Press", "Pune", (0.15, 0.29, 0.14, 0.2)),
    ("Reporting Analyst", "Dovetail Press", "Mumbai", (0.15, 0.28, 0.14, 0.2)),
]
TITLES = ("Data Analyst", "Software Engineer", "Platform Engineer", "QA Engineer")
PLACES = ("Bengaluru", "Hyderabad", "Pune", "Chennai", "Mumbai", "Berlin, Germany")
JOBS += [(f"{TITLES[i % 4]} {i + 1}", f"Example Works {i + 1}", PLACES[i % 6],
          (0.1, 0.25 - i / 400, 0.1, 0.1)) for i in range(60)]

# What some of them ask for, and the profile doesn't have.
MORE_SKILLS = ("Kubernetes", "AWS", "LangChain", "TypeScript", "Spark")


def about(company, i):
    if company in DRAFTS:
        return DESCRIPTION + "\n\nOur product is MedGraph."
    asked = [skill for n, skill in enumerate(MORE_SKILLS, 2) if company.startswith("Example") and i % n == 0]
    return DESCRIPTION + (f"\n\nWe use {' and '.join(asked)}." if asked else "")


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
# What you applied for, and how many days ago: drafted, approved, applied.
APPLIED = {"Quillon Retail": (9, 8, 8), "Ridgeline Mobility": (12, 11, 11),
           "Fernhill Labs": (5, 4, 4), "Sorrel Bank": (6, 5, 5), "Tarn Software": (7, 6, 6)}
DECLINED = {("Marram Foods", "Data Scientist"): "Too far from what I want to do",
            ("Marram Foods", "Analytics Engineer"): "Mostly dashboards",
            ("Dovetail Press", "Technical Support Engineer"): "Support, not engineering",
            ("Dovetail Press", "Reporting Analyst"): None}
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
    extra, extra_claims = DRAFTS.get(company, ([], []))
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


def days_ago(event_type, job_id, days, time="16:20"):
    """What was just logged for a job happened earlier."""
    with get_engine().begin() as conn:
        conn.execute(text(
            "UPDATE events SET created_at = current_date - CAST(:days AS int) + CAST(:time AS time) "
            "WHERE job_id = :job AND event_type = :type"),
            {"days": days, "time": time, "job": job_id, "type": event_type})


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

user_id = owner_id(PROFILE)
with get_engine().begin() as conn:
    conn.execute(text("""
        DELETE FROM canonical_jobs; DELETE FROM rankings; DELETE FROM login_throttle;
        DELETE FROM agent_memories; DELETE FROM llm_usage;
        DELETE FROM tasks WHERE status <> 'running'"""))
upsert_jobs({"title": title, "company": slug(company), "company_display": company,
             "location": location, "clean_description": about(company, i), "tags": ["python"],
             "apply_link": f"https://jobs.example/{slug(company)}", "source": "ats"}
            for i, (title, company, location, _) in enumerate(JOBS))
with get_engine().begin() as conn:
    conn.execute(text("UPDATE canonical_jobs SET first_seen_at = now() - interval '20 days'"))
    stored = {(row.company_display, row.title): row for row in conn.execute(text(
        "SELECT id, company_display, title, clean_description, tags, seniority FROM canonical_jobs"))}
    jobs, scores = {}, []
    for title, company, location, parts in JOBS:
        job = stored[company, title]._mapping
        job_id = jobs[company, title] = job["id"]
        breakdown = dict(zip(scoring.BREAKDOWN_KEYS, parts))
        scores.append((job_id, scoring.score_input_hash(job), scoring.Scored(
            passed=True, score_breakdown=breakdown,
            match_score=round(100 * sum(scoring.WEIGHTS[k] * v for k, v in breakdown.items()), 2),
            explanation={"strong_matches": ["Python", "RAG", "FastAPI", "FAISS"],
                         "likely_matches": ["PyTorch"],
                         "missing_skills": ["SQL", "Docker", "scikit-learn"]})))
    scoring.save_scores(conn, PROFILE_HASH, KEY, scores)
    match_scores = {job_id: scored.match_score for job_id, _, scored in scores}
    applications = {}
    for (company, title), job_id in jobs.items():
        if not ({company, (company, title)} & {*DRAFTS, *APPLIED, *DECLINED, "Orrin Systems",
                                               "Plumb Analytics"}):
            continue
        # Without a task: the worker must not draft them.
        applications[company, title] = conn.execute(store._INSERT_APPLICATION, {
            "user_id": user_id, "job_id": job_id, "profile_hash": PROFILE_HASH,
            "cache_key": KEY, "match_score": match_scores[job_id], "posting": None,
            "memory_effects": None}).scalar()
    # What the agent did this morning, and the tokens it took.
    done = text("""
        INSERT INTO tasks (kind, concurrency_key, status, attempts, max_attempts, created_at,
                           started_at, finished_at, result)
        VALUES (:kind, :key, 'succeeded', 1, 3, now() - make_interval(mins => :ago),
                now() - make_interval(mins => :ago),
                now() - make_interval(mins => :ago - :took), :result)""")
    conn.execute(done, {"kind": "scan", "key": "scan:default", "ago": 76, "took": 12, "result": json.dumps({
        "inserted": 41, "updated": 8966, "changed": 7, "skipped_unchanged": 8959, "scored": 48,
        "sources_ok": 31, "sources_failed": [
            {"source": "greenhouse", "slug": "Tarn Software", "error": "HTTP 404 (board not found)"}],
        "duration_s": 721.4, "formula_version": "test"})})
    conn.execute(done, {"kind": "agent_run", "key": "agent_run:default", "ago": 64, "took": 1, "result": json.dumps({
        "trigger": "api", "formula_version": "test", "settings": AgentSettings().as_dict(),
        "considered": 937, "excluded": {"location": 911, "title": 6, "memory": 2},
        "over_cap": 13, "triaged": 5, "skipped_existing": 0, "dispatched": [
            {"application_id": application_id, "task_id": 1, "job_id": jobs[key],
             "match_score": match_scores[jobs[key]], "title": key[1], "company": slug(key[0])}
            for key, application_id in list(applications.items())[:5]]})})
    conn.execute(text("INSERT INTO llm_usage (provider, step, total_tokens) "
                      "VALUES ('fake', 'cover_letter', 58243)"))
scoring.record_ranking(PROFILE_HASH, KEY)

by_company = {company: (jobs[company, title], application_id)
              for (company, title), application_id in applications.items()}
for (company, title), application_id in applications.items():
    if company not in ("Orrin Systems", "Plumb Analytics"):
        draft(application_id, title, company)
decide(by_company["Rivulet"][1], "approve")
store.set_status(by_company["Orrin Systems"][1], "drafting")
store.set_status(by_company["Plumb Analytics"][1], "failed",
                 error="LLMUnavailableError: the language model did not answer")

# The tracker. Everything is logged as the app logs it, and then moved to its day.
for i, (key, reason) in enumerate(DECLINED.items()):
    decide(applications[key], "decline", reason)
    days_ago("drafted", jobs[key], 15 + i, "09:21")
    days_ago("declined", jobs[key], 14 + i)
for company, (drafted, approved, applied) in APPLIED.items():
    job_id, application_id = by_company[company]
    decide(application_id, "approve")
    followups.mark_applied(application_id, "Referred by a college senior."
                           if company == "Quillon Retail" else None)
    with get_engine().begin() as conn:
        conn.execute(text("UPDATE applications SET created_at = now() - make_interval(days => :days) "
                          "WHERE id = :id"), {"days": drafted + 1, "id": application_id})
    days_ago("drafted", job_id, drafted, "09:21")
    days_ago("approved", job_id, approved, "16:02")
    days_ago("applied", job_id, applied)
log_outcome(user_id, slug("Ridgeline Mobility"), "Machine Learning Engineer", "interview",
            note="A call with the team lead, 45 minutes.")
days_ago("interview", by_company["Ridgeline Mobility"][0], 3)
log_outcome(user_id, slug("Osprey Vision"), "Research Engineer", "save")
days_ago("save", jobs["Osprey Vision", "Research Engineer"], 2)
with get_engine().begin() as conn:
    # The reminder's day moves with the day of applying. Quillon Retail's is
    # over: a worker marks it.
    conn.execute(text("""
        UPDATE tasks t SET run_after = e.created_at + interval '7 days'
        FROM events e
        WHERE t.kind = 'follow_up' AND e.id = CAST(t.payload ->> 'applied_event_id' AS bigint)"""))
    conn.execute(text("UPDATE approvals SET decided_at = e.created_at "
                      "FROM events e JOIN applications a ON a.job_id = e.job_id "
                      "WHERE approvals.application_id = a.id AND e.event_type = "
                      "CASE approvals.decision WHEN 'approve' THEN 'approved' ELSE 'declined' END"))

# What it learned from these decisions, and what it was told.
memory.create_stated(user_id, kind="location_prefer", value="Hyderabad")
memory.create_stated(user_id, kind="title_avoid", value="support")
memory.learn(user_id)
for it in memory.list_memories(user_id):
    if it["kind"] == "company_avoid" and it["value"] == slug("Dovetail Press"):
        memory.update(user_id, it["id"], active=False)
with get_engine().begin() as conn:
    conn.execute(text("UPDATE agent_memories SET created_at = now() - interval '11 days'"))
print(f"{len(JOBS)} jobs, {len(applications)} applications")
