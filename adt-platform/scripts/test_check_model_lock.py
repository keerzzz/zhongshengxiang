"""Unit tests for batch-aware SHA-256 enforcement in check_model_lock.py."""
from __future__ import annotations

import hashlib
from pathlib import Path
import tempfile

from check_model_lock import verify_model_lock


def test_active_or_targeted_batch_rejects_placeholder_hash():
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
        # Dormant future model does not block W1...
        ok_default, _, _ = verify_model_lock(lock)
        assert ok_default
        # ...but fails immediately when p1-alpha batch starts!
        ok_batch, batch_errors, _ = verify_model_lock(lock, required_batch="p1-alpha")
        assert not ok_batch
        assert any("p1-alpha" in e for e in batch_errors)


def test_real_sha256_on_disk_passes_and_tamper_fails():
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
        ok, errors, counts = verify_model_lock(lock, required_batch="p1-beta", weights_dir=weights_dir)
        assert ok, errors
        assert counts["hashed"] == 1

        weight.write_bytes(b"tampered-bytes")
        ok_bad, bad_errors, _ = verify_model_lock(lock, required_batch="p1-beta", weights_dir=weights_dir)
        assert not ok_bad
        assert any("SHA-256 mismatch" in e for e in bad_errors)
