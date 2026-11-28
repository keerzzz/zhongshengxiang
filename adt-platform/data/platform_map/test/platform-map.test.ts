import fs from "node:fs";
import path from "node:path";
import { compileStagePrompt, evaluateStage } from "@adt/core";
import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import { describe, expect, it } from "vitest";
import { COMMERCIAL_PLATFORM_MAP_2026_11 } from "../src/index.js";

const FIXTURES_DIR = path.resolve(
  import.meta.dirname,
  "../../../../adt-open/packages/schema/fixtures/valid",
);

describe("@adt/platform-maps", () => {
  it("compiles all 5 commercial platforms without MS=中景 mistranslation & maps Vidu zoom in", () => {
    const child = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "01_character_child.json"), "utf8")) as AdtCardEnvelope;
    const scene = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "10_scene_courtyard.json"), "utf8")) as AdtCardEnvelope;
    const style = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "13_style_guofeng.json"), "utf8")) as AdtCardEnvelope;
    const stage = JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, "05_stage.json"), "utf8")) as StagePayload;

    const derived = evaluateStage(stage);
    const assets = { [child.id]: child, [scene.id]: scene, [style.id]: style };

    const vidu = compileStagePrompt(stage, derived, assets, {
      platform: "vidu",
      vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
    });
    expect(vidu.map_version).toBe("platform_map@2026-11");
    expect(vidu.en).toContain("zoom in");

    const mwsDerived = { ...derived, shot_size_start: "MWS" as const, shot_size_end: "MWS" as const };
    const klingMws = compileStagePrompt(stage, mwsDerived, assets, {
      platform: "kling",
      vocabularyMap: COMMERCIAL_PLATFORM_MAP_2026_11,
    });
    expect(klingMws.zh).toContain("中景（膝以上）");
    expect(klingMws.en).toContain("knees up");
  });
});
