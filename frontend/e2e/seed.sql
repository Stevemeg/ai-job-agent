-- Made-up rows for the browser tests, so that Status has something to show.
-- For a throwaway database only. Load it again before each browser: it takes
-- back the scan and the login attempts of the one before.
DELETE FROM tasks WHERE kind = 'scan';
DELETE FROM login_throttle;

INSERT INTO users (email, display_name) VALUES ('test@example.com', 'Test User')
ON CONFLICT (email) DO NOTHING;

INSERT INTO canonical_jobs (company, title, normalized_title, location, source)
VALUES ('example one', 'AI Engineer', 'ai engineer', 'Bengaluru', 'ats'),
       ('example two', 'ML Engineer', 'ml engineer', 'Remote', 'ats'),
       ('example three', 'Data Engineer', 'data engineer', 'Pune', 'ats')
ON CONFLICT DO NOTHING;

INSERT INTO applications (user_id, job_id, profile_hash, cache_key, match_score, status, thread_id)
SELECT u.id, j.id, 'test', 'test', 72.5,
       CASE j.company WHEN 'example three' THEN 'ready_to_apply' ELSE 'awaiting_approval' END,
       'e2e:' || j.id
FROM users u, canonical_jobs j
WHERE u.email = 'test@example.com' AND j.company LIKE 'example %'
ON CONFLICT DO NOTHING;

INSERT INTO tasks (kind, concurrency_key, status, attempts, started_at, finished_at, created_at, result)
VALUES ('scan', 'scan:default', 'succeeded', 1, now() - interval '64 minutes', now() - interval '60 minutes',
        now() - interval '65 minutes',
        '{"inserted": 41, "updated": 7, "changed": 7, "skipped_unchanged": 900, "scored": 48,
          "sources_ok": 30, "sources_failed": [], "duration_s": 212.5, "formula_version": "test"}');
