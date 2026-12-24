// Generated from docs/openapi.json by `npm run api:types`. Do not edit.

export interface paths {
    "/healthz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Healthz
         * @description Liveness probe + version info for clients (no database call).
         */
        get: operations["healthz"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/metrics": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Metrics
         * @description Prometheus text format (Phase 8, backend/ops/metrics.py): queue
         *     depth, task durations, LLM tokens by step and provider, rate-limit and
         *     budget deferrals, the needs_review rate, process heartbeats.
         */
        get: operations["get_metrics"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/readyz": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Readyz
         * @description Readiness of the always-on agent (Phase 8, backend/ops/health.py):
         *     the database answers, a worker beat within 2 minutes, a scheduler holds
         *     the leader lock, and the queue's lag is under READY_MAX_QUEUE_LAG_S;
         *     plus the daily token budget as detail. 200 when ready; else a 503
         *     problem that carries the same `ready` and `checks`.
         */
        get: operations["readyz"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/agent/runs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start Agent Run */
        post: operations["start_agent_run"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/agent/runs/latest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Latest Agent Run */
        get: operations["get_latest_agent_run"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/applications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Applications */
        get: operations["list_applications"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/applications/{application_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Application */
        get: operations["get_application"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/applications/{application_id}/applied": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Mark Applied
         * @description You applied for this job yourself, with these files. Logged as the
         *     tracker logs it (POST /v1/tracker/events with `applied`), with the version
         *     of the files and your note, so the same follow-up is due
         *     AGENT_FOLLOW_UP_DAYS later. Saying it again changes
         *     nothing. 409 unless the application was approved.
         */
        post: operations["mark_applied"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/applications/{application_id}/artifacts/{kind}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Download Artifact */
        get: operations["download_artifact"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/applications/{application_id}/decision": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Decide Application
         * @description Record a decision on the version you reviewed and queue the worker
         *     task that applies it (one transaction). Nothing is sent or submitted:
         *     approve prepares the packet (and at most a Gmail draft).
         */
        post: operations["decide_application"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/applications/{application_id}/decision/retry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Retry Decision
         * @description Re-drive the latest decision of an application whose decision task
         *     died after the decision was applied (e.g. Gmail was down while the
         *     draft was made). One new task resumes the graph where it stopped; the
         *     packet and the Gmail draft stay exactly-once. Nothing is sent.
         */
        post: operations["retry_decision"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/applications/{application_id}/retry": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Retry Application
         * @description Draft again after a failure, from the last checkpoint: LLM calls that
         *     finished are not repeated. 409 unless the application is `failed` (a
         *     failed decision has its own retry).
         */
        post: operations["retry_application"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/login": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Login
         * @description Check the password and start a session, always with a new id. The
         *     session id goes into an HttpOnly cookie; the CSRF token comes back in
         *     the body, for the X-CSRF-Token header of every request that changes
         *     something. 429 with Retry-After when there were too many attempts.
         */
        post: operations["login"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/logout": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Logout
         * @description End the session: its row is deleted, so the cookie is worthless.
         */
        post: operations["logout"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/auth/session": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Session
         * @description The current session, with its CSRF token (a page reload loses the one
         *     from the login). 401 means: log in.
         */
        get: operations["get_session"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/decisions/failed": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Failed Decisions
         * @description Decisions that could not be carried out, newest first: retry one with
         *     POST /v1/applications/{application_id}/decision/retry.
         */
        get: operations["list_failed_decisions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Stream Events
         * @description Changes to tasks and applications, as they are committed: events named
         *     `task`, `application` and `resync`, each with a ChangeEvent as its data.
         *     Read the row through its normal endpoint; on `resync`, and whenever the
         *     stream (re)connects, refetch what is on screen. The stream ends when its
         *     session ends; it doesn't count as activity in the session.
         */
        get: operations["stream_events"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/follow-ups/due": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Follow Ups Due
         * @description Applications sent AGENT_FOLLOW_UP_DAYS ago without a logged reply,
         *     oldest first, with the follow-up email's draft if there is one.
         */
        get: operations["list_follow_ups_due"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/jobs": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * List Jobs
         * @description The ranked jobs, best score first (the order of GET /v1/rankings).
         *     `ranking.state` says for which profile: `current`, this one; `outdated`,
         *     the one of the most recent ranking, because the profile (or the scoring
         *     code) changed since; `none`, nothing was ranked yet. Rank again with
         *     POST /v1/rankings; that never happens by itself.
         */
        get: operations["list_jobs"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/jobs/{job_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Job
         * @description One job: description, postings, and why it scored what it did.
         */
        get: operations["get_job"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/jobs/{job_id}/application": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Start Application
         * @description Draft an application for this job even though the agent did not pick
         *     it: triage's filters (score, location, seniority and the rest) don't
         *     apply to your own choice. The same validators and the same approval
         *     follow, and nothing is sent. 409 with `application_id` if the job
         *     already has one; 409 if it has no current score.
         */
        post: operations["start_application"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/ltr/export": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Export Outcomes */
        get: operations["export_outcomes"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/memories": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Memories */
        get: operations["list_memories"];
        put?: never;
        /** Create Memory */
        post: operations["create_memory"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/memories/{memory_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        post?: never;
        /** Delete Memory */
        delete: operations["delete_memory"];
        options?: never;
        head?: never;
        /** Update Memory */
        patch: operations["update_memory"];
        trace?: never;
    };
    "/v1/overview": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /**
         * Get Overview
         * @description Applications by status, whether the ranking is up to date, the latest
         *     scan and agent run, the queue, the worker and the scheduler, and today's
         *     token budget.
         */
        get: operations["get_overview"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profile": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Profile */
        get: operations["get_profile"];
        /**
         * Put Profile
         * @description Save a user-corrected profile (the API equivalent of Review & Edit).
         */
        put: operations["put_profile"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profile/careers": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Career Fits */
        get: operations["get_career_fits"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profile/education": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Put Education
         * @description Replace the profile's education entries (add one, correct one).
         */
        put: operations["put_education"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profile/experience": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /**
         * Put Experience
         * @description Replace the profile's jobs and internships ({title, company, dates,
         *     location, bullets}). The drafting prompts, the validators and the claim
         *     verifier read them; the resume renders them as written.
         */
        put: operations["put_experience"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profile/gaps": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Skill Gaps */
        get: operations["get_skill_gaps"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profile/health": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Profile Health */
        get: operations["get_profile_health"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/profile/suggestions": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Suggestions */
        get: operations["get_suggestions"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/rankings": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Rankings */
        get: operations["get_rankings"];
        put?: never;
        /** Start Ranking */
        post: operations["start_ranking"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/rankings/status": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Ranking Status */
        get: operations["get_ranking_status"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/resumes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Upload Resume
         * @description Parse a resume PDF. Saves the profile (backing up any existing one)
         *     and returns it with parse-confidence so clients can drive a review step.
         *     A file without skills, projects and experience is a 422, and the profile
         *     stays as it was.
         */
        post: operations["upload_resume"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/scans": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Start Scan */
        post: operations["start_scan"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/scans/latest": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Latest Scan */
        get: operations["get_latest_scan"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/tracker": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Tracked Jobs */
        get: operations["list_tracked_jobs"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/tracker/events": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Create Event
         * @description Log an event for a job, named by its company and title. `applied`
         *     starts the follow-up reminder of the job's application; `followed_up`
         *     (you wrote to them) ends it and changes nothing else, and is a 409 for a
         *     job without an `applied` event. A key that already logged another event
         *     is a 409 too.
         */
        post: operations["create_event"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** AgentRunResult */
        AgentRunResult: {
            /** Cache Key */
            cache_key?: string | null;
            /** Considered */
            considered?: number | null;
            /** Dispatched */
            dispatched?: components["schemas"]["DispatchedApplication"][];
            /** Excluded */
            excluded?: {
                [key: string]: number;
            };
            /** Formula Version */
            formula_version: string;
            /** Memory */
            memory?: {
                [key: string]: unknown;
            } | null;
            /** Over Cap */
            over_cap?: number | null;
            /** Profile Hash */
            profile_hash?: string | null;
            /** Refresh */
            refresh?: {
                [key: string]: unknown;
            } | null;
            /** Scan Task Id */
            scan_task_id?: number | null;
            /** Settings */
            settings?: {
                [key: string]: unknown;
            } | null;
            /** Skipped */
            skipped?: string | null;
            /**
             * Skipped Existing
             * @default 0
             */
            skipped_existing: number;
            /**
             * Triaged
             * @default 0
             */
            triaged: number;
            /** Trigger */
            trigger?: string | null;
        };
        /** AgentRunStatus */
        AgentRunStatus: {
            /**
             * Attempts
             * @default 0
             */
            attempts: number;
            /** Created At */
            created_at?: string | null;
            /**
             * Detail
             * @default
             */
            detail: string;
            /** Finished At */
            finished_at?: string | null;
            /** Max Attempts */
            max_attempts?: number | null;
            result?: components["schemas"]["AgentRunResult"] | null;
            /** Scan Task Id */
            scan_task_id?: number | null;
            /** Started At */
            started_at?: string | null;
            /** State */
            state: string;
            /** Task Id */
            task_id?: number | null;
            /** Trigger */
            trigger?: string | null;
        };
        /** ApplicationActionInfo */
        ApplicationActionInfo: {
            /** Action */
            action: string;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** External Id */
            external_id?: string | null;
            /** Message Id */
            message_id?: string | null;
            /** Status */
            status: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
        };
        /** ApplicationApplied */
        ApplicationApplied: {
            /** Application Id */
            application_id: number;
            /**
             * Applied At
             * Format: date-time
             */
            applied_at: string;
            /** Event Id */
            event_id: number;
            /** Follow Up At */
            follow_up_at?: string | null;
        };
        /** ApplicationArtifactInfo */
        ApplicationArtifactInfo: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Download Url */
            download_url: string;
            /** Kind */
            kind: string;
            /** Report */
            report?: components["schemas"]["ResumeReport"] | components["schemas"]["LetterReport"] | null;
            /** Sha256 */
            sha256: string;
            /** Size Bytes */
            size_bytes?: number | null;
        };
        /** ApplicationDetail */
        ApplicationDetail: {
            /** Actions */
            actions?: components["schemas"]["ApplicationActionInfo"][];
            /** Applied At */
            applied_at?: string | null;
            /** Apply Link */
            apply_link?: string | null;
            /** Approvals */
            approvals?: components["schemas"]["ApprovalRecord"][];
            /** Artifacts */
            artifacts?: components["schemas"]["ApplicationArtifactInfo"][];
            /** Cache Key */
            cache_key: string;
            /** Company */
            company: string;
            /** Company Display */
            company_display?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            documents?: components["schemas"]["ApplicationDocuments"] | null;
            /** Error */
            error?: string | null;
            /** Follow Up Days */
            follow_up_days: number;
            /**
             * Follow Up Due
             * @default false
             */
            follow_up_due: boolean;
            /** Id */
            id: number;
            /** Job Id */
            job_id: number;
            last_decision?: components["schemas"]["LastDecision"] | null;
            /** Location */
            location?: string | null;
            match?: components["schemas"]["ApplicationMatch"] | null;
            /** Match Score */
            match_score?: number | null;
            memory_effects?: components["schemas"]["MemoryEffects"] | null;
            /**
             * Needs Review
             * @default false
             */
            needs_review: boolean;
            /**
             * Open Points
             * @default 0
             */
            open_points: number;
            packet?: components["schemas"]["ApplicationPacket"] | null;
            /** Points */
            points: components["schemas"]["OpenPoint"][];
            /** Profile Hash */
            profile_hash: string;
            /** Status */
            status: string;
            task?: components["schemas"]["ApplicationTask"] | null;
            /** Thread Id */
            thread_id: string;
            /** Title */
            title: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            validator?: components["schemas"]["ValidatorReports"];
            /**
             * Version
             * @default 0
             */
            version: number;
        };
        /**
         * ApplicationDocuments
         * @description The reviewable text of the current version (from its checkpoint).
         */
        ApplicationDocuments: {
            claims?: components["schemas"]["DocumentClaims"];
            /** Cover Letter Paragraphs */
            cover_letter_paragraphs?: string[];
            /** Edit Flags */
            edit_flags?: components["schemas"]["FlaggedText"][];
            /** Resume Projects */
            resume_projects?: components["schemas"]["ResumeProject"][];
            /** Skills */
            skills?: string[];
        };
        /**
         * ApplicationMatch
         * @description Why the job matched, from the score the application was started with.
         */
        ApplicationMatch: {
            explanation?: components["schemas"]["MatchExplanation"] | null;
            /** Score Breakdown */
            score_breakdown?: {
                [key: string]: number;
            } | null;
        };
        /** ApplicationPacket */
        ApplicationPacket: {
            /** Application Id */
            application_id: number;
            /** Approval Id */
            approval_id: number;
            /** Approved At */
            approved_at: string;
            /** Contact Email */
            contact_email?: string | null;
            /** Documents */
            documents: {
                [key: string]: components["schemas"]["PacketFile"];
            };
            /** Gaps */
            gaps: string[];
            job: components["schemas"]["PacketJob"];
            /** Next Step */
            next_step: string;
            validator: components["schemas"]["PacketReview"];
            /** Version */
            version: number;
            why_match: components["schemas"]["PacketMatch"];
        };
        /** ApplicationRetried */
        ApplicationRetried: {
            /** Application Id */
            application_id: number;
            /** Retry */
            retry: number;
            /** Task Id */
            task_id: number;
        };
        /** ApplicationStarted */
        ApplicationStarted: {
            /** Application Id */
            application_id: number;
            /** Job Id */
            job_id: number;
            /** Match Score */
            match_score: number;
            /** Task Id */
            task_id: number;
        };
        /** ApplicationSummary */
        ApplicationSummary: {
            /** Applied At */
            applied_at?: string | null;
            /** Apply Link */
            apply_link?: string | null;
            /** Company */
            company: string;
            /** Company Display */
            company_display?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Error */
            error?: string | null;
            /**
             * Follow Up Due
             * @default false
             */
            follow_up_due: boolean;
            /** Id */
            id: number;
            /** Job Id */
            job_id: number;
            last_decision?: components["schemas"]["LastDecision"] | null;
            /** Location */
            location?: string | null;
            /** Match Score */
            match_score?: number | null;
            /**
             * Needs Review
             * @default false
             */
            needs_review: boolean;
            /**
             * Open Points
             * @default 0
             */
            open_points: number;
            /** Status */
            status: string;
            /** Title */
            title: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /**
             * Version
             * @default 0
             */
            version: number;
        };
        /** ApplicationTask */
        ApplicationTask: {
            /** Attempts */
            attempts: number;
            /**
             * Detail
             * @default
             */
            detail: string;
            /** Max Attempts */
            max_attempts: number;
            /** State */
            state: string;
            /** Task Id */
            task_id: number;
        };
        /** AppliedMemory */
        AppliedMemory: {
            /** Id */
            id: number;
            /** Kind */
            kind: string;
            /** Provenance */
            provenance: string;
            /** Value */
            value: string;
            /** Weight */
            weight: number;
        };
        /** AppliedNote */
        AppliedNote: {
            /** Note */
            note?: string | null;
        };
        /** ApprovalRecord */
        ApprovalRecord: {
            /** Application Version */
            application_version: number;
            /**
             * Decided At
             * Format: date-time
             */
            decided_at: string;
            /** Decision */
            decision: string;
            edits?: components["schemas"]["StoredEdits"] | null;
            /** Id */
            id: number;
            /** Reason */
            reason?: string | null;
            /** Source */
            source: string;
        };
        /** Body_upload_resume */
        Body_upload_resume: {
            /** File */
            file: string;
        };
        /** CareerFit */
        CareerFit: {
            /** Evidence */
            evidence: string[];
            /** Fit Pct */
            fit_pct: number;
            /** Missing */
            missing: string[];
            /** Role */
            role: string;
        };
        /**
         * ChangeEvent
         * @description The data of one event in GET /v1/events. The event's name is `type`.
         */
        ChangeEvent: {
            /** Id */
            id?: number | null;
            /**
             * Type
             * @enum {string}
             */
            type: "task" | "application" | "tracker" | "memory" | "resync";
        };
        /**
         * Claim
         * @description One factual claim of a document, checked against the profile.
         */
        Claim: {
            /** Category */
            category: string;
            /** Claim */
            claim: string;
            /** Evidence Quote */
            evidence_quote: string;
            /** Id */
            id: string;
            /**
             * Label
             * @enum {string}
             */
            label: "SUPPORTED" | "UNSUPPORTED";
            /** Model Label */
            model_label: string;
            /** Reason */
            reason: string;
        };
        /** DecisionAccepted */
        DecisionAccepted: {
            /** Application Id */
            application_id: number;
            /** Approval Id */
            approval_id: number;
            /** Decision */
            decision: string;
            /** Retry */
            retry?: number | null;
            /** Source */
            source: string;
            /** Task Id */
            task_id: number;
            /** Version */
            version: number;
        };
        /** DecisionRequest */
        DecisionRequest: {
            /**
             * Acknowledge Flags
             * @default false
             */
            acknowledge_flags: boolean;
            /**
             * Action
             * @enum {string}
             */
            action: "approve" | "decline" | "edit";
            /** Edits */
            edits?: {
                /** @description The whole letter, changed and unchanged paragraphs. */
                cover_letter_paragraphs?: string[];
                /** @description All bullets of each changed project, by its title. */
                resume_bullets?: {
                    [key: string]: string[];
                };
            } | null;
            /** Reason */
            reason?: string | null;
            /** Version */
            version: number;
        };
        /** DispatchedApplication */
        DispatchedApplication: {
            /** Application Id */
            application_id: number;
            /** Company */
            company?: string | null;
            /** Job Id */
            job_id: number;
            /** Location */
            location?: string | null;
            /** Match Score */
            match_score: number;
            /** Memory Effects */
            memory_effects?: {
                [key: string]: unknown;
            } | null;
            /** Task Id */
            task_id: number;
            /** Title */
            title?: string | null;
        };
        /** DocumentClaims */
        DocumentClaims: {
            /** Cover Letter */
            cover_letter?: components["schemas"]["Claim"][];
            /** Resume */
            resume?: components["schemas"]["Claim"][];
        };
        /** Education */
        Education: {
            /**
             * Cgpa
             * @default
             */
            cgpa: string;
            /**
             * College
             * @default
             */
            college: string;
            /**
             * Degree
             * @default
             */
            degree: string;
            /**
             * Years
             * @default
             */
            years: string;
        };
        /** EventCreate */
        EventCreate: {
            /** Company */
            company: string;
            /** Event Type */
            event_type: string;
            /** Match Score */
            match_score?: number | null;
            /** Note */
            note?: string | null;
            /** Score Breakdown */
            score_breakdown?: {
                [key: string]: number;
            } | null;
            /** Title */
            title: string;
        };
        /** EventCreated */
        EventCreated: {
            /** Event Id */
            event_id: number;
        };
        /**
         * Experience
         * @description A job or internship (Phase 8): what the resume parser extracts and
         *     the profile editor corrects. Other keys an entry carries are kept.
         */
        Experience: {
            /** Bullets */
            bullets?: string[];
            /**
             * Company
             * @default
             */
            company: string;
            /**
             * Dates
             * @default
             */
            dates: string;
            /**
             * Location
             * @default
             */
            location: string;
            /**
             * Title
             * @default
             */
            title: string;
        } & {
            [key: string]: unknown;
        };
        /**
         * FailedDecision
         * @description A decision whose task died after it was applied.
         */
        FailedDecision: {
            /** Application Id */
            application_id: number;
            /** Application Version */
            application_version: number;
            /** Approval Id */
            approval_id: number;
            /** Company */
            company: string;
            /** Decision */
            decision: string;
            /** Error */
            error?: string | null;
            /** Status */
            status: string;
            /** Task Id */
            task_id: number;
            /** Title */
            title: string;
            /** Version */
            version: number;
        };
        /**
         * FieldError
         * @description One invalid part of a request.
         */
        FieldError: {
            /** Loc */
            loc: (string | number)[];
            /** Msg */
            msg: string;
            /** Type */
            type: string;
        };
        /**
         * FlaggedText
         * @description The flags in one edited paragraph or in one project's edited bullets.
         */
        FlaggedText: {
            /**
             * Document
             * @enum {string}
             */
            document: "cover_letter" | "resume";
            /** Flags */
            flags: string[];
            /** Paragraph */
            paragraph?: number | null;
            /** Project */
            project?: string | null;
        };
        /** FollowUpDraft */
        FollowUpDraft: {
            /** External Id */
            external_id?: string | null;
            /** Message Id */
            message_id?: string | null;
            /** Status */
            status: string;
        };
        /** FollowUpDue */
        FollowUpDue: {
            /** Applied At */
            applied_at?: string | null;
            /** Apply Link */
            apply_link?: string | null;
            /** Company */
            company: string;
            /** Company Display */
            company_display?: string | null;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Error */
            error?: string | null;
            follow_up_draft?: components["schemas"]["FollowUpDraft"] | null;
            /**
             * Follow Up Due
             * @default false
             */
            follow_up_due: boolean;
            /** Id */
            id: number;
            /** Job Id */
            job_id: number;
            last_decision?: components["schemas"]["LastDecision"] | null;
            /** Location */
            location?: string | null;
            /** Match Score */
            match_score?: number | null;
            /**
             * Needs Review
             * @default false
             */
            needs_review: boolean;
            /**
             * Open Points
             * @default 0
             */
            open_points: number;
            /** Status */
            status: string;
            /** Title */
            title: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /**
             * Version
             * @default 0
             */
            version: number;
        };
        /**
         * HealthCheck
         * @description One readiness check; its other keys depend on the check.
         */
        HealthCheck: {
            /** Error */
            error?: string | null;
            /** Ok */
            ok: boolean;
        } & {
            [key: string]: unknown;
        };
        /** HealthDimension */
        HealthDimension: {
            /** Findings */
            findings: string[];
            /** How */
            how?: string | null;
            /** Max */
            max: number;
            /** Score */
            score: number;
        };
        /** HealthResponse */
        HealthResponse: {
            /** Breakdown */
            breakdown: {
                [key: string]: components["schemas"]["HealthDimension"];
            };
            /** Domains */
            domains?: string[];
            /** Grade */
            grade: string;
            /** Score */
            score: number;
        };
        /** JobDetail */
        JobDetail: {
            /** Application Id */
            application_id?: number | null;
            /** Application Status */
            application_status?: ("queued" | "drafting" | "awaiting_approval" | "approved" | "declined" | "expired" | "ready_to_apply" | "email_drafted" | "failed") | null;
            /** Apply Link */
            apply_link?: string | null;
            /** Company */
            company: string;
            /** Company Display */
            company_display: string;
            /** Description */
            description?: string | null;
            /** First Seen At */
            first_seen_at?: string | null;
            /** Id */
            id: number;
            /** Last Seen At */
            last_seen_at?: string | null;
            /** Likely Matches */
            likely_matches?: string[];
            /** Location */
            location?: string | null;
            /** Location Eligible */
            location_eligible: boolean;
            /** Match Score */
            match_score?: number | null;
            /** Missing Skills */
            missing_skills?: string[];
            /** Passed */
            passed?: boolean | null;
            /** Postings */
            postings?: components["schemas"]["JobPosting"][];
            /** Score Breakdown */
            score_breakdown?: {
                [key: string]: number;
            } | null;
            /** Score Is Current */
            score_is_current: boolean;
            /** Scored At */
            scored_at?: string | null;
            /** Seniority */
            seniority?: string | null;
            /** Strong Matches */
            strong_matches?: string[];
            /** Tags */
            tags?: string[];
            /** Title */
            title: string;
        };
        /** JobPage */
        JobPage: {
            /** Items */
            items: components["schemas"]["JobSummary"][];
            ranking: components["schemas"]["RankingInfo"];
            /** Total */
            total: number;
        };
        /** JobPosting */
        JobPosting: {
            /** Apply Link */
            apply_link?: string | null;
            /** Location */
            location?: string | null;
            /** Posting Id */
            posting_id?: string | null;
            /** Source */
            source?: string | null;
        };
        /**
         * JobSummary
         * @description A ranked job. In a list, its scores belong to the profile that
         *     JobPage.ranking tells about.
         */
        JobSummary: {
            /** Application Id */
            application_id?: number | null;
            /** Application Status */
            application_status?: ("queued" | "drafting" | "awaiting_approval" | "approved" | "declined" | "expired" | "ready_to_apply" | "email_drafted" | "failed") | null;
            /** Apply Link */
            apply_link?: string | null;
            /** Company */
            company: string;
            /** Company Display */
            company_display: string;
            /** First Seen At */
            first_seen_at?: string | null;
            /** Id */
            id: number;
            /** Last Seen At */
            last_seen_at?: string | null;
            /** Likely Matches */
            likely_matches?: string[];
            /** Location */
            location?: string | null;
            /** Location Eligible */
            location_eligible: boolean;
            /** Match Score */
            match_score: number;
            /** Missing Skills */
            missing_skills?: string[];
            /** Score Breakdown */
            score_breakdown: {
                [key: string]: number;
            };
            /** Seniority */
            seniority?: string | null;
            /** Strong Matches */
            strong_matches?: string[];
            /** Title */
            title: string;
        };
        /** LastDecision */
        LastDecision: {
            /**
             * Decided At
             * Format: date-time
             */
            decided_at: string;
            /**
             * Decision
             * @enum {string}
             */
            decision: "approve" | "decline" | "edit" | "expire";
            /** Source */
            source: string;
            /**
             * State
             * @enum {string}
             */
            state: "applying" | "done" | "failed";
            /** Version */
            version: number;
        };
        /** LetterReport */
        LetterReport: {
            /** Claims */
            claims?: components["schemas"]["Claim"][];
            /** Ok */
            ok: boolean;
            /** Paragraphs */
            paragraphs: components["schemas"]["ParagraphReview"][];
        };
        /** Liveness */
        Liveness: {
            /** Formula Version */
            formula_version: string;
            /** Status */
            status: string;
            /** Version */
            version: string;
        };
        /** LoginRequest */
        LoginRequest: {
            /**
             * Password
             * Format: password
             */
            password: string;
        };
        /**
         * MatchExplanation
         * @description The profile's skills, by what the posting says about them (JobSummary).
         */
        MatchExplanation: {
            /** Likely Matches */
            likely_matches: string[];
            /** Missing Skills */
            missing_skills: string[];
            /** Strong Matches */
            strong_matches: string[];
        };
        /** MemoryCreate */
        MemoryCreate: {
            /**
             * Kind
             * @enum {string}
             */
            kind: "company_avoid" | "title_avoid" | "company_prefer" | "title_prefer" | "location_prefer" | "note";
            /** Value */
            value: string;
            /** Weight */
            weight?: number | null;
        };
        /** MemoryEffects */
        MemoryEffects: {
            /** Boost */
            boost: number;
            /** Memories */
            memories: components["schemas"]["AppliedMemory"][];
        };
        /** MemoryRecord */
        MemoryRecord: {
            /** Active */
            active: boolean;
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Display Value */
            display_value?: string | null;
            /** Evidence */
            evidence?: {
                [key: string]: unknown;
            };
            /** Id */
            id: number;
            /** Kind */
            kind: string;
            /** Provenance */
            provenance: string;
            /**
             * Updated At
             * Format: date-time
             */
            updated_at: string;
            /** Value */
            value: string;
            /** Weight */
            weight: number;
        };
        /** MemoryUpdate */
        MemoryUpdate: {
            /** Active */
            active?: boolean | null;
            /** Value */
            value?: string | null;
            /** Weight */
            weight?: number | null;
        };
        /**
         * OpenPoint
         * @description Something in the documents that the profile doesn't back up.
         */
        OpenPoint: {
            /** Bullet */
            bullet?: number | null;
            /**
             * Document
             * @enum {string}
             */
            document: "cover_letter" | "resume";
            /**
             * Kind
             * @enum {string}
             */
            kind: "claim" | "flag" | "posting_name";
            /** Paragraph */
            paragraph?: number | null;
            /** Project */
            project?: number | null;
            /** Project Title */
            project_title?: string | null;
            /** Reason */
            reason?: string | null;
            /** Text */
            text: string;
        };
        /** Overview */
        Overview: {
            /** Applications */
            applications: {
                [key: string]: number;
            };
            /** Awaiting Approval */
            awaiting_approval: number;
            last_agent_run: components["schemas"]["AgentRunStatus"];
            last_scan: components["schemas"]["ScanStatus"];
            queue: components["schemas"]["QueueHealth"];
            ranking: components["schemas"]["RankingInfo"];
            scheduler: components["schemas"]["SchedulerHealth"];
            token_budget: components["schemas"]["TokenBudget"];
            /** Waiting For You */
            waiting_for_you: number;
            worker: components["schemas"]["WorkerHealth"];
        };
        /** PacketFile */
        PacketFile: {
            /** Path */
            path: string;
            /** Sha256 */
            sha256: string;
        };
        /** PacketJob */
        PacketJob: {
            /** Apply Link */
            apply_link?: string | null;
            /** Company */
            company: string;
            /** Company Slug */
            company_slug?: string | null;
            /** Job Id */
            job_id: number;
            /** Location */
            location?: string | null;
            /** Match Score */
            match_score?: number | null;
            /** Must Have Skills */
            must_have_skills: string[];
            /** Summary */
            summary: string;
            /** Title */
            title: string;
        };
        /** PacketMatch */
        PacketMatch: {
            /** Likely Matches */
            likely_matches: string[];
            /** Strong Matches */
            strong_matches: string[];
        };
        /** PacketReview */
        PacketReview: {
            cover_letter?: components["schemas"]["LetterReport"] | null;
            /** Needs Review */
            needs_review: boolean;
            resume?: components["schemas"]["ResumeReport"] | null;
        };
        /**
         * ParagraphReview
         * @description A letter paragraph with words or numbers the profile doesn't have.
         */
        ParagraphReview: {
            /** Categories */
            categories?: {
                [key: string]: "jd_term" | "unverified" | "number";
            };
            /** Flags */
            flags: string[];
            /** Paragraph */
            paragraph: number;
        };
        /** ParseConfidence */
        ParseConfidence: {
            /** Overall */
            overall: number;
            /** Sections */
            sections: {
                [key: string]: components["schemas"]["SectionConfidence"];
            };
        };
        /** ParseResult */
        ParseResult: {
            parse_confidence: components["schemas"]["ParseConfidence"];
            profile: components["schemas"]["Profile"];
        };
        /**
         * Problem
         * @description An error (RFC 9457 problem details).
         */
        Problem: {
            /**
             * Application Id
             * @description The application the job already has.
             */
            application_id?: number;
            /**
             * Code
             * @description Set where a client must tell this error from others with the same status. no_password: no login password is set on the server. csrf: the CSRF token is missing or not this session's.
             * @enum {string}
             */
            code?: "no_password" | "csrf";
            /**
             * Detail
             * @description What went wrong, for a person to read.
             */
            detail: string;
            /**
             * Errors
             * @description A request that failed validation: what was invalid.
             */
            errors?: components["schemas"]["FieldError"][];
            /**
             * Flags
             * @description A flagged edit: the claims the validators could not verify, per paragraph or project. Resend with acknowledge_flags to keep them.
             */
            flags?: components["schemas"]["FlaggedText"][];
            /** Status */
            status: number;
            /**
             * Title
             * @description The HTTP status in words.
             */
            title: string;
            /** Type */
            type: string;
        } & {
            [key: string]: unknown;
        };
        /** Profile */
        Profile: {
            /** Education */
            education?: components["schemas"]["Education"][];
            /**
             * Email
             * @default
             */
            email: string;
            /** Experience */
            experience?: components["schemas"]["Experience"][];
            /** Github */
            github?: string | null;
            /** Linkedin */
            linkedin?: string | null;
            /**
             * Name
             * @default
             */
            name: string;
            /**
             * Phone
             * @default
             */
            phone: string;
            /** Projects */
            projects?: components["schemas"]["Project"][];
            /** Skills */
            skills?: components["schemas"]["Skill"][];
        };
        /** Project */
        Project: {
            /**
             * Description
             * @default
             */
            description: string;
            /**
             * Duration
             * @default
             */
            duration: string;
            /** Title */
            title: string;
        };
        /**
         * ProjectReview
         * @description The validator's verdict on one project's rewritten bullets. Not ok and
         *     not edited: the rewrite was dropped, and the resume has the original ones.
         */
        ProjectReview: {
            /** Edited */
            edited?: boolean;
            /** Flagged */
            flagged: string[];
            /** Ok */
            ok: boolean;
            /** Project */
            project: string;
        };
        /** QueueHealth */
        QueueHealth: {
            /** Deferred */
            deferred?: number | null;
            /** Due */
            due?: number | null;
            /** Error */
            error?: string | null;
            /** Lag S */
            lag_s?: number | null;
            /** Max Lag S */
            max_lag_s?: number | null;
            /** Ok */
            ok: boolean;
            /** Running */
            running?: number | null;
        };
        /** RankedJob */
        RankedJob: {
            /** Apply Link */
            apply_link?: string | null;
            /** Company */
            company: string | null;
            /** Likely Matches */
            likely_matches?: string[];
            /** Location */
            location?: string | null;
            /** Match Score */
            match_score: number;
            /** Missing Skills */
            missing_skills?: string[];
            /** Score Breakdown */
            score_breakdown: {
                [key: string]: number;
            };
            /** Strong Matches */
            strong_matches?: string[];
            /** Title */
            title: string | null;
        };
        /**
         * RankingInfo
         * @description Whether the scores belong to the current profile.
         */
        RankingInfo: {
            /** Ranked At */
            ranked_at?: string | null;
            /**
             * State
             * @enum {string}
             */
            state: "current" | "outdated" | "none";
        };
        /** RankingStatus */
        RankingStatus: {
            /**
             * Detail
             * @default
             */
            detail: string;
            /** Ranked Count */
            ranked_count?: number | null;
            /** State */
            state: string;
        };
        /** Readiness */
        Readiness: {
            /** Checks */
            checks: {
                [key: string]: components["schemas"]["HealthCheck"];
            };
            /** Ready */
            ready: boolean;
        };
        /** ResumeProject */
        ResumeProject: {
            /** Bullets */
            bullets: string[];
            /** Title */
            title: string;
        };
        /** ResumeReport */
        ResumeReport: {
            /** Claims */
            claims?: components["schemas"]["Claim"][];
            /** Ok */
            ok: boolean;
            /** Projects */
            projects: components["schemas"]["ProjectReview"][];
        };
        /** ScanResult */
        ScanResult: {
            /** Changed */
            changed: number;
            /** Corpus Version */
            corpus_version?: string | null;
            /** Duration S */
            duration_s: number;
            /** Formula Version */
            formula_version: string;
            /** Inserted */
            inserted: number;
            /** Profile Hash */
            profile_hash?: string | null;
            /** Rank Skipped */
            rank_skipped?: string | null;
            /** Ranked Count */
            ranked_count?: number | null;
            /** Scored */
            scored: number;
            /** Skipped Unchanged */
            skipped_unchanged: number;
            /** Sources Failed */
            sources_failed?: components["schemas"]["ScanSourceFailure"][];
            /** Sources Ok */
            sources_ok: number;
            /** Updated */
            updated: number;
        };
        /** ScanSourceFailure */
        ScanSourceFailure: {
            /** Company */
            company?: string | null;
            /** Error */
            error: string;
            /** Slug */
            slug: string;
            /** Source */
            source: string;
        };
        /** ScanStatus */
        ScanStatus: {
            /**
             * Attempts
             * @default 0
             */
            attempts: number;
            /** Created At */
            created_at?: string | null;
            /**
             * Detail
             * @default
             */
            detail: string;
            /** Finished At */
            finished_at?: string | null;
            /** Max Attempts */
            max_attempts?: number | null;
            result?: components["schemas"]["ScanResult"] | null;
            /** Scheduled For */
            scheduled_for?: string | null;
            /** Started At */
            started_at?: string | null;
            /** State */
            state: string;
            /** Task Id */
            task_id?: number | null;
            /** Trigger */
            trigger?: string | null;
        };
        /** SchedulerHealth */
        SchedulerHealth: {
            /** Age S */
            age_s?: number | null;
            /** Alive */
            alive?: number | null;
            /** Error */
            error?: string | null;
            /** Leader */
            leader?: string | null;
            /** Max Age S */
            max_age_s?: number | null;
            /** Next Scan At */
            next_scan_at?: string | null;
            /** Ok */
            ok: boolean;
        };
        /** SectionConfidence */
        SectionConfidence: {
            /** Confidence */
            confidence: number;
            /** Warnings */
            warnings: string[];
        };
        /** SessionInfo */
        SessionInfo: {
            /**
             * Created At
             * Format: date-time
             */
            created_at: string;
            /** Csrf Token */
            csrf_token: string;
            /**
             * Expires At
             * Format: date-time
             */
            expires_at: string;
            /**
             * Idle Expires At
             * Format: date-time
             */
            idle_expires_at: string;
        };
        /** Skill */
        Skill: {
            /**
             * Category
             * @default Other
             */
            category: string;
            /**
             * Domain
             * @default General
             */
            domain: string;
            /** Skill */
            skill: string;
        };
        /** SkillGap */
        SkillGap: {
            /** Demand Pct */
            demand_pct: number;
            /** Jobs Mentioning */
            jobs_mentioning: number;
            /** Priority */
            priority: string;
            /** Role Demand Pct */
            role_demand_pct: number;
            /** Role Jobs */
            role_jobs: number;
            /** Role Weighted */
            role_weighted: boolean;
            /** Skill */
            skill: string;
            /** Total Jobs */
            total_jobs?: number | null;
        };
        /**
         * StoredEdits
         * @description What an edit changed, and the flags its author chose to keep.
         */
        StoredEdits: {
            /** Acknowledged Flags */
            acknowledged_flags?: components["schemas"]["FlaggedText"][];
            /** Cover Letter Paragraphs */
            cover_letter_paragraphs?: string[] | null;
            /** Resume Bullets */
            resume_bullets?: {
                [key: string]: string[];
            } | null;
        };
        /** Suggestion */
        Suggestion: {
            /** Category */
            category: string;
            /** Detail */
            detail: string;
            /** Severity */
            severity: string;
            /** Title */
            title: string;
        };
        /** TokenBudget */
        TokenBudget: {
            /** Budget */
            budget?: number | null;
            /** Day Start */
            day_start?: string | null;
            /** Error */
            error?: string | null;
            /** Exhausted */
            exhausted?: boolean | null;
            /** Ok */
            ok: boolean;
            /** Remaining */
            remaining?: number | null;
            /** Resets At */
            resets_at?: string | null;
            /** Used Today */
            used_today?: number | null;
            /** Waiting Tasks */
            waiting_tasks?: number | null;
        };
        /** TrackedEvent */
        TrackedEvent: {
            /** Created At */
            created_at: unknown;
            /** Event Type */
            event_type: string;
            /** Id */
            id: number;
            /** Note */
            note?: string | null;
            /** Source */
            source?: string | null;
            /** Version */
            version?: number | null;
            /** Your Note */
            your_note?: string | null;
        };
        /** TrackedJob */
        TrackedJob: {
            /** Application Id */
            application_id?: number | null;
            /** Application Status */
            application_status?: ("queued" | "drafting" | "awaiting_approval" | "approved" | "declined" | "expired" | "ready_to_apply" | "email_drafted" | "failed") | null;
            /** Applied At */
            applied_at?: string | null;
            /** Apply Link */
            apply_link?: string | null;
            /** Company */
            company: string;
            /** Company Display */
            company_display: string;
            /** Follow Up At */
            follow_up_at?: string | null;
            follow_up_draft?: components["schemas"]["FollowUpDraft"] | null;
            /**
             * Follow Up Due
             * @default false
             */
            follow_up_due: boolean;
            /** History */
            history: components["schemas"]["TrackedEvent"][];
            /** Job Id */
            job_id: number;
            /** Last Activity */
            last_activity: unknown;
            /** Location */
            location?: string | null;
            /** Match Score */
            match_score?: number | null;
            /** Posting Link */
            posting_link?: string | null;
            /** Status */
            status: string;
            /** Title */
            title: string;
        };
        /**
         * ValidatorReports
         * @description Absent until the document exists.
         */
        ValidatorReports: {
            cover_letter?: components["schemas"]["LetterReport"] | null;
            resume?: components["schemas"]["ResumeReport"] | null;
        };
        /** WorkerHealth */
        WorkerHealth: {
            /** Alive */
            alive?: number | null;
            /** Error */
            error?: string | null;
            /** Max Age S */
            max_age_s?: number | null;
            /** Newest Age S */
            newest_age_s?: number | null;
            /** Ok */
            ok: boolean;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    healthz: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Liveness"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_metrics: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/plain": string;
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    readyz: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Readiness"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    start_agent_run: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgentRunStatus"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_latest_agent_run: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["AgentRunStatus"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_applications: {
        parameters: {
            query?: {
                status?: string | null;
                /** @description Only those with something left to do: being drafted, waiting for a decision, approved but not applied for yet, or failed. */
                open?: boolean;
                limit?: number;
                offset?: number;
                sort?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApplicationSummary"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_application: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                application_id: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApplicationDetail"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    mark_applied: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                application_id: number;
            };
            cookie?: never;
        };
        requestBody?: {
            content: {
                "application/json": components["schemas"]["AppliedNote"] | null;
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApplicationApplied"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    download_artifact: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                application_id: number;
                kind: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": string;
                    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": string;
                    "text/plain": string;
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    decide_application: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                application_id: number;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["DecisionRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DecisionAccepted"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    retry_decision: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                application_id: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["DecisionAccepted"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    retry_application: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                application_id: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApplicationRetried"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    login: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["LoginRequest"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionInfo"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Too Many Requests */
            429: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    logout: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_session: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SessionInfo"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_failed_decisions: {
        parameters: {
            query?: {
                limit?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FailedDecision"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    stream_events: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/event-stream": unknown;
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_follow_ups_due: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["FollowUpDue"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_jobs: {
        parameters: {
            query?: {
                /** @description Every word must appear in the title, the company or the location. */
                q?: string | null;
                min_score?: number;
                /** @description The company's name or board slug, whole, in any case. */
                company?: string | null;
                /** @description Whether AGENT_LOCATIONS accepts the job. */
                location_eligible?: boolean | null;
                /** @description none, any, or an application status. */
                application_state?: ("none" | "any" | "queued" | "drafting" | "awaiting_approval" | "approved" | "declined" | "expired" | "ready_to_apply" | "email_drafted" | "failed") | null;
                limit?: number;
                offset?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["JobPage"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_job: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                job_id: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["JobDetail"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    start_application: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                job_id: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ApplicationStarted"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    export_outcomes: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "text/csv": string;
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_memories: {
        parameters: {
            query?: {
                kind?: string | null;
                active?: boolean | null;
                provenance?: string | null;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MemoryRecord"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    create_memory: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MemoryCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MemoryRecord"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    delete_memory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                memory_id: number;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            204: {
                headers: {
                    [name: string]: unknown;
                };
                content?: never;
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    update_memory: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                memory_id: number;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MemoryUpdate"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["MemoryRecord"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_overview: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Overview"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_profile: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    /** @description The version of this profile. Send it back in If-Match to save only if nobody else did in the meantime. */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    put_profile: {
        parameters: {
            query?: never;
            header?: {
                /** @description Save only if this is still the profile's ETag, else 412. Without it the last save wins. */
                "if-match"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Profile"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    /** @description The version of this profile. Send it back in If-Match to save only if nobody else did in the meantime. */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition Failed */
            412: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_career_fits: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["CareerFit"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    put_education: {
        parameters: {
            query?: never;
            header?: {
                /** @description Save only if this is still the profile's ETag, else 412. Without it the last save wins. */
                "if-match"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Education"][];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    /** @description The version of this profile. Send it back in If-Match to save only if nobody else did in the meantime. */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition Failed */
            412: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    put_experience: {
        parameters: {
            query?: never;
            header?: {
                /** @description Save only if this is still the profile's ETag, else 412. Without it the last save wins. */
                "if-match"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Experience"][];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    /** @description The version of this profile. Send it back in If-Match to save only if nobody else did in the meantime. */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Profile"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Precondition Failed */
            412: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_skill_gaps: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["SkillGap"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_profile_health: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HealthResponse"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_suggestions: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["Suggestion"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_rankings: {
        parameters: {
            query?: {
                limit?: number;
                offset?: number;
                min_score?: number;
            };
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RankedJob"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    start_ranking: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RankingStatus"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_ranking_status: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["RankingStatus"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    upload_resume: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "multipart/form-data": components["schemas"]["Body_upload_resume"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    /** @description The version of this profile. Send it back in If-Match to save only if nobody else did in the meantime. */
                    ETag?: string;
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ParseResult"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Request Entity Too Large */
            413: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    start_scan: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            202: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScanStatus"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    get_latest_scan: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["ScanStatus"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    list_tracked_jobs: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["TrackedJob"][];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
    create_event: {
        parameters: {
            query?: never;
            header?: {
                /** @description Any text of yours that names this one event, such as a UUID. The same request with the same key again logs nothing and returns the first event's id. */
                "idempotency-key"?: string | null;
            };
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["EventCreate"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["EventCreated"];
                };
            };
            /** @description Unauthorized */
            401: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Forbidden */
            403: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Not Found */
            404: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Conflict */
            409: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Unprocessable Entity */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Service Unavailable */
            503: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
            /** @description Any other error */
            default: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/problem+json": components["schemas"]["Problem"];
                };
            };
        };
    };
}
