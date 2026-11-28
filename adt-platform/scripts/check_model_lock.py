#!/usr/bin/env python3
"""CI & production gate (RSK-LIC-02): Validate workers/model_lock.toml against forbidden models, licenses, and batch SHA-256."""
from __future__ import annotations

import argparse
import hashlib
from pathlib import Path
import re
import sys
import tomllib

ALLOWED_LICENSES = {"Apache-2.0", "MIT", "CC0-1.0", "CC-BY-4.0", "BSD-3-Clause"}
SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
DEFAULT_LOCK = Path(__file__).resolve().parent.parent / "workers" / "model_lock.toml"


def _sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def verify_model_lock(
    lock_path: Path = DEFAULT_LOCK,
    *,
    required_batch: str | None = None,
    require_all_hashes: bool = False,
    weights_dir: Path | None = None,
) -> tuple[bool, list[str], dict[str, int]]:
    data = tomllib.loads(lock_path.read_text(encoding="utf-8"))
    forbidden_patterns = [p.lower() for p in data["policy"]["forbidden_patterns"]]

    errors: list[str] = []
    counts = {"total": 0, "active": 0, "deferred": 0, "hashed": 0, "batch_matched": 0, "files_verified": 0}

    if required_batch is not None and weights_dir is None:
        errors.append(
            f"Production batch acceptance '--batch {required_batch}' requires '--weights-dir' to verify actual model files on disk."
        )

    for m in data.get("models", []):
        counts["total"] += 1
        key = m.get("key", "<unknown>")
        batch = m.get("batch", "")
        status = m.get("status", "active")
        sha = str(m.get("sha256_lock", ""))

        blob = f"{key} {m.get('repo', '')} {m.get('variant', '')}".lower()
        for pat in forbidden_patterns:
            if pat in blob:
                errors.append(f"Forbidden model pattern '{pat}' matched in {key} ({m.get('repo')})")

        lic = m.get("license", "")
        if lic not in ALLOWED_LICENSES:
            errors.append(f"Unapproved license '{lic}' for model {key}")

        is_valid_sha = bool(SHA256_RE.match(sha))
        if is_valid_sha:
            counts["hashed"] += 1

        in_target_batch = required_batch is not None and batch == required_batch
        if in_target_batch:
            counts["batch_matched"] += 1

        if status == "active":
            counts["active"] += 1
        else:
            counts["deferred"] += 1

        must_hash = require_all_hashes or status == "active" or in_target_batch
        if must_hash and not is_valid_sha:
            errors.append(
                f"Model '{key}' (batch='{batch or 'unset'}', status='{status}') lacks a valid 64-hex sha256_lock: '{sha}'"
            )

        if weights_dir is not None and must_hash and is_valid_sha:
            rel_file = m.get("weight_file")
            if not rel_file:
                errors.append(f"Model '{key}' missing 'weight_file' for on-disk SHA-256 verification")
            else:
                target = weights_dir / rel_file
                if not target.is_file():
                    errors.append(f"Model '{key}' weight file missing on disk: {target}")
                else:
                    digest = _sha256_file(target)
                    if digest != sha:
                        errors.append(f"Model '{key}' SHA-256 mismatch: expected {sha}, got {digest}")
                    else:
                        counts["files_verified"] += 1

    if required_batch is not None and counts["batch_matched"] == 0:
        errors.append(f"No models registered in lockfile for batch '{required_batch}'.")

    return len(errors) == 0, errors, counts


def main() -> int:
    parser = argparse.ArgumentParser(description="Validate workers/model_lock.toml (RSK-LIC-02)")
    parser.add_argument("--lock", type=Path, default=DEFAULT_LOCK)
    parser.add_argument(
        "--batch",
        type=str,
        default=None,
        help="Production acceptance for a non-empty batch (requires --weights-dir and verified 64-hex SHA-256).",
    )
    parser.add_argument("--require-hashes", action="store_true", help="Require valid 64-hex SHA-256 on every entry")
    parser.add_argument("--weights-dir", type=Path, default=None, help="Verify on-disk weight files against sha256_lock")
    args = parser.parse_args()

    ok, errors, counts = verify_model_lock(
        args.lock,
        required_batch=args.batch,
        require_all_hashes=args.require_hashes,
        weights_dir=args.weights_dir,
    )
    if not ok:
        print("[check_model_lock] FAILED:\n" + "\n".join(f" - {e}" for e in errors), file=sys.stderr)
        return 1

    print(
        f"[check_model_lock] PASSED: {counts['total']} whitelisted models "
        f"(active={counts['active']}, deferred={counts['deferred']}, "
        f"sha256_locked={counts['hashed']}, files_verified={counts['files_verified']})."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
