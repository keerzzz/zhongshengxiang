import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createLexiconRegistry } from "@zsx/lexicon";
import fixture from "@zsx/lexicon/fixtures/sample-lexicon.json" with { type: "json" };
import {
  ElementSchema,
  ModelProfileSchema,
  RecipeSchema,
  SpecItemSchema,
  SpecSchema,
  type Element,
  type ModelProfile,
  type Recipe,
  type Spec,
  type TargetModelId,
} from "@zsx/spec";
import { createCompiler, RETIRED_LIFECYCLE_FALLBACK } from "./index.js";
import type { CompileInput, CompileResult, SubjectGroupInput } from "./types.js";

// 固定可复现配置；numRuns=200 使单文件测试耗时稳定落在 1–3 秒（实测 ~2.6s）。
const FC_PARAMS = { numRuns: 200, seed: 20261225 };

const ALL_ACTIVE_MODELS: readonly TargetModelId[] = [
  "kling",
  "seedance",
  "hailuo",
  "vidu",
  "wan",
  "pixverse",
  "veo",
  "runway",
  "luma",
  "pika",
  "midjourney",
  "seedream",
  "nano_banana",
  "gpt_image",
  "flux",
  "qwen_image",
];
const ACTIVE_MODEL_SET: ReadonlySet<string> = new Set(ALL_ACTIVE_MODELS);
const RETIRED_MODEL_IDS: readonly string[] = Object.keys(RETIRED_LIFECYCLE_FALLBACK);
const TARGET_MODEL_CHOICES: readonly string[] = [...ALL_ACTIVE_MODELS, ...RETIRED_MODEL_IDS];

const MODEL_VERSIONS = ["4.0", "Q3", "v7", "2.5", "H3"] as const;
const INPUT_MODES = ["t2v", "i2v", "r2v"] as const;
const ASPECT_RATIOS = ["16:9", "9:16", "1:1", "4:3", "3:4", "21:9", "adaptive"] as const;
const SPEED_MODES = ["std", "pro", "fast", "turbo"] as const;
const RESOLUTIONS = ["480p", "540p", "720p", "1080p", "2k", "4k"] as const;
const QUALITY_TIERS = ["draft", "standard", "high", "ultra"] as const;
const PROMPT_LANGUAGES = ["zh", "en", "bilingual"] as const;
const FREETEXT_LANGS = ["zh", "en"] as const;

interface ExtraElementSpec {
  readonly id: string;
  readonly dimension: Element["dimension"];
  readonly field: string;
  readonly zh: string;
  readonly en: string;
  readonly forbid?: readonly string[];
}

const EXTRA_ELEMENT_SPECS: readonly ExtraElementSpec[] = [
  // D1: roles, looks, actions
  {
    id: "D1.ROLE.CHAR.male_lead",
    dimension: "D1",
    field: "1.1_role",
    zh: "青年男主角",
    en: "young male protagonist",
  },
  {
    id: "D1.ROLE.CHAR.fox_spirit",
    dimension: "D1",
    field: "1.1_role",
    zh: "雪狐灵兽",
    en: "a white snow fox spirit",
  },
  {
    id: "D1.LOOK.CLOTH.raincoat",
    dimension: "D1",
    field: "1.2_look",
    zh: "明黄色雨衣",
    en: "a bright yellow raincoat",
  },
  {
    id: "D1.LOOK.CLOTH.wool_coat",
    dimension: "D1",
    field: "1.2_look",
    zh: "厚羊毛大衣",
    en: "a heavy wool overcoat",
  },
  {
    id: "D1.LOOK.CLOTH.wetsuit",
    dimension: "D1",
    field: "1.2_look",
    zh: "贴身潜水服",
    en: "a fitted neoprene wetsuit",
    forbid: ["D1.LOOK.CLOTH.wool_coat"],
  },
  {
    id: "D1.ACT.MOTION.walk_slowly",
    dimension: "D1",
    field: "1.3_action",
    zh: "缓步前行",
    en: "walking slowly forward",
  },
  {
    id: "D1.ACT.GESTURE.raise_cup",
    dimension: "D1",
    field: "1.3_action",
    zh: "端起茶杯",
    en: "lifting a teacup with both hands",
  },
  {
    id: "D1.ACT.GESTURE.turn_head",
    dimension: "D1",
    field: "1.3_action",
    zh: "轻轻转头",
    en: "turning head gently",
  },
  // D2: scene, era, time/weather
  {
    id: "D2.SCENE.URBAN.neon_street",
    dimension: "D2",
    field: "2.1_scene",
    zh: "雨后的霓虹街道",
    en: "a neon-lit street after rain",
  },
  {
    id: "D2.SCENE.INDOOR.wooden_studio",
    dimension: "D2",
    field: "2.1_scene",
    zh: "木质工作室室内",
    en: "a sunlit wooden workshop interior",
  },
  {
    id: "D2.ERA.MODERN.contemporary_city",
    dimension: "D2",
    field: "2.2_era",
    zh: "现代都市背景",
    en: "contemporary modern city setting",
  },
  {
    id: "D2.TIME.DAYPART.dusk_glow",
    dimension: "D2",
    field: "2.3_time",
    zh: "黄昏暖光时刻",
    en: "dusk with warm amber glow",
  },
  {
    id: "D2.TIME.WEATHER.light_drizzle",
    dimension: "D2",
    field: "2.3_time",
    zh: "细雨蒙蒙",
    en: "light drizzle falling gently",
  },
  // D3: art style, lighting, color, shot, angle, camera move
  {
    id: "D3.ART.CINEMATIC.naturalist",
    dimension: "D3",
    field: "3.1_art_style",
    zh: "自然主义写实电影风",
    en: "naturalist cinematic realism",
  },
  {
    id: "D3.ART.INK.wash",
    dimension: "D3",
    field: "3.1_art_style",
    zh: "水墨淡彩画风",
    en: "delicate ink-wash illustration",
  },
  {
    id: "D3.LIGHT.SUN.window_warm",
    dimension: "D3",
    field: "3.3_lighting",
    zh: "窗边暖色柔阳",
    en: "warm window sunlight",
  },
  {
    id: "D3.COLOR.TONE.teal_amber",
    dimension: "D3",
    field: "3.4_color",
    zh: "青橙对比色调",
    en: "teal and amber color palette",
  },
  {
    id: "D3.SHOT.STD.medium_shot",
    dimension: "D3",
    field: "3.5_camera",
    zh: "中景构图",
    en: "medium shot framing",
  },
  {
    id: "D3.SHOT.STD.wide_shot",
    dimension: "D3",
    field: "3.5_camera",
    zh: "全景构图",
    en: "wide establishing shot",
  },
  {
    id: "D3.ANGLE.VERT.eye_level",
    dimension: "D3",
    field: "3.5_camera",
    zh: "平视机位",
    en: "eye-level camera angle",
  },
  {
    id: "D3.MOVE.ORBIT.orbit_360",
    dimension: "D3",
    field: "3.5_camera",
    zh: "平滑环绕运镜",
    en: "smooth orbital camera circling the subject",
  },
  {
    id: "D3.MOVE.DOLLY.pull_out",
    dimension: "D3",
    field: "3.5_camera",
    zh: "镜头匀速拉远",
    en: "camera pulls out smoothly",
  },
  {
    id: "D3.MOVE.AERIAL.fpv_drone",
    dimension: "D3",
    field: "3.5_camera",
    zh: "穿越机低空飞行",
    en: "fpv drone swooping low",
  },
  // Sound element usable in subjectGroups.voiceIds
  {
    id: "SND.VOICE.NARRATOR.warm_calm",
    dimension: "SND",
    field: "A.3_voice",
    zh: "温暖平静旁白声线",
    en: "warm calm narrative voice",
  },
];

const FIXTURE_ELEMENTS = ElementSchema.array().parse(fixture.elements);
const SYNTH_ELEMENTS: readonly Element[] = EXTRA_ELEMENT_SPECS.map((spec) =>
  ElementSchema.parse({
    id: spec.id,
    layer: "element",
    dimension: spec.dimension,
    field: spec.field,
    path: ["PBT", spec.field],
    name: { zh: spec.zh, en: spec.en },
    prompt: { zh: spec.zh, en: spec.en },
    prompt_injection_allowed: true,
    lifecycle: "active",
    version: "0.1.0",
    tier: "core",
    ...(spec.forbid !== undefined ? { conflict_rules: { FORBID: [...spec.forbid] } } : {}),
  }),
);
const ALL_ELEMENTS: readonly Element[] = [...FIXTURE_ELEMENTS, ...SYNTH_ELEMENTS];

const FIXTURE_SPECS = SpecItemSchema.array().parse(fixture.specs);
const INJECTED_SPEC_IDS = [
  "SPC.RATIO.16_9",
  "SPC.RATIO.9_16",
  "SPC.RATIO.VERT.9_16",
  "SPC.INPUT.i2v",
  "AV.RATIO.VERT.9_16",
] as const;

interface RecipeBuildSpec {
  readonly id: string;
  readonly field: string;
  readonly zh: string;
  readonly en: string;
  readonly elements: readonly string[];
  readonly forceLock?: Readonly<Record<string, unknown>>;
  readonly forbid?: readonly string[];
}

const SYNTH_RECIPE_SPECS: readonly RecipeBuildSpec[] = [
  {
    id: "RCP.PBT.STATIC_LOCK",
    field: "R.91",
    zh: "锁定固定镜头与图生视频",
    en: "Static i2v lock",
    elements: [],
    forceLock: {
      "SPC_4_1_002(i2v)": true,
      "D3.MOVE.STATIC.locked": true,
      aspect_ratio: "9:16",
    },
    forbid: ["orbit_360", "fpv_drone"],
  },
  {
    id: "RCP.PBT.ORBIT_LOCK",
    field: "R.92",
    zh: "环绕配方禁用雨衣与推近",
    en: "Orbit lock forbidding raincoat and push-in",
    elements: ["D3.MOVE.ORBIT.orbit_360"],
    forceLock: { input_mode: "i2v", motion_amplitude: "medium" },
    forbid: ["D1.LOOK.CLOTH.raincoat", "D3.MOVE.DOLLY.push_in"],
  },
  {
    id: "RCP.PBT.SELF_FORBID",
    field: "R.93",
    zh: "绑定元素与自身 FORBID 冲突",
    en: "Self-conflicting FORBID",
    elements: ["D3.SHOT.STD.medium_shot"],
    forceLock: { aspect_ratio: "16:9" },
    forbid: ["D3.SHOT.STD.medium_shot"],
  },
  {
    id: "RCP.PBT.BENIGN_MACRO",
    field: "R.94",
    zh: "无冲突日常叙事配方",
    en: "Benign narrative macro",
    elements: ["D2.TIME.DAYPART.dusk_glow"],
    forceLock: { motion_amplitude: "medium" },
  },
];

const FIXTURE_RECIPES = RecipeSchema.array().parse(fixture.recipes);
const SYNTH_RECIPES: readonly Recipe[] = SYNTH_RECIPE_SPECS.map((r) =>
  RecipeSchema.parse({
    id: r.id,
    layer: "recipe",
    dimension: "RCP",
    field: r.field,
    path: ["PBT 配方", r.en],
    name: { zh: r.zh, en: r.en },
    prompt_injection_allowed: false,
    lifecycle: "active",
    version: "0.1.0",
    tier: "core",
    elements: [...r.elements],
    ...(r.forceLock !== undefined || r.forbid !== undefined
      ? {
          conflict_rules: {
            ...(r.forceLock !== undefined ? { FORCE_LOCK: r.forceLock } : {}),
            ...(r.forbid !== undefined ? { FORBID: [...r.forbid] } : {}),
          },
        }
      : {}),
  }),
);
const ALL_RECIPES: readonly Recipe[] = [...FIXTURE_RECIPES, ...SYNTH_RECIPES];

// Pool of mutually compatible elements for general combination generation.
const GENERAL_ELEMENT_POOL: readonly string[] = [
  "D1.ROLE.HUMAN.AGE.young_adult",
  "D1.ROLE.CHAR.male_lead",
  "D1.ROLE.CHAR.fox_spirit",
  "D1.LOOK.CLOTH.raincoat",
  "D1.ACT.EXPR.BASIC.JOY.smile_soft",
  "D1.ACT.MOTION.walk_slowly",
  "D1.ACT.GESTURE.raise_cup",
  "D1.ACT.GESTURE.turn_head",
  "D2.SCENE.NATURE.MOUNTAIN.snow_peak",
  "D2.SCENE.URBAN.neon_street",
  "D2.SCENE.INDOOR.wooden_studio",
  "D2.TIME.DAYPART.dusk_glow",
  "D2.TIME.WEATHER.light_drizzle",
  "D3.ART.ANIME.JP.ghibli",
  "D3.ART.CINEMATIC.naturalist",
  "D3.LIGHT.QUALITY.soft",
  "D3.LIGHT.SUN.window_warm",
  "D3.COLOR.TONE.teal_amber",
  "D3.LOOK.FILM.35mm",
  "D3.SHOT.STD.close_up",
  "D3.SHOT.STD.medium_shot",
  "D3.ANGLE.VERT.eye_level",
  "D3.MOVE.ORBIT.orbit_360",
  "D3.MOVE.AERIAL.fpv_drone",
];
const ROLE_IDS: readonly string[] = [
  "D1.ROLE.HUMAN.AGE.young_adult",
  "D1.ROLE.CHAR.male_lead",
  "D1.ROLE.CHAR.fox_spirit",
];
const TRAIT_IDS: readonly string[] = ["D1.ROLE.HUMAN.AGE.young_adult"];
const LOOK_IDS: readonly string[] = ["D1.LOOK.CLOTH.raincoat", "D3.LOOK.FILM.35mm"];
const ACTION_IDS: readonly string[] = [
  "D1.ACT.EXPR.BASIC.JOY.smile_soft",
  "D1.ACT.MOTION.walk_slowly",
  "D1.ACT.GESTURE.raise_cup",
  "D1.ACT.GESTURE.turn_head",
];
const VOICE_IDS: readonly string[] = ["SND.VOICE.NARRATOR.warm_calm"];
const BENIGN_RECIPE_IDS = ["RCP.001", "RCP.PBT.BENIGN_MACRO"] as const;

const FIXTURE_MODELS = ModelProfileSchema.array().parse(fixture.models);
const ALL_MODEL_PROFILES: readonly ModelProfile[] = ALL_ACTIVE_MODELS.map((id, idx) => {
  const existing = FIXTURE_MODELS.find((m) => m.id === id);
  if (existing) return existing;
  return ModelProfileSchema.parse({
    id,
    modality: idx >= 10 ? "image" : "video",
    vendor: "PBT Synth Vendor",
    name: { zh: `${id} 测试档案`, en: `${id} profile` },
    lifecycle: "active",
    versions: [{ version: "1.0.0", lifecycle: "active", isDefault: true }],
    language: { preferred: "en", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 4000 },
    negativePolicy: { mode: "dedicated_field", fieldName: "negativePrompt" },
    nativeCapabilities: { seed: true, cameraControl: true, audioSync: idx < 10 },
  });
});

const registry = createLexiconRegistry({
  elements: ALL_ELEMENTS,
  specs: FIXTURE_SPECS,
  recipes: ALL_RECIPES,
  models: ALL_MODEL_PROFILES,
});
const compiler = createCompiler(registry);

const BASE_SPEC = SpecSchema.parse({
  id: "SPC.JOB.pbt_base",
  layer: "spec",
  dimension: "D4",
  prompt_injection_allowed: false,
  input_mode: "t2v",
  aspect_ratio: "16:9",
  duration_and_fps: { duration_sec: 5, fps: 24, speed_mode: "std" },
  resolution_and_quality: { resolution: "720p" },
  rights_and_compliance: { commercial_license_tier: "commercial" },
});

interface D4SpecInput {
  readonly inputMode: (typeof INPUT_MODES)[number];
  readonly sentinel: string;
  readonly useObjectWatermark: boolean;
  readonly seed: number;
  readonly durationSec: number;
  readonly fps: number;
  readonly speedMode: (typeof SPEED_MODES)[number];
  readonly resolution: (typeof RESOLUTIONS)[number];
  readonly qualityTier: (typeof QUALITY_TIERS)[number];
  readonly aspectRatio: (typeof ASPECT_RATIOS)[number];
}

function makeD4Specs(d: D4SpecInput): Spec {
  const watermark = d.useObjectWatermark
    ? { watermark_enabled: true, provenance_tag: d.sentinel, c2pa_signed: true }
    : d.sentinel;
  return SpecSchema.parse({
    id: BASE_SPEC.id,
    layer: "spec",
    dimension: "D4",
    prompt_injection_allowed: false,
    input_mode: d.inputMode,
    aspect_ratio: d.aspectRatio,
    duration_and_fps: {
      duration_sec: d.durationSec,
      fps: d.fps,
      speed_mode: d.speedMode,
    },
    resolution_and_quality: {
      resolution: d.resolution,
      quality_tier: d.qualityTier,
      dynamic_range: "sdr",
    },
    seed: d.seed,
    rights_and_compliance: {
      commercial_license_tier: "commercial",
      watermark_provenance: watermark,
    },
  });
}

const CLEAN_FREE_TEXTS = [
  "rain droplets on glass",
  "warm tungsten lantern",
  "微风拂过屋檐",
  "石板路反光",
  "soft window light",
] as const;

const INJECTED_FREETEXT_TOKENS = [
  "16:9",
  "9:16",
  "1080p",
  "--ar",
  "24fps",
  "SPC.RATIO.16_9",
] as const;

interface ForbidPair {
  readonly elementIds: readonly string[];
  readonly recipeIds: readonly string[];
  readonly expectedRule: "RECIPE_FORBID_VIOLATION" | "CONFLICT_FORBID_RULE";
}

// Each pair triggers FORBID in expandRecipes (model-independent).
const FORBID_PAIRS: readonly ForbidPair[] = [
  {
    elementIds: ["D1.LOOK.CLOTH.raincoat"],
    recipeIds: ["RCP.PBT.ORBIT_LOCK"],
    expectedRule: "RECIPE_FORBID_VIOLATION",
  },
  {
    elementIds: [],
    recipeIds: ["RCP.PBT.SELF_FORBID"],
    expectedRule: "RECIPE_FORBID_VIOLATION",
  },
  {
    elementIds: ["D1.LOOK.CLOTH.wetsuit", "D1.LOOK.CLOTH.wool_coat"],
    recipeIds: [],
    expectedRule: "CONFLICT_FORBID_RULE",
  },
  {
    elementIds: ["D3.MOVE.DOLLY.push_in", "D3.MOVE.DOLLY.pull_out"],
    recipeIds: [],
    expectedRule: "CONFLICT_FORBID_RULE",
  },
  {
    elementIds: ["D3.MOVE.ORBIT.orbit_360"],
    recipeIds: ["RCP.PBT.STATIC_LOCK"],
    expectedRule: "RECIPE_FORBID_VIOLATION",
  },
  {
    elementIds: ["D3.MOVE.ORBIT.orbit_360"],
    recipeIds: ["RCP.009"],
    expectedRule: "RECIPE_FORBID_VIOLATION",
  },
];

interface GeneratedCase {
  readonly elementIds: readonly string[];
  readonly groups: readonly SubjectGroupInput[];
  readonly recipeIds: readonly string[];
  readonly freeText: { readonly zh: string; readonly en: string };
  readonly expectedForbidRule?: ForbidPair["expectedRule"];
  readonly expectedBlockRule?: string;
  readonly targetModels: readonly string[];
  readonly modelVersion: string;
  readonly d4: D4SpecInput;
  readonly language: (typeof PROMPT_LANGUAGES)[number];
}

const hexTokenArb: fc.Arbitrary<string> = fc
  .array(fc.integer({ min: 0, max: 15 }), { minLength: 16, maxLength: 16 })
  .map((digits) => digits.map((d) => d.toString(16)).join(""));

const targetModelsArb: fc.Arbitrary<string[]> = fc
  .array(fc.integer({ min: 0, max: TARGET_MODEL_CHOICES.length - 1 }), {
    minLength: 1,
    maxLength: 2,
  })
  .map((indices) => Array.from(new Set(indices)).map((i) => TARGET_MODEL_CHOICES[i]!));

const subjectGroupsArb: fc.Arbitrary<SubjectGroupInput[]> = fc
  .array(
    fc.record({
      slot: fc.integer({ min: 1, max: 50 }),
      anchor: fc.option(fc.constantFrom(...ROLE_IDS), { nil: null }),
      trait: fc.option(fc.constantFrom(...TRAIT_IDS), { nil: null }),
      looks: fc.subarray([...LOOK_IDS], { maxLength: 2 }),
      actions: fc.subarray([...ACTION_IDS], { maxLength: 2 }),
      voices: fc.subarray([...VOICE_IDS], { maxLength: 1 }),
    }),
    { minLength: 0, maxLength: 3 },
  )
  .map((items) => {
    const seenIds = new Set<string>();
    const groups: SubjectGroupInput[] = [];
    for (const item of items) {
      const id = `group_${item.slot}`;
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      groups.push({
        id,
        ...(item.anchor !== null ? { anchorId: item.anchor } : {}),
        ...(item.trait !== null ? { traitIds: [item.trait] } : {}),
        ...(item.looks.length > 0 ? { lookIds: item.looks } : {}),
        ...(item.actions.length > 0 ? { actionIds: item.actions } : {}),
        ...(item.voices.length > 0 ? { voiceIds: item.voices } : {}),
      });
    }
    return groups;
  });

const d4Arb: fc.Arbitrary<D4SpecInput> = fc
  .tuple(
    fc.constantFrom(...INPUT_MODES),
    hexTokenArb,
    fc.boolean(),
    fc.integer({ min: 10_000_000, max: 999_999_999 }),
    fc.integer({ min: 3, max: 12 }),
    fc.constantFrom(24, 25, 30, 60),
    fc.constantFrom(...SPEED_MODES),
    fc.constantFrom(...RESOLUTIONS),
    fc.constantFrom(...QUALITY_TIERS),
    fc.constantFrom(...ASPECT_RATIOS),
  )
  .map((t) => ({
    inputMode: t[0],
    sentinel: `ZSX_D4_SENTINEL_${t[1]}`,
    useObjectWatermark: t[2],
    seed: t[3],
    durationSec: t[4],
    fps: t[5],
    speedMode: t[6],
    resolution: t[7],
    qualityTier: t[8],
    aspectRatio: t[9],
  }));

const cleanFreeTextArb: fc.Arbitrary<{ zh: string; en: string }> = fc
  .constantFrom(...CLEAN_FREE_TEXTS)
  .map((s) => ({ zh: s, en: s }));

const commonArb = fc.tuple(
  targetModelsArb,
  fc.option(fc.constantFrom(...MODEL_VERSIONS), { nil: "" }),
  d4Arb,
  fc.constantFrom(...PROMPT_LANGUAGES),
);

const cleanArb: fc.Arbitrary<GeneratedCase> = fc
  .tuple(
    commonArb,
    fc.subarray([...GENERAL_ELEMENT_POOL], { maxLength: 4 }),
    subjectGroupsArb,
    fc.subarray([...BENIGN_RECIPE_IDS], { maxLength: 1 }),
    cleanFreeTextArb,
  )
  .map(([common, elementIds, groups, recipeIds, freeText]) => ({
    elementIds,
    groups,
    recipeIds,
    freeText,
    targetModels: common[0],
    modelVersion: common[1],
    d4: common[2],
    language: common[3],
  }));

const mixedRecipesArb: fc.Arbitrary<GeneratedCase> = fc
  .tuple(
    commonArb,
    fc.subarray([...GENERAL_ELEMENT_POOL], { maxLength: 4 }),
    subjectGroupsArb,
    fc.subarray(
      [
        ...BENIGN_RECIPE_IDS,
        "RCP.PBT.STATIC_LOCK",
        "RCP.PBT.ORBIT_LOCK",
        "RCP.PBT.SELF_FORBID",
        "RCP.009",
      ],
      { maxLength: 2 },
    ),
    cleanFreeTextArb,
  )
  .map(([common, elementIds, groups, recipeIds, freeText]) => ({
    elementIds,
    groups,
    recipeIds,
    freeText,
    targetModels: common[0],
    modelVersion: common[1],
    d4: common[2],
    language: common[3],
  }));

const specInElementsArb: fc.Arbitrary<GeneratedCase> = fc
  .tuple(
    commonArb,
    fc.subarray([...GENERAL_ELEMENT_POOL], { maxLength: 3 }),
    subjectGroupsArb,
    fc.constantFrom(...INJECTED_SPEC_IDS),
    cleanFreeTextArb,
  )
  .map(([common, baseIds, groups, specId, freeText]) => ({
    elementIds: [...baseIds, specId],
    groups,
    recipeIds: [],
    freeText,
    expectedBlockRule: "SPEC_IN_ELEMENTS_FORBIDDEN",
    targetModels: common[0],
    modelVersion: common[1],
    d4: common[2],
    language: common[3],
  }));

const freeTextLeakArb: fc.Arbitrary<GeneratedCase> = fc
  .tuple(
    commonArb,
    fc.subarray([...GENERAL_ELEMENT_POOL], { maxLength: 3 }),
    subjectGroupsArb,
    fc.constantFrom(...FREETEXT_LANGS),
    fc.constantFrom(...INJECTED_FREETEXT_TOKENS),
  )
  .map(([common, elementIds, groups, lang, token]) => ({
    elementIds,
    groups,
    recipeIds: [],
    freeText:
      lang === "zh"
        ? { zh: `雨夜街景 ${token} 灯笼微光`, en: "warm lantern light" }
        : { zh: "暖色灯笼微光", en: `cinematic frame with ${token} suffix` },
    expectedBlockRule: "D4_SPEC_IN_FREETEXT_FORBIDDEN",
    targetModels: common[0],
    modelVersion: common[1],
    d4: common[2],
    language: common[3],
  }));

const forbidInjectionArb: fc.Arbitrary<GeneratedCase> = fc
  .tuple(
    commonArb,
    fc.subarray([...GENERAL_ELEMENT_POOL], { maxLength: 2 }),
    fc.integer({ min: 0, max: FORBID_PAIRS.length - 1 }),
    cleanFreeTextArb,
  )
  .map(([common, extraIds, pairIndex, freeText]) => {
    const pair = FORBID_PAIRS[pairIndex]!;
    return {
      elementIds: [...extraIds, ...pair.elementIds],
      groups: [],
      recipeIds: [...pair.recipeIds],
      freeText,
      expectedForbidRule: pair.expectedRule,
      targetModels: common[0],
      modelVersion: common[1],
      d4: common[2],
      language: common[3],
    };
  });

// Weighted mix: ~45% mostly-unblocked, ~55% injected / FORBID combinations.
const caseArb: fc.Arbitrary<GeneratedCase> = fc.oneof(
  { weight: 5, arbitrary: cleanArb },
  { weight: 1, arbitrary: mixedRecipesArb },
  { weight: 2, arbitrary: specInElementsArb },
  { weight: 2, arbitrary: freeTextLeakArb },
  { weight: 2, arbitrary: forbidInjectionArb },
);

const injectedCaseArb: fc.Arbitrary<GeneratedCase> = fc.oneof(
  { weight: 2, arbitrary: specInElementsArb },
  { weight: 2, arbitrary: freeTextLeakArb },
  { weight: 2, arbitrary: forbidInjectionArb },
);

function buildCompileInput(gc: GeneratedCase, targetModel: string): CompileInput {
  const groups = gc.groups.map((g) => ({
    id: g.id,
    ...(g.actorId !== undefined ? { actorId: g.actorId } : {}),
    ...(g.anchorId !== undefined ? { anchorId: g.anchorId } : {}),
    ...(g.traitIds !== undefined ? { traitIds: [...g.traitIds] } : {}),
    ...(g.lookIds !== undefined ? { lookIds: [...g.lookIds] } : {}),
    ...(g.actionIds !== undefined ? { actionIds: [...g.actionIds] } : {}),
    ...(g.voiceIds !== undefined ? { voiceIds: [...g.voiceIds] } : {}),
  }));
  return {
    elementIds: [...gc.elementIds],
    ...(groups.length > 0 ? { subjectGroups: groups } : {}),
    recipeIds: [...gc.recipeIds],
    specs: makeD4Specs(gc.d4),
    targetModel,
    ...(gc.modelVersion !== "" ? { modelVersion: gc.modelVersion } : {}),
    canonicalOverrides: {
      version: "0.1.0",
      slots: {},
      freeText: { zh: gc.freeText.zh, en: gc.freeText.en },
    },
    language: gc.language,
  };
}

function makeDeterministicCase(overrides: Partial<GeneratedCase> = {}): GeneratedCase {
  return {
    elementIds: [
      "D1.ROLE.HUMAN.AGE.young_adult",
      "D2.SCENE.NATURE.MOUNTAIN.snow_peak",
      "D3.LIGHT.QUALITY.soft",
    ],
    groups: [],
    recipeIds: [],
    freeText: { zh: "暖色灯笼微光", en: "warm lantern light" },
    targetModels: ["kling"],
    modelVersion: "",
    d4: {
      inputMode: "t2v",
      sentinel: "ZSX_D4_SENTINEL_DETERMINISTIC01",
      useObjectWatermark: false,
      seed: 876543219,
      durationSec: 5,
      fps: 24,
      speedMode: "std",
      resolution: "1080p",
      qualityTier: "high",
      aspectRatio: "16:9",
    },
    language: "en",
    ...overrides,
  };
}

function assertFailClosed(result: CompileResult): void {
  expect(result.prompt).toBe("");
  expect(result.negative ?? "").toBe("");
  expect(Object.keys(result.params)).toHaveLength(0);
}

function assertNoD4LeakInText(result: CompileResult, gc: GeneratedCase): void {
  const text = [result.prompt, result.negative ?? ""].join("\n");
  expect(text).not.toContain(gc.d4.sentinel);
  expect(text).not.toContain(String(gc.d4.seed));
  expect(text).not.toMatch(/\b(?:480p|540p|720p|1080p|2k|4k|16:9|9:16|1:1|4:3|3:4|21:9)\b/i);
  expect(text).not.toMatch(/\b\d+\s*fps\b|--(?:ar|seed)\s/i);
}

function assertRetiredRouting(result: CompileResult, targetModel: string): void {
  if (!RETIRED_MODEL_IDS.includes(targetModel)) return;
  expect(ACTIVE_MODEL_SET.has(result.model)).toBe(true);
  expect(result.routedFromModel).toBe(targetModel);
  expect(result.warnings.some((w) => w.code === "MODEL_RETIRED_FALLBACK")).toBe(true);
}

describe("compiler property-based red lines and contracts", () => {
  it("sanity: registry is complete and all three fail-closed injection classes really trigger", () => {
    expect(registry.listModelProfiles()).toHaveLength(16);
    for (const m of ALL_ACTIVE_MODELS) {
      expect(registry.getModelProfile(m)?.lifecycle).toBe("active");
    }
    for (const prefix of ["D1.", "D2.", "D3."]) {
      expect(SYNTH_ELEMENTS.some((e) => e.id.startsWith(prefix))).toBe(true);
    }
    expect(SYNTH_RECIPES.some((r) => r.conflict_rules?.FORCE_LOCK !== undefined)).toBe(true);
    expect(SYNTH_RECIPES.some((r) => r.conflict_rules?.FORBID !== undefined)).toBe(true);

    // Source 1: SPEC_IN_ELEMENTS_FORBIDDEN
    for (const specId of INJECTED_SPEC_IDS) {
      const res = compiler.compile(
        buildCompileInput(
          makeDeterministicCase({
            elementIds: [specId],
            expectedBlockRule: "SPEC_IN_ELEMENTS_FORBIDDEN",
          }),
          "kling",
        ),
      );
      expect(res.blocked.length).toBeGreaterThan(0);
      expect(res.blocked.some((b) => b.ruleId === "SPEC_IN_ELEMENTS_FORBIDDEN")).toBe(true);
      assertFailClosed(res);
    }

    // Source 2: D4_SPEC_IN_FREETEXT_FORBIDDEN (zh & en, all tokens)
    for (const lang of FREETEXT_LANGS) {
      for (const token of INJECTED_FREETEXT_TOKENS) {
        const freeText =
          lang === "zh"
            ? { zh: `雨夜街景 ${token} 灯笼微光`, en: "warm light" }
            : { zh: "暖光", en: `cinematic frame with ${token} suffix` };
        const res = compiler.compile(
          buildCompileInput(
            makeDeterministicCase({
              elementIds: [],
              freeText,
              expectedBlockRule: "D4_SPEC_IN_FREETEXT_FORBIDDEN",
            }),
            "midjourney",
          ),
        );
        expect(res.blocked.length).toBeGreaterThan(0);
        expect(res.blocked.some((b) => b.ruleId === "D4_SPEC_IN_FREETEXT_FORBIDDEN")).toBe(true);
        assertFailClosed(res);
      }
    }

    // Source 3: RECIPE_FORBID_VIOLATION & CONFLICT_FORBID_RULE
    const seenForbidRules = new Set<string>();
    FORBID_PAIRS.forEach((pair) => {
      const res = compiler.compile(
        buildCompileInput(
          makeDeterministicCase({
            elementIds: [...pair.elementIds],
            recipeIds: [...pair.recipeIds],
            expectedForbidRule: pair.expectedRule,
          }),
          "kling",
        ),
      );
      expect(res.blocked.length).toBeGreaterThan(0);
      expect(res.blocked.some((b) => b.ruleId === pair.expectedRule)).toBe(true);
      for (const b of res.blocked) {
        if (b.ruleId === "RECIPE_FORBID_VIOLATION" || b.ruleId === "CONFLICT_FORBID_RULE") {
          seenForbidRules.add(b.ruleId);
        }
      }
      assertFailClosed(res);
    });
    expect(seenForbidRules.has("RECIPE_FORBID_VIOLATION")).toBe(true);
    expect(seenForbidRules.has("CONFLICT_FORBID_RULE")).toBe(true);

    // Non-blocked baseline sanity across all 16 active models
    for (const model of ALL_ACTIVE_MODELS) {
      const res = compiler.compile(buildCompileInput(makeDeterministicCase(), model));
      expect(res.blocked).toEqual([]);
      expect(res.prompt.length).toBeGreaterThan(0);
    }
  });

  it("Property 1: when not blocked, D4 sentinels and seed strings never enter prompt or negative", () => {
    const stats = { unblocked: 0, blocked: 0 };
    const unblockedModels = new Set<string>();
    fc.assert(
      fc.property(caseArb, (gc) => {
        for (const targetModel of gc.targetModels) {
          const result = compiler.compile(buildCompileInput(gc, targetModel));
          assertRetiredRouting(result, targetModel);
          if (result.blocked.length > 0) {
            stats.blocked += 1;
            assertFailClosed(result);
          } else {
            stats.unblocked += 1;
            unblockedModels.add(result.model);
            assertNoD4LeakInText(result, gc);
          }
        }
      }),
      FC_PARAMS,
    );
    expect(stats.unblocked).toBeGreaterThanOrEqual(90);
    expect(stats.blocked).toBeGreaterThanOrEqual(30);
    expect(unblockedModels.size).toBe(16);
  });

  it("Property 1 (deterministic): zero sentinel leak across all 16 active models and retired-routed targets", () => {
    for (const useObjectWatermark of [false, true]) {
      for (const targetModel of [...ALL_ACTIVE_MODELS, ...RETIRED_MODEL_IDS]) {
        const gc = makeDeterministicCase({
          recipeIds: ["RCP.PBT.BENIGN_MACRO"],
          groups: [
            { id: "g0", anchorId: "D1.ROLE.CHAR.male_lead", lookIds: ["D1.LOOK.CLOTH.raincoat"] },
          ],
          d4: {
            ...makeDeterministicCase().d4,
            sentinel: `ZSX_D4_SENTINEL_${targetModel}_${useObjectWatermark ? "OBJ" : "STR"}`,
            useObjectWatermark,
            aspectRatio: useObjectWatermark ? "9:16" : "16:9",
            resolution: "4k",
          },
        });
        const result = compiler.compile(buildCompileInput(gc, targetModel));
        expect(result.blocked).toEqual([]);
        expect(result.prompt.length).toBeGreaterThan(0);
        assertNoD4LeakInText(result, gc);
        assertRetiredRouting(result, targetModel);

        // Contrast: Midjourney places seed in params.cli_flags, never in prompt.
        if (targetModel === "midjourney") {
          expect(String(result.params["cli_flags_string"])).toContain(`--seed ${gc.d4.seed}`);
        }
      }
    }
  });

  it("Property 2: fail-closed blocking contract holds whenever blocked is non-empty", () => {
    let blockedRuns = 0;
    fc.assert(
      fc.property(caseArb, (gc) => {
        for (const targetModel of gc.targetModels) {
          const result = compiler.compile(buildCompileInput(gc, targetModel));
          if (result.blocked.length > 0) {
            blockedRuns += 1;
            assertFailClosed(result);
          }
          assertRetiredRouting(result, targetModel);
        }
      }),
      FC_PARAMS,
    );
    expect(blockedRuns).toBeGreaterThanOrEqual(60);
  });

  it("Property 2 (targeted injections): three high-frequency sources always produce non-empty blocked and fail closed", () => {
    fc.assert(
      fc.property(injectedCaseArb, (gc) => {
        for (const targetModel of gc.targetModels) {
          const result = compiler.compile(buildCompileInput(gc, targetModel));
          expect(result.blocked.length).toBeGreaterThan(0);
          assertFailClosed(result);
          if (gc.expectedBlockRule !== undefined) {
            expect(result.blocked.some((b) => b.ruleId === gc.expectedBlockRule)).toBe(true);
          }
          if (gc.expectedForbidRule !== undefined) {
            expect(result.blocked.some((b) => b.ruleId === gc.expectedForbidRule)).toBe(true);
          }
        }
      }),
      FC_PARAMS,
    );
  });

  it("Property 3: retired models in RETIRED_LIFECYCLE_FALLBACK converge to active models with fallback warning", () => {
    const stats = { blocked: 0, unblocked: 0 };
    fc.assert(
      fc.property(caseArb, fc.constantFrom(...RETIRED_MODEL_IDS), (gc, retiredModel) => {
        const result = compiler.compile(buildCompileInput(gc, retiredModel));
        assertRetiredRouting(result, retiredModel);
        if (result.blocked.length > 0) {
          stats.blocked += 1;
          assertFailClosed(result);
        } else {
          stats.unblocked += 1;
          expect(result.prompt.length).toBeGreaterThan(0);
          assertNoD4LeakInText(result, gc);
        }
      }),
      FC_PARAMS,
    );
    expect(stats.blocked).toBeGreaterThan(0);
    expect(stats.unblocked).toBeGreaterThan(0);

    // Deterministic cross-check of all retired keys x (blocked, non-blocked).
    for (const retiredModel of RETIRED_MODEL_IDS) {
      for (const isBlocked of [false, true]) {
        const gc = isBlocked
          ? makeDeterministicCase({ elementIds: ["SPC.RATIO.16_9"] })
          : makeDeterministicCase();
        const result = compiler.compile(buildCompileInput(gc, retiredModel));
        assertRetiredRouting(result, retiredModel);
        expect(result.model).not.toBe(retiredModel);
        if (isBlocked) {
          expect(result.blocked.length).toBeGreaterThan(0);
          assertFailClosed(result);
        } else {
          expect(result.blocked).toEqual([]);
          assertNoD4LeakInText(result, gc);
        }
      }
    }
  });

  it("Property 4: compile is pure and deterministic and never mutates input", () => {
    fc.assert(
      fc.property(caseArb, (gc) => {
        const targetModel = gc.targetModels[0] ?? "kling";
        const input = buildCompileInput(gc, targetModel);
        const snapshot = JSON.stringify(input);
        const first = compiler.compile(input);
        const second = compiler.compile(input);
        expect(second).toEqual(first);
        expect(JSON.stringify(input)).toBe(snapshot);
      }),
      FC_PARAMS,
    );
  });
});
