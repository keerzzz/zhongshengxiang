import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import config from "../vite.config.js";
import { runReverseInference } from "./utils/reverse-inference.js";
import { DEFAULT_AI_REFINE_SETTINGS } from "./utils/user-settings.js";

const upstream = vi.fn<typeof fetch>();
const base = "https://text.invalid/v1";

beforeEach(() => {
  vi.stubGlobal("fetch", upstream.mockReset());
  vi.stubEnv("ZSX_AI_API_KEY", "dummy-server-key");
  vi.stubEnv("ZSX_AI_BASE_URL", base);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

// Exercise the configured middleware in memory. Neither Vite nor a network server is started.
async function post(body: Record<string, unknown>, clientKey?: string) {
  const req = Object.assign(
    Readable.from([Buffer.from(JSON.stringify({ userPrompt: "warm light", ...body }))]),
    {
      method: "POST",
      headers: { "x-zsx-api-key": clientKey },
    },
  );
  const headers = new Headers();
  const output: Buffer[] = [];
  const res = Object.assign(new EventEmitter(), {
    statusCode: 200,
    headersSent: false,
    destroyed: false,
    destroy() {
      this.destroyed = true;
    },
    setHeader: (name: string, value: string) => headers.set(name, value),
    write(chunk: Buffer) {
      this.headersSent = true;
      output.push(chunk);
    },
    end(data?: string) {
      if (data) output.push(Buffer.from(data));
    },
  });
  const use = vi.fn();
  const plugin = config.plugins?.find(
    (entry) =>
      entry &&
      typeof entry === "object" &&
      "name" in entry &&
      entry.name === "zsx-ai-refine-dev-proxy",
  );
  if (
    !plugin ||
    typeof plugin !== "object" ||
    !("configureServer" in plugin) ||
    typeof plugin.configureServer !== "function"
  )
    throw new Error("Missing refinement proxy");
  Reflect.apply(plugin.configureServer, plugin, [{ middlewares: { use } }]);
  const route = use.mock.calls.find(([path]) => path === "/api/ai/refine")?.[1];
  await route(req, res);
  return {
    status: res.statusCode,
    type: headers.get("content-type"),
    output: Buffer.concat(output).toString("utf8"),
    destroyed: res.destroyed,
  };
}

it.each([true, false])(
  "forwards stream false and the actual JSON response (client key %s)",
  async (client) => {
    upstream.mockResolvedValueOnce(Response.json({ regions: [] }));
    const result = await post(
      { stream: false, upstreamBaseUrl: base },
      client ? "dummy-client-key" : undefined,
    );
    expect(upstream).toHaveBeenCalledOnce();
    const [url, options] = upstream.mock.calls[0]!;
    expect(url).toBe(base + "/chat/completions");
    if (typeof options?.body !== "string") throw new Error("Expected a JSON body");
    expect(JSON.parse(options.body)).toMatchObject({ stream: false });
    expect(options?.redirect).toBe("error");
    expect(new Headers(options?.headers).get("authorization")).toBe(
      client ? "Bearer dummy-client-key" : "Bearer dummy-server-key",
    );
    expect(result.type).toMatch(/^application\/json/);
    expect(result.output).toBe('{"regions":[]}');
  },
);

it("keeps streaming as the legacy default and preserves upstream SSE framing", async () => {
  const wire = 'data: {"delta":"rain"}\r\n\r\ndata: [DONE]\r\n\r\n';
  upstream.mockResolvedValueOnce(
    new Response(wire, { headers: { "Content-Type": "text/event-stream" } }),
  );
  const result = await post({});
  expect(upstream).toHaveBeenCalledOnce();
  const body = upstream.mock.calls[0]?.[1]?.body;
  if (typeof body !== "string") throw new Error("Expected a JSON body");
  expect(JSON.parse(body)).toMatchObject({ stream: true });
  expect(result.type).toMatch(/^text\/event-stream/);
  expect(result.output).toBe(wire);
});

it("keeps the server key on its configured upstream and rejects custom private hosts", async () => {
  expect((await post({ upstreamBaseUrl: "https://other.invalid" })).status).toBe(403);
  expect((await post({ upstreamBaseUrl: "http://127.0.0.1" }, "dummy-client-key")).status).toBe(
    403,
  );
  expect(upstream).not.toHaveBeenCalled();
});

it("does not echo a private upstream error", async () => {
  upstream.mockResolvedValueOnce(new Response("dummy-private-detail", { status: 401 }));
  const result = await post({ stream: false });
  expect(result.status).toBe(401);
  expect(result.output).not.toContain("dummy-private-detail");
  expect(upstream).toHaveBeenCalledOnce();
});

it("marks a read failure after valid JSON bytes as a broken response", async () => {
  let first = true;
  upstream.mockResolvedValueOnce(
    new Response(
      new ReadableStream<Uint8Array>({
        pull(controller) {
          if (first) {
            controller.enqueue(new TextEncoder().encode('{"regions":[]}'));
            first = false;
          } else controller.error(new Error("private upstream error"));
        },
      }),
      { headers: { "content-type": "application/json" } },
    ),
  );
  const result = await post({ stream: false });
  expect(result.destroyed).toBe(true);
  expect(result.output).not.toContain("private");
  expect(upstream).toHaveBeenCalledOnce();
});

it.each(["json", "sse"] as const)(
  "forwards the two %s region messages without adding requests or media",
  async (protocol) => {
    const aiSettings = {
      ...DEFAULT_AI_REFINE_SETTINGS,
      model: "mock",
      directBaseUrl: base,
      protocol,
    };
    const request = {
      observation: "OBSERVATION",
      baselinePrompt: "猫在雨巷",
      language: "zh" as const,
      aiSettings,
    };
    const response = (record: unknown) => {
      const chunk = JSON.stringify(record);
      const envelope = {
        choices: [
          {
            finish_reason: "stop",
            ...(protocol === "sse"
              ? { delta: { content: chunk } }
              : { message: { content: chunk } }),
          },
        ],
      };
      return protocol === "json"
        ? Response.json(envelope)
        : new Response("data: " + JSON.stringify(envelope) + "\n\ndata: [DONE]\n\n", {
            headers: { "content-type": "text/event-stream" },
          });
    };
    upstream
      .mockResolvedValueOnce(response({ regions: [], evidence: ["B_MARK"] }))
      .mockResolvedValueOnce(
        response({ changes: [{ field: "setting", before: "雨巷", after: "雪巷" }] }),
      );
    const proxy = vi.fn(async (body: string, headers: Headers) => {
      const result = await post(JSON.parse(body), headers.get("x-zsx-api-key") ?? undefined);
      return new Response(result.output, {
        status: result.status,
        headers: { "content-type": result.type! },
      });
    });
    const fakeTransport: typeof fetch = async (url, options) => {
      if (url === base + "/chat/completions") return upstream(url, options);
      if (url !== aiSettings.proxyEndpoint || typeof options?.body !== "string")
        throw new Error("Unexpected request");
      return proxy(options.body, new Headers(options.headers));
    };
    vi.stubGlobal("fetch", fakeTransport);
    const first = await runReverseInference(request);
    expect(first).toMatchObject({ ok: true, completion: "reported" });
    expect(proxy).toHaveBeenCalledOnce();
    expect(upstream).toHaveBeenCalledOnce();
    const second = await runReverseInference({
      ...request,
      mode: "refine",
      confirmedAnalysis: first.analysis,
    });
    expect(second).toMatchObject({
      ok: true,
      changes: [{ before: "雨巷", after: "雪巷", status: "pending" }],
    });
    expect(proxy).toHaveBeenCalledTimes(2);
    expect(upstream).toHaveBeenCalledTimes(2);
    for (const [index, [, options]] of upstream.mock.calls.entries()) {
      if (typeof options?.body !== "string") throw new Error("Missing text body");
      const sent = JSON.parse(options.body);
      const original = JSON.parse(proxy.mock.calls[index]![0]);
      expect(sent.stream).toBe(protocol === "sse");
      expect(sent.messages).toEqual([
        { role: "system", content: original.systemPrompt },
        { role: "user", content: original.userPrompt },
      ]);
      expect(sent.messages[1].content).toContain(index === 0 ? "OBSERVATION" : "B_MARK");
      expect(options.body).not.toMatch(/dummy-server-key|image_url|data:|file:|https?:/);
    }
  },
);

it.each([null, "false", 0])(
  "never changes an invalid protocol flag to streaming %#",
  async (stream) => {
    const result = await post({ stream });
    expect(result.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  },
);
