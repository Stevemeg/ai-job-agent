"""Login for the single user (ADR-002 section 4): the password
(passwords.py), server-side sessions (sessions.py) and the login throttle
(throttle.py). No FastAPI here: backend/api/auth.py and
backend/api/routers/auth.py are the HTTP side.

The account is not the profile: nothing here reads or needs the profile or
the agent's users table."""
