import fs from "node:fs";
import path from "node:path";
import type { AdtCardEnvelope, AdtRecipe, StagePayload } from "@adt/schema";
import { describe, expect, it } from "vitest";
import {
  alignWanFrameCount,
  compileStagePrompt,
  defaultLandmarksForActor,
  evaluateStage,
  exportRealEstate10k,
  generateShortCode,
  isValidShortCode,
  resolveLicense,
  runPreflight,
  simplifyRecordedTrack,
} from "../src/index.js";

const vectors = JSON.parse(
  fs.readFileSync(path.resolve(import.meta.dirname, "../test-vectors/shot_rules_vectors.json"), "utf8"),
) as {
  vectors: Array<{
    name: string;
    stage: StagePayload;
    landmarks: Record<string, { height_m: number; head_to_body: number; posture: "standing" | "sitting" }>;
    expected: {
      shot_size_start: string;
      shot_size_end: string;
      framing: string;
      angle_start: string;
      dutch: boolean;
      lens_band: string;
      primary_move: string;
    };
    expected_full: Record<string, unknown>;
  }>;
};

function assertParity(actual: unknown, expected: unknown, ctx: string): void {
  if (typeof expected === "number") {
    expect(typeof actual, `${ctx} type`).toBe("number");
    expect(Math.abs((actual as number) - expected), `${ctx} numeric delta`).toBeLessThan(1e-5);
    return;
  }
  if (Array.isArray(expected)) {
    expect(Array.isArray(actual), `${ctx} array`).toBe(true);
    expect((actual as unknown[]).length, `${ctx} length`).toBe(expected.length);
    expected.forEach((item, idx) => assertParity((actual as unknown[])[idx], item, `${ctx}[${idx}]`));
    return;
  }
  if (expected && typeof expected === "object") {
    expect(actual && typeof actual === "object", `${ctx} object`).toBe(true);
    const aObj = actual as Record<string, unknown>;
    const eObj = expected as Record<string, unknown>;
    expect(Object.keys(aObj).sort(), `${ctx} keys`).toEqual(Object.keys(eObj).sort());
    for (const k of Object.keys(eObj)) {
      assertParity(aObj[k], eObj[k], `${ctx}.${k}`);
    }
    return;
  }
  expect(actual, ctx).toBe(expected);
}

const schemaFixturesDir = path.resolve(import.meta.dirname, "../../schema/fixtures");
const xiaomanCard = JSON.parse(
  fs.readFileSync(path.join(schemaFixturesDir, "valid/01_character_child.json"), "utf8"),
) as AdtCardEnvelope;
const elderBody = JSON.parse(
  fs.readFileSync(path.join(schemaFixturesDir, "valid/02_body_elder.json"), "utf8"),
) as AdtCardEnvelope;
const elderMotion = JSON.parse(
  fs.readFileSync(path.join(schemaFixturesDir, "valid/04_motion_elder.json"), "utf8"),
) as AdtCardEnvelope;
const badChildSlap = JSON.parse(
  fs.readFileSync(path.join(schemaFixturesDir, "invalid/03_child_conflict_motion.json"), "utf8"),
) as AdtCardEnvelope;

describe("@adt/core adt-shot-rules@0.2 golden vectors (30+ 9x16 vertical + 16x9 dual-runtime parity)", () => {
  it("has at least 30 vertical 9x16 geometric parity vectors", () => {
    const verticalCount = vectors.vectors.filter((v) => v.stage.camera.gate.fit === "vertical_crop_9x16").length;
    expect(verticalCount).toBeGreaterThanOrEqual(30);
  });

  for (const vec of vectors.vectors) {
    it(`evaluates ${vec.name}`, () => {
      const lmMap: Record<string, ReturnType<typeof defaultLandmarksForActor>> = {};
      for (const actor of vec.stage.actors) {
        const cfg = vec.landmarks[actor.slot];
        lmMap[actor.slot] = defaultLandmarksForActor(actor, cfg.height_m, cfg.head_to_body, cfg.posture);
      }
      const derived = evaluateStage(vec.stage, lmMap);
      expect(derived.rule_version).toBe("adt-shot-rules@0.2");
      expect(derived.shot_size_start).toBe(vec.expected.shot_size_start);
      expect(derived.shot_size_end).toBe(vec.expected.shot_size_end);
      expect(derived.framing).toBe(vec.expected.framing);
      expect(derived.angle_start).toBe(vec.expected.angle_start);
      expect(derived.dutch).toBe(vec.expected.dutch);
      expect(derived.lens_band).toBe(vec.expected.lens_band);
      expect(derived.moves[0].primitive).toBe(vec.expected.primary_move);
      assertParity(derived, vec.expected_full, vec.name);
    });
  }
});

describe("@adt/core prompt compiler, compliance, trajectory & shortcode", () => {
  it("never translates MS as 中文 '中景' (MWS is 中景)", () => {
    const vec = vectors.vectors[0];
    const lm = { A: defaultLandmarksForActor(vec.stage.actors[0], 1.05, 5.0, "sitting") };
    const derived = evaluateStage(vec.stage, lm);
    const out = compileStagePrompt(vec.stage, derived, { [xiaomanCard.id]: xiaomanCard });
    expect(out.zh).toContain("中近景");
    expect(out.zh).not.toContain("，中景");

    const vec3 = vectors.vectors[2];
    const lm3 = {
      A: defaultLandmarksForActor(vec3.stage.actors[0], 1.75, 7.5, "standing"),
      B: defaultLandmarksForActor(vec3.stage.actors[1], 1.65, 7.0, "standing"),
    };
    const d3 = evaluateStage(vec3.stage, lm3);
    const out3 = compileStagePrompt(vec3.stage, d3, {});
    expect(out3.zh).toContain("中景（膝以上）");
  });

  it("enforces strictest-wins license lattice & blocks minor conflict preflight", () => {
    const lic = resolveLicense([elderBody.license, elderMotion.license]);
    expect(lic.credit).toBe("required");
    expect(lic.credit_texts).toContain("The 100STYLE Dataset - Ian Mason");

    const recipe: AdtRecipe = {
      adt_version: "0.2",
      type: "recipe",
      id: "adt:recipe:bad-minor-01:1",
      short_code: "X1A2B3C",
      slots: { character: xiaomanCard.id, motion: badChildSlap.id },
      target: { aspect: "9:16" },
    };
    const pf = runPreflight(recipe, { [xiaomanCard.id]: xiaomanCard, [badChildSlap.id]: badChildSlap });
    expect(pf.ok).toBe(false);
    expect(pf.errors.some((e) => e.code === "PF_ERR_MINOR_CONFLICT_ACTION")).toBe(true);
  });

  it("exports RealEstate10K with 19 columns and 4k+1 Wan alignment", () => {
    expect(alignWanFrameCount(80)).toBe(81);
    const txt = exportRealEstate10k(vectors.vectors[0].stage.camera, { target: "wan_fun" });
    const lines = txt.split("\n");
    expect(lines.length).toBe(82); // header + 81 frames
    expect(lines[1].split(" ").length).toBe(19);
  });

  it("simplifies 30fps gyroscope track and generates valid Base32 shortcodes", () => {
    const samples = Array.from({ length: 60 }, (_, i) => ({
      t_s: i / 30,
      pos: [0, 1.0, 2.0 - (i / 59) * 1.5] as [number, number, number],
      look_at: [0, 1.0, -2.0] as [number, number, number],
      focal_mm: 35,
      roll_deg: 0,
    }));
    const simplified = simplifyRecordedTrack(samples);
    expect(simplified.length).toBe(2);
    const code = generateShortCode("character", "adt:character:xiaoman:1");
    expect(isValidShortCode(code)).toBe(true);
  });
});
