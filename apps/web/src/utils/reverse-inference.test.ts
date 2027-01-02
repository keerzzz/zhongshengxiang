import { afterEach, describe, expect, it, vi } from "vitest";
import { applyStructuredChangesToBaseline, type StructuredChange } from "./region-analysis.js";
import { composePromptFromAcceptedChanges, runReverseInference } from "./reverse-inference.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "./user-settings.js";
import * as platform from "./platform-bridge.js";

const change = (overrides: Partial<StructuredChange> = {}): StructuredChange => ({
  id: "subject", field: "subject.detail", kind: "replace", status: "accepted",
  before: "橘猫", after: "红围巾橘猫", ...overrides,
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("B2 semantic positions", () => {
  it("replaces and removes at original positions without appending the full candidate", () => {
    const baseline = "橘猫走在石板巷；柔和灯光；对白保持原样";
    const changes = [change(), change({ id: "light", field: "lighting", before: "柔和灯光", after: "", kind: "remove" })];
    expect(composePromptFromAcceptedChanges(baseline, changes)).toBe("红围巾橘猫走在石板巷；；对白保持原样");
    expect(baseline).toBe("橘猫走在石板巷；柔和灯光；对白保持原样");
  });
  it.each(["locked", "rejected", "pending"] as const)("protects %s text from an overlapping accepted replacement", (status) => {
    const baseline = "橘猫走在石板巷";
    const result = applyStructuredChangesToBaseline(baseline, [
      change({ before: baseline, after: "白狗奔跑" }),
      change({ id: "protected", field: "identity", before: "橘猫", status }),
    ]);
    expect(result.prompt).toBe(baseline);
    expect(result.unresolvedChangeIds).toEqual(["subject"]);
    expect(result.appliedChangeIds).toEqual([]);
  });
  it("protects a pending field even when its old text cannot be found", () => {
    const result = applyStructuredChangesToBaseline("橘猫", [change(), change({ id: "pending", field: "subject", before: "旧内容", status: "pending" })]);
    expect(result.prompt).toBe("橘猫");
    expect(result.unresolvedChangeIds).toEqual(["subject"]);
  });
  it.each([
    { before: "不存在" }, { before: "", kind: "add" as const }, { before: "橘猫" },
  ])("leaves missing, ambiguous and unanchored changes for manual placement %#", (overrides) => {
    const result = applyStructuredChangesToBaseline("橘猫看着橘猫", [change(overrides)]);
    expect(result.prompt).toBe("橘猫看着橘猫");
    expect(result.unresolvedChangeIds).toEqual(["subject"]);
  });
  it("leaves both conflicting accepted edits unresolved", () => {
    const result = applyStructuredChangesToBaseline("橘猫走在石板巷", [change(), change({ id: "whole", before: "橘猫走在石板巷", after: "完整新稿" })]);
    expect(result.prompt).toBe("橘猫走在石板巷");
    expect(result.unresolvedChangeIds).toEqual(["subject", "whole"]);
  });
  it("does not treat a replacement's newly introduced text as a later anchor", () => {
    expect(composePromptFromAcceptedChanges("橘猫；灯光", [change({ after: "灯光" }), change({ id: "light", field: "lighting", before: "灯光", after: "月光" })])).toBe("灯光；月光");
  });
  it("keeps unrelated pending decisions and exact baseline whitespace", () => {
    expect(composePromptFromAcceptedChanges("  橘猫；灯光\n", [change(), change({ id: "light", field: "lighting", before: "灯光", status: "pending" })])).toBe("  红围巾橘猫；灯光\n");
  });
});

const input = { baselinePrompt: "橘猫走在石板巷", requestKey: "project/clip/1", language: "zh" as const,
  aiSettings: { ...DEFAULT_AI_REFINE_SETTINGS, mode: "direct" as const, apiKey: "" } };
const analysisJson = JSON.stringify({ regions: [], evidence: [], inference: [], goals: [] });
const changesJson = JSON.stringify({ changes: [{ field: "lighting", before: "石板巷", after: "暖灯下的石板巷" }] });
describe("B2 controlled channel ownership", () => {
  it("returns the request identity with an offline fixture", async () => {
    vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network call"); }));
    const result = await runReverseInference(input);
    expect(result).toMatchObject({ ok: true, requestKey: input.requestKey, preservedBaseline: input.baselinePrompt, source: "fixture" });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses two mocked proxy responses and returns pending decisions", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(new Response(analysisJson)).mockResolvedValueOnce(new Response(changesJson));
    vi.stubGlobal("fetch", fetchMock);
    const result = await runReverseInference({ ...input, aiSettings: { ...input.aiSettings, mode: "proxy" } });
    expect(result).toMatchObject({ ok: true, requestKey: input.requestKey, preservedBaseline: input.baselinePrompt, changes: [{ field: "lighting", status: "pending" }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.each([
    ["length", { finish_reason: "length" }, {}, {}],
    ["filtered", { finish_reason: "content_filter" }, {}, {}],
    ["tools", { finish_reason: "tool_calls" }, {}, {}],
    ["refusal", {}, {}, { refusal: "private refusal" }],
    ["choice error", { error: "private error" }, {}, {}],
    ["error", {}, { error: { message: "private error" } }, {}],
    ["cancelled", {}, { status: "cancelled" }, {}],
    ["incomplete", { finish_reason: "stop" }, { status: "incomplete" }, {}],
    ["failed", {}, { status: "failed" }, {}],
  ] as const)("rejects %s with valid JSON at either step without retrying", async (
    _name, choice, envelope, message,
  ) => {
    for (const step of [1, 2]) {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      for (const [index, content] of [analysisJson, changesJson].entries()) {
        const fail = index + 1 === step;
        fetchMock.mockResolvedValueOnce(Response.json({
          ...(fail ? envelope : {}),
          choices: [{
            ...(fail ? choice : { finish_reason: "stop" }),
            message: { content, ...(fail ? message : {}) },
          }],
        }));
      }
      const result = await runReverseInference({
        ...input, aiSettings: { ...input.aiSettings, mode: "proxy" },
      });
      expect(result).toMatchObject({
        ok: false, requestKey: input.requestKey, preservedBaseline: input.baselinePrompt,
      });
      expect(result.changes).toBeUndefined();
      expect(result.error).not.toContain("private");
      expect(fetchMock).toHaveBeenCalledTimes(step);
    }
  });
  it("keeps legacy and completed JSON and ignores failure words in creative content", async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: analysisJson } }] }))
      .mockResolvedValueOnce(Response.json({
        status: "completed",
        choices: [{ message: { content: changesJson.replace("暖灯下", "failed") }, finish_reason: "stop" }],
      }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await runReverseInference({ ...input, aiSettings: { ...input.aiSettings, apiKey: "fixture" } });
    expect(result).toMatchObject({ ok: true, changes: [{ after: "failed的石板巷", status: "pending" }] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.each(["", "{truncated", "data: unfinished\n\n"])("preserves the baseline on an invalid response %#", async (raw) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(raw));
    vi.stubGlobal("fetch", fetchMock);
    expect(await runReverseInference({ ...input, aiSettings: { ...input.aiSettings, mode: "proxy" } })).toMatchObject({ ok: false, preservedBaseline: input.baselinePrompt, requestKey: input.requestKey });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
  it("does not start a cancelled request", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const controller = new AbortController();
    controller.abort();
    expect(await runReverseInference({ ...input, signal: controller.signal })).toMatchObject({ ok: false, preservedBaseline: input.baselinePrompt });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not fall back to web when the desktop adapter is absent", async () => {
    vi.spyOn(platform, "isDesktopNativeRuntime").mockReturnValue(true);
    vi.stubGlobal("fetch", vi.fn());
    expect(await runReverseInference({ ...input, aiSettings: { ...input.aiSettings, mode: "proxy" } })).toMatchObject({ ok: false });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("does not fall back from an unavailable desktop adapter", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const request = vi.fn();
    const result = await runReverseInference({ ...input, desktopAdapter: { isAvailable: async () => false, request } });
    expect(result.ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects desktop error status and never uses a web fallback", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const request = vi.fn().mockResolvedValue({ content: analysisJson, model: "fixture", status: 500 });
    const result = await runReverseInference({ ...input, desktopAdapter: { isAvailable: async () => true, request } });
    expect(result.ok).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("stops before the second desktop request after cancellation", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const controller = new AbortController();
    const request = vi.fn().mockImplementation(async () => {
      controller.abort();
      return { content: analysisJson, model: "fixture", status: 200 };
    });
    expect(await runReverseInference({ ...input, signal: controller.signal, desktopAdapter: { isAvailable: async () => true, request } })).toMatchObject({ ok: false });
    expect(request).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});
