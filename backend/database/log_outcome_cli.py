"""
Small interactive CLI for manually logging outcome events (applied,
interview, rejected, offer) -- the "manual" half of Phase 2's logging.

Run from project root:
    python -m backend.database.log_outcome_cli
"""
from .events import NotApplied, log_outcome
from .owner import owner_id
from ..services.ranking import load_profile_if_present

# The ONLY types a person may log by hand. Validation is against this list,
# not VALID_EVENT_TYPES: the v2 agent types (approved/declined/drafted) are
# valid in the database but are written by the agent alone.
OUTCOME_TYPES = ("applied", "followed_up", "interview", "rejected", "offer", "save", "dismiss")


def main():
    print("Log a job outcome event. Press Ctrl+C anytime to cancel.\n")
    company = input("Company (must match how it was stored, e.g. 'databricks'): ").strip()
    title = input("Job title: ").strip()

    print(f"\nEvent type options: {OUTCOME_TYPES}")
    event_type = input("Event type: ").strip().lower()

    if event_type not in OUTCOME_TYPES:
        print(f"\n'{event_type}' is not valid. Must be one of: {OUTCOME_TYPES}")
        return

    user_id = owner_id(load_profile_if_present())
    try:
        event_id = log_outcome(user_id, company, title, event_type)
    except NotApplied as exc:
        print(f"\n{exc}")
        return
    print(f"\nLogged: {event_type} -> {title} @ {company} (event id {event_id})")


if __name__ == "__main__":
    main()
