import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { AdtApiProblemError } from "@adt/api-client";
import { compileStagePrompt, evaluateStage, runPreflight } from "@adt/core";
import { callGatewayWithFallback, formatApiError } from "../src/lib/api.js";
import { COMMERCIAL_PLATFORM_MAP_2026_11 } from "@adt/platform-maps";
import { validateCard } from "@adt/schema";
import { describe, expect, it } from "vitest";
import {
  COMMERCIAL_ASSETS_BY_ID,
  COMMERCIAL_CARDS,
  W8_SEED_PACKS,
  createCommercialStage,
} from "../src/data/platform-seed.js";

const execFileAsync = promisify(execFile);
const APP_ROOT = path.resolve(import.meta.dirname, "..");

describe("@adt/web commercial portal", () => {
  it("validates newly added body/motion/expression/prop cards & passes preflight cleanly for default shots", () => {
    const newTypes = new Set(["body", "motion", "expression", "prop"]);
    for (const card of COMMERCIAL_CARDS.filter((c) => newTypes.has(c.type))) {
      expect(validateCard(card).ok, `invalid card ${card.id}: ${JSON.stringify(validateCard(card))}`).toBe(true);
    }
    for (const charId of ["adt:character:xiaoman:1", "adt:character:elder-lin:1", "adt:character:palace-lady-01:1"]) {
      const pf = runPreflight(createCommercialStage(charId), COMMERCIAL_ASSETS_BY_ID);
      expect(pf.ok, `preflight failed for ${charId}: ${JSON.stringify(pf.errors)}`).toBe(true);
    }
    expect(COMMERCIAL_CARDS.some((c) => c.type === "expression")).toBe(true);
    expect(COMMERCIAL_CARDS.some((c) => c.type === "prop")).toBe(true);
    expect(COMMERCIAL_CARDS.some((c) => c.type === "motion")).toBe(true);
  });

  it("compiles Vidu / Seedance prompts from @adt/platform-maps & keeps W8 seed packs ready", () => {
    expect(W8_SEED_PACKS).toHaveLength(3);
    const stage = createCommercialStage("adt:character:palace-lady-01:1");
    const derived = evaluateStage(stage);
    const vidu = compileStagePrompt(stage, derived, COMMERCIAL_ASSETS_BY_ID, {
      platform: "vidu",
      vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
    });
    expect(vidu.en).toContain("zoom in");
    expect(vidu.zh).toContain("24岁东亚古典女子");

    // Single-frame home preview avoids phantom KFn reverse motion when wheel-zooming closer
    const homeSingleFrame = {
      ...stage,
      camera: {
        ...stage.camera,
        keyframes: [{ ...stage.camera.keyframes[0], pos: [0, 1.35, -1.2] as [number, number, number] }],
      },
    };
    const homeDerived = evaluateStage(homeSingleFrame);
    const homePrompt = compileStagePrompt(homeSingleFrame, homeDerived, COMMERCIAL_ASSETS_BY_ID, {
      platform: "general",
    });
    expect(homePrompt.zh).toContain("固定机位");
    expect(homePrompt.zh).not.toContain("拉远");

    const lockedOut = compileStagePrompt(
      { ...stage, prompt_locks: { camera: true } },
      derived,
      COMMERCIAL_ASSETS_BY_ID,
      {
        platform: "kling",
        vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
        lockedSegments: { camera: { zh: "锁定机位测试", en: "locked camera test" } },
      },
    );
    expect(lockedOut.zh).toContain("锁定机位测试");
    expect(lockedOut.en).toContain("locked camera test");
  });

  it("builds production bundle cleanly and renders in real headless Chrome", async () => {
    const distDir = path.join(APP_ROOT, "dist");
    expect(fs.existsSync(path.join(distDir, "index.html"))).toBe(true);

    const assetsDir = path.join(distDir, "assets");
    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
    expect(jsFiles.length).toBeGreaterThan(0);

    const chromeBin = "/usr/bin/google-chrome";
    if (!fs.existsSync(chromeBin)) return;

    const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "adt-web-chrome-"));
    const mimeByExt: Record<string, string> = {
      ".html": "text/html; charset=utf-8",
      ".js": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
    };
    const server = http.createServer((req, res) => {
      const reqPath = (req.url ?? "/").split("?")[0];
      if (reqPath === "/favicon.ico") {
        res.writeHead(204, { Connection: "close" });
        res.end();
        return;
      }
      const targetRel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
      const targetPath = path.resolve(distDir, targetRel);
      if (!targetPath.startsWith(distDir) || !fs.existsSync(targetPath)) {
        res.writeHead(404, { Connection: "close" });
        res.end("Not Found");
        return;
      }
      res.writeHead(200, {
        "Content-Type": mimeByExt[path.extname(targetPath)] ?? "application/octet-stream",
        Connection: "close",
      });
      res.end(fs.readFileSync(targetPath));
    });

    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as { port: number };
      const { stdout: dom, stderr } = await execFileAsync(
        chromeBin,
        [
          "--headless=new",
          "--no-sandbox",
          "--disable-dev-shm-usage",
          "--disable-gpu",
          "--disable-extensions",
          "--disable-sync",
          "--mute-audio",
          "--no-proxy-server",
          "--disable-background-networking",
          "--no-first-run",
          "--virtual-time-budget=1500",
          `--user-data-dir=${tmpProfile}`,
          "--dump-dom",
          `http://127.0.0.1:${addr.port}/`,
        ],
        {
          encoding: "utf8",
          timeout: 45000,
          killSignal: "SIGKILL",
          env: { PATH: process.env.PATH, HOME: process.env.HOME },
        },
      );
      expect(dom.length, `Chrome returned empty DOM. stderr: ${stderr}`).toBeGreaterThan(0);
      expect(dom).toContain("众生相 ADT 商业模板与 API 平台");
      expect(dom).toContain("44 格人物维度覆盖率热力图");
      expect(dom).toContain("参考图拆解(Pro)");
      expect(dom).toContain("质检与投诉后台");
      expect(dom).toContain("无限分镜画布");
      expect(dom).toContain("首页角色实时白模预览画布");
    } finally {
      server.closeAllConnections?.();
      server.close();
      fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 60000);

  it("falls back cleanly when no gateway URL is configured and formats RFC 9457 errors", async () => {
    const res = await callGatewayWithFallback(
      async () => ({ ok: true }),
      () => ({ ok: false, mode: "offline-sim" }),
    );
    expect(res.source).toBe("offline-sim");
    expect(res.data).toEqual({ ok: false, mode: "offline-sim" });

    const err = new AdtApiProblemError({
      type: "biometric-forbidden",
      title: "Facial Biometric Extraction Forbidden",
      status: 422,
      detail: "RSK-BIO-01 prohibits extracting facial identity vectors.",
      rule_code: "BIO_ERR_FACE_EMBEDDING_FORBIDDEN",
    });
    expect(formatApiError(err)).toContain("[BIO_ERR_FACE_EMBEDDING_FORBIDDEN]");
  });
});
