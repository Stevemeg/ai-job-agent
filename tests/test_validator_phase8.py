"""Phase 8 A.3: ordinary resume action verbs are not tool names in the
bullet validator."""
import pytest

from backend.resume_engine.truthtext import KNOWN_COMPANIES, KNOWN_TOOLS, entity_key
from backend.resume_engine.validate_tailored import (_ACTION_VERBS, SKILL_ALIASES,
                                                     validate_bullet)

# The Coinbase / Meesho drafts of the Phase 7 Groq run (2026-12-02): the
# credit-risk project's tailored bullet started with "Provided".
CREDIT_ORIGINAL = ("• Built a production-grade credit risk platform on the Home Credit Default "
                   "Risk dataset (166K+ applicants) that predicts loan default probability. "
                   "• Explains decisions with SHAP, and lets analysts query applicant data in "
                   "plain English — all deployed via a single Docker command.")


def test_provided_is_no_longer_a_flag():
    r = validate_bullet("Provided SHAP explanations for every loan default prediction.",
                        CREDIT_ORIGINAL, ["SHAP", "Docker"])
    assert r == {"ok": True, "flagged_terms": [], "flagged_numbers": []}


@pytest.mark.parametrize("verb", ["Supported", "Monitored", "Containerized", "Benchmarked",
                                  "Curated", "Wrote", "Explains", "Lets"])
def test_audited_action_verbs_pass_at_the_start_of_a_bullet(verb):
    assert validate_bullet(f"{verb} the data pipeline.", "Built a pipeline.")["ok"]


def test_no_action_verb_is_a_tool_company_or_taxonomy_name():
    names = {entity_key(n) for n in (*KNOWN_TOOLS, *KNOWN_COMPANIES)}
    names |= {entity_key(n) for n in SKILL_ALIASES}
    names |= {entity_key(a) for forms in SKILL_ALIASES.values() for a in forms}
    assert not {v for v in _ACTION_VERBS if entity_key(v) in names}


def test_a_tool_next_to_a_verb_is_still_flagged():
    r = validate_bullet("Provided Kafka streams for scoring.", CREDIT_ORIGINAL, ["SHAP"])
    assert r["flagged_terms"] == ["Kafka"]
