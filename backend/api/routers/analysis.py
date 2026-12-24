"""Career-intelligence endpoints -- 1:1 over backend.analysis functions."""
from __future__ import annotations

from fastapi import APIRouter

from ...analysis.labels import DOMAIN_LABELS, HEALTH_EXPLANATIONS
from ...analysis.resume_health import compute_health
from ...analysis.skill_gap import compute_skill_gaps
from ...analysis.career_recommender import recommend_careers
from ...analysis.suggestions import generate_suggestions
from ...matching_engine.domain_filter import detect_candidate_domains
from ..deps import load_profile, load_jobs
from ..problems import problems
from ..schemas import CareerFit, HealthResponse, SkillGap, Suggestion

router = APIRouter(prefix="/profile", tags=["analysis"], responses=problems(404))


@router.get("/health", response_model=HealthResponse)
def get_profile_health():
    profile = load_profile()
    health = compute_health(profile)
    return {**health,
            "breakdown": {part: {**scored, "how": HEALTH_EXPLANATIONS.get(part)}
                          for part, scored in health["breakdown"].items()},
            "domains": [DOMAIN_LABELS.get(d, d) for d in detect_candidate_domains(profile)]}


@router.get("/careers", response_model=list[CareerFit])
def get_career_fits():
    return recommend_careers(load_profile())


@router.get("/gaps", response_model=list[SkillGap])
def get_skill_gaps():
    profile = load_profile()
    target = [c["role"] for c in recommend_careers(profile)[:3]]
    jobs = load_jobs()
    return [{**gap, "total_jobs": len(jobs)}
            for gap in compute_skill_gaps(profile, jobs, target_roles=target)]


@router.get("/suggestions", response_model=list[Suggestion])
def get_suggestions():
    profile = load_profile()
    h = compute_health(profile)
    target = [c["role"] for c in recommend_careers(profile)[:3]]
    g = compute_skill_gaps(profile, load_jobs(), target_roles=target)
    return generate_suggestions(profile, h, g)
