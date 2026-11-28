"""Unit tests for dev manifest hygiene & strict production batch file SHA-256 verification."""
from __future__ import annotations

import hashlib
from pathlib import Path
import tempfile

from check_model_lock import verify_model_lock


def test_dev_manifest_allows_deferred_and_rejects_active_placeholder():
    with tempfile.TemporaryDirectory() as tmp:
        lock = Path(tmp) / "lock.toml"
        lock.write_text(
            """
[policy]
forbidden_patterns = ["smpl"]

[[models]]
key = "qwen-image-edit-2511"
repo = "Qwen/Qwen-Image-Edit-2511"
license = "Apache-2.0"
batch = "p1-alpha"
status = "active"
sha256_lock = "PENDING_P1_ALPHA"
""",
            encoding="utf-8",
        )
        ok, errors, _ = verify_model_lock(lock)
        assert not ok
        assert any("lacks a valid 64-hex sha256_lock" in e for e in errors)

        lock.write_text(lock.read_text(encoding="utf-8").replace('status = "active"', 'status = "deferred"'), encoding="utf-8")
        ok_default, _, _ = verify_model_lock(lock)
        assert ok_default


def test_batch_mode_requires_known_non_empty_batch_and_verified_files():
    with tempfile.TemporaryDirectory() as tmp:
        weights_dir = Path(tmp) / "weights"
        weights_dir.mkdir()
        weight = weights_dir / "demo.safetensors"
        weight.write_bytes(b"clean-model-bytes")
        digest = hashlib.sha256(b"clean-model-bytes").hexdigest()

        lock = Path(tmp) / "lock.toml"
        lock.write_text(
            f"""
[policy]
forbidden_patterns = ["insightface"]

[[models]]
key = "moge-2"
repo = "Ruicheng/moge-2-vitl-normal"
license = "MIT"
batch = "p1-beta"
status = "active"
weight_file = "demo.safetensors"
sha256_lock = "{digest}"
""",
            encoding="utf-8",
        )

        # Unknown batch must fail even when weights_dir is given
        ok_unknown, unk_errs, _ = verify_model_lock(lock, required_batch="nonexistent", weights_dir=weights_dir)
        assert not ok_unknown
        assert any("No models registered" in e for e in unk_errs)

        # Production batch without --weights-dir must fail (cannot pass without hashing real files)
        ok_no_dir, no_dir_errs, _ = verify_model_lock(lock, required_batch="p1-beta")
        assert not ok_no_dir
        assert any("requires '--weights-dir'" in e for e in no_dir_errs)

        # Matching file on disk passes and increments files_verified
        ok, errors, counts = verify_model_lock(lock, required_batch="p1-beta", weights_dir=weights_dir)
        assert ok, errors
        assert counts["batch_matched"] == 1
        assert counts["files_verified"] == 1

        # Missing file on disk fails
        weight.unlink()
        ok_missing, miss_errs, _ = verify_model_lock(lock, required_batch="p1-beta", weights_dir=weights_dir)
        assert not ok_missing
        assert any("missing on disk" in e for e in miss_errs)

        # Mismatched file bytes fails
        weight.write_bytes(b"tampered-bytes")
        ok_bad, bad_errs, _ = verify_model_lock(lock, required_batch="p1-beta", weights_dir=weights_dir)
        assert not ok_bad
        assert any("SHA-256 mismatch" in e for e in bad_errs)
