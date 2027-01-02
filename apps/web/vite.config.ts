import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import {
  mergeLocalWithStarterBundle,
  validateAndParseLexiconBundle,
} from "./src/data/starter-lexicon.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_GENERATED_DIR = path.resolve(__dirname, "..", "..", "data", "generated");
const MAX_AI_BODY_BYTES = 256 * 1024;

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    req.on("data", (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > MAX_AI_BODY_BYTES) {
        reject(new Error("Request body exceeds 256KB limit"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8");
        const parsed: unknown = raw.trim().length > 0 ? JSON.parse(raw) : {};
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          reject(new Error("Invalid JSON payload"));
          return;
        }
        resolve(parsed as Record<string, unknown>);
      } catch (err) {
        reject(err instanceof Error ? err : new Error("Invalid JSON body"));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

function sendJsonError(res: ServerResponse, status: number, message: string): void {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ error: message }));
}

function localLexiconDevPlugin(): Plugin {
  return {
    name: "zsx-local-lexicon-dev-middleware",
    configureServer(server) {
      server.middlewares.use("/__zsx_local_lexicon.json", (_req, res) => {
        const files = ["elements.json", "specs.json", "recipes.json", "models.json"] as const;
        const paths = files.map((file) => path.join(LOCAL_GENERATED_DIR, file));
        if (!paths.every((p) => existsSync(p))) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify({ error: "Local generated lexicon not available" }));
          return;
        }

        try {
          const [elementsRaw, specsRaw, recipesRaw, modelsRaw] = paths.map((p) =>
            readFileSync(p, "utf8"),
          );
          const payload = JSON.stringify({
            elements: JSON.parse(elementsRaw ?? "[]"),
            specs: JSON.parse(specsRaw ?? "[]"),
            recipes: JSON.parse(recipesRaw ?? "[]"),
            models: JSON.parse(modelsRaw ?? "[]"),
          });
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(payload);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : "Failed to read local lexicon",
            }),
          );
        }
      });
    },
  };
}

const LOCAL_LEXICON_FILES = ["elements.json", "specs.json", "recipes.json", "models.json"] as const;

/**
 * Reads `data/generated/*.json`, merges missing starter demo entries and returns the
 * production static lexicon artifact payload. Returns null when generated data is absent.
 */
function buildStaticLexiconPayload(): string | null {
  const paths = LOCAL_LEXICON_FILES.map((file) => path.join(LOCAL_GENERATED_DIR, file));
  if (!paths.every((p) => existsSync(p))) {
    return null;
  }
  const [elementsRaw, specsRaw, recipesRaw, modelsRaw] = paths.map((p) =>
    readFileSync(p, "utf8"),
  );
  const raw = {
    elements: JSON.parse(elementsRaw ?? "[]"),
    specs: JSON.parse(specsRaw ?? "[]"),
    recipes: JSON.parse(recipesRaw ?? "[]"),
    models: JSON.parse(modelsRaw ?? "[]"),
  };
  const parsed = validateAndParseLexiconBundle(raw);
  if (!parsed.ok) {
    throw new Error(`Local generated lexicon is invalid: ${parsed.error}`);
  }
  const merged = mergeLocalWithStarterBundle(parsed.bundle);
  const reportPath = path.join(LOCAL_GENERATED_DIR, "merge_report.json");
  let version = "0.1.0";
  let generatedAt: string | undefined;
  if (existsSync(reportPath)) {
    try {
      const report = JSON.parse(readFileSync(reportPath, "utf8")) as {
        version?: unknown;
        generatedAt?: unknown;
      };
      if (typeof report.version === "string" && report.version.trim()) {
        version = report.version.trim();
      }
      if (typeof report.generatedAt === "string" && report.generatedAt.trim()) {
        generatedAt = report.generatedAt.trim();
      }
    } catch {
      // merge_report is optional metadata; keep defaults when unreadable.
    }
  }
  return JSON.stringify({
    source: "local",
    version,
    ...(generatedAt !== undefined ? { generatedAt } : {}),
    bundle: merged,
  });
}

function localLexiconBuildPlugin(): Plugin {
  return {
    name: "zsx-local-lexicon-build-asset",
    apply: "build",
    generateBundle() {
      const payload = buildStaticLexiconPayload();
      if (!payload) {
        this.warn(
          `data/generated lexicon not found at ${LOCAL_GENERATED_DIR}; production build will fall back to the 37-element starter lexicon.`,
        );
        return;
      }
      this.emitFile({
        type: "asset",
        fileName: "__zsx_local_lexicon.json",
        source: payload,
      });
    },
  };
}

function isDisallowedCustomUpstreamHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower === "127.0.0.1" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local")
  ) {
    return true;
  }
  if (
    lower.startsWith("127.") ||
    lower.startsWith("10.") ||
    lower.startsWith("192.168.") ||
    lower.startsWith("169.254.")
  ) {
    return true;
  }
  const m172 = /^172\.(\d{1,3})\./.exec(lower);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) {
    return true;
  }
  if (/^(?:fc|fd|fe80):/i.test(lower)) {
    return true;
  }
  return false;
}

function isAllowedSameOriginHeader(originHeader: string | undefined, hostHeader: string | undefined): boolean {
  if (!originHeader) {
    return true;
  }
  try {
    const parsedOrigin = new URL(originHeader);
    if (hostHeader && parsedOrigin.host === hostHeader) {
      return true;
    }
    return (
      parsedOrigin.hostname === "localhost" ||
      parsedOrigin.hostname === "127.0.0.1" ||
      parsedOrigin.hostname === "[::1]"
    );
  } catch {
    return false;
  }
}

/**
 * Local Vite dev middleware implementing Mode 3 proxy endpoint (`POST /api/ai/refine`)
 * that relays one JSON or SSE response from the configured OpenAI-compatible upstream.
 */
function aiRefineDevProxyPlugin(): Plugin {
  return {
    name: "zsx-ai-refine-dev-proxy",
    configureServer(server) {
      server.middlewares.use("/api/ai/refine", async (req, res) => {
        if (req.method !== "POST") {
          sendJsonError(res, 405, "Method Not Allowed (expected POST)");
          return;
        }

        const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : undefined;
        const hostHeader = typeof req.headers.host === "string" ? req.headers.host : undefined;
        if (!isAllowedSameOriginHeader(originHeader, hostHeader)) {
          sendJsonError(res, 403, "Forbidden cross-origin request to dev AI proxy");
          return;
        }

        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch {
          sendJsonError(res, 400, "Invalid request body");
          return;
        }

        const headerKey = req.headers["x-zsx-api-key"];
        const clientApiKey = typeof headerKey === "string" ? headerKey.trim() : "";
        const serverEnvApiKey = process.env["ZSX_AI_API_KEY"]?.trim() || "";
        const apiKey = clientApiKey || serverEnvApiKey;

        if (!apiKey) {
          sendJsonError(
            res,
            400,
            "缺少 AI API Key：请在「工作台设置 → AI 导演润色」填写 Key，或在开发终端设置环境变量 ZSX_AI_API_KEY。",
          );
          return;
        }

        const configuredServerBaseUrl =
          process.env["ZSX_AI_BASE_URL"]?.trim() || "https://api.openai.com/v1";
        const requestedBaseUrl =
          typeof body["upstreamBaseUrl"] === "string" ? body["upstreamBaseUrl"].trim() : "";

        // Never transmit server env ZSX_AI_API_KEY to an arbitrary caller-supplied upstreamBaseUrl
        const usingServerEnvKey = !clientApiKey && Boolean(serverEnvApiKey);
        if (
          usingServerEnvKey &&
          requestedBaseUrl &&
          requestedBaseUrl.replace(/\/+$/, "") !== configuredServerBaseUrl.replace(/\/+$/, "")
        ) {
          sendJsonError(
            res,
            403,
            "Custom upstreamBaseUrl requires an explicit client x-zsx-api-key header (server ZSX_AI_API_KEY is locked to ZSX_AI_BASE_URL).",
          );
          return;
        }

        const rawBaseUrl = usingServerEnvKey
          ? configuredServerBaseUrl
          : requestedBaseUrl || configuredServerBaseUrl;

        let parsedUpstream: URL;
        try {
          parsedUpstream = new URL(rawBaseUrl);
          if (parsedUpstream.protocol !== "http:" && parsedUpstream.protocol !== "https:") {
            throw new Error("Unsupported protocol");
          }
        } catch {
          sendJsonError(res, 400, "Invalid upstreamBaseUrl");
          return;
        }

        const isServerConfiguredHost = (() => {
          try {
            return new URL(configuredServerBaseUrl).host === parsedUpstream.host;
          } catch {
            return false;
          }
        })();

        if (!isServerConfiguredHost && isDisallowedCustomUpstreamHost(parsedUpstream.hostname)) {
          sendJsonError(
            res,
            403,
            "Custom upstreamBaseUrl cannot target loopback, link-local, or private network addresses.",
          );
          return;
        }

        const model =
          (typeof body["model"] === "string" && body["model"].trim()) ||
          process.env["ZSX_AI_MODEL"]?.trim() ||
          "gpt-4o-mini";
        const systemPrompt =
          typeof body["systemPrompt"] === "string" ? body["systemPrompt"] : "";
        const userPrompt = typeof body["userPrompt"] === "string" ? body["userPrompt"] : "";

        if (!userPrompt.trim()) {
          sendJsonError(res, 400, "Missing userPrompt for refinement");
          return;
        }

        const stream = body["stream"] === undefined ? true : body["stream"];
        if (typeof stream !== "boolean") {
          sendJsonError(res, 400, "Expected a boolean stream flag");
          return;
        }
        const targetUrl = `${parsedUpstream.toString().replace(/\/+$/, "")}/chat/completions`;
        const abortController = new AbortController();
        res.on("close", () => abortController.abort());

        try {
          const upstreamRes = await fetch(targetUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: stream ? "text/event-stream" : "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              stream,
              temperature: 0.4,
              messages: [
                ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
                { role: "user", content: userPrompt },
              ],
            }),
            signal: abortController.signal,
            redirect: "error",
          });

          if (!upstreamRes.ok || !upstreamRes.body) {
            void upstreamRes.body?.cancel().catch(() => {});
            sendJsonError(
              res,
              upstreamRes.status >= 400 ? upstreamRes.status : 502,
              "Upstream AI request failed",
            );
            return;
          }

          // The response determines the decoder. Do not turn JSON into an unfinished event stream.
          const type = upstreamRes.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
          const streaming =
            type === "text/event-stream" || (stream && (!type || type === "text/plain"));
          res.statusCode = upstreamRes.status;
          res.setHeader(
            "Content-Type",
            streaming ? "text/event-stream; charset=utf-8" : "application/json; charset=utf-8",
          );
          res.setHeader("Cache-Control", "no-cache, no-transform");
          res.setHeader("Connection", "keep-alive");

          const reader = upstreamRes.body.getReader();
          while (true) {
            const { done, value } = await reader.read();
            if (done) {
              break;
            }
            if (value) {
              res.write(Buffer.from(value));
            }
          }
          res.end();
        } catch {
          if (abortController.signal.aborted) return;
          // A failed read must not look like successful EOF after a valid JSON prefix.
          if (res.headersSent) res.destroy();
          else sendJsonError(res, 502, "Failed to connect to upstream AI endpoint");
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    localLexiconDevPlugin(),
    localLexiconBuildPlugin(),
    aiRefineDevProxyPlugin(),
  ],
  build: {
    outDir: "dist/app",
    emptyOutDir: true,
    rollupOptions: {
      // Keep the hosted workbench split. The offline regression fixture must work over file://.
      output: process.env["ZSX_STANDALONE"] === "1" ? { inlineDynamicImports: true } : {
        manualChunks(id) {
          if (
            id.includes("node_modules/three") ||
            id.includes("@pixiv/three-vrm") ||
            id.includes("@react-three/")
          ) {
            return undefined;
          }
          if (
            id.includes("node_modules/@xyflow/") ||
            id.includes("node_modules/@dnd-kit/")
          ) {
            return undefined;
          }
          if (
            id.includes("node_modules/zod") ||
            id.includes("/packages/spec/") ||
            id.includes("/packages/lexicon/") ||
            id.includes("/packages/compiler/") ||
            id.includes("/packages/camera/")
          ) {
            return "zsx-core";
          }
          if (
            id.includes("node_modules/react/") ||
            id.includes("node_modules/react-dom/") ||
            id.includes("node_modules/scheduler/") ||
            id.includes("node_modules/@radix-ui/") ||
            id.includes("node_modules/i18next") ||
            id.includes("node_modules/react-i18next") ||
            id.includes("node_modules/lucide-react")
          ) {
            return "vendor-ui";
          }
          return undefined;
        },
      },
    },
  },
});
