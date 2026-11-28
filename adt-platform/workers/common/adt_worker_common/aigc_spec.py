"""GB 45438-2025 Appendix E implicit AIGC metadata construction & Ed25519 digest helpers."""

from __future__ import annotations

import hashlib
import json
import re
from dataclasses import dataclass
from typing import Any

from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey, Ed25519PublicKey

DEFAULT_DEV_PRODUCER_CODE_27 = "001101110000000000000000001"
PRODUCE_ID_RE = re.compile(r"^[A-Za-z0-9._:-]{4,128}$")
CONTENT_PRODUCER_RE = re.compile(r"^[A-Za-z0-9]{27}$")


@dataclass(frozen=True, slots=True)
class AigcMetadataEnvelope:
    label: str
    content_producer: str
    produce_id: str
    reserved_code1: str | None = None
    content_propagator: str | None = None
    propagate_id: str | None = None
    reserved_code2: str | None = None

    def to_dict(self) -> dict[str, Any]:
        inner: dict[str, Any] = {
            "Label": self.label,
            "ContentProducer": self.content_producer,
            "ProduceID": self.produce_id,
        }
        if self.reserved_code1 is not None:
            inner["ReservedCode1"] = self.reserved_code1
        if self.content_propagator is not None:
            inner["ContentPropagator"] = self.content_propagator
        if self.propagate_id is not None:
            inner["PropagateID"] = self.propagate_id
        if self.reserved_code2 is not None:
            inner["ReservedCode2"] = self.reserved_code2
        return {"AIGC": inner}

    def to_json(self) -> str:
        return json.dumps(self.to_dict(), ensure_ascii=False, separators=(",", ":"))


def compute_sha256_hex(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def sign_aigc_digest(private_key_bytes: bytes, produce_id: str, media_sha256: str) -> str:
    """Signs canonical `<produce_id>:<media_sha256>` with raw 32-byte Ed25519 private key."""
    key = Ed25519PrivateKey.from_private_bytes(private_key_bytes)
    msg = f"{produce_id}:{media_sha256}".encode("utf-8")
    return "ed25519:" + key.sign(msg).hex()


def verify_aigc_digest(public_key_bytes: bytes, produce_id: str, media_sha256: str, signature: str) -> bool:
    if not signature.startswith("ed25519:"):
        return False
    raw_hex = signature[len("ed25519:") :]
    try:
        sig_bytes = bytes.fromhex(raw_hex)
        key = Ed25519PublicKey.from_public_bytes(public_key_bytes)
        key.verify(sig_bytes, f"{produce_id}:{media_sha256}".encode("utf-8"))
        return True
    except (ValueError, InvalidSignature):
        return False


def build_aigc_payload(
    *,
    produce_id: str,
    content_producer: str = DEFAULT_DEV_PRODUCER_CODE_27,
    reserved_code1: str | None = None,
    content_propagator: str | None = None,
    propagate_id: str | None = None,
    reserved_code2: str | None = None,
    strict_producer_code: bool = True,
) -> AigcMetadataEnvelope:
    if not PRODUCE_ID_RE.match(produce_id):
        raise ValueError(f"Invalid ProduceID format: {produce_id!r}")
    if strict_producer_code and not CONTENT_PRODUCER_RE.match(content_producer):
        raise ValueError(
            f"ContentProducer must match 27 alphanumeric characters per GB 45438-2025, got {content_producer!r}"
        )
    if content_propagator is not None and strict_producer_code and not CONTENT_PRODUCER_RE.match(content_propagator):
        raise ValueError(
            f"ContentPropagator must match 27 alphanumeric characters, got {content_propagator!r}"
        )

    return AigcMetadataEnvelope(
        label="1",
        content_producer=content_producer,
        produce_id=produce_id,
        reserved_code1=reserved_code1,
        content_propagator=content_propagator or content_producer,
        propagate_id=propagate_id or produce_id,
        reserved_code2=reserved_code2,
    )
