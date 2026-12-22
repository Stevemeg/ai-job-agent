"""
validate_tailored.py -- Post-processing truthfulness check for LLM-tailored
resume bullets.

WHY THIS EXISTS: Mistral 7B, despite explicit negative examples in the
tailoring prompt, still occasionally injects tools/platforms (Databricks,
LangChain, DSPy) or metrics that don't exist in the original resume. A
prompt can only lower the probability of hallucination; this module makes
fabrication *detectable* deterministically, with no LLM in the loop.

DESIGN: a tailored bullet may only contain
  1. Tech-like terms (acronyms, CamelCase, capitalized proper nouns) that
     appear in the ORIGINAL bullet text, the candidate's skill list, or a
     known alias of either (reuses skill_taxonomy.SKILL_ALIASES).
  2. Numbers/metrics that appear in the original bullet text.
Anything else is flagged. The caller decides what to do with flags --
resume_tailor.py falls back to the original bullets for any project that
fails validation.

Phase 7 (truthtext.py, shared with the letter validator):
  - Both texts are normalized first (NFKC, every hyphen variant to "-",
    an en or em dash between words to " - ", non-breaking spaces to
    " "): "production\u2011grade" is "production-grade", and is flagged
    when the original says "production-style"; "KPIs\u2014including" is
    two words.
  - Numbers compare by value: "166K+", "166k", "166,000" and "166000" are
    one number; number words one..twenty in the original count as digits
    ("four-level" matches "4-level").
  - Known tool and company names are claims in any case ("langchain"),
    except names that are everyday English words ("spark", "react").
  - A hyphenated term also matches its spaced or joined form
    ("deep-learning" = "deep learning", "EfficientNet-B0" =
    "EfficientNetB0"), and "X-based" / "X-powered" / ... claims only X.

This is intentionally conservative-ish rather than perfect: generic English
words are whitelisted so ordinary rephrasing doesn't false-positive, and
flagged terms are reported (not silently dropped) so a human reviews them.
"""
import json
import re
import sys

try:
    from ..matching_engine.skill_taxonomy import SKILL_ALIASES
    from .truthtext import (FILLER_SUFFIXES, caseless_keys, entity_key, extract_numbers,
                            normalize_text, numberize, unverified_numbers)
except ImportError:          # allow standalone use without package context
    SKILL_ALIASES = {}
    from truthtext import (FILLER_SUFFIXES, caseless_keys, entity_key,  # type: ignore
                           extract_numbers, normalize_text, numberize, unverified_numbers)

# Ordinary English words that legitimately appear capitalized (sentence
# starts, action verbs, common resume vocabulary). Lowercase for comparison.
_COMMON_WORDS = {
    "a", "an", "the", "and", "or", "for", "with", "using", "via", "on", "in",
    "of", "to", "by", "from", "as", "at", "into", "across", "over", "per",
    "built", "designed", "developed", "engineered", "architected", "created",
    "implemented", "deployed", "delivered", "achieved", "improved", "reduced",
    "increased", "optimized", "led", "spearheaded", "integrated", "evaluated",
    "generated", "produced", "trained", "tested", "validated", "automated",
    "streamlined", "enhanced", "accelerated", "enabled", "ensured",
    "leveraged", "utilized", "applied", "constructed", "established",
    "pipeline", "pipelines", "model", "models", "system", "systems", "data",
    "training", "inference", "accuracy", "latency", "retrieval", "search",
    "semantic", "attention", "embedding", "embeddings", "evaluation",
    "metrics", "quality", "production", "grade", "end", "custom", "local",
    "private", "offline", "medical", "clinical", "synthetic", "images",
    "image", "imaging", "document", "documents", "chunks", "sources",
    "responses", "hallucinations", "compliance", "privacy", "scarcity",
    "stability", "realism", "batches", "checkpointing", "interpretability",
    "heatmap", "overlays", "spatial", "failure", "analysis", "logs", "blind",
    "spots", "reasoning", "visual", "language", "text", "vision", "fusing",
    "joint", "structured", "answer", "types", "yes", "no", "number", "open",
    "ended", "subset", "top", "mechanism", "layer", "module", "cli",
    "eliminating", "reliance", "subjective", "inspection", "expanding",
    "datasets", "dataset", "settings", "grounding", "strictly", "verified",
    "indexing", "sub", "second", "zero", "external", "api", "dependency",
    "full", "fully", "addressing", "critical", "consistent", "all",
    "ensuring", "dependencies",
}

# Phase 8: ordinary resume action verbs. A tailored bullet starts with one,
# capitalized, and a verb missing from _COMMON_WORDS was flagged as a
# possible tool whenever the original lacked its stem ("Provided" in three
# of the five Phase 7 Groq drafts). Audited against the validator: every
# verb below was flagged that way, and none is a tool, company or taxonomy
# name. (Verbs are not what this validator checks; the claim verifier
# judges what a bullet says the candidate did.)
_ACTION_VERBS = {
    "provided", "provides", "supported", "supports", "managed", "maintained",
    "collaborated", "conducted", "analyzed", "analysed", "researched", "documented",
    "monitored", "configured", "migrated", "refactored", "debugged", "prototyped",
    "scaled", "modeled", "modelled", "visualized", "visualised", "cleaned",
    "preprocessed", "processed", "extracted", "explained", "explains", "predicted",
    "predicts", "forecasted", "estimated", "computed", "calculated", "simulated",
    "measured", "profiled", "boosted", "cut", "lowered", "raised", "grew", "expanded",
    "minimized", "maximized", "wrote", "worked", "contributed", "coordinated",
    "presented", "published", "mentored", "organized", "organised", "owned", "drove",
    "launched", "shipped", "released", "identified", "investigated", "resolved", "fixed",
    "reviewed", "wrapped", "packaged", "containerized", "containerised", "orchestrated",
    "served", "serves", "exposed", "benchmarked", "tuned", "fine-tuned", "finetuned",
    "labeled", "labelled", "annotated", "curated", "collected", "scraped", "parsed",
    "indexed", "encoded", "embedded", "ranked", "classified", "segmented", "detected",
    "handled", "added", "made", "used", "uses", "set", "ran", "runs", "adapted",
    "assembled", "authored", "compiled", "converted", "defined", "demonstrated",
    "derived", "devised", "directed", "executed", "facilitated", "formulated",
    "gathered", "guided", "hosted", "incorporated", "initiated", "installed",
    "introduced", "learned", "modified", "operated", "performed", "planned",
    "programmed", "proposed", "queried", "rebuilt", "redesigned", "reworked",
    "restructured", "revamped", "rewrote", "scheduled", "secured", "simplified",
    "solved", "standardized", "studied", "summarized", "supervised", "taught",
    "transformed", "translated", "updated", "upgraded", "wired", "combined", "compared",
    "connected", "consolidated", "customized", "drafted", "enforced", "fetched",
    "filtered", "generalized", "grounded", "instrumented", "mapped", "merged",
    "normalized", "ported", "quantized", "retrained", "sampled", "scored", "shortened",
    "split", "stored", "streamed", "surfaced", "tracked", "unified", "vectorized",
    "chunked", "cached", "lets", "enables",
    # Pre-merge audit (2026-12-05): "Attained" flagged the VQA bullet in two
    # Part D drafts ("Attained 33% Top-1 ..." for the original's "Achieved").
    # Added with it: outcome verbs of its kind, and the British spellings of
    # verbs listed above. Same audit (flagged at a bullet's start, no name);
    # verbs that claim a credential, honor or position ("Awarded", "Won",
    # "Certified", "Earned", "Founded", "Promoted") stay flags.
    "attained", "accomplished", "obtained", "reached", "exceeded", "surpassed",
    "outperformed", "gained", "doubled", "tripled", "halved", "saved", "completed",
    "finished", "realized", "realised", "strengthened", "stabilized", "stabilised",
    "refined", "decreased", "eliminated", "prevented", "avoided", "mitigated",
    "customised", "generalised", "maximised", "minimised", "normalised", "optimised",
    "quantised", "standardised", "summarised", "utilised", "vectorised",
}
_COMMON_WORDS |= _ACTION_VERBS

# Term looks "tech-like" if: ALL-CAPS acronym (2+ chars), internal capitals
# (CamelCase / mixed), digit+letter mix (e.g. "GPT-4"), or dotted/hyphenated
# tech tokens (e.g. "scikit-learn", "node.js").
_TERM_RE = re.compile(r"[A-Za-z][A-Za-z0-9+.#/-]*[A-Za-z0-9+#]|[A-Za-z]")
_MAX_NAME_WORDS = 3


def _norm(s):
    return " ".join(s.lower().split())


def _stem(word):
    """Light suffix stripping so legitimate inflections don't false-positive:
    'Indexed' must validate against an original that says 'indexing'.
    Deliberately minimal -- real stemmers (Porter) over-merge and would let
    fabrications through; this only strips one common verb/plural suffix."""
    for suffix in ("ing", "ed", "es", "s"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            return word[: len(word) - len(suffix)]
    return word


def _alias_forms(term_lower):
    """All lowercase surface forms that count as the same skill."""
    forms = {term_lower}
    forms |= SKILL_ALIASES.get(term_lower, set())
    # reverse direction: if term is an alias of some canonical skill
    for canonical, aliases in SKILL_ALIASES.items():
        if term_lower in aliases:
            forms.add(canonical)
            forms |= aliases
    return forms


def _is_tech_like(token):
    if len(token) >= 2 and token.isupper():
        return True                              # RAG, LLM, FID, SSIM
    if any(c.isupper() for c in token[1:]):
        return True                              # PyTorch, HuggingFace
    if any(c.isdigit() for c in token) and any(c.isalpha() for c in token):
        return True                              # GPT-4, VQA2
    if ("-" in token or "." in token) and token.lower() not in _COMMON_WORDS:
        return True                              # scikit-learn, node.js
    if token[:1].isupper() and token.lower() not in _COMMON_WORDS:
        return True                              # Databricks, Ollama
    return False


def _extract_tech_terms(text):
    return {t for t in _TERM_RE.findall(text) if _is_tech_like(t)}


def _extract_numbers(text):
    return extract_numbers(text)


def caseless_names(text):
    """Known names written in lower case (truthtext.caseless_keys): a
    single token ("langchain") or up to three words ("hugging face").
    Capitalized names are left to the tech-like rule."""
    tokens = list(_TERM_RE.finditer(text))
    keys = caseless_keys()
    found, i = [], 0
    while i < len(tokens):
        best = None
        for j in range(i, min(i + _MAX_NAME_WORDS, len(tokens))):
            if j > i and text[tokens[j - 1].end():tokens[j].start()] != " ":
                break
            words = [t.group(0) for t in tokens[i:j + 1]]
            if all(w[:1].isupper() for w in words):
                continue
            if entity_key(" ".join(words)) in keys:
                best = j
        if best is None:
            i += 1
            continue
        found.append(text[tokens[i].start():tokens[best].end()])
        i = best + 1
    return found


class Evidence:
    """What a claim is checked against: the evidence text (normalized and
    lower-cased, also with number words as digits), the candidate's skills,
    and the taxonomy aliases of either."""

    def __init__(self, source_text, allowed_skills=()):
        self.source_lower = _norm(normalize_text(source_text or ""))
        self.source_numbered = numberize(self.source_lower)
        self.allowed_lower = {_norm(normalize_text(s)) for s in allowed_skills}
        self.stems = {_stem(w) for w in re.findall(r"[a-z0-9+#.-]+", self.source_lower)}

    def _has(self, form):
        return (form in self.source_lower or form in self.source_numbered
                or form in self.allowed_lower)

    def verifies(self, term):
        """The term (or an alias, its number-word form, or for a hyphenated
        term its spaced or joined form) is in the evidence or the skills; a
        light inflection of a single word is too ('Indexed' vs 'indexing');
        "X-based" and the other FILLER_SUFFIXES need only X."""
        term_l = _norm(normalize_text(term))
        candidates = {term_l, numberize(term_l)}
        if "-" in term_l:
            candidates |= ({c.replace("-", " ") for c in candidates}
                           | {c.replace("-", "") for c in candidates})
        if any(self._has(f) for c in candidates for f in _alias_forms(c)):
            return True
        if " " not in term_l and _stem(term_l) in self.stems:
            return True
        head, _, tail = term_l.rpartition("-")
        return bool(head) and tail in FILLER_SUFFIXES and self.verifies(head)


def validate_bullet(bullet, source_text, allowed_skills=()):
    """Check one tailored bullet against the original source text (both
    normalized first: truthtext.normalize_text).

    Returns dict: {"ok": bool, "flagged_terms": [...], "flagged_numbers": [...]}
    """
    bullet = normalize_text(bullet or "")
    source_text = normalize_text(source_text or "")
    evidence = Evidence(source_text, allowed_skills)
    terms = _extract_tech_terms(bullet) | set(caseless_names(bullet))
    flagged_terms = [t for t in terms if not evidence.verifies(t)]
    # Numbers compare by value ("166K+" = "166,000"); number words in the
    # original count ("four" = 4).
    flagged_numbers = unverified_numbers(bullet, source_text)
    return {
        "ok": not flagged_terms and not flagged_numbers,
        "flagged_terms": sorted(set(flagged_terms)),
        "flagged_numbers": sorted(set(flagged_numbers)),
    }


def validate_project(tailored_bullets, original_description, allowed_skills=()):
    """Validate all tailored bullets for one project.

    Returns dict: {"ok": bool, "bullets": [per-bullet results]}
    """
    results = [validate_bullet(b, original_description, allowed_skills)
               for b in tailored_bullets]
    return {"ok": all(r["ok"] for r in results), "bullets": results}


def print_report(project_title, tailored_bullets, result):
    """Human-readable summary of a validation result."""
    if result["ok"]:
        print(f"  [OK] {project_title}: all bullets verified against original")
        return
    print(f"  [FLAGGED] {project_title}:")
    for bullet, r in zip(tailored_bullets, result["bullets"]):
        if r["ok"]:
            continue
        print(f"    Bullet: {bullet[:80]}...")
        if r["flagged_terms"]:
            print(f"      Unverified terms: {r['flagged_terms']}")
        if r["flagged_numbers"]:
            print(f"      Unverified numbers: {r['flagged_numbers']}")


if __name__ == "__main__":
    # Standalone smoke test with known-hallucination examples.
    original = (" • Designed and deployed a Retrieval-Augmented Generation "
                "pipeline for clinical Q&A. • Implemented semantic search using "
                "Sentence Transformers + FAISS, indexing 2,500+ document chunks. "
                "• Integrated a local LLM (Ollama) for offline inference.")
    skills = ["RAG", "LLM", "FAISS", "Sentence Transformers", "Ollama"]

    good = "Deployed a RAG pipeline for clinical Q&A using FAISS, indexing 2,500+ chunks."
    bad = "Built RAG pipeline on Databricks using LangChain, serving 10,000 users."

    r_good = validate_bullet(good, original, skills)
    r_bad = validate_bullet(bad, original, skills)
    print("GOOD bullet ->", json.dumps(r_good))
    print("BAD bullet  ->", json.dumps(r_bad))
    assert r_good["ok"], "good bullet should pass"
    assert not r_bad["ok"], "bad bullet should be flagged"
    assert "Databricks" in r_bad["flagged_terms"]
    assert "LangChain" in r_bad["flagged_terms"]
    assert any("10000" in n for n in r_bad["flagged_numbers"])
    print("Smoke test passed.")
    sys.exit(0)
