import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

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

/**
 * Local Vite dev middleware implementing Mode 3 proxy endpoint (`POST /api/ai/refine`)
 * that relays SSE streams cleanly to an OpenAI-compatible upstream without browser CORS friction.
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

        let body: Record<string, unknown>;
        try {
          body = await readJsonBody(req);
        } catch (err) {
          sendJsonError(res, 400, err instanceof Error ? err.message : "Invalid request body");
          return;
        }

        const headerKey = req.headers["x-zsx-api-key"];
        const apiKey =
          (typeof headerKey === "string" ? headerKey.trim() : "") ||
          process.env["ZSX_AI_API_KEY"]?.trim() ||
          "";

        if (!apiKey) {
          sendJsonError(
            res,
            400,
            "缺少 AI API Key：请在「工作台设置 → AI 导演润色」填写 Key，或在开发终端设置环境变量 ZSX_AI_API_KEY。",
          );
          return;
        }

        const rawBaseUrl =
          (typeof body["upstreamBaseUrl"] === "string" && body["upstreamBaseUrl"].trim()) ||
          process.env["ZSX_AI_BASE_URL"]?.trim() ||
          "https://api.openai.com/v1";

        let parsedUpstream: URL;
        try {
          parsedUpstream = new URL(rawBaseUrl);
          if (parsedUpstream.protocol !== "http:" && parsedUpstream.protocol !== "https:") {
            throw new Error("Unsupported protocol");
          }
        } catch {
          sendJsonError(res, 400, `Invalid upstreamBaseUrl: ${rawBaseUrl}`);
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

        const targetUrl = `${parsedUpstream.toString().replace(/\/+$/, "")}/chat/completions`;
        const abortController = new AbortController();
        res.on("close", () => abortController.abort());

        try {
          const upstreamRes = await fetch(targetUrl, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              stream: true,
              temperature: 0.4,
              messages: [
                ...(systemPrompt ? [{ role: "system", content: systemPrompt }] : []),
                { role: "user", content: userPrompt },
              ],
            }),
            signal: abortController.signal,
          });

          if (!upstreamRes.ok || !upstreamRes.body) {
            const errBody = await upstreamRes.text().catch(() => "");
            sendJsonError(
              res,
              upstreamRes.status || 502,
              errBody.trim() || `Upstream AI service returned HTTP ${upstreamRes.status}`,
            );
            return;
          }

          res.statusCode = 200;
          res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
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
        } catch (err) {
          if (abortController.signal.aborted) {
            res.end();
            return;
          }
          sendJsonError(
            res,
            502,
            err instanceof Error ? err.message : "Failed to connect to upstream AI endpoint",
          );
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), localLexiconDevPlugin(), aiRefineDevProxyPlugin()],
  build: {
    outDir: "dist/app",
    emptyOutDir: true,
  },
});
