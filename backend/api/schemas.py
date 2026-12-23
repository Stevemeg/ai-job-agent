"""Pydantic schemas -- the API's public contract, decoupled from internal
dict shapes so engines can evolve without breaking clients."""
from __future__ import annotations

from datetime import datetime
from typing import Any, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, SecretStr

from .links import HttpLink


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

class Skill(BaseModel):
    skill: str
    category: str = "Other"
    domain: str = "General"


class Education(BaseModel):
    college: str = ""
    degree: str = ""
    cgpa: str = ""
    years: str = ""


class Project(BaseModel):
    title: str
    duration: str = ""
    description: str = ""


class Experience(BaseModel):
    """A job or internship (Phase 8): what the resume parser extracts and
    the profile editor corrects. Other keys an entry carries are kept."""
    model_config = ConfigDict(extra="allow")

    title: str = ""
    company: str = ""
    dates: str = ""
    location: str = ""
    bullets: list[str] = Field(default_factory=list)


class Profile(BaseModel):
    name: str = ""
    email: str = ""
    phone: str = ""
    linkedin: Optional[str] = None
    github: Optional[str] = None
    skills: list[Skill] = Field(default_factory=list)
    education: list[Education] = Field(default_factory=list)
    projects: list[Project] = Field(default_factory=list)
    experience: list[Experience] = Field(default_factory=list)       # Phase 8


class ParseResult(BaseModel):
    profile: Profile
    parse_confidence: dict[str, Any]


# ---- analysis ----------------------------------------------------------------

class HealthDimension(BaseModel):
    score: float
    max: int
    findings: list[str]


class HealthResponse(BaseModel):
    score: float
    grade: str
    breakdown: dict[str, HealthDimension]


class SkillGap(BaseModel):
    skill: str
    demand_pct: float
    role_demand_pct: float
    jobs_mentioning: int
    role_jobs: int
    role_weighted: bool
    priority: str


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
    likely_matches: list[Any] = Field(default_factory=list)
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
    score_breakdown: dict[str, float]
    strong_matches: list[str] = Field(default_factory=list)
    likely_matches: list[Any] = Field(default_factory=list)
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
    version: int = 0               # documents version; decisions name it
    follow_up_due: bool = False    # Phase 6: applied N days ago, no reply logged


class ApplicationArtifactInfo(BaseModel):
    # resume_docx | cover_letter_docx | cover_letter_txt | jd_requirements | packet
    kind: str
    sha256: str
    size_bytes: Optional[int] = None        # None: the file is gone from disk
    created_at: datetime
    download_url: str
    report: Optional[Any] = None   # the validator's report for this file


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


class ApprovalRecord(BaseModel):
    id: int
    decision: str                  # approve | decline | edit | expire
    source: str                    # user | expiry
    application_version: int
    reason: Optional[str] = None
    edits: Optional[dict[str, Any]] = None
    decided_at: datetime


class ApplicationDocuments(BaseModel):
    """The reviewable text of the current version (from its checkpoint)."""
    cover_letter_paragraphs: list[str] = Field(default_factory=list)
    resume_projects: list[dict[str, Any]] = Field(default_factory=list)  # {title, bullets}
    skills: list[str] = Field(default_factory=list)
    edit_flags: list[dict[str, Any]] = Field(default_factory=list)       # acknowledged
    # Phase 7: the claim verifier's claims, {"resume": [...], "cover_letter": [...]},
    # each {id, claim, category, label, model_label, evidence_quote, reason}.
    claims: dict[str, list[dict[str, Any]]] = Field(default_factory=dict)


class ApplicationDetail(ApplicationSummary):
    profile_hash: str
    cache_key: str
    thread_id: str
    validator: dict[str, Any] = Field(default_factory=dict)  # {"resume": ..., "cover_letter": ...}
    artifacts: list[ApplicationArtifactInfo] = Field(default_factory=list)
    task: Optional[ApplicationTask] = None
    # Phase 5 (approval gate)
    match: Optional[dict[str, Any]] = None  # {score_breakdown, explanation: why-match, gaps}
    documents: Optional[ApplicationDocuments] = None
    packet: Optional[dict[str, Any]] = None  # packet.json, once approved
    actions: list[ApplicationActionInfo] = Field(default_factory=list)
    approvals: list[ApprovalRecord] = Field(default_factory=list)
    # Phase 6: the memories that moved it up the triage order (None: none)
    memory_effects: Optional[dict[str, Any]] = None


class DecisionRequest(BaseModel):
    action: Literal["approve", "decline", "edit"]
    version: int = Field(ge=1)     # the version you reviewed (optimistic concurrency)
    reason: Optional[str] = Field(None, max_length=2000)
    # action "edit": {"cover_letter_paragraphs": [...], "resume_bullets": {title: [...]}}
    edits: Optional[dict[str, Any]] = None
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
    type: Literal["task", "application", "resync"]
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
        pattern="^(save|applied|interview|rejected|offer|dismiss|click)$")
    note: Optional[str] = None
    match_score: Optional[float] = None
    score_breakdown: Optional[dict[str, float]] = None


class EventCreated(BaseModel):
    event_id: int


class TrackedEvent(BaseModel):
    event_type: str
    created_at: Any
    note: Optional[str] = None
    source: Optional[str] = None   # agent events: user | expiry | agent


class TrackedJob(BaseModel):
    company: str
    title: str
    status: str                    # ... | approved | declined | expired
    apply_link: HttpLink = None
    match_score: Optional[float] = None
    last_activity: Any
    history: list[TrackedEvent]
