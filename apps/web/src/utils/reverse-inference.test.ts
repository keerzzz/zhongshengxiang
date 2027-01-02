import { afterEach, describe, expect, it, vi } from "vitest";
import {
  applyStructuredChangesToBaseline,
  isExactStructuredReplay,
  parseRegionAnalysisJson,
  parseStructuredChangesJson,
  type RegionAnalysis,
  type StructuredChange,
} from "./region-analysis.js";
import { composePromptFromAcceptedChanges, runReverseInference } from "./reverse-inference.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "./user-settings.js";

const change = (overrides: Partial<StructuredChange> = {}): StructuredChange => ({
  id: "subject",
  field: "subject.detail",
  kind: "replace",
  status: "accepted",
  before: "橘猫",
  after: "红围巾橘猫",
  ...overrides,
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("B2 semantic positions", () => {
  it("replaces and removes at original positions without appending the full candidate", () => {
    const baseline = "橘猫走在石板巷；柔和灯光；对白保持原样";
    const changes = [
      change(),
      change({ id: "light", field: "lighting", before: "柔和灯光", after: "", kind: "remove" }),
    ];
    expect(composePromptFromAcceptedChanges(baseline, changes)).toBe(
      "红围巾橘猫走在石板巷；；对白保持原样",
    );
    expect(baseline).toBe("橘猫走在石板巷；柔和灯光；对白保持原样");
  });
  it.each(["locked", "rejected", "pending"] as const)(
    "protects %s text from an overlapping accepted replacement",
    (status) => {
      const baseline = "橘猫走在石板巷";
      const result = applyStructuredChangesToBaseline(baseline, [
        change({ before: baseline, after: "白狗奔跑" }),
        change({ id: "protected", field: "identity", before: "橘猫", status }),
      ]);
      expect(result.prompt).toBe(baseline);
      expect(result.unresolvedChangeIds).toEqual(["subject"]);
      expect(result.appliedChangeIds).toEqual([]);
    },
  );
  it("protects a pending field even when its old text cannot be found", () => {
    const result = applyStructuredChangesToBaseline("橘猫", [
      change(),
      change({ id: "pending", field: "subject", before: "旧内容", status: "pending" }),
    ]);
    expect(result.prompt).toBe("橘猫");
    expect(result.unresolvedChangeIds).toEqual(["subject"]);
  });
  it.each([{ before: "不存在" }, { before: "", kind: "add" as const }, { before: "橘猫" }])(
    "leaves missing, ambiguous and unanchored changes for manual placement %#",
    (overrides) => {
      const result = applyStructuredChangesToBaseline("橘猫看着橘猫", [change(overrides)]);
      expect(result.prompt).toBe("橘猫看着橘猫");
      expect(result.unresolvedChangeIds).toEqual(["subject"]);
    },
  );
  it("leaves both conflicting accepted edits unresolved", () => {
    const result = applyStructuredChangesToBaseline("橘猫走在石板巷", [
      change(),
      change({ id: "whole", before: "橘猫走在石板巷", after: "完整新稿" }),
    ]);
    expect(result.prompt).toBe("橘猫走在石板巷");
    expect(result.unresolvedChangeIds).toEqual(["subject", "whole"]);
  });
  it("does not treat a replacement's newly introduced text as a later anchor", () => {
    expect(
      composePromptFromAcceptedChanges("橘猫；灯光", [
        change({ after: "灯光" }),
        change({ id: "light", field: "lighting", before: "灯光", after: "月光" }),
      ]),
    ).toBe("灯光；月光");
  });
  it("keeps unrelated pending decisions and exact baseline whitespace", () => {
    expect(
      composePromptFromAcceptedChanges("  橘猫；灯光\n", [
        change(),
        change({ id: "light", field: "lighting", before: "灯光", status: "pending" }),
      ]),
    ).toBe("  红围巾橘猫；灯光\n");
  });
});

const input = {
  observation: "B_MARK",
  baselinePrompt: "橘猫走在石板巷",
  requestKey: "project/clip/1",
  language: "zh" as const,
  aiSettings: { ...DEFAULT_AI_REFINE_SETTINGS, mode: "direct" as const, apiKey: "" },
};
const analysis: RegionAnalysis = {
  regions: [],
  evidence: ["B_MARK"],
  inference: [],
  goals: [],
  source: "llm",
};
const analysisJson = JSON.stringify(analysis);
const changesJson = JSON.stringify({
  changes: [{ field: "lighting", before: "石板巷", after: "暖灯下的石板巷" }],
});
describe("B2 controlled channel ownership", () => {
  it("keeps request ownership on missing settings without switching to an offline example", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => {
        throw new Error("Unexpected network call");
      }),
    );
    const result = await runReverseInference(input);
    expect(result).toMatchObject({
      ok: false,
      requestKey: input.requestKey,
      preservedBaseline: input.baselinePrompt,
    });
    expect(result.source).toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses two mocked proxy responses and returns pending decisions", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response(analysisJson))
      .mockResolvedValueOnce(new Response(changesJson));
    vi.stubGlobal("fetch", fetchMock);
    const first = await runReverseInference({ ...input, aiSettings: DEFAULT_AI_REFINE_SETTINGS });
    expect(first).toMatchObject({ ok: true, analysis, completion: "unreported" });
    expect(fetchMock).toHaveBeenCalledOnce();
    const result = await runReverseInference({
      ...input,
      aiSettings: DEFAULT_AI_REFINE_SETTINGS,
      mode: "refine",
      confirmedAnalysis: first.analysis,
    });
    expect(result).toMatchObject({
      ok: true,
      requestKey: input.requestKey,
      preservedBaseline: input.baselinePrompt,
      changes: [{ field: "lighting", status: "pending" }],
    });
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
  ] as const)(
    "rejects %s with valid JSON at either step without retrying",
    async (_name, choice, envelope, message) => {
      for (const step of [1, 2]) {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        for (const [index, content] of [analysisJson, changesJson].entries()) {
          const fail = index + 1 === step;
          fetchMock.mockResolvedValueOnce(
            Response.json({
              ...(fail ? envelope : {}),
              choices: [
                {
                  ...(fail ? choice : { finish_reason: "stop" }),
                  message: { content, ...(fail ? message : {}) },
                },
              ],
            }),
          );
        }
        const request = { ...input, aiSettings: DEFAULT_AI_REFINE_SETTINGS };
        const first = await runReverseInference(request);
        expect(fetchMock).toHaveBeenCalledOnce();
        const result =
          step === 1
            ? first
            : await runReverseInference({
                ...request,
                mode: "refine",
                confirmedAnalysis: first.analysis,
              });
        if (step === 2) expect(result.analysis).toEqual(analysis);
        expect(result).toMatchObject({
          ok: false,
          requestKey: input.requestKey,
          preservedBaseline: input.baselinePrompt,
        });
        expect(result.changes).toBeUndefined();
        expect(result.error).not.toContain("private");
        expect(fetchMock).toHaveBeenCalledTimes(step);
      }
    },
  );
  it("keeps legacy and completed JSON and ignores failure words in creative content", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: analysisJson } }] }))
      .mockResolvedValueOnce(
        Response.json({
          status: "completed",
          choices: [
            {
              message: { content: changesJson.replace("暖灯下", "failed") },
              finish_reason: "stop",
            },
          ],
        }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const request = { ...input, aiSettings: { ...input.aiSettings, apiKey: "fixture" } };
    const first = await runReverseInference(request);
    expect(first.completion).toBe("unreported");
    const result = await runReverseInference({
      ...request,
      mode: "refine",
      confirmedAnalysis: first.analysis,
    });
    expect(result.completion).toBe("reported");
    expect(result).toMatchObject({
      ok: true,
      changes: [{ after: "failed的石板巷", status: "pending" }],
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it.each(["", "{truncated", "data: unfinished\n\n"])(
    "preserves the baseline on an invalid response %#",
    async (raw) => {
      const fetchMock = vi.fn().mockResolvedValue(new Response(raw));
      vi.stubGlobal("fetch", fetchMock);
      expect(
        await runReverseInference({ ...input, aiSettings: { ...input.aiSettings, mode: "proxy" } }),
      ).toMatchObject({
        ok: false,
        preservedBaseline: input.baselinePrompt,
        requestKey: input.requestKey,
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    },
  );
  it("does not start a cancelled request", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const controller = new AbortController();
    controller.abort();
    expect(await runReverseInference({ ...input, signal: controller.signal })).toMatchObject({
      ok: false,
      preservedBaseline: input.baselinePrompt,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it.each([{ __ZSX_PLATFORM_BRIDGE__: { isDesktopNative: true } }, { __TAURI_INTERNALS__: {} }])(
    "does not fall back to web when the desktop adapter is absent (%#)",
    async (runtime) => {
      vi.stubGlobal("window", runtime);
      vi.stubGlobal("fetch", vi.fn());
      expect(
        await runReverseInference({ ...input, aiSettings: { ...input.aiSettings, mode: "proxy" } }),
      ).toMatchObject({ ok: false });
      expect(fetch).not.toHaveBeenCalled();
    },
  );
  it("does not fall back from an unavailable desktop adapter", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const request = vi.fn();
    const result = await runReverseInference({
      ...input,
      desktopAdapter: { isAvailable: async () => false, request },
    });
    expect(result.ok).toBe(false);
    expect(request).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });
  it("rejects desktop error status and never uses a web fallback", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const request = vi
      .fn()
      .mockResolvedValue({ content: analysisJson, model: "fixture", status: 500 });
    const result = await runReverseInference({
      ...input,
      desktopAdapter: { isAvailable: async () => true, request },
    });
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
    expect(
      await runReverseInference({
        ...input,
        signal: controller.signal,
        desktopAdapter: { isAvailable: async () => true, request },
      }),
    ).toMatchObject({ ok: false });
    expect(request).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("explicit region text steps", () => {
  it("keeps two disjoint changes in the same field independent on undo", () => {
    const baseline = "橘猫走在石板巷";
    const result = applyStructuredChangesToBaseline(baseline, [
      change({ status: "pending" }),
      change({ id: "alley", before: "石板巷", after: "雨巷" }),
    ]);
    expect(result.prompt).toBe("橘猫走在雨巷");
    expect(result.appliedChangeIds).toEqual(["alley"]);
    expect(result.unresolvedChangeIds).toEqual([]);
  });

  it("waits for explicit confirmation, does not send media and labels by transport", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ source: "manual", regions: [], evidence: ["B_MARK"] }))
      .mockResolvedValueOnce(Response.json({ changes: [] }));
    vi.stubGlobal("fetch", fetchMock);
    const legacy = {
      ...input,
      uri: "file:///private/old.png",
      aiSettings: DEFAULT_AI_REFINE_SETTINGS,
    };
    const result = await runReverseInference(legacy);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[1].body).not.toContain("old.png");
    expect(result.analysis).toMatchObject({ source: "llm", evidence: ["B_MARK"] });
    expect(result.changes).toBeUndefined();
  });

  it("never starts a rewrite without selected evidence, inference or goals", async () => {
    vi.stubGlobal("fetch", vi.fn());
    const request = { ...input, mode: "refine" as const, aiSettings: DEFAULT_AI_REFINE_SETTINGS };
    expect(await runReverseInference(request)).toMatchObject({ ok: false });
    const confirmedAnalysis = { ...analysis, evidence: [] };
    expect(await runReverseInference({ ...request, confirmedAnalysis })).toMatchObject({
      ok: false,
    });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("replay and protocol boundaries", () => {
  it.each(["zh", "en"] as const)(
    "checks the exact surviving same-field edits in %s",
    (language) => {
      const [first, second, a, b] =
        language === "zh"
          ? (["橘猫", "石板巷", "狸猫", "雨巷"] as const)
          : (["cat", "alley", "kitten", "street"] as const);
      const baseline = first + " / " + second;
      const changes = [
        change({ id: "1", before: first, after: a }),
        change({ id: "2", before: second, after: b }),
      ];
      const full = applyStructuredChangesToBaseline(baseline, changes);
      expect(full.prompt).toBe(a + " / " + b);
      expect(isExactStructuredReplay(changes, full)).toBe(true);
      const partial = changes.map((item) =>
        item.id === "1" ? { ...item, status: "pending" as const } : item,
      );
      const replay = applyStructuredChangesToBaseline(baseline, partial);
      expect(replay.prompt).toBe(first + " / " + b);
      expect(isExactStructuredReplay(partial, replay)).toBe(true);
      expect(isExactStructuredReplay(changes, replay)).toBe(false);
      expect(isExactStructuredReplay(changes, { ...full, appliedChangeIds: ["1", "1"] })).toBe(
        false,
      );
      expect(isExactStructuredReplay(changes, { ...full, unresolvedChangeIds: ["2"] })).toBe(false);
      expect(isExactStructuredReplay([changes[0]!, changes[0]!], full)).toBe(false);
      expect(changes.map((item) => item.status)).toEqual(["accepted", "accepted"]);
    },
  );

  it("rejects duplicate regions, non-text notes and forged sources", () => {
    const region = { id: "dup", box: { x: 0, y: 0, width: 1, height: 1 } };
    expect(parseRegionAnalysisJson({ regions: [region, region] }).ok).toBe(false);
    expect(parseRegionAnalysisJson({ regions: [], evidence: [42] }).ok).toBe(false);
    const parsed = parseRegionAnalysisJson(
      { regions: [], source: "manual" },
      { source: "desktop" },
    );
    expect(parsed).toMatchObject({ ok: true, analysis: { source: "desktop" } });
  });

  it.each(["proxy", "direct"] as const)(
    "reads complete %s region events at every byte boundary",
    async (mode) => {
      const event = (content: string) => {
        const wire =
          "data: " +
          JSON.stringify({ choices: [{ delta: { content }, finish_reason: "stop" }] }) +
          "\r\n\r\ndata: [DONE]\r\n\r\n";
        return new Response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const byte of new TextEncoder().encode(wire))
                controller.enqueue(Uint8Array.of(byte));
              controller.close();
            },
          }),
          { headers: { "Content-Type": "text/event-stream" } },
        );
      };
      const send = vi
        .fn<typeof fetch>()
        .mockResolvedValueOnce(event(analysisJson))
        .mockResolvedValueOnce(event(changesJson));
      vi.stubGlobal("fetch", send);
      const aiSettings = {
        ...DEFAULT_AI_REFINE_SETTINGS,
        mode,
        protocol: "sse" as const,
        apiKey: "placeholder",
      };
      const first = await runReverseInference({ ...input, aiSettings });
      expect(first).toMatchObject({ ok: true, completion: "reported", source: "llm" });
      expect(send).toHaveBeenCalledOnce();
      const second = await runReverseInference({
        ...input,
        aiSettings,
        mode: "refine",
        confirmedAnalysis: first.analysis,
      });
      expect(second).toMatchObject({
        ok: true,
        changes: [{ field: "lighting", status: "pending" }],
        completion: "reported",
      });
      expect(send).toHaveBeenCalledTimes(2);
      for (const [, options] of send.mock.calls) {
        if (typeof options?.body !== "string") throw new Error("Expected a JSON body");
        expect(JSON.parse(options.body).stream).toBe(true);
        expect(options?.redirect).toBe("error");
        expect(options.body).not.toContain(aiSettings.apiKey);
      }
    },
  );

  it.each(["json", "sse"] as const)(
    "rejects transport failures at both region steps for %s",
    async (protocol) => {
      for (const mode of ["proxy", "direct"] as const) {
        for (const step of ["region_analysis", "refine"] as const) {
          const rewrite = step === "refine";
          const content = rewrite ? changesJson : analysisJson;
          for (const status of [
            "length",
            "content_filter",
            "tool_calls",
            "failed",
            "incomplete",
            "cancelled",
            "unrecognized",
            "refusal",
            "error",
            "http",
            "truncated",
            "bad-utf8",
          ]) {
            const message = { content, ...(status === "refusal" ? { refusal: "private" } : {}) };
            const choice = {
              ...(protocol === "sse" ? { delta: message } : { message }),
              finish_reason: ["length", "content_filter", "tool_calls"].includes(status)
                ? status
                : "stop",
            };
            const envelope = JSON.stringify({
              choices: [choice],
              ...(status === "error" ? { error: "private" } : {}),
              ...(["failed", "incomplete", "cancelled", "unrecognized"].includes(status)
                ? { status }
                : {}),
            });
            const wire =
              protocol === "sse" ? "data: " + envelope + "\n\ndata: [DONE]\n\n" : envelope;
            const bytes = new TextEncoder().encode(
              status === "truncated" ? wire.slice(0, -1) : wire,
            );
            if (status === "bad-utf8") bytes[8] = 255;
            const send = vi.fn<typeof fetch>().mockResolvedValueOnce(
              new Response(bytes, {
                status: status === "http" ? 502 : 200,
                headers: {
                  "Content-Type": protocol === "sse" ? "text/event-stream" : "application/json",
                },
              }),
            );
            vi.stubGlobal("fetch", send);
            const result = await runReverseInference({
              ...input,
              mode: step,
              confirmedAnalysis: rewrite ? analysis : undefined,
              aiSettings: { ...DEFAULT_AI_REFINE_SETTINGS, mode, protocol, apiKey: "placeholder" },
            });
            expect(result.ok, [protocol, mode, step, status].join(" ")).toBe(false);
            expect(result.error).not.toContain("private");
            expect(result.preservedBaseline).toBe(input.baselinePrompt);
            expect(result.changes).toBeUndefined();
            expect(result.analysis).toEqual(rewrite ? analysis : undefined);
            expect(send).toHaveBeenCalledOnce();
          }
        }
      }
    },
  );

  it.each(["region_analysis", "refine"] as const)(
    "times out a hung desktop %s and ignores late output",
    async (mode) => {
      vi.useFakeTimers();
      vi.stubGlobal("fetch", vi.fn());
      const request = vi.fn().mockReturnValue(new Promise(() => {}));
      try {
        const result = runReverseInference({
          ...input,
          mode,
          confirmedAnalysis: mode === "refine" ? analysis : undefined,
          timeoutMs: 30,
          desktopAdapter: { isAvailable: async () => true, request },
        });
        await vi.advanceTimersByTimeAsync(31);
        expect(await result).toMatchObject({
          ok: false,
          error: expect.stringContaining("超时"),
          ...(mode === "refine" ? { analysis } : {}),
        });
        expect(request).toHaveBeenCalledOnce();
        expect(fetch).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
      } finally {
        vi.useRealTimers();
      }
    },
  );
});

it("does not turn a blank region link into an unlinked change or place a whitespace anchor", () => {
  expect(parseStructuredChangesJson([change({ regionId: "   " })]).ok).toBe(false);
  const result = applyStructuredChangesToBaseline("the cat", [change({ before: " " })]);
  expect(result.prompt).toBe("the cat");
  expect(result.unresolvedChangeIds).toEqual(["subject"]);
});

it.each([204, 404, 200])(
  "never treats an absent or static proxy %s as a local example",
  async (status) => {
    const body = status === 204 ? null : "<!doctype html><title>Static offline app</title>";
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(body, { status, headers: { "content-type": "text/html" } }),
      );
    vi.stubGlobal("fetch", send);
    const first = await runReverseInference({ ...input, aiSettings: DEFAULT_AI_REFINE_SETTINGS });
    expect(first.ok).toBe(false);
    expect(first.analysis).toBeUndefined();
    expect(first.source).toBeUndefined();
    expect(first.error).not.toContain("Static offline app");
    expect(send).toHaveBeenCalledOnce();
  },
);

it.each(["in_progress", "failed", "incomplete", "cancelled"])(
  "rejects an explicitly unfinished top-level %s even on otherwise complete raw region data",
  async (status) => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ ...analysis, status }));
    vi.stubGlobal("fetch", send);
    const result = await runReverseInference({ ...input, aiSettings: DEFAULT_AI_REFINE_SETTINGS });
    expect(result.ok).toBe(false);
    expect(result.analysis).toBeUndefined();
    expect(send).toHaveBeenCalledOnce();
  },
);
