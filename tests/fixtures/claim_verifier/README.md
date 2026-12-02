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

To re-record (needs `GROQ_API_KEY`), run every case through
`claim_verifier.verify()` with `LLM_PROVIDER=groq` and store each raw
answer under its case id. The recording is the FIRST of three samples
taken on 2026-12-02 (`openai/gpt-oss-120b`, reasoning effort low), after
the prompt learned to quote only the EVIDENCE, to accept plain rephrasings,
and that a skill named inside a project is supported: each of the three
caught all four misses and flagged none of the clean statements. (An
earlier prompt, in one sample, called "works with Python" unsupported
although a project names Python.)
