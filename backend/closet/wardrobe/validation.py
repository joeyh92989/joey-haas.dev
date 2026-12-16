"""The two small validation helpers the garment and profile rules share: `clean`
(trim to None) and `unprocessable` (a 422).
"""

from __future__ import annotations

from fastapi import (
    HTTPException,
)


def clean(text: str | None) -> str | None:
    return (text or "").strip() or None


def unprocessable(detail: str) -> HTTPException:
    return HTTPException(status_code=422, detail=detail)
