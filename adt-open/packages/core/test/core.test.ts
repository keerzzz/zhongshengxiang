import fs from "node:fs";
import path from "node:path";
import type { AdtCardEnvelope, AdtRecipe, StagePayload } from "@adt/schema";
import { describe, expect, it } from "vitest";
import {
  alignWanFrameCount,
  buildCatalogCsv,
  buildSkillMarkdown,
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

  it("compiles flat/nested outfits, actor pose, scene variants, co-framing positions, capsule gating & shot notes", () => {
    const vec3 = vectors.vectors[2];
    const lm3 = {
      A: defaultLandmarksForActor(vec3.stage.actors[0], 1.75, 7.5, "standing"),
      B: defaultLandmarksForActor(vec3.stage.actors[1], 1.65, 7.0, "standing"),
    };
    const d3 = evaluateStage(vec3.stage, lm3);
    const flatOutfitCard: AdtCardEnvelope = {
      ...xiaomanCard,
      id: "adt:outfit:flat-hanfu:1",
      type: "outfit",
      outfit: { prompt_zh: "浅青色宋制褙子", prompt_en: "celadon Song dynasty beizi" },
    };
    const poseCard: AdtCardEnvelope = {
      ...xiaomanCard,
      id: "adt:pose:greet:1",
      type: "pose",
      title: { zh: "拱手垂立回眸", en: "Standing Turn & Gaze" },
    };
    const sceneCard: AdtCardEnvelope = {
      ...xiaomanCard,
      id: "adt:scene:living:1",
      type: "scene",
      title: { zh: "暖光现代客厅", en: "Warm Modern Living Room" },
      scene: { variants: [{ key: "day_clear", prompt_zh: "午后窗边暖光客厅", prompt_en: "sunlit living room" }] },
    };
    const stageLinked: StagePayload = {
      ...vec3.stage,
      scene: { id: sceneCard.id, variant: "day_clear" },
      actors: [
        { ...vec3.stage.actors[0], outfit: flatOutfitCard.id, pose: poseCard.id, transform: { pos: [-0.45, 0, -2], rot_y_deg: 24, scale: 1 } },
        { ...vec3.stage.actors[1], outfit: flatOutfitCard.id, pose: poseCard.id, transform: { pos: [0.45, 0, -2], rot_y_deg: -24, scale: 1 } },
      ],
    };
    const compiled = compileStagePrompt(
      stageLinked,
      d3,
      {
        [xiaomanCard.id]: xiaomanCard,
        [flatOutfitCard.id]: flatOutfitCard,
        [poseCard.id]: poseCard,
        [sceneCard.id]: sceneCard,
      },
      { platform: "seedance", capsuleMode: false, note: "两人相视一笑" },
    );
    expect(compiled.zh).toContain("浅青色宋制褙子");
    expect(compiled.zh).toContain("拱手垂立回眸");
    expect(compiled.zh).toContain("午后窗边暖光客厅");
    expect(compiled.zh).not.toContain("(day_clear)");
    expect(compiled.zh).not.toContain("（day_clear）");
    expect(compiled.zh).toContain("画面左侧");
    expect(compiled.zh).toContain("画面右侧");
    expect(compiled.zh).toContain("剧情备注：两人相视一笑");
    expect(compiled.zh).not.toContain("参照胶囊白模");

    const withCapsule = compileStagePrompt(
      stageLinked,
      d3,
      { [sceneCard.id]: sceneCard },
      { platform: "seedance", capsuleMode: true },
    );
    expect(withCapsule.zh).toContain("参照胶囊白模");

    // Verify Yaw viewpoint (90° profile, 180° back), Pitch KF0->KFn angle change, and framing composition
    const yawBackStage: StagePayload = {
      ...stageLinked,
      actors: [
        { ...vec3.stage.actors[0], transform: { pos: [0, 0, -2.0], rot_y_deg: 0, scale: 1 } },
        { ...vec3.stage.actors[1], transform: { pos: [0.35, 0, -2.0], rot_y_deg: -15, scale: 1 } },
      ],
      camera: {
        ...stageLinked.camera,
        keyframes: [
          { frame: 0, t_s: 0, focal_mm: 24, pos: [2.8, 1.3, -2.0], look_at: [0, 1.0, -2.0], roll_deg: 0, easing: "linear" },
          { frame: 80, t_s: 5.0, focal_mm: 24, pos: [0, 0.3, -4.8], look_at: [0, 1.0, -2.0], roll_deg: 0, easing: "linear" },
        ],
      },
    };
    const lmYaw = {
      A: defaultLandmarksForActor(yawBackStage.actors[0], 1.75, 7.5, "standing"),
      B: defaultLandmarksForActor(yawBackStage.actors[1], 1.65, 7.0, "standing"),
    };
    const dYaw = evaluateStage(yawBackStage, lmYaw);
    const outYaw = compileStagePrompt(yawBackStage, dYaw, { [sceneCard.id]: sceneCard });
    expect(outYaw.zh).toContain("正侧面视角转背面视角");
    expect(outYaw.zh).toContain("平视至仰拍");
    expect(outYaw.zh).toContain("双人同框构图");

    const exprCard: AdtCardEnvelope = {
      ...xiaomanCard,
      id: "adt:expression:warm-smile:1",
      type: "expression",
      title: { zh: "柔和亲切微笑", en: "Warm Gentle Smile" },
      expression: { emotion: "joy", intensity: 2, prompt: { zh: "温和舒展的微笑", en: "warm gentle smile" } },
    };
    const motionCard: AdtCardEnvelope = {
      ...xiaomanCard,
      id: "adt:motion:gentle-stroll:1",
      type: "motion",
      title: { zh: "舒缓同行漫步", en: "Gentle Stroll" },
      motion: { conflict_flag: false },
    };
    const propCard: AdtCardEnvelope = {
      ...xiaomanCard,
      id: "adt:prop:wooden-cane:1",
      type: "prop",
      title: { zh: "深棕木质拐杖", en: "Wooden Cane" },
      prop: { states: [{ key: "held", prompt_zh: "右手拄深棕色木质老式拐杖", prompt_en: "holding wooden cane in right hand" }] },
    };
    const propStage: StagePayload = {
      ...stageLinked,
      props: [{ id: propCard.id, state: "held", attach_to: "A.rightHand" }],
      actors: [
        { ...stageLinked.actors[0], expression: exprCard.id, motion: { id: motionCard.id, time_offset_s: 0.8 } },
        stageLinked.actors[1],
      ],
    };
    const propCompiled = compileStagePrompt(propStage, d3, {
      [xiaomanCard.id]: xiaomanCard,
      [sceneCard.id]: sceneCard,
      [exprCard.id]: exprCard,
      [motionCard.id]: motionCard,
      [propCard.id]: propCard,
    });
    expect(propCompiled.zh).toContain("舒缓同行漫步（0.8s切入）");
    expect(propCompiled.zh).toContain("温和舒展的微笑");
    expect(propCompiled.zh).toContain("道具交互：右手拄深棕色木质老式拐杖");
    expect(propCompiled.en).toContain("Gentle Stroll (at 0.8s)");
    expect(propCompiled.en).toContain("props: holding wooden cane in right hand");

    const skillMd = buildSkillMarkdown("unit-skill", "unit test skill", [
      { code: "S01", durationSec: 5.0, shotSize: "MWS", promptZh: propCompiled.zh, promptEn: propCompiled.en },
    ]);
    expect(skillMd).toContain("Timeline Storyboard Shots");
    expect(skillMd).toContain("MWS");
    expect(buildCatalogCsv([xiaomanCard])).toContain(`LOCK-${xiaomanCard.short_code}`);

    // Camera-relative multi-actor placement: camera orbits to +X side looking toward (0, 1.0, -2)
    // Actor A at (0, 0, -1.5) is on camera-left; Actor B at (0, 0, -2.5) is on camera-right.
    const orbitedMultiStage: StagePayload = {
      ...propStage,
      actors: [
        { ...propStage.actors[0], transform: { pos: [0, 0, -1.5], rot_y_deg: 90, scale: 1 } },
        { ...propStage.actors[1], transform: { pos: [0, 0, -2.5], rot_y_deg: -90, scale: 1 } },
      ],
      camera: {
        ...propStage.camera,
        keyframes: [
          { t_s: 0, pos: [2.6, 1.0, -2.0], look_at: [0, 1.0, -2.0], focal_mm: 35, roll_deg: 0 },
          { t_s: 5, pos: [2.6, 1.0, -2.0], look_at: [0, 1.0, -2.0], focal_mm: 35, roll_deg: 0 },
        ],
      },
    };
    const orbitedDerived = evaluateStage(orbitedMultiStage);
    const orbitedPrompt = compileStagePrompt(orbitedMultiStage, orbitedDerived, {
      [xiaomanCard.id]: xiaomanCard,
      [sceneCard.id]: sceneCard,
    });
    expect(orbitedPrompt.zh).toContain("画面左侧正面朝向的");
    expect(orbitedPrompt.zh).toContain("画面右侧背向镜头的");
    expect(orbitedPrompt.en).toContain("positioned on the left (facing camera)");
    expect(orbitedPrompt.en).toContain("positioned on the right (facing away)");
  });
});
