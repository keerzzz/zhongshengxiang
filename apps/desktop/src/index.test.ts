import type { CompileResult } from "@zsx/compiler";
import { describe, expect, it, vi } from "vitest";
import {
  auditPortableMediaReferences,
  canDispatchCompiledJob,
  createTauriAiRefineBridge,
  createTauriKeychainBridge,
  createTauriProjectFileBridge,
  DEFAULT_DESKTOP_SHELL_CONFIG,
  DESKTOP_SHELL_STATUS,
  DesktopAiRefineError,
  parseDesktopProjectArchive,
  validateDesktopSpecContract,
} from "./index.js";

const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

describe("@zsx/desktop v0.2-beta shell contract & Tauri 2 bridges", () => {
  it("exposes v0.2-beta shell status, zero-blocked policy, paid API lock, and honest supported platforms", () => {
    expect(DESKTOP_SHELL_STATUS).toBe("v0.2-beta");
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.status).toBe("v0.2-beta");
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.enforceZeroBlockedBeforeApiCall).toBe(true);
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.allowPaidApiDispatch).toBe(false);
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.maxConcurrentJobs).toBe(2);
    expect(DEFAULT_DESKTOP_SHELL_CONFIG.supportedPlatforms).toEqual(["linux", "macos", "windows"]);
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

  it("wires Tauri keychain bridge without exposing secret readback and rejects empty secrets", async () => {
    const store = new Map<string, string>();
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      const provider = typeof args?.["provider"] === "string" ? args["provider"] : "";
      if (cmd === "desktop_set_api_key") {
        const secret = args?.["secret"];
        store.set(provider, typeof secret === "string" ? secret : "");
        return undefined;
      }
      if (cmd === "desktop_has_api_key") {
        return store.has(provider);
      }
      if (cmd === "desktop_delete_api_key") {
        store.delete(provider);
        return undefined;
      }
      throw new Error(`Unexpected command ${cmd}`);
    });

    const bridge = createTauriKeychainBridge(invoke as never);
    expect("getApiKey" in bridge).toBe(false);
    expect(await bridge.hasApiKey("ai_refine")).toBe(false);
    await bridge.setApiKey("ai_refine", "sk-desktop-test-001");
    expect(await bridge.hasApiKey("ai_refine")).toBe(true);
    await bridge.deleteApiKey("ai_refine");
    expect(await bridge.hasApiKey("ai_refine")).toBe(false);
    await expect(bridge.setApiKey("veo", "   ")).rejects.toThrow(/empty/i);
  });

  it("F10: audits all 5 ProjectSchema media slots (character, scene, canvas, keyframe, controlPack) and enforces picker-authorized IPC", async () => {
    const authorized = new Set<string>();
    const files = new Map<string, string>();
    const invoke = vi.fn(async (cmd: string, args?: Record<string, unknown>) => {
      if (cmd === "desktop_pick_save_project_archive") {
        const suggested = args?.["suggestedName"];
        const name = typeof suggested === "string" ? suggested : "demo.zsx.json";
        const p = `/authorized/${name}`;
        const content = args?.["content"];
        authorized.add(p);
        files.set(p, typeof content === "string" ? content : "");
        return p;
      }
      if (cmd === "desktop_pick_open_project_archive") {
        const first = [...authorized][0];
        if (!first) return null;
        return { path: first, content: files.get(first)! };
      }
      const rawPath = args?.["path"];
      const filePath = typeof rawPath === "string" ? rawPath : "";
      if (!authorized.has(filePath)) {
        throw new Error("Unauthorized project path");
      }
      if (cmd === "desktop_write_project_archive") {
        const content = args?.["content"];
        files.set(filePath, typeof content === "string" ? content : "");
        return undefined;
      }
      if (cmd === "desktop_read_project_archive") {
        return files.get(filePath)!;
      }
      throw new Error(`Unexpected command ${cmd}`);
    });

    const fileBridge = createTauriProjectFileBridge(invoke as never);
    const parsed = parseDesktopProjectArchive(
      JSON.stringify({
        id: "PRJ.DESKTOP.ALL_MEDIA_SLOTS",
        name: { zh: "全槽位跨端巡检", en: "All Media Slots Audit" },
        version: "0.1.0",
        characters: [
          {
            id: "char-1",
            name: { zh: "主角", en: "Lead" },
            elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
            refs: [
              { id: "r-ok", kind: "image", uri: SAMPLE_PNG_DATA_URL, angle: "front" },
              { id: "r-local", kind: "image", uri: "file:///Users/alice/ref.png", angle: "side" },
            ],
          },
        ],
        scenes: [
          {
            id: "scene-1",
            name: { zh: "客厅", en: "Living Room" },
            elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns"],
            refs: [
              { id: "sr-ok", kind: "image", uri: SAMPLE_PNG_DATA_URL },
              { id: "sr-bad", kind: "image", uri: "file:///review/missing-scene.png" },
            ],
          },
        ],
        shots: [
          {
            id: "shot-1",
            elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
            specs: { input_mode: "i2v", aspect_ratio: "9:16" },
            durationSec: 5,
            keyframes: [
              { timeSec: 0, imageUri: SAMPLE_PNG_DATA_URL },
              { timeSec: 2, imageUri: "blob:https://review.local/expired" },
            ],
            controlPack: {
              firstFrameUri: "blob:https://app.local/1234",
              width: 540,
              height: 960,
              aspectRatio: "9:16",
            },
          },
        ],
        canvasBindings: {
          assets: [
            { id: "img-ok", kind: "image", label: "内嵌", imageUri: SAMPLE_PNG_DATA_URL },
            { id: "img-bad", kind: "image", label: "占位", imageUri: "zsx://canvas-asset/old" },
          ],
          edges: [],
        },
        timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
      }),
    );

    expect(parsed.unportableReferences.map((u) => u.ownerKind)).toEqual([
      "character_ref",
      "scene_ref",
      "canvas_asset",
      "shot_keyframe",
      "control_pack",
    ]);

    // Unauthorized direct read MUST fail
    await expect(fileBridge.readProjectArchive("/tmp/review-unselected.zsx.json")).rejects.toThrow(
      /Unauthorized/,
    );

    // Picker save authorizes path -> subsequent open & read succeed
    const savedPath = await fileBridge.pickSaveProjectArchive("demo.zsx.json", parsed.project);
    expect(savedPath).toBe("/authorized/demo.zsx.json");

    const reopened = await fileBridge.pickOpenProjectArchive();
    expect(reopened?.path).toBe("/authorized/demo.zsx.json");
    expect(reopened?.project).toEqual(parsed.project);
    expect(auditPortableMediaReferences(reopened!.project)).toHaveLength(5);
  });
});

describe("B2 desktop controlled AI refine bridge", () => {
  it("routes availability/request through Tauri invoke without accepting or returning API keys", async () => {
    const invoke = vi.fn(async (command: string, args?: Record<string, unknown>) => {
      if (command === "desktop_ai_refine_available") return true;
      if (command === "desktop_ai_refine_request") {
        const payload = args?.["payload"] as Record<string, unknown>;
        expect(Object.keys(payload).sort()).toEqual([
          "baseUrl",
          "model",
          "systemPrompt",
          "userPrompt",
        ]);
        return { content: "refined prompt", model: payload["model"], status: 200 };
      }
      throw new Error(`unexpected command ${command}`);
    });
    const bridge = createTauriAiRefineBridge(invoke as never);
    expect(await bridge.isAvailable()).toBe(true);
    const result = await bridge.request({
      baseUrl: "https://api.example.com/v1",
      model: "gpt-4o-mini",
      systemPrompt: "sys",
      userPrompt: "user",
    });
    expect(result.content).toBe("refined prompt");
    expect(result.model).toBe("gpt-4o-mini");
    expect(invoke).toHaveBeenCalledWith("desktop_ai_refine_request", {
      payload: {
        baseUrl: "https://api.example.com/v1",
        model: "gpt-4o-mini",
        systemPrompt: "sys",
        userPrompt: "user",
      },
    });
  });

  const sample = {
    baseUrl: "https://example.invalid/v1",
    model: "mock",
    systemPrompt: "sys",
    userPrompt: "text",
  };

  it.each([
    { content: "draft", model: "mock", status: 503 },
    { content: "draft", model: "mock", status: 204 },
    { content: "draft", model: "mock", status: 200.1 },
    { content: "   ", model: "mock", status: 200 },
    { content: "draft", model: "", status: 200 },
  ])("rejects invalid legacy response fields %o", async (result) => {
    const invoke = vi.fn().mockResolvedValue(result);
    await expect(createTauriAiRefineBridge(invoke).request(sample)).rejects.toMatchObject({
      code: "invalid_response",
    });
    expect(invoke).toHaveBeenCalledOnce();
  });

  it("only returns visible legacy fields and never forwards upstream failures", async () => {
    const invoke = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        content: "failed is part of the dialogue",
        model: "mock",
        debug: "PRIVATE",
      })
      .mockRejectedValueOnce({ code: "upstream_error", message: "PRIVATE" })
      .mockRejectedValueOnce(new Error("PRIVATE"));
    const bridge = createTauriAiRefineBridge(invoke);
    expect(await bridge.request(sample)).toEqual({
      status: 200,
      content: "failed is part of the dialogue",
      model: "mock",
    });
    for (const code of ["upstream_error", "desktop_ai_error"]) {
      await expect(bridge.request(sample)).rejects.toMatchObject({
        code,
        message: expect.not.stringContaining("PRIVATE"),
      });
    }
    expect(invoke).toHaveBeenCalledTimes(3);
  });

  it("normalizes Rust-side errors without leaking secrets", async () => {
    const invoke = vi.fn(async () => {
      throw { code: "keychain_unavailable", message: "Keychain unavailable" };
    });
    const bridge = createTauriAiRefineBridge(invoke as never);
    await expect(
      bridge.request({
        baseUrl: "https://api.example.com/v1",
        model: "m",
        systemPrompt: "s",
        userPrompt: "u",
      }),
    ).rejects.toMatchObject({ name: "DesktopAiRefineError", code: "keychain_unavailable" });
    await expect(
      bridge.request({
        baseUrl: "https://api.example.com/v1",
        model: "m",
        systemPrompt: "s",
        userPrompt: "u",
      }),
    ).rejects.toBeInstanceOf(DesktopAiRefineError);
  });
});
