import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  buildDirectorRefineMessages,
  previewRefineMessages,
  parseOpenAiSseLines,
  parseSseTextToContent,
  requestDesktopPromptRefine,
  streamPromptRefine,
  type DirectorRefineContext,
} from "./ai-refine-client.js";
import type { DesktopAiRefineAdapter, DesktopAiRefineResponse } from "./platform-bridge.js";
import type { AiRefineSettings } from "./user-settings.js";

const context: DirectorRefineContext = {
  baselinePrompt: "白鸽飞过屋檐",
  targetModel: "kling",
  targetModelLabel: "Kling",
  language: "zh",
  maxLengthChars: 500,
  subjectSummary: "白鸽",
  presets: [],
};
const settings: AiRefineSettings = {
  mode: "proxy",
  proxyEndpoint: "/api/ai/refine",
  directBaseUrl: "https://example.invalid/v1",
  model: "fixture",
  apiKey: "",
};
const text = 'data: {"choices":[{"delta":{"content":"白鸽"}}]}\n\n';
const done = "data: [DONE]\n\n";
const encoder = new TextEncoder();
const fetchMock = vi.fn<typeof fetch>();
const onDelta = vi.fn();
const response = (body: BodyInit) =>
  new Response(body, { headers: { "Content-Type": "text/event-stream" } });

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset());
  onDelta.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("refinement SSE transport", () => {
  it.each(["direct", "proxy"] as const)(
    "reads complete %s events split at every byte",
    async (mode) => {
      const wire = [
        ": ping",
        "",
        "event: message",
        'data: {"choices":[{"delta":{"role":"assistant"}}]}',
        "",
        'data: {"choices":[',
        'data: {"delta":{"content":"白鸽🕊️"}}]}',
        "",
        'data: {"delta":"归巢"}',
        "",
        'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}',
        "",
        'data: {"choices":[],"usage":{"total_tokens":12}}',
        "",
        "data: [DONE]",
        "",
        "",
      ].join("\r\n");
      const cancel = vi.fn();
      fetchMock.mockResolvedValueOnce(
        response(
          new ReadableStream<Uint8Array>({
            start(controller) {
              for (const byte of encoder.encode(wire)) controller.enqueue(Uint8Array.of(byte));
            },
            cancel,
          }),
        ),
      );
      const output = await streamPromptRefine(
        context,
        { ...settings, mode, apiKey: "fixture" },
        { onDelta },
      );
      expect(output).toBe("白鸽🕊️归巢");
      expect(onDelta.mock.calls).toEqual([
        ["白鸽🕊️", "白鸽🕊️"],
        ["归巢", output],
      ]);
      expect(cancel).toHaveBeenCalledOnce();
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0]?.[0]).toBe(
        mode === "direct" ? "https://example.invalid/v1/chat/completions" : settings.proxyEndpoint,
      );
    },
  );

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
    [
      "failed status with text",
      'data: {"status":"failed","choices":[{"delta":{"content":"wrong"}}]}',
    ],
    [
      "incomplete status despite stop",
      'data: {"status":"incomplete","choices":[{"message":{"content":"wrong"},"finish_reason":"stop"}]}',
    ],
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
    await expect(streamPromptRefine(context, settings, { onDelta })).resolves.toBe(
      "failed, incomplete, cancelled",
    );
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
    fetchMock.mockResolvedValueOnce(
      response(Uint8Array.from([...prefix, 0xe4, ...encoder.encode('"}\n\n' + done)])),
    );
    await expect(streamPromptRefine(context, settings, { onDelta })).rejects.toThrow();
    expect(onDelta).not.toHaveBeenCalled();
  });

  it.each(["http", "network", "read"] as const)(
    "does not retry or change channel after %s failure",
    async (type) => {
      if (type === "http")
        fetchMock.mockResolvedValueOnce(new Response("unavailable", { status: 503 }));
      if (type === "network") fetchMock.mockRejectedValueOnce(new Error("offline"));
      if (type === "read")
        fetchMock.mockResolvedValueOnce(
          response(
            new ReadableStream({
              start(controller) {
                controller.error(new Error("connection lost"));
              },
            }),
          ),
        );
      await expect(
        streamPromptRefine(
          context,
          { ...settings, mode: "direct", apiKey: "fixture" },
          { onDelta },
        ),
      ).rejects.toThrow();
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(fetchMock.mock.calls[0]?.[0]).toBe("https://example.invalid/v1/chat/completions");
      expect(onDelta).not.toHaveBeenCalled();
    },
  );

  it("does not dispatch an already cancelled request", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      streamPromptRefine(context, settings, { onDelta, signal: controller.signal }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("cancels inside onDelta before later events in the same chunk", async () => {
    const controller = new AbortController();
    fetchMock.mockResolvedValueOnce(response(text + text + done));
    onDelta.mockImplementationOnce(() => controller.abort());
    await expect(
      streamPromptRefine(context, settings, { onDelta, signal: controller.signal }),
    ).rejects.toThrow();
    expect(onDelta).toHaveBeenCalledOnce();
  });

  it.each(["headers", "reader"] as const)(
    "times out waiting for %s even if the transport ignores abort",
    async (stage) => {
      vi.useFakeTimers();
      let resolve!: (response: Response) => void;
      const cancel = vi.fn();
      if (stage === "headers")
        fetchMock.mockReturnValueOnce(
          new Promise((accept) => {
            resolve = accept;
          }),
        );
      else fetchMock.mockResolvedValueOnce(response(new ReadableStream({ cancel })));
      const result = streamPromptRefine(context, settings, {
        onDelta,
        timeoutMs: 20,
        locale: "en-US",
      });
      const failure = expect(result).rejects.toThrow(/time/i);
      await vi.advanceTimersByTimeAsync(21);
      expect(fetchMock.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
      if (stage === "headers") resolve(response(text + done));
      else expect(cancel).toHaveBeenCalledOnce();
      await failure;
      expect(onDelta).not.toHaveBeenCalled();
      expect(fetchMock).toHaveBeenCalledOnce();
      expect(vi.getTimerCount()).toBe(0);
    },
  );
});

describe("controlled desktop response", () => {
  it.each([
    [200, " 白鸽 "],
    [502, "wrong"],
    [200, " "],
  ] as const)("checks status %i and content %s", async (status, content) => {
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
  const request = vi.fn(
    () =>
      new Promise<DesktopAiRefineResponse>((resolve) => {
        finish = resolve;
      }),
  );
  const adapter: DesktopAiRefineAdapter = {
    isAvailable: async () => true,
    request,
  };
  const result = requestDesktopPromptRefine(context, settings, adapter, {
    onDelta,
    signal: controller.signal,
    timeoutMs: 50,
  });
  const failure = expect(result).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledOnce();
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

describe("text refinement preview and completion", () => {
  it.each(["direct", "proxy"] as const)(
    "accepts a single %s JSON response and reports completion",
    async (mode) => {
      const onCompletion = vi.fn();
      const ai = { ...settings, mode, protocol: "json" as const, apiKey: "dummy-key" };
      fetchMock.mockResolvedValueOnce(
        Response.json({
          choices: [{ finish_reason: "stop", message: { content: "3只白鸽飞过9号门" } }],
        }),
      );
      const output = await streamPromptRefine(context, ai, { onDelta, onCompletion });
      expect(output).toBe("3只白鸽飞过9号门");
      expect(onCompletion).toHaveBeenCalledWith("reported");
      expect(onDelta).toHaveBeenCalledWith(output, output);
      expect(fetchMock).toHaveBeenCalledOnce();
      const options = fetchMock.mock.calls[0]?.[1];
      expect(options?.redirect).toBe("error");
      if (typeof options?.body !== "string") throw new Error("Expected a JSON body");
      expect(JSON.parse(options.body)).toMatchObject({ stream: false });
      expect(options.body).not.toContain(ai.apiKey);
    },
  );

  it("labels a complete stream without a finish signal for manual review", async () => {
    const onCompletion = vi.fn();
    fetchMock.mockResolvedValueOnce(response(text + done));
    await expect(streamPromptRefine(context, settings, { onDelta, onCompletion })).resolves.toBe(
      "白鸽",
    );
    expect(onCompletion).toHaveBeenCalledWith("unreported");
  });

  it("rejects unknown service status even with a terminator", async () => {
    fetchMock.mockResolvedValueOnce(
      response('data: {"status":"stalled","delta":"白鸽"}\n\n' + done),
    );
    await expect(streamPromptRefine(context, settings, { onDelta })).rejects.toThrow();
    expect(onDelta).not.toHaveBeenCalled();
  });

  it.each(["/home/demo/shot.png", "https://assets.invalid/still?signature=demo", "api_key=demo"])(
    "stops a private note before dispatch %#",
    async (userNote) => {
      fetchMock.mockResolvedValueOnce(response(text + done));
      await expect(
        streamPromptRefine({ ...context, userNote }, settings, { onDelta }),
      ).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

it("never dispatches when cancellation happens during desktop availability checking", async () => {
  const controller = new AbortController();
  const request = vi.fn();
  const result = requestDesktopPromptRefine(
    context,
    settings,
    {
      isAvailable: async () => true,
      request,
    },
    { signal: controller.signal },
  );
  controller.abort();
  await expect(result).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
});

describe("single-dispatch boundary", () => {
  it.each(["direct", "proxy"] as const)(
    "uses the %s response type without a second request",
    async (mode) => {
      const ai = { ...settings, mode, apiKey: "demo-key" };
      const onCompletion = vi.fn();
      fetchMock.mockResolvedValueOnce(
        Response.json({ choices: [{ message: { content: "an answer" } }] }),
      );
      await expect(streamPromptRefine(context, ai, { onDelta, onCompletion })).resolves.toBe(
        "an answer",
      );
      expect(onCompletion).toHaveBeenLastCalledWith("unreported");
      expect(fetchMock).toHaveBeenCalledOnce();
      fetchMock.mockResolvedValueOnce(
        response('data: {"status":"completed","delta":"text"}\n\n' + done),
      );
      const result = await streamPromptRefine(
        context,
        { ...ai, protocol: "json" },
        { onDelta, onCompletion },
      );
      expect(result).toBe("text");
      expect(onCompletion).toHaveBeenLastCalledWith("reported");
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each([
    { status: "failed" },
    { status: "cancelled" },
    { status: "in_progress" },
    { status: "unrecognized" },
    { incomplete_details: {} },
    { error: { message: "secret" } },
    { type: "response.refusal.done" },
    { finish_reason: "content_filter" },
  ])("drops failed JSON before any preview or completion callback %#", async (extra) => {
    const onCompletion = vi.fn();
    fetchMock.mockResolvedValueOnce(
      Response.json({
        choices: [{ message: { content: "creative text" }, finish_reason: "stop" }],
        ...extra,
      }),
    );
    await expect(
      streamPromptRefine(context, settings, { onDelta, onCompletion }),
    ).rejects.toThrow();
    expect(onCompletion).not.toHaveBeenCalled();
    expect(onDelta).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("emits neither text nor a private diagnostic when a read fails after a valid JSON prefix", async () => {
    const onCompletion = vi.fn();
    let sent = false;
    fetchMock.mockResolvedValueOnce(
      new Response(
        new ReadableStream<Uint8Array>({
          pull(controller) {
            if (sent) controller.error(new Error("private-error-value"));
            else {
              controller.enqueue(encoder.encode('{"choices":[{"message":{"content":"text"}}]}'));
              sent = true;
            }
          },
        }),
        { headers: { "Content-Type": "application/json" } },
      ),
    );
    await expect(
      streamPromptRefine(context, settings, { onDelta, onCompletion }),
    ).rejects.not.toThrow("private-error-value");
    expect(onDelta).not.toHaveBeenCalled();
    expect(onCompletion).not.toHaveBeenCalled();
  });

  it.each([
    "file:///tmp/never-read",
    String.raw`C:\Private\work\test.txt`,
    String.raw`\\share\test`,
    "../../art/scene",
    "blob:https://offline.invalid/id",
    "data:image/png;base64,DUMMY",
    "s3://local/notes",
    "still.jpeg",
    "https://example.invalid/asset?token=hello",
    "Bearer synthetic",
    "sk-placeholder",
    "password=example",
    "API Key: dummy-value",
  ])("locates unsafe content in user notes before either Web or IPC %#", async (userNote) => {
    const ctx = { ...context, userNote, language: "en" as const };
    const preview = previewRefineMessages(
      buildDirectorRefineMessages(ctx),
      settings,
      "en-US",
      false,
    );
    expect(preview.issue).toMatch(/Notes.*line/);
    expect(JSON.stringify(preview)).not.toContain(userNote);
    const adapter = { request: vi.fn(), isAvailable: vi.fn(async () => true) };
    await expect(requestDesktopPromptRefine(ctx, settings, adapter)).rejects.toThrow();
    await expect(streamPromptRefine(ctx, settings, { onDelta })).rejects.toThrow();
    expect(adapter.isAvailable).not.toHaveBeenCalled();
    expect(adapter.request).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("matches the final system and user messages exactly while keeping credentials out of the preview", async () => {
    const ctx = {
      ...context,
      baselinePrompt: "3只白鸽停在9号门",
      protectedText: "对白「3只」",
      targetModelVersion: "4.0",
    };
    const ai = { ...settings, apiKey: "demo-value" };
    const preview = previewRefineMessages(buildDirectorRefineMessages(ctx), ai, "zh-CN", false);
    expect(preview.issue).toBeUndefined();
    expect(preview.protocol).toBe("sse");
    expect(preview.endpoint).toContain(settings.proxyEndpoint);
    expect(preview.userPrompt).toContain(ctx.protectedText);
    expect(preview.userPrompt).toContain(ctx.targetModelVersion);
    expect(preview.userPrompt).toContain(ctx.baselinePrompt);
    expect(JSON.stringify(preview)).not.toContain(ai.apiKey);
    fetchMock.mockResolvedValueOnce(response(text + done));
    await streamPromptRefine(ctx, ai, { onDelta });
    const raw = fetchMock.mock.calls[0]?.[1]?.body;
    if (typeof raw !== "string") throw new Error("Expected JSON");
    const body = JSON.parse(raw);
    expect(body).toMatchObject({
      systemPrompt: preview.systemPrompt,
      userPrompt: preview.userPrompt,
    });
    expect(body.stream).toBeUndefined();
  });

  it.each(["missing", "throws", "available"] as const)(
    "checks the simulated native key (%s) without using a browser key",
    async (state) => {
      const keychain = {
        hasApiKey: vi.fn(async () => {
          if (state === "throws") throw new Error("PRIVATE");
          return state === "available";
        }),
      };
      const adapter = {
        isAvailable: async () => true,
        request: vi.fn(async () => ({ content: "responded", status: 200, model: "fixture" })),
      };
      vi.stubGlobal("window", {
        __ZSX_PLATFORM_BRIDGE__: { isDesktopNative: true, keychain, aiRefine: adapter },
      });
      const ai = { ...settings, apiKey: "legacy-key", protocol: "sse" as const };
      const onCompletion = vi.fn();
      const result = requestDesktopPromptRefine(context, ai, adapter, { onCompletion });
      if (state === "available") {
        await expect(result).resolves.toBe("responded");
        expect(adapter.request).toHaveBeenCalledOnce();
        expect(JSON.stringify(adapter.request.mock.calls)).not.toContain(ai.apiKey);
        expect(onCompletion).toHaveBeenCalledWith("unreported");
      } else {
        await expect(result).rejects.not.toThrow("PRIVATE");
        expect(adapter.request).not.toHaveBeenCalled();
        expect(onCompletion).not.toHaveBeenCalled();
      }
      expect(keychain.hasApiKey).toHaveBeenCalledWith("ai_refine");
      await expect(streamPromptRefine(context, ai, { onDelta })).rejects.toThrow();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});

describe("explicit final state and text-only preview", () => {
  it.each([
    'data: {"status":"completed","delta":"prefix"}\n\ndata: {"status":"in_progress","delta":"tail"}\n\n',
    'data: {"choices":[{"message":{"content":"reviewed"}}],"delta":"unrelated"}\n\n',
  ])("rejects an ambiguous or unfinished final event %#", async (events) => {
    const onCompletion = vi.fn();
    fetchMock.mockResolvedValueOnce(response(events + done));
    await expect(
      streamPromptRefine(context, settings, { onDelta, onCompletion }),
    ).rejects.toThrow();
    expect(onCompletion).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it("rejects a JSON message paired with an explicitly failed delta", async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({
        choices: [
          { message: { content: "valid" }, delta: { refusal: "declined" }, finish_reason: "stop" },
        ],
      }),
    );
    await expect(streamPromptRefine(context, settings, { onDelta })).rejects.toThrow();
    expect(onDelta).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it.each([
    "3只猫/9号门",
    "站牌上写着 2027/01/01",
    "脸部/双手/衣摆都在焦内",
    "Three cats / door number nine",
    "A blue sign with metadata:label",
  ])("keeps ordinary punctuation intact %#", (userNote) => {
    const messages = buildDirectorRefineMessages({ ...context, userNote });
    const preview = previewRefineMessages(messages, settings, "zh-CN", false);
    expect(preview.issue).toBeUndefined();
    expect(preview.userPrompt).toContain(userNote);
  });

  it.each([
    "密钥：测试用的占位文字",
    "请按这份文件./draft.txt调整",
    "查看项目 samples/notes.txt 后改写",
    "在画面中央标注路径/opt/shot/draft",
    "token='example'",
    "备注中有一个 URI：mailto:example@offline.invalid",
  ])("stops privately identifying text inside a sentence %#", async (userNote) => {
    await expect(
      streamPromptRefine({ ...context, userNote }, settings, { onDelta }),
    ).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    { directBaseUrl: "https://text.invalid/sk-fake-secret" },
    { proxyEndpoint: "/api/sk-fake-secret/refine" },
    { proxyEndpoint: "//text.invalid/query" },
    { model: "sk-fake-secret" },
  ])("never displays credentials in the destination or model %#", async (change) => {
    const ai = { ...settings, ...change };
    const preview = previewRefineMessages(buildDirectorRefineMessages(context), ai, "en-US", false);
    expect(preview.issue).toBeTruthy();
    expect(JSON.stringify(preview)).not.toContain("sk-fake-secret");
    await expect(streamPromptRefine(context, ai, { onDelta })).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

it("allows an in-progress SSE part only before a reported final state", async () => {
  const first = 'data: {"status":"in_progress","delta":"猫"}\n\n';
  const last = 'data: {"status":"completed","delta":"进门"}\n\n';
  fetchMock
    .mockResolvedValueOnce(response(first + last + done))
    .mockResolvedValueOnce(response(first + done));
  const onCompletion = vi.fn();
  await expect(streamPromptRefine(context, settings, { onDelta, onCompletion })).resolves.toBe(
    "猫进门",
  );
  await expect(streamPromptRefine(context, settings, { onDelta, onCompletion })).rejects.toThrow();
  expect(onCompletion).toHaveBeenCalledExactlyOnceWith("reported");
});
