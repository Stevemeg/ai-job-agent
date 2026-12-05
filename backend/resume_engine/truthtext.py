"""
truthtext.py -- what the truthfulness validators (validate_tailored for
resume bullets, letter_validator for cover letters) share since Phase 7:
text normalization, number reading, and the curated known names.

1. normalize_text(): NFKC, every hyphen variant (U+2010-U+2012, the minus
   sign U+2212, the soft hyphen U+00AD) to "-", and non-breaking spaces
   to " ". Applied to the text being validated, to the evidence, and to
   the model's output before it is stored, so a model that writes
   "production‑grade" (Groq's gpt-oss does) is judged exactly like
   "production-grade". (U+2011 used to split the compound in two and pass.)
   An en or em dash (U+2013-U+2015) is punctuation, not a hyphen: between
   words it becomes " - " ("KPIs—including" is two words, not the
   unverified term "KPIs-including" it was in the Part D drafts); between
   digits it stays a range, "-" ("2022–2026").
2. Numbers: "166K+", "166k", "166,000" and "166000" are one value;
   K/M/B suffixes scale. Number words one..twenty in the EVIDENCE count as
   their digits ("four-level" == "4-level"); in the checked text they are
   not numbers of their own ("one of the" claims nothing).
3. KNOWN_COMPANIES / KNOWN_TOOLS (moved here from letter_validator) and
   caseless_known(): the names a validator checks whatever their case
   ("langchain" is LangChain), minus names that are also everyday English
   words ("spark", "react", "apple", ...), which stay case-sensitive.
"""
from __future__ import annotations

import re
import unicodedata

# ---- 1. normalization -----------------------------------------------------------
# Hyphens: hyphen, non-breaking hyphen (gpt-oss writes "AI\u2011powered"),
# figure dash, minus sign, soft hyphen. Always "-".
HYPHEN_CHARS = "\u2010\u2011\u2012\u2212\u00ad"
# Dashes used as punctuation: en dash, em dash, horizontal bar.
PUNCTUATION_DASHES = "\u2013\u2014\u2015"
DASH_CHARS = HYPHEN_CHARS + PUNCTUATION_DASHES
SPACE_CHARS = "\u00a0\u202f\u2007"
_TRANSLATE = {**{ord(c): "-" for c in HYPHEN_CHARS}, **{ord(c): " " for c in SPACE_CHARS}}
# A run of punctuation dashes with the spaces (not line breaks) around it.
_DASH_RUN = re.compile(rf"[^\S\r\n]*[{PUNCTUATION_DASHES}]+[^\S\r\n]*")


def _punctuation_dash(m) -> str:
    """Between digits a range: "-", spaces kept as written ("2022\u20132026"
    -> "2022-2026"). Anywhere else a separator: " - ", with one space on
    each side that has text on the same line ("KPIs\u2014including" ->
    "KPIs - including", where it used to be the one term "KPIs-including")."""
    text = m.string
    before = text[m.start() - 1] if m.start() else ""
    after = text[m.end()] if m.end() < len(text) else ""
    if before.isdigit() and after.isdigit():
        return re.sub(f"[{PUNCTUATION_DASHES}]+", "-", m.group(0))
    left = " " if before and before not in "\r\n" else ""
    right = " " if after and after not in "\r\n" else ""
    return f"{left}-{right}"


def normalize_text(text):
    """NFKC; an en or em dash between words to " - " and between digits to
    "-"; every hyphen variant to "-"; non-breaking spaces to " ".
    Idempotent. Non-strings pass through unchanged."""
    if not isinstance(text, str):
        return text
    text = unicodedata.normalize("NFKC", text)
    return _DASH_RUN.sub(_punctuation_dash, text).translate(_TRANSLATE)


def normalize_list(items):
    """normalize_text over a list of strings (anything else unchanged)."""
    if not isinstance(items, list):
        return items
    return [normalize_text(x) for x in items]


# ---- 2. numbers -------------------------------------------------------------------
NUMBER_WORDS = {w: i for i, w in enumerate(
    ("zero one two three four five six seven eight nine ten eleven twelve thirteen "
     "fourteen fifteen sixteen seventeen eighteen nineteen twenty").split())}
NUMBER_RE = re.compile(
    r"\d[\d,]*(?:\.\d+)?(?:(?:[kKmMbB]|\s[KMB])(?![A-Za-z0-9]))?\s*[%x×+]?")
_SCALE = {"k": 1e3, "m": 1e6, "b": 1e9}
_WORD_RE = re.compile(r"\b(" + "|".join(NUMBER_WORDS) + r")\b", re.IGNORECASE)


def _canonical(value: float) -> str:
    return f"{value:.6f}".rstrip("0").rstrip(".")


def number_value(raw: str) -> str | None:
    """One NUMBER_RE match as a canonical value: "166K+" -> "166000",
    "2,500+" -> "2500", "90%" -> "90", "3.1" -> "3.1"."""
    m = re.match(r"([\d,]*\d(?:\.\d+)?)\s?([kKmMbB])?", raw.strip())
    if not m:
        return None
    digits = m.group(1).replace(",", "")
    try:
        value = float(digits)
    except ValueError:
        return None
    if m.group(2):
        value *= _SCALE[m.group(2).lower()]
    return _canonical(value)


def extract_numbers(text) -> set:
    """The numbers in `text` as written (commas and spaces dropped), the
    form a validator reports."""
    return {n.replace(",", "").replace(" ", "") for n in NUMBER_RE.findall(text or "")}


def number_values(text, *, words: bool = False) -> set:
    """Every number in `text` as a canonical value; with words=True also
    the number words zero..twenty (for evidence text)."""
    values = {v for v in (number_value(n) for n in NUMBER_RE.findall(text or "")) if v}
    if words:
        values |= {str(NUMBER_WORDS[w.lower()]) for w in _WORD_RE.findall(text or "")}
    return values


def unverified_numbers(text, evidence_text) -> list:
    """The numbers of `text` (as written) whose value the evidence lacks."""
    known = number_values(evidence_text, words=True)
    out = set()
    for raw in NUMBER_RE.findall(text or ""):
        value = number_value(raw)
        if value is not None and value not in known:
            out.add(raw.replace(",", "").replace(" ", ""))
    return sorted(out)


def numberize(text: str) -> str:
    """Number words zero..twenty replaced by their digits ("four-level" ->
    "4-level"), for comparing a term with evidence."""
    return _WORD_RE.sub(lambda m: str(NUMBER_WORDS[m.group(1).lower()]), text)


# ---- 3. known names ---------------------------------------------------------------
KNOWN_COMPANIES = (
    "Google", "Alphabet", "DeepMind", "Microsoft", "Apple", "Amazon", "AWS", "Meta",
    "Facebook", "Instagram", "WhatsApp", "Netflix", "NVIDIA", "Intel", "AMD", "IBM",
    "Oracle", "Salesforce", "Adobe", "Uber", "Tesla", "Twitter", "LinkedIn", "Samsung",
    "Qualcomm", "Cisco", "SAP", "VMware", "OpenAI", "Anthropic", "Hugging Face",
    "Mistral AI", "Cohere", "Infosys", "TCS", "Tata Consultancy Services", "Wipro",
    "HCL", "Accenture", "Deloitte", "Capgemini", "Cognizant", "Flipkart", "Paytm",
    "Swiggy", "Zomato", "Razorpay", "PhonePe")
KNOWN_TOOLS = (
    "Kubernetes", "Docker", "Kafka", "Spark", "Hadoop", "Airflow", "Snowflake", "Tableau",
    "Terraform", "Jenkins", "TensorFlow", "PyTorch", "Keras", "LangChain", "LlamaIndex",
    "MongoDB", "PostgreSQL", "MySQL", "Redis", "Elasticsearch", "Azure", "GCP",
    "BigQuery", "Databricks", "Pinecone", "Weaviate", "Kotlin", "Golang", "Django",
    "FastAPI", "React", "Angular")
# Known names that are also everyday English words: matched only when
# capitalized ("Spark"), never in lower case ("spark interest").
ENGLISH_HOMOGRAPHS = frozenset({
    "spark", "react", "angular", "azure", "apple", "amazon", "meta", "oracle", "intel",
    "tesla", "cohere", "adobe", "airflow", "go", "rest", "express", "swift", "excel",
    "rag", "flask"})


def entity_key(name) -> str:
    """A name on its letters and digits, case-folded: "Hugging Face",
    "hugging-face" and "huggingface" are one key."""
    return re.sub(r"[^0-9a-z]", "", str(name or "").casefold())


def caseless_known(extra=()) -> frozenset:
    """Keys of the names checked in any case: the curated tools and
    companies, the skill taxonomy and `extra`, minus ENGLISH_HOMOGRAPHS
    and keys of two letters or fewer ("go", "r", "c")."""
    try:
        from ..matching_engine.skill_taxonomy import SKILL_ALIASES
    except ImportError:                                     # standalone use
        SKILL_ALIASES = {}
    names = [*KNOWN_COMPANIES, *KNOWN_TOOLS, *extra, *SKILL_ALIASES,
             *(a for forms in SKILL_ALIASES.values() for a in forms)]
    return frozenset(k for k in map(entity_key, names)
                     if len(k) > 2 and k not in ENGLISH_HOMOGRAPHS)


_CASELESS = None


def caseless_keys() -> frozenset:
    global _CASELESS
    if _CASELESS is None:
        _CASELESS = caseless_known()
    return _CASELESS


# Second parts of a hyphenated token that add no claim of their own:
# "SHAP-based" claims SHAP, "Git-centric" claims Git.
FILLER_SUFFIXES = frozenset({"based", "powered", "driven", "enabled", "backed", "centric",
                             "focused", "oriented"})
