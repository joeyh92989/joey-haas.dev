"""The owner's calendar day, in one place so a test can freeze one function."""

from datetime import date, datetime

from public import OWNER_TZ


def owner_today() -> date:
    """The owner's calendar day (tests freeze this one function)."""
    return datetime.now(OWNER_TZ).date()
