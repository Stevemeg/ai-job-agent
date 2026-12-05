"""backend.ops -- running the always-on agent (Phase 8): structured logs
(logs.py), process heartbeats and health checks (heartbeat.py, health.py),
Prometheus metrics (metrics.py) and retention (retention.py). Everything
here keeps its state in the app's Postgres; no external service."""
