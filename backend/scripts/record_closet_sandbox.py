"""Writes the public closet sandbox's answers file from the real picker rules.

Run from backend/ (no database, network, model or environment needed):

    ./.venv/bin/python scripts/record_closet_sandbox.py

It writes frontend/src/content/closet-sandbox.json: `closet.sandbox.build()`
as `closet.sandbox.render` words it, and nothing else. Rerun it after any
change to a closet rule or to the invented wardrobe; never edit the output by
hand (tests/test_closet_sandbox.py fails on a difference).
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BACKEND))

from closet import sandbox  # noqa: E402

OUT = BACKEND.parent / "frontend" / "src" / "content" / "closet-sandbox.json"


def main(argv: list[str] | None = None) -> int:
    """Write the file to `--out` (the frontend's content folder by default)."""
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument("--out", type=Path, default=OUT)
    out: Path = parser.parse_args(argv).out
    out.write_bytes(sandbox.render(sandbox.build()).encode())
    print(f"wrote {out} ({out.stat().st_size} bytes)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
