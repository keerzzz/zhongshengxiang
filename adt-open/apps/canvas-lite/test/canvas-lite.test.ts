import { execFile } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { decodeDepth16Pixels } from "@adt/canvas-engine";
import { compileStagePrompt, evaluateStage, runPreflight } from "@adt/core";
import { describe, expect, it } from "vitest";
import { ASSETS_BY_ID, OFFLINE_CARDS, createInitialStage } from "../src/data/free-v1-minimal.js";
import { build16BitDepthExport } from "../src/render/preview-channels.js";

const execFileAsync = promisify(execFile);
const APP_ROOT = path.resolve(import.meta.dirname, "..");

describe("@adt/canvas-lite offline studio", () => {
  it("validates offline free-v1 catalog with preflight & hides adult-only assets for minors", () => {
    const childStage = createInitialStage("adt:character:xiaoman:1");
    const pf = runPreflight(childStage, ASSETS_BY_ID);
    expect(pf.ok).toBe(true);

    const elderStage = createInitialStage("adt:character:elder-li:1");
    elderStage.scene.variant = "night_lamp";
    elderStage.props = [{ id: "adt:prop:wooden-cane:1", state: "held", attach_to: "A.rightHand" }];
    elderStage.actors[0] = {
      ...elderStage.actors[0],
      expression: "adt:expression:warm-smile:1",
      motion: { id: "adt:motion:gentle-stroll:1", time_offset_s: 0.6 },
    };
    const elderDerived = evaluateStage(elderStage);
    const elderPrompt = compileStagePrompt(elderStage, elderDerived, ASSETS_BY_ID, { platform: "general" });
    expect(elderPrompt.zh).toContain("75岁中国老年男性");
    expect(elderPrompt.zh).toContain("温和舒展的微笑");
    expect(elderPrompt.zh).toContain("灯笼微明夜色庭院");
    expect(elderPrompt.zh).toContain("右手拄深棕色木质老式拐杖");
    expect(OFFLINE_CARDS.some((c) => !c.rating.minor_safe)).toBe(true);
    expect(OFFLINE_CARDS.some((c) => c.type === "expression")).toBe(true);
    expect(OFFLINE_CARDS.some((c) => c.type === "prop")).toBe(true);
  });

  it("exports true 16-bit PNG with single AIGC metadata chunk offline", () => {
    const stage = createInitialStage("adt:character:xiaoman:1");
    const out = build16BitDepthExport(stage, { width: 135, height: 240 });
    const readback = decodeDepth16Pixels(out.png);
    expect(readback.meta.bitDepth).toBe(16);
    expect(readback.meta.colorType).toBe(0);
    expect(readback.meta.aigcChunks).toHaveLength(1);
    expect(new Set(readback.pixels).size).toBeGreaterThan(32);
  });

  it("builds static offline dist without adt-platform refs & renders cleanly in headless Chrome", async () => {
    const distDir = path.join(APP_ROOT, "dist");
    const assetsDir = path.join(distDir, "assets");
    expect(fs.existsSync(path.join(distDir, "index.html"))).toBe(true);

    const jsFiles = fs.readdirSync(assetsDir).filter((f) => f.endsWith(".js"));
    expect(jsFiles.length).toBeGreaterThan(0);
    for (const file of jsFiles) {
      const text = fs.readFileSync(path.join(assetsDir, file), "utf8");
      expect(text).not.toMatch(/adt-platform|@adt\/directus|@adt\/api-client/);
    }

    const chromeBin = "/usr/bin/google-chrome";
    if (!fs.existsSync(chromeBin)) return;

    const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "adt-lite-chrome-"));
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
      const ext = path.extname(targetPath);
      res.writeHead(200, {
        "Content-Type": mimeByExt[ext] ?? "application/octet-stream",
        Connection: "close",
      });
      res.end(fs.readFileSync(targetPath));
    });

    try {
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      const addr = server.address() as { port: number };
      const { stdout: dom } = await execFileAsync(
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
          "--virtual-time-budget=2500",
          `--user-data-dir=${tmpProfile}`,
          "--dump-dom",
          `http://127.0.0.1:${addr.port}/`,
        ],
        {
          encoding: "utf8",
          timeout: 18000,
          env: { PATH: process.env.PATH, HOME: process.env.HOME },
        },
      );

      expect(dom).toContain("众生相 ADT Canvas Lite");
      expect(dom).toContain("小满 · 4岁女童");
      // When child character Xiaoman is active by default, adult-only assets must NOT appear in DOM
      expect(dom).not.toContain("高开叉晚宴礼服");
      expect(dom).not.toContain("冲突掌掴");
    } finally {
      server.closeAllConnections?.();
      server.close();
      fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 25000);
});
