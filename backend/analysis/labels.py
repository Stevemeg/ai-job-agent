"""
labels.py -- the words that go with the analysis: how each part of the
resume check is scored, and what the detected domains are called. Used by
the API (GET /v1/profile/health) and by the Streamlit demo.
"""
from __future__ import annotations

DOMAIN_LABELS = {"ai_ml": "AI / ML", "data_science": "Data Science",
                 "web_dev": "Web Development"}

# How each health dimension is computed -- shown to the user so the number
# is never a black box.
HEALTH_EXPLANATIONS = {
    "Contact & Links": "Name, email, phone, LinkedIn, GitHub present "
                       "(weighted 3/4/3/3/2 of 15).",
    "Skills": "Up to 12 pts for breadth (15+ skills = max) plus 8 pts for "
              "category diversity (8+ categories = max).",
    "Projects": "8 pts for having 3+ projects, 4 pts for real titles, "
                "8 pts for 3+ bullets each.",
    "Quantified Impact": "Share of project bullets containing a number, %, "
                         "or metric × 15.",
    "Education": "Degree (4), institution (3), years (2), GPA (1).",
    "ATS Readiness": "8 pts × share of bullets starting with an action verb, "
                     "6 pts × share of bullets 8-40 words, 6 pts for having "
                     "skills+education+projects sections.",
}
