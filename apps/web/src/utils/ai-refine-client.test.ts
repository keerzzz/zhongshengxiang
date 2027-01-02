import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseOpenAiSseLines,
  parseSseTextToContent,
  requestDesktopPromptRefine,
  streamPromptRefine,
  type DirectorRefineContext,
} from "./ai-refine-client.js";
import type { DesktopAiRefineAdapter, DesktopAiRefineResponse } from "./platform-bridge.js";
import type { AiRefineSettings } from "./user-settings.js";

const context: DirectorRefineContext = {
  baselinePrompt: "白鸽飞过屋檐", targetModel: "kling", targetModelLabel: "Kling",
  language: "zh", maxLengthChars: 500, subjectSummary: "白鸽", presets: [],
};
const settings: AiRefineSettings = {
  mode: "proxy", proxyEndpoint: "/api/ai/refine", directBaseUrl: "https://example.invalid/v1",
  model: "fixture", apiKey: "",
};
const text = 'data: {"choices":[{"delta":{"content":"白鸽"}}]}\n\n';
const done = "data: [DONE]\n\n";
const encoder = new TextEncoder();
const fetchMock = vi.fn<typeof fetch>();
const onDelta = vi.fn();
const response = (body: BodyInit) => new Response(body, { headers: { "Content-Type": "text/event-stream" } });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset());
  onDelta.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("refinement SSE transport", () => {
  it.each(["direct", "proxy"] as const)("reads complete %s events split at every byte", async (mode) => {
    const wire = [
      ": ping", "", "event: message", 'data: {"choices":[{"delta":{"role":"assistant"}}]}', "",
      'data: {"choices":[', 'data: {"delta":{"content":"白鸽🕊️"}}]}', "",
      'data: {"delta":"归巢"}', "",
      'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}', "",
      'data: {"choices":[],"usage":{"total_tokens":12}}', "", "data: [DONE]", "", "",
    ].join("\r\n");
    const cancel = vi.fn();
    fetchMock.mockResolvedValueOnce(response(new ReadableStream<Uint8Array>({
      start(controller) {
        for (const byte of encoder.encode(wire)) controller.enqueue(Uint8Array.of(byte));
      },
      cancel,
    })));
    const output = await streamPromptRefine(context, { ...settings, mode, apiKey: "fixture" }, { onDelta });
    expect(output).toBe("白鸽🕊️归巢");
    expect(onDelta.mock.calls).toEqual([["白鸽🕊️", "白鸽🕊️"], ["归巢", output]]);
    expect(cancel).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe(mode === "direct"
      ? "https://example.invalid/v1/chat/completions" : settings.proxyEndpoint);
  });

  it.each([
    ["missing completion", text],
    ["truncated sentinel", text + "data: [DON"],
    ["unfinished event", text + "data: [DONE]\n"],
    ["empty stream", ""],
    ["empty candidate", 'data: {"delta":"  "}\n\n' + done],
    ["provider limit", text + 'data: {"finish_reason":"length","delta":"x"}\n\n' + done],
    ["invalid JSON", text + "data: {\n\n" + done],
    ["invalid delta", text + 'data: {"choices":[{"delta":{"content":10}}]}\n\n' + done],
    ["invalid envelope", text + "data: null\n\n" + done],
    ["error event", text + 'event: error\ndata: {"delta":"wrong"}\n\n' + done],
    ["service error", text + 'data: {"error":{"message":"failure"}}\n\n' + done],
    ["limit", text + 'data: {"choices":[{"delta":{},"finish_reason":"length"}]}\n\n' + done],
    ["filter", text + 'data: {"choices":[{"finish_reason":"content_filter"}]}\n\n' + done],
    ["HTTP 200 error body", '{"error":"unavailable"}'],
  ] as const)("rejects %s even after a plausible prefix", async (_name, wire) => {
    fetchMock.mockResolvedValueOnce(response(wire));
    await expect(streamPromptRefine(context, settings, { onDelta })).rejects.toThrow();
    expect(() => parseSseTextToContent(wire)).toThrow();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    ["failed status with text", 'data: {"status":"failed","choices":[{"delta":{"content":"wrong"}}]}'],
    ["incomplete status despite stop", 'data: {"status":"incomplete","choices":[{"message":{"content":"wrong"},"finish_reason":"stop"}]}'],
    ["cancelled status", 'data: {"status":"cancelled","delta":"wrong"}'],
    ["canceled event", 'event: canceled\ndata: {"delta":"wrong"}'],
    ["error status on usage", 'data: {"status":"error","choices":[],"usage":{"total_tokens":12}}'],
    ["refusal with a top-level delta", 'data: {"refusal":"blocked","delta":"wrong"}'],
    ["failed choice", 'data: {"choices":[{"status":"failed","delta":{"content":"wrong"}}]}'],
    ["refused choice", 'data: {"choices":[{"refusal":"blocked","delta":{"content":"wrong"}}]}'],
    ["refusal event", 'event: response.refusal.delta\ndata: {"delta":"wrong"}'],
    ["refusal type", 'data: {"type":"response.refusal.delta","delta":"wrong"}'],
    ["error on a message", 'data: {"choices":[{"message":{"error":"blocked","content":"wrong"}}]}'],
    ["failure type", 'data: {"type":"response.failed","delta":"wrong"}'],
    ["incomplete type", 'data: {"type":"response.incomplete","delta":"wrong"}'],
  ] as const)("rejects %s before emitting its text even with DONE", async (_name, event) => {
    const wire = text + event + "\n\n" + done;
    fetchMock.mockResolvedValueOnce(response(wire));
    await expect(streamPromptRefine(context, settings, { onDelta })).rejects.toThrow();
    expect(() => parseSseTextToContent(wire)).toThrow();
    expect(onDelta.mock.calls).toEqual([["白鸽", "白鸽"]]);
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("accepts completed events with failure words in the creative text", async () => {
    const wire = 'data: {"status":"completed","delta":"failed, incomplete, cancelled"}\n\n' + done;
    fetchMock.mockResolvedValueOnce(response(wire));
    await expect(streamPromptRefine(context, settings, { onDelta })).resolves.toBe("failed, incomplete, cancelled");
    expect(parseSseTextToContent(wire)).toBe("failed, incomplete, cancelled");
  });

  it("discards data arriving after the terminal event", async () => {
    const wire = text + done + text;
    fetchMock.mockResolvedValueOnce(response(wire));
    await expect(streamPromptRefine(context, settings, { onDelta })).resolves.toBe("白鸽");
    expect(parseSseTextToContent(wire)).toBe("白鸽");
    expect(parseOpenAiSseLines(wire).deltas).toEqual(["白鸽"]);
    expect(onDelta).toHaveBeenCalledOnce();
  });

  it("rejects malformed UTF-8 without accepting replacement characters", async () => {
    const prefix = encoder.encode('data: {"delta":"');
    fetchMock.mockResolvedValueOnce(response(Uint8Array.from([...prefix, 0xe4, ...encoder.encode('"}\n\n' + done)])));
    await expect(streamPromptRefine(context, settings, { onDelta })).rejects.toThrow();
    expect(onDelta).not.toHaveBeenCalled();
  });

  it.each(["http", "network", "read"] as const)("does not retry or change channel after %s failure", async (type) => {
    if (type === "http") fetchMock.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
    if (type === "network") fetchMock.mockRejectedValueOnce(new Error("offline"));
    if (type === "read") fetchMock.mockResolvedValueOnce(response(new ReadableStream({
      start(controller) { controller.error(new Error("connection lost")); },
    })));
    await expect(streamPromptRefine(context, { ...settings, mode: "direct", apiKey: "fixture" }, { onDelta })).rejects.toThrow();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://example.invalid/v1/chat/completions");
    expect(onDelta).not.toHaveBeenCalled();
  });

  it("does not dispatch an already cancelled request", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(streamPromptRefine(context, settings, { onDelta, signal: controller.signal })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels inside onDelta before later events in the same chunk", async () => {
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(response(text + text + done));
    onDelta.mockImplementationOnce(() => controller.abort());
    await expect(streamPromptRefine(context, settings, { onDelta, signal: controller.signal })).rejects.toThrow();
    expect(onDelta).toHaveBeenCalledOnce();
  });

  it.each(["headers", "reader"] as const)("times out waiting for %s even if the transport ignores abort", async (stage) => {
    vi.useFakeTimers();
    let resolve!: (response: Response) => void;
    const cancel = vi.fn();
    if (stage === "headers") fetchMock.mockReturnValueOnce(new Promise(accept => { resolve = accept; }));
    else fetchMock.mockResolvedValueOnce(response(new ReadableStream({ cancel })));
    const result = streamPromptRefine(context, settings, { onDelta, timeoutMs: 20, locale: "en-US" });
    const failure = expect(result).rejects.toThrow(/time/i);
    await vi.advanceTimersByTimeAsync(21);
    expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    if (stage === "headers") resolve(response(text + done));
    else expect(cancel).toHaveBeenCalledOnce();
    await failure;
    expect(onDelta).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("controlled desktop response", () => {
  it.each([[200, " 白鸽 "], [502, "wrong"], [200, " "]] as const)("checks status %i and content %s", async (status, content) => {
    const request = vi.fn(async () => ({ status, content, model: "fixture" }));
    const adapter: DesktopAiRefineAdapter = {
      isAvailable: async () => true,
      request,
    };
    const result = requestDesktopPromptRefine(context, settings, adapter, { onDelta });
    if (status === 200 && content.trim()) {
      await expect(result).resolves.toBe("白鸽");
      expect(onDelta).toHaveBeenCalledWith("白鸽", "白鸽");
    } else {
      await expect(result).rejects.toThrow();
      expect(onDelta).not.toHaveBeenCalled();
    }
    expect(request).toHaveBeenCalledOnce();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it.each(["abort", "timeout"] as const)("ignores a late desktop result after %s", async (reason) => {
  vi.useFakeTimers();
  const controller = new AbortController();
  let finish!: (value: DesktopAiRefineResponse) => void;
  const request = vi.fn(() => new Promise<DesktopAiRefineResponse>(
    resolve => { finish = resolve; },
  ));
  const adapter: DesktopAiRefineAdapter = {
    isAvailable: async () => true,
    request,
  };
  const result = requestDesktopPromptRefine(context, settings, adapter, {
    onDelta, signal: controller.signal, timeoutMs: 50,
  });
  const failure = expect(result).rejects.toThrow();
  if (reason === "abort") controller.abort();
  else await vi.advanceTimersByTimeAsync(51);
  await failure;
  finish({ status: 200, content: "过期回复", model: "fixture" });
  await Promise.resolve();
  expect(onDelta).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledOnce();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
