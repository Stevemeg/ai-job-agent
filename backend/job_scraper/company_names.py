"""
company_names.py -- how a company is NAMED, as opposed to how it is keyed
(Phase 7). Part of the collector's source configuration
(ats_collector.py's seed lists).

canonical_jobs.company stays the ATS board slug ("gitlab", "sarvam"): it is
half of the corpus's unique key, and scoring, ranking and memory read it.
canonical_jobs.company_display holds the name a letter should use:

- Greenhouse: every posting carries the board's company_name ("GitLab");
  the collector stores it.
- Lever and Ashby: their public posting APIs carry no company name, so the
  collector stores COMPANY_DISPLAY_NAMES[slug].

display_name(slug, stored) is what every reader uses: the stored name,
else this map (rows collected before Phase 7 have no stored name), else
the slug itself. Add a board's name here when you add its slug.
"""
from __future__ import annotations

COMPANY_DISPLAY_NAMES = {
    # Greenhouse (fallback only: the API names them)
    "stripe": "Stripe", "airbnb": "Airbnb", "robinhood": "Robinhood",
    "doordashusa": "DoorDash", "coinbase": "Coinbase", "asana": "Asana",
    "discord": "Discord", "pinterest": "Pinterest", "lyft": "Lyft",
    "instacart": "Instacart", "affirm": "Affirm", "gitlab": "GitLab",
    "databricks": "Databricks", "scaleai": "Scale AI", "anthropic": "Anthropic",
    "groww": "Groww", "observeai": "Observe.AI", "inmobi": "InMobi",
    # Lever
    "cred": "CRED", "meesho": "Meesho",
    # Ashby
    "ramp": "Ramp", "openai": "OpenAI", "linear": "Linear", "watershed": "Watershed",
    "mercury": "Mercury", "vanta": "Vanta", "modal": "Modal", "replit": "Replit",
    "perplexity": "Perplexity", "deel": "Deel", "atlan": "Atlan", "sarvam": "Sarvam AI",
}


def display_name(slug, stored=None) -> str:
    """The name to show for a company: `stored` (canonical_jobs.
    company_display), else COMPANY_DISPLAY_NAMES, else the slug."""
    if stored and str(stored).strip():
        return " ".join(str(stored).split())
    slug = str(slug or "").strip()
    return COMPANY_DISPLAY_NAMES.get(slug.lower(), slug)
