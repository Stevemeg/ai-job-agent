# Claim verifier fixture

`cases.json` is a labelled set for the claim verifier
(`backend/resume_engine/claim_verifier.py`, the `verify_resume_claims` and
`verify_letter_claims` steps of the application graph).
`tests/test_claim_verifier.py` runs it.

- **`profile`**: the evidence: the real candidate profile's skills and
  projects (as in `tests/fixtures/letter_validator/`) and its degree and
  years. The college is a placeholder; name and contact details are left out.
- **`cases`**: one text each (`document: "letter"` is one paragraph,
  `"resume"` a project's bullets).
  - `kind: "miss"`: the four claims the cover letters of the 2026-11-27
    Groq run made and the deterministic validators did not flag, verbatim
    from that run: "sub-second latency" (no latency figure exists),
    "a single Git-based deployment" (the profile says Docker), "graduating
    computer science student" (the degree is Information Science) and
    "available to start immediately" (no availability is stated). `catch`
    lists words an UNSUPPORTED claim must contain for the case to count as
    caught.
  - `kind: "clean"`: true statements, rephrased from the profile. None of
    their claims may end up UNSUPPORTED.
- **`recorded`**: the real verifier's answer to each case (before the
  deterministic guard), recorded with the model in `recorded_with`. The
  test replays it through the fake LLM, so CI checks the guard and the
  scoring against a real model's output without calling one.

- **Intent sentences** (Phase 8 D0, `clean-intent-*`): statements of intent
  or motivation ("I would apply...", "I am eager to...", "I look forward
  to...") are not claims; the verifier lists only the facts inside them (a
  project the candidate built). They are clean cases: no claim may end up
  UNSUPPORTED.

To re-record (needs `GROQ_API_KEY`), run every case through
`claim_verifier.verify()` with `LLM_PROVIDER=groq` and store each raw
answer under its case id.

**Current recording (2026-12-03, `openai/gpt-oss-120b`, reasoning effort
low), with the Phase 8 D0 prompt (intentions are not claims; facts inside
them and availability are).** Two samples were taken. Sample 1 caught 3 of
the 4 misses: it labelled "orchestrated through a single Git-based
deployment" SUPPORTED, quoting the skill "Git" (the guard accepts a quote
that names the tool). Sample 2 caught all four with no false flag and is
the recording. In both samples the three intent sentences produced no
flag. A prompt clause tried against the Git miss ("how a project was
deployed needs evidence that it was done that way") caught all four misses
in three of three samples but flagged 1-3 true statements per sample
("Integrated Groq-hosted Llama 3.1 inference", "Reduces hallucinations"),
so it was not kept: the Git-based case is a known flaky catch.

Earlier recording (2026-12-02, the Phase 7 prompt): the first of three
samples, each of which caught all four misses with 0 false flags.
