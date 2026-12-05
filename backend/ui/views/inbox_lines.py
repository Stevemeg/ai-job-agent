"""
inbox_lines.py -- Inbox sentences with no Streamlit import (Phase 8), so
the database tests can check them on CI's slim install (no Streamlit).
inbox.py re-exports them.
"""
from __future__ import annotations


def failed_decision_line(row: dict) -> str:
    """One decision that did not finish, for the Inbox."""
    return (f"{row['title']} — {row['company']}: your {row['decision']} of version "
            f"{row['application_version']} did not finish "
            f"(status {row['status']}): {row.get('error') or 'its task died'}")


def budget_line(status: dict | None) -> str | None:
    """The daily token budget in one sentence (None when no budget is set)."""
    if not status or not status.get("budget"):
        return None
    line = (f"LLM budget today: {status['used_today']:,} of {status['budget']:,} tokens "
            "used (resets at midnight, Asia/Kolkata).")
    n = status.get("waiting_tasks") or 0
    tasks = f"{n} task waits" if n == 1 else f"{n} tasks wait"
    if status.get("exhausted"):
        line += (f" The budget is spent: {tasks} for tomorrow's budget and "
                 f"{'resumes where it' if n == 1 else 'resume where they'} stopped.")
    elif n:
        line += f" {tasks} for tomorrow's budget."
    return line
