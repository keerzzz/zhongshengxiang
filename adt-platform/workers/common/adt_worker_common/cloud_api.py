"""Cloud API adapters for DashScope (Qwen-Image-Edit / Qwen-Image-Layered / Wan2.2) without local GPU weights."""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Any, Callable

DEFAULT_DASHSCOPE_BASE_URL = "https://dashscope.aliyuncs.com/api/v1"

HttpTransport = Callable[[str, dict[str, str], dict[str, Any], float], dict[str, Any]]


class CloudApiConfigError(RuntimeError):
    """Raised when required cloud API credentials or configuration are missing."""


class CloudApiRequestError(RuntimeError):
    """Raised when the upstream cloud model API returns a non-2xx or malformed response."""


@dataclass(frozen=True, slots=True)
class DashScopeConfig:
    api_key: str
    base_url: str = DEFAULT_DASHSCOPE_BASE_URL
    timeout_s: float = 30.0

    @classmethod
    def from_env(cls, *, env_var: str = "DASHSCOPE_API_KEY") -> DashScopeConfig:
        key = os.environ.get(env_var, "").strip()
        if not key:
            raise CloudApiConfigError(
                f"Missing {env_var}: configure DashScope API key to invoke cloud image/video APIs without local GPU models."
            )
        base = os.environ.get("DASHSCOPE_BASE_URL", DEFAULT_DASHSCOPE_BASE_URL).strip().rstrip("/")
        return cls(api_key=key, base_url=base or DEFAULT_DASHSCOPE_BASE_URL)


def _default_json_post(url: str, headers: dict[str, str], body: dict[str, Any], timeout_s: float) -> dict[str, Any]:
    data = json.dumps(body, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout_s) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw)
    except urllib.error.HTTPError as exc:
        err_body = exc.read().decode("utf-8", errors="replace")
        raise CloudApiRequestError(f"DashScope HTTP {exc.code}: {err_body}") from exc
    except urllib.error.URLError as exc:
        raise CloudApiRequestError(f"DashScope network error: {exc.reason}") from exc


def call_qwen_image_edit_api(
    *,
    prompt: str,
    reference_image_url: str,
    model: str = "qwen-image-edit-2511",
    size: str = "1024*1820",
    seed: int | None = None,
    config: DashScopeConfig | None = None,
    transport: HttpTransport | None = None,
) -> dict[str, Any]:
    """Invoke Qwen-Image-Edit via DashScope multimodal generation API (internal batch only, RSK-BIZ-01)."""
    if not prompt.strip():
        raise ValueError("prompt must not be empty")
    if not reference_image_url.strip():
        raise ValueError("reference_image_url must not be empty")

    cfg = config or DashScopeConfig.from_env()
    post_fn = transport or _default_json_post
    endpoint = f"{cfg.base_url}/services/aigc/multimodal-generation/generation"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {cfg.api_key}",
    }
    parameters: dict[str, Any] = {"size": size, "n": 1}
    if seed is not None and seed >= 0:
        parameters["seed"] = seed

    payload = {
        "model": model,
        "input": {
            "messages": [
                {
                    "role": "user",
                    "content": [
                        {"image": reference_image_url.strip()},
                        {"text": prompt.strip()},
                    ],
                }
            ]
        },
        "parameters": parameters,
    }
    return post_fn(endpoint, headers, payload, cfg.timeout_s)


def call_qwen_image_layered_api(
    *,
    image_url: str,
    suspected_minor: bool = False,
    model: str = "qwen-image-layered",
    config: DashScopeConfig | None = None,
    transport: HttpTransport | None = None,
) -> dict[str, Any]:
    """Invoke Qwen-Image-Layered decomposition API with RSK-BIO-01 minor guard."""
    if suspected_minor:
        # RSK-BIO-01: never send suspected minor images for RGBA pixel layering; return empty pixel layers
        return {
            "skipped_cloud_rgba": True,
            "reason": "RSK-BIO-01 minor privacy downgrade: RGBA pixel layering suppressed",
            "layers": [],
        }
    if not image_url.strip():
        raise ValueError("image_url must not be empty")

    cfg = config or DashScopeConfig.from_env()
    post_fn = transport or _default_json_post
    endpoint = f"{cfg.base_url}/services/aigc/image-decomposition/generation"
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"Bearer {cfg.api_key}",
    }
    payload = {
        "model": model,
        "input": {"image_url": image_url.strip()},
        "parameters": {"extract_face_embedding": False},
    }
    return post_fn(endpoint, headers, payload, cfg.timeout_s)
