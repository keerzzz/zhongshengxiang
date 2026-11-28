"""Tests for DashScope cloud API adapters (zero local GPU weights required)."""

from __future__ import annotations

import unittest

from adt_worker_common import (
    CloudApiConfigError,
    DashScopeConfig,
    call_qwen_image_edit_api,
    call_qwen_image_layered_api,
)


class CloudApiAdapterTest(unittest.TestCase):
    def test_from_env_requires_api_key(self) -> None:
        with self.assertRaises(CloudApiConfigError):
            DashScopeConfig.from_env(env_var="__ADT_MISSING_KEY__")

    def test_qwen_image_edit_builds_dashscope_payload(self) -> None:
        captured: dict[str, object] = {}

        def fake_transport(url: str, headers: dict[str, str], body: dict, timeout_s: float) -> dict:
            captured["url"] = url
            captured["headers"] = headers
            captured["body"] = body
            captured["timeout_s"] = timeout_s
            return {"output": {"choices": [{"message": {"content": [{"image": "https://oss.example/out.png"}]}}]}}

        cfg = DashScopeConfig(api_key="sk-test-123")
        res = call_qwen_image_edit_api(
            prompt="竖屏9:16，中景，古风少女",
            reference_image_url="https://oss.example/clay.png",
            seed=42,
            config=cfg,
            transport=fake_transport,
        )
        self.assertIn("output", res)
        self.assertTrue(str(captured["url"]).endswith("/services/aigc/multimodal-generation/generation"))
        self.assertEqual(captured["headers"], {"Content-Type": "application/json", "Authorization": "Bearer sk-test-123"})
        self.assertEqual(captured["body"]["model"], "qwen-image-edit-2511")
        self.assertEqual(captured["body"]["parameters"]["seed"], 42)

    def test_qwen_image_layered_suppresses_suspected_minor_rsk_bio_01(self) -> None:
        called = False

        def fail_transport(*_args: object) -> dict:
            nonlocal called
            called = True
            return {}

        res = call_qwen_image_layered_api(
            image_url="https://oss.example/minor.png",
            suspected_minor=True,
            config=DashScopeConfig(api_key="sk-test-123"),
            transport=fail_transport,  # type: ignore[arg-type]
        )
        self.assertFalse(called)
        self.assertTrue(res["skipped_cloud_rgba"])
        self.assertEqual(res["layers"], [])


if __name__ == "__main__":
    unittest.main()
