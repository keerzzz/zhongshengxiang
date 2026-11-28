import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
const execFileAsync = promisify(execFile);
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import { build } from "esbuild";
import { describe, expect, it } from "vitest";
import {
  StoryboardGraph,
  WebGLViewportPool,
  buildMultiChannelControlExport,
  decodeDepth16Pixels,
  encodeDepth16Png,
  exportWhiteboxMp4,
  flipScanNetNormalRChannel,
  inspectPng,
  muxAvcToMp4,
  stampExplicitCornerBadgeRgba,
} from "../src/index.js";

const PKG_ROOT = path.resolve(import.meta.dirname, "..");

describe("@adt/canvas-engine", () => {
  it("verifies pinned UPNG.js 88f504b SHA-256 lock", () => {
    const lock = JSON.parse(fs.readFileSync(path.join(PKG_ROOT, "src/vendor/UPNG_LOCK.json"), "utf8")) as {
      pinned_commit: string;
      sha256: string;
      vendor_file: string;
    };
    const actualSha = crypto
      .createHash("sha256")
      .update(fs.readFileSync(path.join(PKG_ROOT, lock.vendor_file)))
      .digest("hex");
    expect(lock.pinned_commit).toBe("88f504b6577b726975f593caa38ba85d327c7c1f");
    expect(actualSha).toBe(lock.sha256);
  });

  it("encodes lossless 16-bit grayscale PNG (0-1023 gradient + near=white/far=black) and single AIGC chunk", () => {
    const gradient = new Uint16Array(1024);
    for (let i = 0; i < 1024; i++) gradient[i] = i;

    const aigcMeta = {
      Label: "1",
      ContentProducer: "ADT000000000000000000000001",
      ProduceID: "ADT-20261128-000001",
    };
    const png = encodeDepth16Png(gradient, 1024, 1, { aigcMeta });
    const { meta, pixels } = decodeDepth16Pixels(png);

    expect(meta.width).toBe(1024);
    expect(meta.height).toBe(1);
    expect(meta.bitDepth).toBe(16);
    expect(meta.colorType).toBe(0);
    expect(meta.aigcChunks).toHaveLength(1);
    expect(JSON.parse(meta.aigcChunks[0])).toEqual(aigcMeta);

    const unique = new Set(pixels);
    expect(unique.size).toBe(1024);
    for (let i = 0; i < 1024; i++) {
      expect(pixels[i]).toBe(i);
    }

    // Float near=white (1.0 -> 65535), far=black (0.0 -> 0)
    const normDepth = new Float32Array([1.0, 0.5, 0.0]);
    const floatPng = encodeDepth16Png(normDepth, 3, 1, { nearWhite: true });
    const decodedFloat = decodeDepth16Pixels(floatPng);
    expect(decodedFloat.pixels[0]).toBe(65535);
    expect(decodedFloat.pixels[1]).toBe(32768);
    expect(decodedFloat.pixels[2]).toBe(0);
  });

  it("flips Three.js +X normal R channel to ScanNet left-red and stamps >=5% GB 45438 corner badge", () => {
    const normalRgba = new Uint8Array([0, 128, 128, 255, 255, 128, 128, 255]);
    flipScanNetNormalRChannel(normalRgba);
    expect(normalRgba[0]).toBe(255); // left-facing normal R > 240
    expect(normalRgba[4]).toBe(0);

    const imgRgba = new Uint8Array(1080 * 1920 * 4);
    const badge = stampExplicitCornerBadgeRgba(imgRgba, 1080, 1920);
    expect(badge.height).toBeGreaterThanOrEqual(54);
    expect(badge.x + badge.width).toBe(1080);
    expect(badge.y + badge.height).toBe(1920);
  });

  it("enforces maxActive <= 2 in WebGLViewportPool across 50 shot frames & syncs StoryboardGraph", () => {
    const pool = new WebGLViewportPool(2);
    pool.acquire("shot_01", "interactive");
    for (let i = 2; i <= 50; i++) {
      pool.acquire(`shot_${String(i).padStart(2, "0")}`, "offscreen_snapshot");
      expect(pool.activeCount()).toBeLessThanOrEqual(2);
      expect(pool.activeNodeIds()).toContain("shot_01"); // interactive slot retained
    }
    pool.releaseToSnapshot("shot_01", "data:image/png;base64,ok");
    expect(pool.getSnapshot("shot_01")).toBe("data:image/png;base64,ok");
    expect(pool.activeCount()).toBe(1);

    const fixturesRoot = path.resolve(PKG_ROOT, "../schema/fixtures/valid");
    const stage = JSON.parse(fs.readFileSync(path.join(fixturesRoot, "05_stage.json"), "utf8")) as StagePayload;
    const child = JSON.parse(
      fs.readFileSync(path.join(fixturesRoot, "01_character_child.json"), "utf8"),
    ) as AdtCardEnvelope;

    const graph = new StoryboardGraph();
    const n1 = graph.addShotFrame({ id: "frame_01", shotCode: "S01", x: 0, y: 0, stage });
    const n2 = graph.addShotFrame({ id: "frame_02", shotCode: "S02", x: 400, y: 0, stage });
    graph.linkSequence(n1.id, n2.id);
    expect(n1.derived?.rule_version).toBe("adt-shot-rules@0.2");
    expect(graph.listNodes()[0].stage.next_shot_ids).toContain("frame_02");
    const pf = graph.preflightShot("frame_01", { [child.id]: child });
    expect(pf.errors.some((e) => e.code === "PF_ERR_MISSING_ASSET")).toBe(true);
  });

  it("bundles cleanly for browser ESM (zero node:*) and verifies 16-bit PNG output in real headless Chrome when available", async () => {
    const distEntry = path.join(PKG_ROOT, "dist/index.js");
    const bundled = await build({
      entryPoints: [distEntry],
      platform: "browser",
      format: "esm",
      bundle: true,
      write: false,
    });
    expect(bundled.errors).toEqual([]);
    const jsCode = bundled.outputFiles[0].text;
    expect(jsCode).not.toMatch(/["']node:(fs|path|url|os|crypto)["']/);

    const chromeBin = "/usr/bin/google-chrome";
    if (!fs.existsSync(chromeBin)) {
      return;
    }

    const tmpProfile = fs.mkdtempSync(path.join(os.tmpdir(), "adt-chrome-16bit-"));
    const server = http.createServer((req, res) => {
      if (req.url === "/favicon.ico") {
        res.writeHead(204, { Connection: "close" });
        res.end();
        return;
      }
      if (req.url === "/engine.mjs") {
        res.writeHead(200, { "Content-Type": "application/javascript; charset=utf-8", Connection: "close" });
        res.end(jsCode);
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", Connection: "close" });
      res.end(`<!doctype html><html><body><pre id="out">pending</pre><script type="module">
        import { encodeDepth16Png, flipScanNetNormalRChannel } from "/engine.mjs";
        const grad = new Uint16Array(1024);
        for (let i = 0; i < 1024; i++) grad[i] = i;
        const png = encodeDepth16Png(grad, 1024, 1, {
          aigcMeta: { Label: "1", ContentProducer: "ADT000000000000000000000001", ProduceID: "ADT-CHROME-01" }
        });
        let bin = "";
        for (let i = 0; i < png.length; i++) bin += String.fromCharCode(png[i]);
        const nrm = new Uint8Array([0, 128, 128, 255]);
        flipScanNetNormalRChannel(nrm);
        document.getElementById("out").textContent = JSON.stringify({
          b64: btoa(bin),
          flippedR: nrm[0]
        });
      </script></body></html>`);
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

      const m = dom.match(/<pre id="out">([\s\S]*?)<\/pre>/);
      expect(m, `Chrome did not render output DOM: ${dom}`).toBeTruthy();
      const parsed = JSON.parse(m![1]) as { b64: string; flippedR: number };
      expect(parsed.flippedR).toBe(255);

      const chromePng = new Uint8Array(Buffer.from(parsed.b64, "base64"));
      const { meta, pixels } = decodeDepth16Pixels(chromePng);
      expect(meta.bitDepth).toBe(16);
      expect(meta.colorType).toBe(0);
      expect(meta.aigcChunks).toHaveLength(1);
      expect(JSON.parse(meta.aigcChunks[0]).ProduceID).toBe("ADT-CHROME-01");
      expect(new Set(pixels).size).toBe(1024);
      for (let i = 0; i < 1024; i++) expect(pixels[i]).toBe(i);
    } finally {
      server.closeAllConnections?.();
      server.close();
      fs.rmSync(tmpProfile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    }
  }, 25000);

  it("exports 5 aligned control map PNGs with ScanNet R-flip & muxes valid MP4 container", async () => {
    const sampleStage: StagePayload = {
      canvas_node_id: "shot_mc_01",
      scene: { id: "adt:scene:courtyard:1", variant: "day_clear" },
      subject_slot: "A",
      actors: [
        {
          slot: "A",
          character: "adt:character:xiaoman:1",
          body: "adt:body:child-f-standard:1",
          transform: { pos: [0, 0, -2.0], rot_y_deg: 0, scale: 1 },
        },
      ],
      camera: {
        gate: { sensor_mm: [36, 24], fit: "vertical_crop_9x16", effective_mm: [13.5, 24] },
        fps: 16,
        frames: 81,
        duration_s: 5.0,
        keyframes: [
          { frame: 0, t_s: 0, focal_mm: 35, pos: [0, 1.1, 0.2], look_at: [0, 0.7, -2.0], roll_deg: 0, easing: "linear" },
        ],
      },
    };
    const mc = buildMultiChannelControlExport(sampleStage, { width: 135, height: 240, capsuleMode: true });
    expect(decodeDepth16Pixels(mc.depth16Png).meta.bitDepth).toBe(16);
    expect(inspectPng(mc.normalPng).aigcChunks).toHaveLength(1);
    expect(inspectPng(mc.openposePng).bitDepth).toBe(8);
    expect(inspectPng(mc.lineartPng).bitDepth).toBe(8);
    expect(inspectPng(mc.clayPng).bitDepth).toBe(8);
    expect(JSON.parse(mc.depthMetaJson).mode).toBe("inverse_linear");

    const mp4 = muxAvcToMp4({
      width: 270,
      height: 480,
      fps: 16,
      chunks: [{ data: new Uint8Array([0, 0, 0, 2, 0x65, 0x88]), isKey: true }],
      aigcJson: '{"Label":"1"}',
    });
    const txt = new TextDecoder().decode(mp4);
    expect(txt).toContain("ftyp");
    expect(txt).toContain("avc1");
    expect(txt).toContain("moov");
    expect(txt).toContain("AIGC");

    const unsupported = await exportWhiteboxMp4(sampleStage, { capsuleMode: true });
    expect(unsupported.ok).toBe(false);
    expect(unsupported.reason).toBe("webcodecs_unsupported");
  });
});
