"""A per-key daily cap held in memory (shared by analytics and submissions)."""

from __future__ import annotations

from datetime import date

DAILY_CAP = 100
# Events accepted a day across every key: far above a personal site's traffic,
# and a ceiling on what a flood from many keys can add to the table.
DAILY_TOTAL = 5_000
# Distinct keys the cap remembers in a day. Past it, new keys are refused
# rather than evicting old ones, so memory stays bounded under a flood.
CAP_KEYS = 10_000


class DailyCap:
    """At most `limit` accepted events per key and `total` across all keys
    per UTC day, in memory.

    Forgets everything at the first call of a new day. Holds at most
    `max_keys` keys; a new key past that is refused.
    """

    def __init__(
        self,
        limit: int = DAILY_CAP,
        max_keys: int = CAP_KEYS,
        total: int = DAILY_TOTAL,
    ) -> None:
        self._limit = limit
        self._max_keys = max_keys
        self._total = total
        self._day: date | None = None
        self._counts: dict[str, int] = {}
        self._allowed = 0

    def allow(self, key: str, day: date) -> bool:
        if day != self._day:
            self._day = day
            self._counts.clear()
            self._allowed = 0
        count = self._counts.get(key, 0)
        if count >= self._limit or self._allowed >= self._total:
            return False
        if count == 0 and len(self._counts) >= self._max_keys:
            return False
        self._counts[key] = count + 1
        self._allowed += 1
        return True

    def exhausted(self, key: str, day: date) -> bool:
        """Whether `allow` would refuse `key` now. Counts nothing, so a caller
        can turn a flood away before it spends a database connection."""
        if day != self._day:
            return False
        count = self._counts.get(key, 0)
        if count >= self._limit or self._allowed >= self._total:
            return True
        return count == 0 and len(self._counts) >= self._max_keys

    def refund(self, key: str, day: date) -> None:
        """Gives back a slot `allow` took for `key` today, for an event that
        then failed to be stored. Does nothing for another day or an unknown
        key."""
        count = self._counts.get(key, 0)
        if day != self._day or count == 0:
            return
        if count == 1:
            del self._counts[key]
        else:
            self._counts[key] = count - 1
        self._allowed -= 1
