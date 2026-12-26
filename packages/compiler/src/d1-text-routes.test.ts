import { readFileSync } from "node:fs";
import { createLexiconRegistry } from "@zsx/lexicon";
import { describe, it, expect } from "vitest";
import { createCompiler, detectD4LeakInFreeText, QWEN_TEXT_IMAGE, WAN_TEXT_VIDEO } from "./index.js";

const registry = createLexiconRegistry(JSON.parse(readFileSync(
  new URL("../../lexicon/fixtures/sample-lexicon.json", import.meta.url), "utf8",
)));
const compiler = createCompiler(registry);

describe("D1 independent text-only snapshots", () => {
  for (const [targetModel, modelVersion, input_mode, legacy] of [
    ["wan", WAN_TEXT_VIDEO, "t2v", "wan-3.0"],
    ["qwen_image", QWEN_TEXT_IMAGE, "t2i", "qwen-image-max"],
  ] as const) {
    it(targetModel + " opts in explicitly and preserves defaults", () => {
      const input = {
        targetModel, elementIds: [], language: "zh", canonicalOverrides: { freeText: { zh: "橘猫穿过庭院" } },
        specs: { input_mode, aspect_ratio: "16:9", seed: 93842,
          resolution_and_quality: { resolution: "720p" }, duration_and_fps: { duration_sec: 5, fps: 24 } },
      } as const;
      const result = compiler.compile({ ...input, modelVersion });
      expect(result.blocked).toEqual([]);
      expect(result.prompt).toContain("橘猫穿过庭院");
      expect(result.prompt).not.toMatch(/93842|720p|24fps|16:9|2026-|1280|duration/i);
      expect(result.params).toMatchObject({ model: modelVersion, seed: 93842, prompt_extend: false });
      if (targetModel === "wan") {
        expect(result.params).toMatchObject({ duration: 5, resolution: "720P", ratio: "16:9" });
        expect(result.params).not.toHaveProperty("size");
      } else {
        expect(result.params.size).toBe("1280*720");
        expect(result.params).not.toHaveProperty("duration");
      }
      expect(compiler.compile(input).params.model).toBe(legacy);
    });
  }
});

it("recognizes D4 numeric assignments without blocking ordinary descriptions", () => {
  for (const token of ["seed=93842", '"seed": 123', "duration_sec=5", "duration: 3.5", "fps=24", "size=1280*720",
    "resolution: 1920×1080", "source_in_frame=12", "timeline_start_frame=24"]) {
    expect(detectD4LeakInFreeText("庭院，" + token), token).toBeDefined();
  }
  for (const text of ["A seed falls into the soil", "the size of a cat", "size: 5 shoes", "seedling=3", "橘猫在庭院里走了五秒"]) {
    expect(detectD4LeakInFreeText(text), text).toBeUndefined();
  }
});
