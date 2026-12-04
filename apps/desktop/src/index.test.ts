import type { CompileResult } from "@zsx/compiler";
import { describe, expect, it } from "vitest";
import {
  canDispatchCompiledJob,
  DEFAULT_DESKTOP_SHELL_CONFIG,
  DESKTOP_SHELL_STATUS,
  validateDesktopSpecContract,
} from "./index.js";

describe("@zsx/desktop planned-v0.2 contract", () => {
  it("exposes explicit planned-v0.2 shell status and zero-blocked BYOK policy", () => {
    expect(DESKTOP_SHELL_STATUS).toBe("planned-v0.2");
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.status).toBe("planned-v0.2");
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.enforceZeroBlockedBeforeApiCall).toBe(true);
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.maxConcurrentJobs).toBeGreaterThanOrEqual(1);
  });

  it("enforces D4 spec layer isolation for desktop runner payloads", () => {
    const validSpec = validateDesktopSpecContract({
      id: "SPC.DESKTOP.RUNNER_DEFAULT",
      layer: "spec",
      dimension: "D4",
      prompt_injection_allowed: false,
      input_mode: "t2v",
      aspect_ratio: "16:9",
      duration_and_fps: { duration_sec: 5 },
    });
    expect(validSpec.layer).toBe("spec");
    expect(validSpec.prompt_injection_allowed).toBe(false);

    expect(() =>
      validateDesktopSpecContract({
        id: "SPC.DESKTOP.INVALID",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: true,
        prompt: { zh: "违规注入", en: "illegal injection" },
      }),
    ).toThrow(/isolation/i);
  });

  it("blocks paid API dispatch whenever compiler returns blocked guardrails or empty prompt", () => {
    const blockedPayload: CompileResult = {
      model: "kling",
      prompt: "",
      params: {},
      warnings: [],
      blocked: [
        {
          ruleId: "COMPLIANCE_BLOCKED",
          message: "Blocked by compliance policy.",
        },
      ],
    };
    const blockedCheck = canDispatchCompiledJob(blockedPayload);
    expect(blockedCheck.allowed).toBe(false);
    expect(blockedCheck.reason).toContain("COMPLIANCE_BLOCKED");

    const validPayload: CompileResult = {
      model: "kling",
      prompt: "一位青年微笑，镜头缓慢推进。",
      params: { duration: 5, aspect_ratio: "16:9" },
      warnings: [],
      blocked: [],
    };
    expect(canDispatchCompiledJob(validPayload)).toEqual({ allowed: true });
  });
});
