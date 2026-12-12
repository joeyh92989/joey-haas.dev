"""The shared daily cap (daily_cap.py)."""

from datetime import date, timedelta

from daily_cap import DailyCap

DAY = date(2026, 10, 20)


def test_the_cap_blocks_the_101st_view_and_resets_the_next_day():
    cap = DailyCap()
    assert all(cap.allow("k", DAY) for _ in range(100))
    assert cap.allow("k", DAY) is False
    assert cap.allow("other", DAY) is True
    assert cap.allow("k", DAY + timedelta(days=1)) is True


def test_the_cap_stops_the_whole_site_at_its_daily_total():
    cap = DailyCap(total=3)
    assert all(cap.allow(key, DAY) for key in ("a", "b", "c"))
    assert cap.allow("d", DAY) is False
    assert cap.allow("d", DAY + timedelta(days=1)) is True


def test_the_cap_refuses_new_keys_once_full():
    cap = DailyCap(limit=5, max_keys=2)
    assert cap.allow("a", DAY) and cap.allow("b", DAY)
    assert cap.allow("c", DAY) is False
    assert cap.allow("a", DAY) is True
