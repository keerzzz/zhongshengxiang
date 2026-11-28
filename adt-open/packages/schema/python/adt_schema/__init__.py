"""ADT Protocol v0.2 Python Pydantic v2 models & JSON Schema 2020-12 validators."""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Literal

from jsonschema import Draft202012Validator
from pydantic import BaseModel, ConfigDict, Field
from referencing import Registry, Resource

SCHEMA_BASE_URI = "https://adt.zhongshengxiang.cn/schemas/0.2"

_CARD_TYPE_TO_FILE = {
    "character": "cards/character.schema.json",
    "body": "cards/body.schema.json",
    "outfit": "cards/outfit.schema.json",
    "pose": "cards/pose.schema.json",
    "motion": "cards/motion.schema.json",
    "scene": "cards/scene.schema.json",
    "prop": "cards/prop.schema.json",
    "expression": "cards/expression.schema.json",
    "voice": "cards/voice.schema.json",
    "style": "cards/style.schema.json",
    "shot": "cards/shot.schema.json",
    "camera": "cards/camera.schema.json",
    "transition": "cards/transition.schema.json",
    "stage": "cards/stage-card.schema.json",
}


def _schemas_dir() -> Path:
    here = Path(__file__).resolve()
    bundled = here.parent / "schemas"
    if bundled.is_dir():
        return bundled
    for parent in here.parents:
        candidate = parent / "schemas"
        if candidate.is_dir():
            return candidate
    raise FileNotFoundError("Could not locate schemas directory for adt_schema")


def _build_registry() -> tuple[Registry, dict[str, dict[str, Any]]]:
    registry = Registry()
    loaded: dict[str, dict[str, Any]] = {}
    for file_path in sorted(_schemas_dir().rglob("*.json")):
        schema_obj = json.loads(file_path.read_text(encoding="utf-8"))
        schema_id = schema_obj.get("$id")
        if schema_id:
            loaded[schema_id] = schema_obj
            registry = registry.with_resource(schema_id, Resource.from_contents(schema_obj))
    return registry, loaded


_REGISTRY, _SCHEMAS = _build_registry()


class ValidationIssue(BaseModel):
    path: str
    message: str
    validator: str


class ValidationResult(BaseModel):
    ok: bool
    errors: list[ValidationIssue] = Field(default_factory=list)


class BilingualText(BaseModel):
    model_config = ConfigDict(extra="forbid")
    zh: str
    en: str


class AdtSubject(BaseModel):
    model_config = ConfigDict(extra="forbid")
    species: Literal["human", "animal", "anthro", "creature", "mecha", "na"]
    age_band: Literal["infant", "child", "teen", "young", "middle", "elder", "na"]
    age_years: float | None = None
    gender: Literal["male", "female", "na"]
    body_type: Literal["slim", "standard", "strong", "plump", "na"]
    skeleton_family: Literal[
        "human_adult", "human_child", "human_infant", "quadruped", "bird", "serpent", "mecha", "custom", "na"
    ]
    head_to_body: float | None = None
    height_m: float | None = None
    ethnicity_hint: str | None = None


class AdtRating(BaseModel):
    model_config = ConfigDict(extra="forbid")
    content_rating: Literal["general", "teen"]
    minor_safe: bool
    violence: Literal["none", "mild", "stylized"]


class AdtAiUse(BaseModel):
    model_config = ConfigDict(extra="forbid")
    as_reference: bool
    train: bool


class AdtLicense(BaseModel):
    model_config = ConfigDict(extra="forbid")
    spdx: str
    license_url: str
    license_snapshot: str | None = None
    source_url: str
    authors: list[str]
    commercial: Literal["allowed", "allowed_with_conditions", "image_only", "non_commercial"]
    conditions: list[str]
    redistribute: bool
    modification: Literal["allowed", "prohibited"]
    credit: Literal["required", "optional"]
    credit_text: str | None = None
    ai_use: AdtAiUse
    verified_by: str
    verified_at: str


class AdtCardEnvelope(BaseModel):
    model_config = ConfigDict(extra="allow")
    adt_version: Literal["0.2"]
    id: str
    short_code: str
    type: str
    tier: Literal["free", "pro", "pack"]
    packs: list[str] = Field(default_factory=list)
    title: BilingualText
    tags: list[str]
    subject: AdtSubject
    rating: AdtRating
    files: list[dict[str, Any]]
    license: AdtLicense
    provenance: dict[str, Any]
    qc: dict[str, Any]


def _run_json_schema(schema_uri: str, payload: Any) -> ValidationResult:
    base_uri, _, pointer = schema_uri.partition("#")
    if base_uri not in _SCHEMAS:
        return ValidationResult(
            ok=False,
            errors=[ValidationIssue(path="/", message=f"Schema not found: {schema_uri}", validator="internal")],
        )
    target_schema: dict[str, Any] = _SCHEMAS[base_uri]
    if pointer:
        node: Any = _SCHEMAS[base_uri]
        for token in pointer.lstrip("/").split("/"):
            if not isinstance(node, dict) or token not in node:
                return ValidationResult(
                    ok=False,
                    errors=[ValidationIssue(path="/", message=f"Schema not found: {schema_uri}", validator="internal")],
                )
            node = node[token]
        target_schema = {"$ref": schema_uri}
    validator = Draft202012Validator(target_schema, registry=_REGISTRY)
    errs = sorted(validator.iter_errors(payload), key=lambda e: list(e.path))
    if not errs:
        return ValidationResult(ok=True, errors=[])
    issues = [
        ValidationIssue(
            path="/" + "/".join(str(p) for p in err.path) if err.path else "/",
            message=err.message,
            validator=str(err.validator),
        )
        for err in errs
    ]
    return ValidationResult(ok=False, errors=issues)


def validate_card(payload: Any) -> ValidationResult:
    if not isinstance(payload, dict):
        return ValidationResult(ok=False, errors=[ValidationIssue(path="/", message="Must be an object", validator="type")])
    card_type = payload.get("type")
    if not isinstance(card_type, str) or card_type not in _CARD_TYPE_TO_FILE:
        return ValidationResult(
            ok=False,
            errors=[ValidationIssue(path="/type", message=f"Invalid card type: {card_type!r}", validator="enum")],
        )
    res = _run_json_schema(f"{SCHEMA_BASE_URI}/{_CARD_TYPE_TO_FILE[card_type]}", payload)
    if res.ok:
        AdtCardEnvelope.model_validate(payload)
    return res


def validate_stage(payload: Any) -> ValidationResult:
    return _run_json_schema(f"{SCHEMA_BASE_URI}/stage.schema.json", payload)


def validate_recipe(payload: Any) -> ValidationResult:
    return _run_json_schema(f"{SCHEMA_BASE_URI}/recipe.schema.json", payload)


def validate_manifest(payload: Any) -> ValidationResult:
    return _run_json_schema(f"{SCHEMA_BASE_URI}/manifest.schema.json", payload)


def validate_pack(payload: Any) -> ValidationResult:
    return _run_json_schema(f"{SCHEMA_BASE_URI}/pack-and-cert.schema.json#/$defs/pack", payload)


def validate_certificate(payload: Any) -> ValidationResult:
    return _run_json_schema(f"{SCHEMA_BASE_URI}/pack-and-cert.schema.json#/$defs/certificate", payload)


def validate_agent_mcp_input(tool_name: str, payload: Any) -> ValidationResult:
    return _run_json_schema(f"{SCHEMA_BASE_URI}/agent-mcp.schema.json#/$defs/{tool_name}", payload)


def validate_any(payload: Any) -> ValidationResult:
    if not isinstance(payload, dict):
        return ValidationResult(ok=False, errors=[ValidationIssue(path="/", message="Must be an object", validator="type")])
    if "bundle_format" in payload and "produce_id" in payload:
        return validate_manifest(payload)
    if payload.get("type") == "recipe":
        return validate_recipe(payload)
    if payload.get("type") == "pack":
        return validate_pack(payload)
    if "certificate_id" in payload and "assets_merkle_root" in payload:
        return validate_certificate(payload)
    if "type" not in payload and "camera" in payload and "actors" in payload:
        return validate_stage(payload)
    return validate_card(payload)


__all__ = [
    "AdtCardEnvelope",
    "AdtLicense",
    "AdtRating",
    "AdtSubject",
    "BilingualText",
    "ValidationIssue",
    "ValidationResult",
    "validate_agent_mcp_input",
    "validate_any",
    "validate_card",
    "validate_certificate",
    "validate_manifest",
    "validate_pack",
    "validate_recipe",
    "validate_stage",
]
