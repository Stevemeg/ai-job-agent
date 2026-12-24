"""Pydantic schemas -- the API's public contract, decoupled from internal
dict shapes so engines can evolve without breaking clients."""
from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Optional

from pydantic import (BaseModel, BeforeValidator, ConfigDict, Field, SecretStr, WithJsonSchema,
                      model_serializer)

from .links import HttpLink


def _stored_schema(schema: dict) -> None:
    schema.pop("additionalProperties", None)
    for member in schema.get("properties", {}).values():
        member.pop("default", None)        # it isn't filled in: the key is absent


class Stored(BaseModel):
    """Something the agent stored as JSON, returned as it was stored: a key
    that isn't there stays absent instead of becoming null, and one that this
    file doesn't know is passed on. The spec lists the known ones."""
    model_config = ConfigDict(extra="allow", json_schema_extra=_stored_schema)

    @model_serializer(mode="wrap")
    def _as_stored(self, handler):
        return {k: v for k, v in handler(self).items() if k in self.model_fields_set}


def _to_text(value: Any) -> str:
    return value if isinstance(value, str) else str(value)


# What the language model wrote into the job's requirements. It is asked for
# strings, and nearly always complies.
ModelText = Annotated[str, BeforeValidator(_to_text)]
ModelTexts = Annotated[list[ModelText],
                       BeforeValidator(lambda v: v if isinstance(v, list) else [v])]


# ---- meta --------------------------------------------------------------------

class Liveness(BaseModel):
    status: str                    # ok
    version: str
    formula_version: str


class HealthCheck(BaseModel):
    """One readiness check; its other keys depend on the check."""
    model_config = ConfigDict(extra="allow")

    ok: bool
    error: Optional[str] = None


class Readiness(BaseModel):
    ready: bool
    checks: dict[str, HealthCheck]


# ---- login -------------------------------------------------------------------

class LoginRequest(BaseModel):
    # SecretStr: its repr is masked wherever the model might get printed.
    password: SecretStr = Field(min_length=1, max_length=1024)


class SessionInfo(BaseModel):
    csrf_token: str                # send it back as X-CSRF-Token
    created_at: datetime
    expires_at: datetime           # whatever happens
    idle_expires_at: datetime      # unless another request comes first


# ---- profile -----------------------------------------------------------------

# The parser writes null for what it doesn't find in a resume. Here it is an
# empty text, as in a profile that never had it.
Text = Annotated[str, BeforeValidator(lambda value: "" if value is None else value)]


class Skill(BaseModel):
    skill: str
    category: Text = "Other"
    domain: Text = "General"


class Education(BaseModel):
    college: Text = ""
    degree: Text = ""
    cgpa: Text = ""
    years: Text = ""


class Project(BaseModel):
    title: str
    duration: Text = ""
    description: Text = ""


class Experience(BaseModel):
    """A job or internship (Phase 8): what the resume parser extracts and
    the profile editor corrects. Other keys an entry carries are kept."""
    model_config = ConfigDict(extra="allow")

    title: Text = ""
    company: Text = ""
    dates: Text = ""
    location: Text = ""
    bullets: list[str] = Field(default_factory=list)


class Profile(BaseModel):
    name: Text = ""
    email: Text = ""
    phone: Text = ""
    linkedin: Optional[str] = None
    github: Optional[str] = None
    skills: list[Skill] = Field(default_factory=list)
    education: list[Education] = Field(default_factory=list)
    projects: list[Project] = Field(default_factory=list)
    experience: list[Experience] = Field(default_factory=list)       # Phase 8


class SectionConfidence(BaseModel):
    confidence: float              # percent: how sure the parser is of this section
    warnings: list[str]            # what to check, for a person to read


class ParseConfidence(BaseModel):
    overall: float
    sections: dict[str, SectionConfidence]  # Contact, Skills, Projects, Education


class ParseResult(BaseModel):
    profile: Profile
    parse_confidence: ParseConfidence


# ---- analysis ----------------------------------------------------------------

class HealthDimension(BaseModel):
    score: float
    max: int
    findings: list[str]
    how: Optional[str] = None      # how this part is scored


class HealthResponse(BaseModel):
    score: float
    grade: str
    breakdown: dict[str, HealthDimension]
    domains: list[str] = Field(default_factory=list)    # the profile's, by name


class SkillGap(BaseModel):
    skill: str
    demand_pct: float
    role_demand_pct: float
    jobs_mentioning: int
    role_jobs: int
    role_weighted: bool
    priority: str
    total_jobs: Optional[int] = None        # what demand_pct is a share of


class CareerFit(BaseModel):
    role: str
    fit_pct: int
    evidence: list[str]
    missing: list[str]


class Suggestion(BaseModel):
    title: str
    detail: str
    severity: str
    category: str


# ---- rankings ----------------------------------------------------------------

class RankingStatus(BaseModel):
    state: str                     # idle | running | done | failed
    detail: str = ""
    ranked_count: Optional[int] = None


class RankedJob(BaseModel):
    title: Optional[str]
    company: Optional[str]
    location: Optional[str] = None
    match_score: float
    score_breakdown: dict[str, float]
    strong_matches: list[str] = Field(default_factory=list)
    likely_matches: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    apply_link: HttpLink = None    # http(s) only, here and everywhere (api/links.py)


# ---- jobs ---------------------------------------------------------------------

# database.db.APPLICATION_STATUSES (a test compares them).
ApplicationStatus = Literal["queued", "drafting", "awaiting_approval", "approved", "declined",
                            "expired", "ready_to_apply", "email_drafted", "failed"]
ApplicationState = Literal["none", "any", "queued", "drafting", "awaiting_approval",
                           "approved", "declined", "expired", "ready_to_apply",
                           "email_drafted", "failed"]


class JobSummary(BaseModel):
    """A ranked job. In a list, its scores belong to the profile that
    JobPage.ranking tells about."""
    id: int
    title: str
    company: str                   # the ATS board slug (the corpus key)
    company_display: str           # the name to show
    location: Optional[str] = None
    seniority: Optional[str] = None
    apply_link: HttpLink = None
    # When the collector first and last saw the posting. The boards' own
    # posting dates are not collected.
    first_seen_at: Optional[datetime] = None
    last_seen_at: Optional[datetime] = None
    location_eligible: bool        # AGENT_LOCATIONS accepts it (or a posting of it)
    match_score: float
    # Each part from 0 to 1. The score is their weighted sum: 40 for
    # skill_overlap, 30 semantic, 20 role, 10 seniority (config.WEIGHTS).
    score_breakdown: dict[str, float]
    # The profile's skills: named in the posting, covered by something broader
    # in it, and not in it at all. Skills that only the posting names are not
    # listed anywhere.
    strong_matches: list[str] = Field(default_factory=list)
    likely_matches: list[str] = Field(default_factory=list)
    missing_skills: list[str] = Field(default_factory=list)
    application_id: Optional[int] = None    # None: no application for it
    application_status: Optional[ApplicationStatus] = None


class RankingInfo(BaseModel):
    """Whether the scores belong to the current profile."""
    # current: yes. outdated: the profile or the scoring code changed since;
    # they are the most recent ranking's. none: nothing was ranked yet.
    state: Literal["current", "outdated", "none"]
    ranked_at: Optional[datetime] = None    # when that ranking finished


class JobPage(BaseModel):
    items: list[JobSummary]
    total: int                     # matching jobs, on all pages
    ranking: RankingInfo


class JobPosting(BaseModel):
    source: Optional[str] = None   # the job board
    posting_id: Optional[str] = None
    location: Optional[str] = None
    apply_link: HttpLink = None


class JobDetail(JobSummary):
    # None without a score for the current profile (or if it failed the hard
    # filters: passed is false then).
    match_score: Optional[float] = None
    score_breakdown: Optional[dict[str, float]] = None
    passed: Optional[bool] = None
    scored_at: Optional[datetime] = None
    # False once the posting changed after it was scored: rank again before
    # starting an application.
    score_is_current: bool
    description: Optional[str] = None
    tags: list[str] = Field(default_factory=list)
    postings: list[JobPosting] = Field(default_factory=list)


class ApplicationStarted(BaseModel):
    application_id: int
    task_id: int                   # the "application" task drafting it
    job_id: int
    match_score: float


# ---- scans --------------------------------------------------------------------

class ScanSourceFailure(BaseModel):
    source: str                    # greenhouse | lever | ashby
    slug: str
    company: Optional[str] = None  # the name to show
    error: str


class ScanResult(BaseModel):
    inserted: int                  # new canonical jobs
    updated: int                   # existing jobs sighted again
    changed: int                   # ...whose content changed
    scored: int                    # jobs (re)scored by this scan's rank
    skipped_unchanged: int         # jobs whose stored score was current
    sources_ok: int
    sources_failed: list[ScanSourceFailure] = Field(default_factory=list)
    duration_s: float
    corpus_version: Optional[str] = None
    profile_hash: Optional[str] = None      # None: no profile, rank skipped
    formula_version: str
    ranked_count: Optional[int] = None
    rank_skipped: Optional[str] = None


class ScanStatus(BaseModel):
    state: str                     # idle | running | done | failed
    detail: str = ""
    task_id: Optional[int] = None
    trigger: Optional[str] = None  # schedule | api
    scheduled_for: Optional[str] = None     # the slot, for scheduled scans
    attempts: int = 0
    max_attempts: Optional[int] = None
    created_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    result: Optional[ScanResult] = None     # set once state is done


# ---- agent (Phase 4, dry run) -----------------------------------------------

class DispatchedApplication(BaseModel):
    application_id: int
    task_id: int
    job_id: int
    match_score: float
    title: Optional[str] = None
    company: Optional[str] = None
    location: Optional[str] = None          # the qualifying posting's, else the job's
    # Phase 6: the memories that moved it up the triage order (None: none)
    memory_effects: Optional[dict[str, Any]] = None


class AgentRunResult(BaseModel):
    trigger: Optional[str] = None           # api | scan
    scan_task_id: Optional[int] = None
    formula_version: str
    skipped: Optional[str] = None           # set when there was nothing to do
    profile_hash: Optional[str] = None
    cache_key: Optional[str] = None         # scoring cache key the run triaged under
    refresh: Optional[dict[str, Any]] = None   # the incremental rank's stats
    settings: Optional[dict[str, Any]] = None  # the AGENT_* values used
    triaged: int = 0
    # Phase 6: jobs over the score gate that triage left out, by rule
    # ({"location": n, "title": n, "memory": n})
    excluded: dict[str, int] = Field(default_factory=dict)
    # The whole sum: considered = location + title + memory + over_cap + triaged.
    # Null for runs from before v3.0.0, and for a skipped one.
    considered: Optional[int] = None        # passed the score gate, before the other rules
    over_cap: Optional[int] = None          # left after the rules, but over the run's cap
    # Phase 6: {"active": memories applied, "learned": learn() stats,
    # "boosted": candidates a memory moved up}
    memory: Optional[dict[str, Any]] = None
    dispatched: list[DispatchedApplication] = Field(default_factory=list)
    skipped_existing: int = 0


class AgentRunStatus(BaseModel):
    state: str                     # idle | running | done | failed
    detail: str = ""
    task_id: Optional[int] = None
    trigger: Optional[str] = None
    scan_task_id: Optional[int] = None
    attempts: int = 0
    max_attempts: Optional[int] = None
    created_at: Optional[datetime] = None
    started_at: Optional[datetime] = None
    finished_at: Optional[datetime] = None
    result: Optional[AgentRunResult] = None  # set once state is done


# -- what the validators say about the documents, as stored with the files --

class Claim(Stored):
    """One factual claim of a document, checked against the profile."""
    id: str                        # where: "p2", a paragraph; "r1.3", a project's bullet
    claim: str                     # in the verifier's words, not a quote from the document
    category: str                  # skill | tool | metric | degree | employer | ...
    label: Literal["SUPPORTED", "UNSUPPORTED"]
    model_label: str               # what the model said before the guard checked it
    evidence_quote: str            # from the profile; "" without support
    reason: str


class ProjectReview(Stored):
    """The validator's verdict on one project's rewritten bullets. Not ok and
    not edited: the rewrite was dropped, and the resume has the original ones."""
    project: str
    ok: bool
    flagged: list[str]             # the words and numbers the profile doesn't have
    edited: bool = False           # the bullets are yours; flagged ones were kept


class ResumeReport(Stored):
    ok: bool
    projects: list[ProjectReview]
    claims: list[Claim] = Field(default_factory=list)       # absent before v2.0


class ParagraphReview(Stored):
    """A letter paragraph with words or numbers the profile doesn't have."""
    paragraph: int                 # 1 for the first
    flags: list[str]               # exact strings from the paragraph
    # jd_term: the job posting names it. Absent in reports from before v2.0.
    categories: dict[str, Literal["jd_term", "unverified", "number"]] = Field(
        default_factory=dict)


class LetterReport(Stored):
    ok: bool
    paragraphs: list[ParagraphReview]       # only those with flags
    claims: list[Claim] = Field(default_factory=list)       # absent before v2.0


class ValidatorReports(Stored):
    """Absent until the document exists."""
    resume: Optional[ResumeReport] = None
    cover_letter: Optional[LetterReport] = None


class FlaggedText(Stored):
    """The flags in one edited paragraph or in one project's edited bullets."""
    document: Literal["cover_letter", "resume"]
    paragraph: Optional[int] = None         # cover_letter
    project: Optional[str] = None           # resume
    flags: list[str]


class OpenPoint(BaseModel):
    """Something in the documents that the profile doesn't back up."""
    # claim: the verifier found no support. flag: an unverified word or number.
    # posting_name: such a word that the job posting uses.
    kind: Literal["claim", "flag", "posting_name"]
    document: Literal["cover_letter", "resume"]
    # A flag or a name is an exact string from the text; a claim is in the
    # verifier's words.
    text: str
    # Where, counted from 1. None if the verifier named no such place.
    paragraph: Optional[int] = None         # of documents.cover_letter_paragraphs
    project: Optional[int] = None           # of documents.resume_projects
    bullet: Optional[int] = None            # None for a flag: somewhere in the project
    project_title: Optional[str] = None
    reason: Optional[str] = None            # a claim: why the verifier found no support


class LastDecision(BaseModel):
    decision: Literal["approve", "decline", "edit", "expire"]
    version: int                   # the version it was made on
    # applying: the worker has yet to carry it out. failed: it stopped halfway;
    # POST /v1/applications/{id}/decision/retry continues it.
    state: Literal["applying", "done", "failed"]
    source: str                    # user | expiry
    decided_at: datetime


class ApplicationSummary(BaseModel):
    id: int
    job_id: int
    title: str
    company: str                   # the ATS board slug (the corpus key)
    company_display: Optional[str] = None   # Phase 7: the name letters use
    location: Optional[str] = None
    apply_link: HttpLink = None
    # queued | drafting | awaiting_approval | approved | declined | expired |
    # ready_to_apply | email_drafted | failed
    status: str
    match_score: Optional[float] = None
    error: Optional[str] = None
    created_at: datetime
    updated_at: datetime
    needs_review: bool = False     # a validator flagged the current documents
    # How many points of the current documents the profile doesn't back up:
    # unsupported claims, flags and names from the posting (agent/open_points.py).
    # ApplicationDetail.points lists them.
    open_points: int = 0
    version: int = 0               # documents version; decisions name it
    last_decision: Optional[LastDecision] = None
    applied_at: Optional[datetime] = None   # when you said that you applied
    follow_up_due: bool = False    # Phase 6: applied N days ago, no reply logged


class ApplicationArtifactInfo(BaseModel):
    # resume_docx | cover_letter_docx | cover_letter_txt | jd_requirements | packet
    kind: str
    sha256: str
    size_bytes: Optional[int] = None        # None: the file is gone from disk
    created_at: datetime
    download_url: str
    # The validator's report for this file; None for the other kinds.
    report: ResumeReport | LetterReport | None = None


class ApplicationTask(BaseModel):
    task_id: int
    state: str
    detail: str = ""
    attempts: int
    max_attempts: int


class ApplicationActionInfo(BaseModel):
    action: str                    # packet | gmail_draft | gmail_follow_up
    status: str                    # pending | done | failed
    external_id: Optional[str] = None       # the Gmail draft id
    message_id: Optional[str] = None
    created_at: datetime
    updated_at: datetime


class StoredEdits(Stored):
    """What an edit changed, and the flags its author chose to keep."""
    cover_letter_paragraphs: Optional[list[str]] = None     # the whole letter
    resume_bullets: Optional[dict[str, list[str]]] = None   # by project title
    acknowledged_flags: list[FlaggedText] = Field(default_factory=list)


class ApprovalRecord(BaseModel):
    id: int
    decision: str                  # approve | decline | edit | expire
    source: str                    # user | expiry
    application_version: int
    reason: Optional[str] = None
    edits: Optional[StoredEdits] = None
    decided_at: datetime


class ResumeProject(BaseModel):
    title: str
    bullets: list[str]


class DocumentClaims(BaseModel):
    resume: list[Claim] = Field(default_factory=list)
    cover_letter: list[Claim] = Field(default_factory=list)


class ApplicationDocuments(BaseModel):
    """The reviewable text of the current version (from its checkpoint)."""
    cover_letter_paragraphs: list[str] = Field(default_factory=list)
    resume_projects: list[ResumeProject] = Field(default_factory=list)
    skills: list[str] = Field(default_factory=list)
    edit_flags: list[FlaggedText] = Field(default_factory=list)          # acknowledged
    claims: DocumentClaims = Field(default_factory=DocumentClaims)


class MatchExplanation(Stored):
    """The profile's skills, by what the posting says about them (JobSummary)."""
    strong_matches: list[str]
    likely_matches: list[str]
    missing_skills: list[str]


class ApplicationMatch(BaseModel):
    """Why the job matched, from the score the application was started with."""
    score_breakdown: Optional[dict[str, float]] = None      # as in JobSummary
    explanation: Optional[MatchExplanation] = None


class AppliedMemory(Stored):
    id: int
    kind: str
    value: str
    provenance: str
    weight: float


class MemoryEffects(Stored):
    boost: float                   # added to the triage order, never to the score
    memories: list[AppliedMemory]


# -- packet.json: what applying needs, written on approval --

class PacketJob(Stored):
    job_id: int
    title: str
    company: str                   # the name to show
    company_slug: Optional[str] = None      # absent before v2.0
    location: Optional[str] = None
    apply_link: Optional[str] = None        # http(s) only (api/links.py)
    match_score: Optional[float] = None
    summary: ModelText
    must_have_skills: ModelTexts


class PacketMatch(Stored):
    strong_matches: list[str]
    likely_matches: list[str]


class PacketFile(Stored):
    path: str                      # on the worker's disk
    sha256: str


class PacketReview(Stored):
    needs_review: bool
    resume: Optional[ResumeReport] = None
    cover_letter: Optional[LetterReport] = None


class ApplicationPacket(Stored):
    application_id: int
    version: int                   # the version that was approved
    approval_id: int
    approved_at: str
    job: PacketJob
    why_match: PacketMatch
    gaps: list[str]
    documents: dict[str, PacketFile]        # by artifact kind
    validator: PacketReview
    contact_email: Optional[str] = None
    next_step: str


class ApplicationDetail(ApplicationSummary):
    profile_hash: str
    cache_key: str
    thread_id: str
    validator: ValidatorReports = Field(default_factory=ValidatorReports)
    points: list[OpenPoint]        # open_points of them
    artifacts: list[ApplicationArtifactInfo] = Field(default_factory=list)
    task: Optional[ApplicationTask] = None
    # Phase 5 (approval gate)
    match: Optional[ApplicationMatch] = None
    documents: Optional[ApplicationDocuments] = None
    packet: Optional[ApplicationPacket] = None  # once approved
    actions: list[ApplicationActionInfo] = Field(default_factory=list)
    follow_up_days: int            # AGENT_FOLLOW_UP_DAYS: the reminder, after applied_at
    approvals: list[ApprovalRecord] = Field(default_factory=list)
    # Phase 6: the memories that moved it up the triage order (None: none)
    memory_effects: Optional[MemoryEffects] = None


class DecisionRequest(BaseModel):
    action: Literal["approve", "decline", "edit"]
    version: int = Field(ge=1)     # the version you reviewed (optimistic concurrency)
    reason: Optional[str] = Field(None, max_length=2000)
    # For action "edit". agent/edits.py checks it, so that a wrong one gets a
    # sentence about the edit; the spec only says what it looks like.
    edits: Annotated[Optional[dict[str, Any]], WithJsonSchema({
        "anyOf": [{"type": "object", "properties": {
            "cover_letter_paragraphs": {
                "type": "array", "items": {"type": "string"},
                "description": "The whole letter, changed and unchanged paragraphs."},
            "resume_bullets": {
                "type": "object",
                "additionalProperties": {"type": "array", "items": {"type": "string"}},
                "description": "All bullets of each changed project, by its title."}}},
            {"type": "null"}], "title": "Edits"})] = None
    acknowledge_flags: bool = False  # keep an edit the validator flags


class DecisionAccepted(BaseModel):
    approval_id: int
    task_id: int                   # the application_decision task applying it
    application_id: int
    decision: str
    version: int
    source: str
    retry: Optional[int] = None    # Phase 8: the retry number, for a re-driven decision


class ApplicationRetried(BaseModel):
    application_id: int
    task_id: int                   # the "application" task drafting it again
    retry: int                     # 1 for the first retry


class AppliedNote(BaseModel):
    note: Optional[str] = None     # yours, for the timeline


class ApplicationApplied(BaseModel):
    application_id: int
    event_id: int                  # the 'applied' event in the tracker
    applied_at: datetime
    follow_up_at: Optional[datetime] = None # the reminder, unless an outcome is logged first


class FailedDecision(BaseModel):
    """A decision whose task died after it was applied."""
    application_id: int
    title: str
    company: str                   # the name to show
    status: str
    error: Optional[str] = None
    version: int
    approval_id: int
    decision: str                  # approve | decline | edit | expire
    application_version: int       # the version it was made on
    task_id: int                   # the task that died


class FollowUpDraft(BaseModel):
    status: str                    # pending | done | failed
    external_id: Optional[str] = None       # the Gmail draft id
    message_id: Optional[str] = None


class FollowUpDue(ApplicationSummary):
    follow_up_draft: Optional[FollowUpDraft] = None


# ---- live updates --------------------------------------------------------------

class ChangeEvent(BaseModel):
    """The data of one event in GET /v1/events. The event's name is `type`."""
    # tracker: an event on a job's timeline. memory: a preference of the agent's.
    type: Literal["task", "application", "tracker", "memory", "resync"]
    id: Optional[int] = None       # the row that changed; null for resync


# ---- overview -----------------------------------------------------------------

class QueueHealth(BaseModel):
    ok: bool                       # the lag is acceptable
    error: Optional[str] = None
    due: Optional[int] = None      # waiting and ready to run
    deferred: Optional[int] = None  # waiting for their time
    running: Optional[int] = None
    lag_s: Optional[float] = None  # how long the oldest due task has waited
    max_lag_s: Optional[float] = None


class WorkerHealth(BaseModel):
    ok: bool
    error: Optional[str] = None
    alive: Optional[int] = None
    newest_age_s: Optional[float] = None    # since the latest heartbeat
    max_age_s: Optional[float] = None


class SchedulerHealth(BaseModel):
    ok: bool                       # one of them is the leader
    error: Optional[str] = None
    alive: Optional[int] = None
    leader: Optional[str] = None
    age_s: Optional[float] = None
    max_age_s: Optional[float] = None
    # When the job boards are read next: what the leader itself says. Null: unknown.
    next_scan_at: Optional[datetime] = None


class TokenBudget(BaseModel):
    ok: bool
    error: Optional[str] = None
    budget: Optional[int] = None   # None: no daily budget
    used_today: Optional[int] = None
    remaining: Optional[int] = None
    exhausted: Optional[bool] = None
    waiting_tasks: Optional[int] = None
    day_start: Optional[datetime] = None
    resets_at: Optional[datetime] = None


class Overview(BaseModel):
    applications: dict[ApplicationStatus, int]      # every status, zeros included
    awaiting_approval: int
    waiting_for_you: int           # ...of those, without a decision on this version
    ranking: RankingInfo
    last_scan: ScanStatus
    last_agent_run: AgentRunStatus
    queue: QueueHealth
    worker: WorkerHealth
    scheduler: SchedulerHealth
    token_budget: TokenBudget


# ---- agent memory (Phase 6) ---------------------------------------------------

MemoryKind = Literal["company_avoid", "title_avoid", "company_prefer", "title_prefer",
                     "location_prefer", "note"]


class MemoryRecord(BaseModel):
    id: int
    kind: str                      # company_avoid | title_avoid | *_prefer | note
    value: str
    display_value: Optional[str] = None     # to show: a company's name, not its slug
    provenance: str                # stated (you) | learned (from your decisions)
    evidence: dict[str, Any] = Field(default_factory=dict)  # approvals/events, reasons
    weight: float                  # *_prefer: triage boost points; *_avoid: times seen
    active: bool
    created_at: datetime
    updated_at: datetime


class MemoryCreate(BaseModel):
    kind: MemoryKind
    value: str = Field(min_length=1, max_length=2000)
    weight: Optional[float] = Field(None, ge=0, le=100)   # default 2 (stated)


class MemoryUpdate(BaseModel):
    value: Optional[str] = Field(None, min_length=1, max_length=2000)
    weight: Optional[float] = Field(None, ge=0, le=100)
    active: Optional[bool] = None


# ---- tracker -----------------------------------------------------------------

class EventCreate(BaseModel):
    company: str = Field(min_length=1)
    title: str = Field(min_length=1)
    event_type: str = Field(
        pattern="^(save|applied|followed_up|interview|rejected|offer|dismiss|click)$")
    note: Optional[str] = None
    match_score: Optional[float] = None
    score_breakdown: Optional[dict[str, float]] = None


class EventCreated(BaseModel):
    event_id: int


class TrackedEvent(BaseModel):
    id: int
    event_type: str
    created_at: Any
    note: Optional[str] = None     # as stored: for an agent event, the agent's sentence
    version: Optional[int] = None  # the documents' version, where the event is about one
    your_note: Optional[str] = None         # what you wrote: a note, or your reason
    source: Optional[str] = None   # agent events: user | expiry | agent


class TrackedJob(BaseModel):
    job_id: int
    company: str                   # the ATS board slug: log events with this one
    company_display: str           # the name to show
    title: str
    location: Optional[str] = None
    status: str                    # ... | approved | declined | expired
    apply_link: HttpLink = None
    match_score: Optional[float] = None
    last_activity: Any
    history: list[TrackedEvent]    # newest first
    posting_link: HttpLink = None  # the posting the application is for, else apply_link
    applied_at: Optional[datetime] = None
    # The agent's application for this job. Null, and no follow-up, without one.
    application_id: Optional[int] = None
    application_status: Optional[ApplicationStatus] = None
    follow_up_due: bool = False
    follow_up_at: Optional[datetime] = None          # when the reminder is, or was, due
    follow_up_draft: Optional[FollowUpDraft] = None  # the email drafted in Gmail; never sent
