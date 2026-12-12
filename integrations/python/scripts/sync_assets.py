#!/usr/bin/env python3
"""Synchronize or verify bundled official JSON Schemas and public fixture from the monorepo.

Usage:
  python3 integrations/python/scripts/sync_assets.py          # copy from packages/spec & packages/lexicon
  python3 integrations/python/scripts/sync_assets.py --check  # fail with non-zero exit on any drift
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SRC_SCHEMA_DIR = ROOT / "packages" / "spec" / "schema"
SRC_FIXTURE = ROOT / "packages" / "lexicon" / "fixtures" / "sample-lexicon.json"

PKG_DIR = ROOT / "integrations" / "python" / "src" / "zhongshengxiang"
DST_SCHEMA_DIR = PKG_DIR / "schemas"
DST_FIXTURE = PKG_DIR / "fixtures" / "sample-lexicon.json"


def sync_or_check(check_only: bool) -> int:
    schema_files = sorted(SRC_SCHEMA_DIR.glob("*.schema.json"))
    if len(schema_files) != 9:
        print(
            f"[sync_assets] Expected 9 schema files in {SRC_SCHEMA_DIR}, found {len(schema_files)}",
            file=sys.stderr,
        )
        return 1
    if not SRC_FIXTURE.is_file():
        print(f"[sync_assets] Missing public fixture: {SRC_FIXTURE}", file=sys.stderr)
        return 1

    drifts: list[str] = []
    if not check_only:
        DST_SCHEMA_DIR.mkdir(parents=True, exist_ok=True)
        DST_FIXTURE.parent.mkdir(parents=True, exist_ok=True)

    expected_names = {p.name for p in schema_files}
    if DST_SCHEMA_DIR.is_dir():
        for existing in sorted(DST_SCHEMA_DIR.glob("*.schema.json")):
            if existing.name not in expected_names:
                if check_only:
                    drifts.append(f"Unexpected extra schema file: {existing.name}")
                else:
                    existing.unlink()

    for src in schema_files:
        dst = DST_SCHEMA_DIR / src.name
        src_bytes = src.read_bytes()
        if check_only:
            if not dst.is_file() or dst.read_bytes() != src_bytes:
                drifts.append(f"Schema drift: {dst.relative_to(ROOT)}")
        else:
            dst.write_bytes(src_bytes)

    fixture_bytes = SRC_FIXTURE.read_bytes()
    if check_only:
        if not DST_FIXTURE.is_file() or DST_FIXTURE.read_bytes() != fixture_bytes:
            drifts.append(f"Fixture drift: {DST_FIXTURE.relative_to(ROOT)}")
    else:
        DST_FIXTURE.write_bytes(fixture_bytes)

    if drifts:
        for item in drifts:
            print(f"[sync_assets] {item}", file=sys.stderr)
        return 1

    mode = "verified (zero drift)" if check_only else "synchronized"
    print(f"[sync_assets] {mode}: {len(schema_files)} schemas + sample-lexicon.json")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Sync or check zhongshengxiang bundled assets.")
    parser.add_argument("--check", action="store_true", help="Verify zero drift without writing.")
    args = parser.parse_args()
    return sync_or_check(check_only=args.check)


if __name__ == "__main__":
    raise SystemExit(main())
