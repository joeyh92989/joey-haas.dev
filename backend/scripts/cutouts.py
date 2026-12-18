"""Cuts the closet's new garment photos out of their backgrounds and posts them.

Run by the nightly workflow on its GitHub runner, from backend/:

    API_URL=https://api.joey-haas.dev JOB_TOKEN=... python scripts/cutouts.py

Why it runs here: rembg's u2net needs about 1.5 GB for an image; Render's
free instance has 512 MB (docs/planning/2026-12-10-closet-cutouts-design.md,
D1). The API only lists the work and stores the result: GET
/api/closet/jobs/cutouts/pending, GET .../{id}/photo, POST .../{id} and POST
.../summary (docs/planning/2026-12-17-cutout-nightly-job-design.md).

Each cutout passes a quality gate (D3) before it is posted. A photo that
fails the gate, or that rembg raises on, is posted `rejected` with no bytes,
so it does not take a slot every night; replacing the photo resets it.

Needs httpx2 and Pillow beside the standard library. rembg (2.0.61, which
nightly.yml installs on the runner) is imported only when the cutter is
made, so the gate and the loop are tested without it. Nothing here imports
config, FastAPI or SQLAlchemy.

Exit status: 0 when no garment failed, 1 when any failed or the summary was
not recorded, 3 when the API refused JOB_TOKEN (configuration, not data).
Not 2: argparse exits 2 on a usage error.
"""

from __future__ import annotations

import argparse
import asyncio
import io
import logging
import os
import sys
from collections.abc import Callable

import httpx2
from PIL import Image

logger = logging.getLogger("cutouts")

# nightly.yml installs rembg[cpu]==2.0.61; the model name is pinned here.
MODEL = "u2net"
DEFAULT_CAP = 25
MAX_CAP = 100  # the pending route's limit
API_TIMEOUT_SECONDS = 120.0
UNAUTHORIZED = 3

# The gate (design D3, Joey's verdict 2026-12-17), on alpha downsampled to
# GATE_EDGE on the long side. Foreground is alpha above half.
GATE_EDGE = 200
FOREGROUND_ALPHA = 127  # above this is more than 50%
MIN_FOREGROUND = 0.08
MAX_FOREGROUND = 0.85
PART_FRACTION = 0.005
MAX_PARTS = 4
MIN_LARGEST_SHARE = 0.85

# Output: at most 800 px on the long edge, under the API's 2 MB.
MAX_EDGE = 800
MAX_BYTES = 2 * 1024 * 1024
WEBP_QUALITIES = (90, 80, 70)

Cutter = Callable[[bytes], Image.Image]


class Unauthorized(Exception):
    """The API answered 401: JOB_TOKEN differs between Render and GitHub."""


def downsample(alpha: Image.Image) -> Image.Image:
    """The alpha channel at GATE_EDGE on its long side (never enlarged)."""
    alpha = alpha.convert("L")
    scale = GATE_EDGE / max(alpha.size)
    if scale >= 1:
        return alpha
    size = (max(1, round(alpha.width * scale)), max(1, round(alpha.height * scale)))
    return alpha.resize(size, Image.Resampling.BOX)


def part_sizes(mask: bytearray, width: int, height: int) -> list[int]:
    """Pixel counts of the 8-connected foreground parts, largest first."""
    seen = bytearray(len(mask))
    sizes = []
    for start in range(len(mask)):
        if not mask[start] or seen[start]:
            continue
        seen[start] = 1
        stack = [start]
        size = 0
        while stack:
            index = stack.pop()
            size += 1
            x, y = index % width, index // width
            for ny in range(max(0, y - 1), min(height, y + 2)):
                for nx in range(max(0, x - 1), min(width, x + 2)):
                    neighbour = ny * width + nx
                    if mask[neighbour] and not seen[neighbour]:
                        seen[neighbour] = 1
                        stack.append(neighbour)
        sizes.append(size)
    return sorted(sizes, reverse=True)


def gate(alpha: Image.Image) -> str | None:
    """Why the cutout is rejected, or None when it passes. Touching the
    frame's border is not a gate."""
    small = downsample(alpha)
    width, height = small.size
    mask = bytearray(1 if value > FOREGROUND_ALPHA else 0 for value in small.tobytes())
    frame = width * height
    foreground = sum(mask)
    share = foreground / frame
    if share < MIN_FOREGROUND:
        return f"foreground too small ({share:.1%} of the frame)"
    if share > MAX_FOREGROUND:
        return f"foreground too large ({share:.1%} of the frame)"
    sizes = part_sizes(mask, width, height)
    parts = [size for size in sizes if size > PART_FRACTION * frame]
    if len(parts) > MAX_PARTS:
        return f"too many parts ({len(parts)} over {PART_FRACTION:.1%} of the frame)"
    largest = sizes[0] / foreground
    if largest < MIN_LARGEST_SHARE:
        return f"largest part holds only {largest:.0%} of the foreground"
    return None


def encode_webp(image: Image.Image, size: tuple[int, int] | None = None) -> bytes:
    """The cutout as WebP with alpha. `size` is the stored photo's size, which
    the API requires the cutout to match; without it the long edge is capped
    at MAX_EDGE."""
    image = image.convert("RGBA")
    if size is None:
        scale = MAX_EDGE / max(image.size)
        if scale < 1:
            size = (round(image.width * scale), round(image.height * scale))
    if size is not None and size != image.size:
        image = image.resize(size, Image.Resampling.LANCZOS)
    for quality in WEBP_QUALITIES:
        buffer = io.BytesIO()
        image.save(buffer, "WEBP", quality=quality, alpha_quality=100, method=4)
        if buffer.tell() <= MAX_BYTES:
            return buffer.getvalue()
    raise ValueError("the cutout stays over 2 MB at the lowest quality")


def make_cutter() -> Cutter:
    """The rembg cutter. rembg is imported here, not at module load."""
    import rembg

    session = rembg.new_session(MODEL)

    def cut(data: bytes) -> Image.Image:
        with Image.open(io.BytesIO(data)) as opened:
            image = opened.convert("RGB")
        return rembg.remove(image, session=session).convert("RGBA")

    return cut


def cap_from_env() -> int:
    """CUTOUT_CAP, default 25, at most the pending route's limit of 100."""
    try:
        cap = int(os.environ.get("CUTOUT_CAP", ""))
    except ValueError:
        return DEFAULT_CAP
    return min(max(cap, 1), MAX_CAP)


def checked(response: httpx2.Response) -> httpx2.Response:
    if response.status_code == 401:
        raise Unauthorized
    return response


async def post_result(api, garment_id, md5, result, body: bytes) -> str:
    """'done', 'skipped' (the photo changed meanwhile, 409) or 'failed'."""
    try:
        response = checked(
            await api.post(
                f"/api/closet/jobs/cutouts/{garment_id}",
                params={"photo": md5, "result": result},
                content=body,
                headers={"Content-Type": "image/webp"},
            )
        )
    except httpx2.HTTPError as error:
        logger.warning("%s: post failed: %s", garment_id, type(error).__name__)
        return "failed"
    if response.status_code == 409:
        logger.info("%s: not stored (409): the photo or state changed", garment_id)
        return "skipped"
    if response.status_code not in (200, 201, 204):
        logger.warning(
            "%s: post answered %s: %s",
            garment_id,
            response.status_code,
            response.text[:300],
        )
        return "failed"
    return "done"


async def process(api, cutter: Cutter, item: dict, counts: dict) -> None:
    garment_id, md5 = item["garment_id"], item["photo"]
    try:
        response = checked(
            await api.get(f"/api/closet/jobs/cutouts/{garment_id}/photo")
        )
    except httpx2.HTTPError as error:
        logger.warning("%s: photo fetch failed: %s", garment_id, type(error).__name__)
        counts["failed"] += 1
        return
    if response.status_code != 200:
        logger.warning("%s: photo answered %s", garment_id, response.status_code)
        counts["failed"] += 1
        return
    size = (item["width"], item["height"]) if item.get("width") else None
    body, result = b"", "rejected"
    try:
        image = await asyncio.to_thread(cutter, response.content)
        reason = gate(image.getchannel("A"))
        if reason is None:
            body, result = encode_webp(image, size), "ready"
        else:
            logger.info("%s: rejected: %s", garment_id, reason)
    except Exception as error:
        logger.warning("%s: cutout raised %s", garment_id, type(error).__name__)
    outcome = await post_result(api, garment_id, md5, result, body)
    counts[result if outcome == "done" else outcome] += 1
    if outcome == "done":
        logger.info("%s: %s (%d bytes)", garment_id, result, len(body))


async def run(api, cutter: Cutter, cap: int) -> int:
    """Cuts out up to `cap` pending garments, posts the summary; the exit status."""
    counts = {"ready": 0, "rejected": 0, "skipped": 0, "failed": 0}
    try:
        try:
            response = checked(
                await api.get("/api/closet/jobs/cutouts/pending", params={"limit": cap})
            )
            if response.status_code != 200:
                logger.warning("pending answered %s", response.status_code)
                return 1
            payload = response.json()
            garments = payload["garments"][:cap]
            remaining = payload.get("remaining", 0)
        except (httpx2.HTTPError, ValueError, KeyError, TypeError) as error:
            logger.warning("pending failed: %s", type(error).__name__)
            return 1
        for item in garments:
            await process(api, cutter, item, counts)
        summary = {**counts, "cap": cap, "remaining": remaining}
        logger.info("summary: %s", summary)
        try:
            response = checked(
                await api.post("/api/closet/jobs/cutouts/summary", json=summary)
            )
        except httpx2.HTTPError as error:
            logger.warning("summary failed: %s", type(error).__name__)
            return 1
        if response.status_code not in (200, 201, 204):
            logger.warning("summary answered %s", response.status_code)
            return 1
    except Unauthorized:
        logger.error("the API refused JOB_TOKEN (401)")
        return UNAUTHORIZED
    return 1 if counts["failed"] else 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=(__doc__ or "").partition("\n")[0])
    parser.parse_args(argv)
    api_url, token = os.environ.get("API_URL"), os.environ.get("JOB_TOKEN")
    if not api_url or not token:
        parser.error("API_URL and JOB_TOKEN must be set")
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    for name in ("httpx2", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)

    async def go() -> int:
        cutter = make_cutter()
        async with httpx2.AsyncClient(
            base_url=api_url,
            headers={"Authorization": f"Bearer {token}"},
            timeout=API_TIMEOUT_SECONDS,
        ) as api:
            return await run(api, cutter, cap_from_env())

    return asyncio.run(go())


if __name__ == "__main__":
    sys.exit(main())
