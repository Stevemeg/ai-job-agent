"""
experience_extractor.py -- work experience and internships from resume text
(Phase 8). Until now the parser extracted none, so a candidate's internship
never reached the prompts, the validators or the claim verifier.

extract_experience(text) -> [{"title", "company", "dates", "location",
"bullets": [...]}], one entry per job or internship, in resume order.
Missing fields are "". It reads every section whose header is an
experience header (EXPERIENCE, WORK EXPERIENCE, PROFESSIONAL EXPERIENCE,
INTERNSHIP(S), INTERNSHIP EXPERIENCE, EMPLOYMENT, WORK HISTORY) up to the
next known section header.

Inside a section, non-bullet lines before an entry's bullets are its
HEADER (one to three lines, in any order: "Role | Company", "Company --
Role", "Role, Company, City", a date line); bullet lines are its bullets,
and a wrapped bullet's continuation line is joined to it. The header is
split on | , -- @ " at " and its parts are read as:
  - dates: a month-year range ("Jun 2025 - Aug 2025", "06/2025 - Present"),
    a year range ("2024 - 2025"), or one month-year / season ("Summer 2025");
  - location: a known city, "Remote", "Hybrid", "India";
  - title: the part with a role word (intern, engineer, analyst, ...);
  - company: the first remaining part.
A heuristic like the project extractor: the profile editor (Review &
Edit, PUT /v1/profile) is where a person corrects it.
"""
from __future__ import annotations

import re

from .project_extractor import BULLET_RE

_MONTH = r"(?:jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\.?"
_END = (rf"(?:{_MONTH}\s*\d{{0,2}},?\s*(?:19|20)\d{{2}}|(?:0?[1-9]|1[0-2])/(?:19|20)\d{{2}}"
        r"|(?:19|20)\d{2}|present|current|now|ongoing|till date|to date)")
DATE_RE = re.compile(
    rf"(?:{_MONTH}\s*\d{{0,2}},?\s*(?:19|20)\d{{2}}|(?:0?[1-9]|1[0-2])/(?:19|20)\d{{2}}"
    rf"|(?:19|20)\d{{2}})\s*(?:[-–—]|to)\s*{_END}"
    rf"|(?:{_MONTH}|summer|winter|spring|fall|autumn)\s*\d{{0,2}},?\s*(?:19|20)\d{{2}}",
    re.IGNORECASE)

EXPERIENCE_HEADER_RE = re.compile(
    r"^\s*(?:(?:work|professional|industry|relevant|industrial)\s+)?"
    r"(?:experience|internships?(?:\s+experience)?|employment(?:\s+history)?|work\s+history)"
    r"\s*:?\s*$", re.IGNORECASE)
OTHER_HEADER_RE = re.compile(
    r"^\s*(?:academic\s+|personal\s+|key\s+)?(?:projects?|education|skills|technical\s+skills|"
    r"certifications?|certificates?|achievements?|awards?(?:\s+and\s+achievements)?|"
    r"publications?|summary|profile|objective|career\s+objective|extra[- ]?curricular"
    r"(?:\s+activities)?|activities|languages|interests|hobbies|references|declaration|"
    r"courses|coursework|relevant\s+coursework|positions?\s+of\s+responsibility|leadership|"
    r"volunteering|volunteer\s+experience|contact)\s*:?\s*$", re.IGNORECASE)

ROLE_RE = re.compile(
    r"\b(?:intern(?:ship)?|trainee|apprentice|engineer|developer|analyst|scientist|"
    r"researcher|research\s+assistant|assistant|associate|consultant|manager|lead|"
    r"fellow|volunteer|designer|architect|specialist|officer|coordinator|executive|"
    r"contributor|tutor|programmer|administrator|technician|founder|co-founder|"
    r"head|director|member)\b", re.IGNORECASE)
LOCATION_RE = re.compile(
    r"^(?:remote|hybrid|on-?site|india|bengaluru|bangalore|mumbai|pune|hyderabad|chennai|"
    r"delhi|new\s+delhi|gurgaon|gurugram|noida|kolkata|ahmedabad|kochi|cochin|mysore|"
    r"mysuru|mangalore|mangaluru|coimbatore|jaipur|chandigarh|indore|trivandrum|"
    r"thiruvananthapuram|bhubaneswar|nagpur|vadodara|surat|lucknow|visakhapatnam)"
    r"(?:\s*[,(]\s*(?:india|remote|hybrid|karnataka|maharashtra|telangana|tamil\s+nadu)\)?)?$",
    re.IGNORECASE)
_SPLIT_RE = re.compile(r"\s*[|•·]\s*|\s+[—–]\s+|\s+-\s+|,\s+|\s+@\s+|\s+at\s+")


def _sections(text: str) -> list[list[str]]:
    """The lines of every experience section, one list per section."""
    sections, current = [], None
    for raw in (text or "").splitlines():
        line = raw.strip()
        if not line:
            continue
        if EXPERIENCE_HEADER_RE.match(line):
            current = []
            sections.append(current)
        elif OTHER_HEADER_RE.match(line):
            current = None
        elif current is not None:
            current.append(line)
    return sections


def _header_like(line: str) -> bool:
    """A line that starts or describes an entry, not a wrapped bullet."""
    if DATE_RE.search(line) or LOCATION_RE.match(line):
        return True
    if len(line) > 100 or len(line.split()) > 14 or line.rstrip().endswith((".", ";")):
        return False
    first = line[:1]
    return bool(first) and (first.isupper() or first.isdigit())


def _parse_header(lines: list[str]) -> dict:
    dates = ""
    parts = []
    for line in lines:
        m = DATE_RE.search(line)
        if m and not dates:
            dates = " ".join(m.group(0).split())
            line = (line[:m.start()] + " | " + line[m.end():])
        parts += [p.strip(" ()[]|-–—:,") for p in _SPLIT_RE.split(line)]
    parts = [p for p in parts if p]
    location = next((p for p in parts if LOCATION_RE.match(p)), "")
    rest = [p for p in parts if p != location]
    title = next((p for p in rest if ROLE_RE.search(p)), "")
    rest = [p for p in rest if p != title]
    company = rest[0] if rest else ""
    if not title and len(rest) > 1:          # no role word: "Title, Company"
        title, company = rest[0], rest[1]
    return {"title": title, "company": company, "dates": dates, "location": location}


def _entries(lines: list[str]) -> list[dict]:
    entries, header, bullets = [], [], None

    def flush():
        nonlocal header, bullets
        if header or bullets:
            entry = {**_parse_header(header), "bullets": [b for b in bullets or [] if b]}
            if entry["title"] or entry["company"] or entry["bullets"]:
                entries.append(entry)
        header, bullets = [], None

    for line in lines:
        if BULLET_RE.match(line):
            text = BULLET_RE.sub("", line).strip()
            if bullets is None:
                bullets = []
            bullets.append(text)
            continue
        if bullets:                                   # after an entry's bullets
            last = bullets[-1]
            if not _header_like(line) or (not last.rstrip().endswith((".", "!", "?"))
                                          and line[:1].islower()):
                bullets[-1] = f"{last} {line}".strip()
                continue
            flush()
            header.append(line)
            continue
        if not _header_like(line) and header:         # prose under a header: a bullet
            bullets = [line]
            continue
        if header and DATE_RE.search(line) and any(DATE_RE.search(h) for h in header):
            flush()                                   # a second dated header, no bullets
        if len(header) >= 3:
            flush()
        header.append(line)
    flush()
    return entries


def extract_experience(text: str) -> list[dict]:
    """Every job and internship in the resume's experience sections (see
    the module docstring)."""
    return [e for section in _sections(text) for e in _entries(section)]
