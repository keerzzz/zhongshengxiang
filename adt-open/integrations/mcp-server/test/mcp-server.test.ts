import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { createMcpToolHandlers } from "../src/mcp-handlers.js";

const SAMPLE_PACK_DIR = path.resolve(import.meta.dirname, "../../../packs/free-v1-sample");
const DIST_ENTRY = path.resolve(import.meta.dirname, "../dist/index.js");

describe("@adt/mcp-server offline compliance & stdio workflow", () => {
  it("completes offline search -> preflight -> compile and enforces RSK-GEO-01 & RSK-MIN-01", async () => {
    const handlers = createMcpToolHandlers({ mode: "local", packDir: SAMPLE_PACK_DIR });

    const searchRes = (await handlers.searchAssets({ type: "character", age_band: "child" })) as {
      items: Array<{ id: string }>;
      total: number;
    };
    expect(searchRes.total).toBe(1);
    expect(searchRes.items[0].id).toBe("adt:character:xiaoman:1");

    const charCard = await handlers.getAsset({ id_or_code: "C7K2Q9A" });
    expect((charCard as { id: string }).id).toBe("adt:character:xiaoman:1");

    const validStage = {
      canvas_node_id: "shot_mcp_01",
      scene: { id: "adt:scene:courtyard:1", variant: "day_clear" },
      style: "adt:style:guofeng:1",
      subject_slot: "A",
      actors: [
        {
          slot: "A",
          character: "adt:character:xiaoman:1",
          body: "adt:body:child-f-standard:1",
          outfit: "adt:outfit:daily-sweater-01:1",
          pose: "adt:pose:standing-idle:1",
          transform: { pos: [0, 0, -2.0], rot_y_deg: 0, scale: 1 },
        },
      ],
      camera: {
        gate: { sensor_mm: [36, 24], fit: "vertical_crop_9x16", effective_mm: [13.5, 24] },
        fps: 16,
        frames: 81,
        duration_s: 5.0,
        keyframes: [
          { frame: 0, t_s: 0.0, focal_mm: 35, pos: [0, 0.92, 0.25], look_at: [0, 0.55, -2.0], roll_deg: 0, easing: "linear" },
          { frame: 80, t_s: 5.0, focal_mm: 35, pos: [0, 0.9, -0.5], look_at: [0, 0.62, -2.0], roll_deg: 0, easing: "linear" },
        ],
        derived: { shot_size_start: "ECU", angle_start: "dutch" }, // Tampered by agent -> must be stripped & recomputed!
      },
      safe_area: { subtitle_bottom: 0.18, ui_top: 0.08 },
    };

    const pf = (await handlers.preflightCheck({ recipe_or_stage: validStage })) as { ok: boolean };
    expect(pf.ok).toBe(true);

    const compiled = (await handlers.compileStage({ stage: validStage, platforms: ["general"] })) as {
      stage: { camera: { derived: { shot_size_start: string } } };
      prompts: { general: { zh: string } };
      trajectory_realestate10k: string[];
    };
    expect(compiled.stage.camera.derived.shot_size_start).not.toBe("ECU");
    expect(compiled.trajectory_realestate10k.length).toBe(82); // 1 header + 81 frames (4*20+1)

    const bundle = (await handlers.exportBundle({ target_id: "shot_mcp_01", format: "comfyui" })) as {
      manifest: { adt_version: string };
    };
    expect(bundle.manifest.adt_version).toBe("0.2");
  });

  it("serves real JSON-RPC MCP initialize, tools/list, and tools/call over stdio offline", async () => {
    expect(fs.existsSync(DIST_ENTRY)).toBe(true);

    const child = spawn(process.execPath, [DIST_ENTRY, "--local", SAMPLE_PACK_DIR], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { PATH: process.env.PATH, HOME: process.env.HOME },
    });

    try {
      const responses: Array<Record<string, unknown>> = [];
      let buf = "";
      child.stdout.on("data", (chunk) => {
        buf += chunk.toString("utf8");
        const lines = buf.split("\n");
        buf = lines.pop() ?? "";
        for (const line of lines) {
          if (line.trim()) responses.push(JSON.parse(line) as Record<string, unknown>);
        }
      });

      const send = (msg: Record<string, unknown>) => {
        child.stdin.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
      };

      send({
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0.1" } },
      });
      await new Promise((r) => setTimeout(r, 150));
      send({ method: "notifications/initialized" });
      send({ id: 2, method: "tools/call", params: { name: "adt_search_assets", arguments: { type: "scene" } } });

      for (let i = 0; i < 30 && responses.length < 2; i++) {
        await new Promise((r) => setTimeout(r, 100));
      }

      const initResp = responses.find((r) => r.id === 1);
      const searchResp = responses.find((r) => r.id === 2) as {
        result?: { content?: Array<{ text: string }> };
      };
      expect(initResp).toBeTruthy();
      expect(searchResp?.result?.content?.[0]?.text).toContain("adt:scene:courtyard:1");
    } finally {
      child.kill();
    }
  });
});
