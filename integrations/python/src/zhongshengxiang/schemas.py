"""Official zsx-spec JSON Schema structural validation (offline, zero Node required).

Boundary note (WP1.2 E3):
- ``validate_asset`` / ``validate_asset_detailed`` execute strict Draft 2020-12 JSON Schema
  structural validation using the official schemas exported from ``@zsx/spec`` (including
  native regex layer-prefix patterns and ``additionalProperties: false`` on ``spec-item``).
- Cross-field runtime refinements expressed via Zod ``.superRefine()`` (such as verifying
  ``dialogue[].endSec > dialogue[].startSec``) are NOT representable in pure JSON Schema
  and remain enforced at runtime by ``@zsx/spec`` / ``@zsx/compiler``.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from functools import lru_cache
from importlib import resources
from typing import Any, Mapping

from jsonschema import Draft202012Validator

SCHEMA_FILES_BY_KIND: dict[str, str] = {
    "element": "element.schema.json",
    "spec": "spec-item.schema.json",
    "spec_item": "spec-item.schema.json",
    "spec-item": "spec-item.schema.json",
    "spec_metadata": "spec-metadata.schema.json",
    "spec-metadata": "spec-metadata.schema.json",
    "recipe": "recipe.schema.json",
    "character_pack": "character-pack.schema.json",
    "character-pack": "character-pack.schema.json",
    "shot": "shot.schema.json",
    "project": "project.schema.json",
    "canonical_prompt": "canonical-prompt.schema.json",
    "canonical-prompt": "canonical-prompt.schema.json",
    "model_profile": "model-profile.schema.json",
    "model-profile": "model-profile.schema.json",
}

SUPPORTED_SCHEMA_KINDS: tuple[str, ...] = tuple(SCHEMA_FILES_BY_KIND.keys())


@dataclass(frozen=True)
class ValidationReport:
    """Result of structural JSON Schema validation."""

    valid: bool
    kind: str
    schema_file: str
    errors: tuple[str, ...]
    validation_scope: str = "json_schema_structural"


def _resolve_schema_file(kind: str) -> str:
    normalized = kind.strip().lower()
    if normalized not in SCHEMA_FILES_BY_KIND:
        supported = ", ".join(sorted(set(SCHEMA_FILES_BY_KIND.keys())))
        raise ValueError(f"Unsupported schema kind {kind!r}. Supported kinds: {supported}")
    return SCHEMA_FILES_BY_KIND[normalized]


@lru_cache(maxsize=16)
def load_schema(kind: str) -> dict[str, Any]:
    """Load an official bundled JSON Schema dictionary by asset kind."""
    filename = _resolve_schema_file(kind)
    schema_ref = resources.files("zhongshengxiang").joinpath("schemas", filename)
    if not schema_ref.is_file():
        raise FileNotFoundError(
            f"Bundled official schema {filename!r} is missing from the installed zhongshengxiang package."
        )
    return json.loads(schema_ref.read_text(encoding="utf-8"))


@lru_cache(maxsize=16)
def _get_validator(kind: str) -> Draft202012Validator:
    schema = load_schema(kind)
    Draft202012Validator.check_schema(schema)
    return Draft202012Validator(schema)


def validate_asset_detailed(payload: Mapping[str, Any] | Any, kind: str) -> ValidationReport:
    """Validate an asset payload against the bundled official zsx-spec JSON Schema.

    Use:
    - ``kind="spec"`` or ``kind="spec_item"`` for dictionary spec entries (``SPC.*``,
      ``layer="spec"``, ``prompt_injection_allowed=false``).
    - ``kind="spec_metadata"`` for embedded shot/asset metadata objects (``Shot.specs``).
    """
    filename = _resolve_schema_file(kind)
    validator = _get_validator(kind)
    raw_errors = sorted(validator.iter_errors(payload), key=lambda err: list(err.absolute_path))
    formatted: list[str] = []
    for err in raw_errors:
        path = ".".join(str(p) for p in err.absolute_path) or "$"
        formatted.append(f"{path}: {err.message}")
    return ValidationReport(
        valid=len(formatted) == 0,
        kind=kind,
        schema_file=filename,
        errors=tuple(formatted),
    )


def validate_asset(payload: Mapping[str, Any] | Any, kind: str) -> bool:
    """Return True iff payload satisfies the official zsx-spec JSON Schema for ``kind``."""
    return validate_asset_detailed(payload, kind).valid
