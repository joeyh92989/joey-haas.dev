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


def test_exhausted_reads_the_cap_without_taking_a_slot():
    cap = DailyCap(limit=2)
    assert cap.exhausted("k", DAY) is False
    assert cap.exhausted("k", DAY) is False  # asking never counts
    assert cap.allow("k", DAY) and cap.allow("k", DAY)
    assert cap.exhausted("k", DAY) is True
    assert cap.exhausted("other", DAY) is False
    assert cap.exhausted("k", DAY + timedelta(days=1)) is False


def test_exhausted_covers_the_total_and_a_full_key_table():
    cap = DailyCap(total=1)
    assert cap.allow("a", DAY)
    assert cap.exhausted("b", DAY) is True
    full = DailyCap(max_keys=1)
    assert full.allow("a", DAY)
    assert full.exhausted("b", DAY) is True
    assert full.exhausted("a", DAY) is False


def test_refund_returns_a_slot_taken_the_same_day():
    cap = DailyCap(limit=1, total=1)
    assert cap.allow("k", DAY)
    cap.refund("k", DAY)
    assert cap.allow("k", DAY) is True
    # A refund for another day or an unknown key changes nothing.
    cap.refund("k", DAY + timedelta(days=1))
    cap.refund("never", DAY)
    assert cap.exhausted("k", DAY) is True
