# Architecture Decision Records

| ADR | Title | Status | Date |
|---|---|---|---|
| [ADR-001](ADR-001-v2-always-on-architecture.md) | v2 "Always-On Agent" architecture | Accepted | 2026-11-22 |
| [ADR-002](ADR-002-web-frontend.md) | v2.1 web frontend: React SPA, login and sessions, live updates | Accepted | 2026-12-22 |

ADR-001 has one addendum per phase that changed or refined it:

| Addendum | What it decides |
|---|---|
| [Phase 4: the queue and LangGraph split](ADR-001-v2-always-on-architecture.md#addendum-phase-4-the-queue-and-langgraph-split) | Queue tasks that each run a checkpointed graph: the queue owns durability between tasks, LangGraph within one; fan-out through the queue |
| [Phase 5: the approval gate](ADR-001-v2-always-on-architecture.md#addendum-phase-5-the-approval-gate) | `interrupt()` then complete; decisions as data plus a resume task; packet vs Gmail; the exactly-once draft; drafts only, structurally |
| [Phase 6: memory, follow-ups and one letter validator](ADR-001-v2-always-on-architecture.md#addendum-phase-6-memory-follow-ups-and-one-letter-validator) | Memory steers triage only; provenance rules; follow-ups reuse the Phase 5 patterns; one validator for every letter; learning-to-rank export only |
| [Phase 7: rate limits and the claim verifier](ADR-001-v2-always-on-architecture.md#addendum-phase-7-rate-limits-and-the-claim-verifier) | A rate limit defers, not fails; a shared token bucket in Postgres; the model checks claims and code checks the model; names are not keys |
| [Phase 8: running unattended](ADR-001-v2-always-on-architecture.md#addendum-phase-8-running-unattended) | Heartbeats, readiness, logs and metrics in Postgres; a budget is a deferral; retention keeps what can be resumed; re-driving a decision; no exposure by accident |

New decisions that change the architecture get a new ADR (`ADR-003-...`);
refinements of an existing ADR's design get an addendum there.
