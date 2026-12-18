"""Constants the Closet routes share: status keys, limits, laundry keys, the hand-save
statuses. Imports nothing from the package.
"""

from __future__ import annotations

import re

from models import (
    GarmentStatus,
)

# The run summaries the closet's jobs write into closet_settings; the admin
# page reads them through GET /api/closet/status. Unwritten is null.
STATUS_KEYS = (
    "tag.last_run",
    "plan.last_run",
    "opinion.last_run",
    "weather.last_run",
    "week.last_run",
    "cutout.last_run",
)

TAG_STATUS_KEY = "tag.last_run"
CUTOUT_STATUS_KEY = "cutout.last_run"
# _failure_note's catch-all: the one model error that may be the photos' fault.
GENERIC_FAILURE = "The model did not answer"

# A rack's worth from the phone, one request. Each is decoded and dropped
# before the next, so the cap bounds the request, not the memory.
MAX_UPLOAD_PHOTOS = 24

# The occasions a day can be; Today's chips (PR C) read the same list.
OCCASIONS = ("office", "wfh", "date", "weekend", "travel", "event")
DEFAULT_WEEK = ["office"] * 5 + ["weekend"] * 2
COLORING_KEYS = ("hair", "skin", "undertone")
MAX_WORDS = 12
MAX_WORD = 40
MAX_SIZE = 40
MAX_NOTES = 2000
MAX_BUILD_FIT = 500
TAG_BUDGET_MAX = 50
DEFAULT_TAG_BUDGET = 5  # the column's default (migration 0014)
PLAN_BUDGET_MAX = 20
DEFAULT_PLAN_BUDGET = 4  # the column's default (migration 0035)
DEFAULT_PLAN_DAY = 6  # Sunday, as date.weekday() counts (migration 0037)
HEX = re.compile(r"^#[0-9a-fA-F]{6}$")
TURN = re.compile(r"^\d{2}-\d{2}$")

# What a hand save may set. `untagged` is the upload's state, never chosen.
HAND_STATUSES = (
    GarmentStatus.ACTIVE,
    GarmentStatus.PACKED,
    GarmentStatus.LISTED,
    GarmentStatus.GONE,
)


LAUNDRY_UNDO_KEY = "laundry.undo"
# Both laundry routes take this advisory lock first, then the garment rows in
# id order, so two requests never wait on each other in opposite orders.
LAUNDRY_LOCK = 830_001
NOTHING_TO_UNDO = "Nothing to undo"
# What can be in the hamper: a listed or gone piece has no laundry.
LAUNDRY_STATUSES = (GarmentStatus.ACTIVE, GarmentStatus.PACKED)
WEARS_BEFORE_WASH_MAX = 30


RANK_IMAGES_KEY = "rank.images"
