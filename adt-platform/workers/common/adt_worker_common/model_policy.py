"""Shared model whitelist validation against workers/model_lock.toml (RSK-LIC-02)."""

from __future__ import annotations

import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable

DEFAULT_MODEL_LOCK_PATH = Path(__file__).resolve().parents[2] / "model_lock.toml"


class ModelPolicyError(PermissionError):
    """Raised when a requested model is unapproved, missing, or matches a forbidden pattern."""


@dataclass(frozen=True, slots=True)
class WhitelistedModelSpec:
    key: str
    repo: str
    license: str
    batch: str
    status: str
    purpose: str


def load_model_lock_policy(
    lock_path: Path = DEFAULT_MODEL_LOCK_PATH,
) -> tuple[tuple[str, ...], dict[str, WhitelistedModelSpec]]:
    data = tomllib.loads(lock_path.read_text(encoding="utf-8"))
    forbidden = tuple(str(p).lower() for p in data["policy"]["forbidden_patterns"])
    models: dict[str, WhitelistedModelSpec] = {}
    for entry in data.get("models", []):
        key = str(entry["key"])
        models[key] = WhitelistedModelSpec(
            key=key,
            repo=str(entry.get("repo", "")),
            license=str(entry.get("license", "")),
            batch=str(entry.get("batch", "")),
            status=str(entry.get("status", "active")),
            purpose=str(entry.get("purpose", "")),
        )
    return forbidden, models


def validate_whitelisted_models(
    model_keys: Iterable[str],
    *,
    allowed_keys: frozenset[str] | None = None,
    lock_path: Path = DEFAULT_MODEL_LOCK_PATH,
) -> list[WhitelistedModelSpec]:
    """Ensure every requested model exists in model_lock.toml and hits zero forbidden patterns."""
    forbidden, catalog = load_model_lock_policy(lock_path)
    resolved: list[WhitelistedModelSpec] = []
    for raw_key in model_keys:
        lowered = raw_key.strip().lower()
        for pat in forbidden:
            if pat in lowered:
                raise ModelPolicyError(f"RSK-LIC-02: model '{raw_key}' matches forbidden pattern '{pat}'")
        if raw_key not in catalog:
            raise ModelPolicyError(f"RSK-LIC-02: model '{raw_key}' is not whitelisted in {lock_path.name}")
        if allowed_keys is not None and raw_key not in allowed_keys:
            raise ModelPolicyError(f"RSK-LIC-02: model '{raw_key}' is not permitted for this worker pipeline")
        spec = catalog[raw_key]
        blob = f"{spec.key} {spec.repo}".lower()
        for pat in forbidden:
            if pat in blob:
                raise ModelPolicyError(f"RSK-LIC-02: catalog entry '{spec.key}' violates '{pat}'")
        resolved.append(spec)
    return resolved
