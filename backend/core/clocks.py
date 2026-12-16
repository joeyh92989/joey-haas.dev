"""The owner's calendar day, in one place so a test can freeze one function."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

# The owner's calendar. "Finished this year" turns over at midnight in
# Denver, not at 17:00 there on 31 December, which is UTC midnight.
OWNER_TZ = ZoneInfo("America/Denver")


def owner_today() -> date:
    """The owner's calendar day (tests freeze this one function)."""
    return datetime.now(OWNER_TZ).date()
