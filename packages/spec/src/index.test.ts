import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  AssetSchema,
  BilingualTextSchema,
  CanonicalPromptSchema,
  CanvasAssetSpecSchema,
  CanvasBindingsSchema,
  CanvasEdgeSpecSchema,
  CharacterPackSchema,
  ConflictRulesSchema,
  DimensionKindSchema,
  ElementSchema,
  LayerKindSchema,
  LifecycleStateSchema,
  ModelProfileSchema,
  ProjectSchema,
  findNonPortableMedia,
  RecipeSchema,
  ReferenceAssetSchema,
  SafetySchema,
  SemanticIdSchema,
  SemverSchema,
  ShotControlPackRefSchema,
  ShotLocalImageRetakeSchema,
  ShotRetakeSnapshotSchema,
  ShotSchema,
  ShotSubjectGroupSchema,
  SpatialSubjectDirectiveSchema,
  SpecItemSchema,
  SpecMetadataSchema,
  SpecSchema,
  StageBlockingActorSchema,
  SupportLevelSchema,
  TierSchema,
  TimelineClipSchema,
  VideoRetakeReceiptSchema,
  validateLayerIsolation,
  MAX_PROJECT_ARCHIVE_BYTES,
  inspectProjectCompatibility,
  parseProjectArchiveText,
  reattachPreservedUnknown,
  sha256Hex,
  utf8ByteLength,
  type CanonicalPrompt,
  type CanvasAssetSpec,
  type CanvasBindings,
  type CanvasEdgeSpec,
  type CharacterPack,
  type Element,
  type ModelProfile,
  type Project,
  type Recipe,
  type ReferenceAsset,
  type Shot,
  type ShotControlPackRef,
  type ShotRetakeSnapshot,
  type Spec,
  type SpecItem,
  type SpecMetadata,
  type StageBlockingActor,
} from "./index.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const SCHEMA_DIR = resolve(__dirname, "../schema");

const validElement: Element = {
  id: "D3.MOVE.DOLLY.push_in",
  alias_ids: ["ELM_3_5_014", "AV.MOVE.DOLLY.push_in"],
  layer: "element",
  dimension: "D3",
  field: "3.5_camera",
  path: ["美学与视听", "摄影与运镜", "推拉运镜", "推镜"],
  name: { zh: "推镜", en: "Dolly Push-In" },
  prompt: {
    zh: "镜头缓慢向前推进靠近主体",
    en: "camera slowly pushes in toward the subject",
  },
  prompt_injection_allowed: true,
  support: {
    kling: "prompt",
    pixverse: "native",
    vidu: "native",
  },
  api_param_bindings: {
    hailuo: "[推进]",
    pixverse: { camera_movement: "push_in" },
  },
  overrides: {
    kling: { prompt: "slow 10 cm push in", notes: "Kling 4.0 prefers distance + speed" },
  },
  conflict_rules: {
    FORBID: ["D3.MOVE.DOLLY.pull_out"],
    REPLACE_FOR_kling: "slow push in toward subject",
  },
  tier: "core",
  lifecycle: "active",
  safety: { nsfw: false, likeness: false, ip: false },
  examples: "镜头缓慢向前推进靠近橘猫",
  sources: ["docs/STANDARD.md"],
  version: "0.1.0",
};

const validSpecMetadata: SpecMetadata = {
  input_mode: "i2v",
  model_compatibility: {
    primary_routed_model: "kling",
    compatible_models: ["kling", "seedance", "veo"],
    retired_fallback_map: { sora_2: "kling" },
    support_tier: "native",
    api_feature_bindings: { mode: "pro" },
  },
  aspect_ratio: "16:9",
  duration_and_fps: {
    duration_sec: 5,
    fps: 24,
    speed_mode: "pro",
  },
  resolution_and_quality: {
    resolution: "1080p",
    width: 1920,
    height: 1080,
    dynamic_range: "hdr",
  },
  ai_reusability: {
    loop_mode: "none",
    keying_friendliness: "medium",
    motion_amplitude_level: 2,
    consistency_asset_type: "character",
    character_pack_id: "CHR.orange_cat",
  },
  audio_track_spec: {
    enabled: true,
    mode: "native_sync",
    channels: "stereo",
    has_subtitles: false,
    has_bgm: false,
  },
  rights_and_compliance: {
    commercial_license_tier: "commercial",
    watermark_provenance: {
      watermark_enabled: false,
      provenance_tag: "zsx-v0.1",
      c2pa_signed: true,
    },
    compliance_audit_tags: ["sfw", "licensed-vrm"],
    audit_record_hash: "sha256:abcdef0123456789",
  },
  seed: 42,
};

const validSpecItem: SpecItem = {
  id: "SPC.RATIO.16_9",
  alias_ids: ["AV.RATIO.16_9", "SPC_4_3_001"],
  layer: "spec",
  dimension: "D4",
  field: "4.3_aspect_ratio",
  path: ["生产与规格", "画幅", "横屏", "16:9"],
  name: { zh: "16:9 横屏", en: "16:9 Widescreen" },
  prompt_injection_allowed: false,
  api_param_bindings: {
    kling: { aspect_ratio: "16:9" },
    seedance: { ratio: "16:9" },
  },
  tier: "core",
  lifecycle: "active",
  version: "0.1.0",
  metadata: {
    aspect_ratio: "16:9",
  },
};

const validRecipe: Recipe = {
  id: "RCP.squish_it",
  alias_ids: ["RCP_R1_001"],
  layer: "recipe",
  dimension: "RCP",
  field: "recipe.02_material_fx",
  path: ["玩法配方", "材质变形", "万物捏捏乐"],
  name: { zh: "万物捏捏乐", en: "Squish It" },
  prompt_injection_allowed: false,
  elements: {
    shot: "D3.SHOT.close_up",
    camera_move: "D3.MOVE.STATIC.static",
    lighting: "D3.LIGHT.softbox",
  },
  conflict_rules: {
    FORCE_LOCK: {
      input_mode: "SPC.INPUT.i2v",
      motion_amplitude_level: 2,
      shot: "D3.SHOT.close_up",
    },
    FORBID: ["D3.MOVE.ORBIT.*", "D3.MOVE.FPV.*", "D3.SHOT.extreme_long_shot"],
    RECOMMEND_LOCK: ["D3.LIGHT.softbox"],
  },
  native_templates: {
    pixverse: {
      mode: "native_template+prompt",
      template_id: "squish_340",
      params: { effect: "squish" },
      fallback_prompt: {
        zh: "双手轻捏主体使其产生Q弹形变",
        en: "hands gently squish the subject with soft elastic deformation",
      },
    },
    kling: "squish_effect",
  },
  tier: "extended",
  lifecycle: "active",
  version: "0.1.0",
};

describe("@zsx/spec primitives & unified dictionary", () => {
  it("validates basic enums, bilingual text, semver, semantic IDs, safety, and conflict rules", () => {
    expect(LayerKindSchema.parse("element")).toBe("element");
    expect(DimensionKindSchema.parse("SND")).toBe("SND");
    expect(SupportLevelSchema.parse("prompt-weak")).toBe("prompt-weak");
    expect(LifecycleStateSchema.parse("retired")).toBe("retired");
    expect(TierSchema.parse("core")).toBe("core");
    expect(BilingualTextSchema.parse({ zh: "橘猫", en: "Orange Cat" })).toEqual({
      zh: "橘猫",
      en: "Orange Cat",
    });
    expect(SemverSchema.parse("0.1.0")).toBe("0.1.0");
    expect(SemverSchema.parse("1.2.3-rc.1")).toBe("1.2.3-rc.1");
    expect(SemanticIdSchema.parse("D1.ROLE.ANIMAL.PET_CAT.ragdoll")).toBe(
      "D1.ROLE.ANIMAL.PET_CAT.ragdoll",
    );
    expect(SafetySchema.parse({ nsfw: false, likeness: false, ip: false })).toEqual({
      nsfw: false,
      likeness: false,
      ip: false,
    });
    expect(
      ConflictRulesSchema.parse({
        FORCE_LOCK: { input_mode: "i2v" },
        FORBID: ["D3.MOVE.ORBIT.*"],
        LIFECYCLE_FALLBACK: { sora_2: ["kling", "veo"] },
        REPLACE_FOR_runway: "slow camera push forward",
      }),
    ).toBeDefined();
  });

  it("rejects malformed semver, malformed semantic IDs, empty bilingual text, and unknown conflict keys", () => {
    expect(SemverSchema.safeParse("v1.0.0").success).toBe(false);
    expect(SemverSchema.safeParse("01.0.0").success).toBe(false);

    for (const badId of ["D1", "D1.", ".D1.cat", "D1..cat", "D1.cat dog", "d1.cat", "D1.cat*"]) {
      expect(SemanticIdSchema.safeParse(badId).success).toBe(false);
    }

    expect(BilingualTextSchema.safeParse({ zh: "   ", en: "Cat" }).success).toBe(false);
    expect(BilingualTextSchema.safeParse({ zh: "猫", en: "" }).success).toBe(false);
    expect(ConflictRulesSchema.safeParse({ UNKNOWN_RULE: ["x"] }).success).toBe(false);
  });
});

describe("@zsx/spec mandatory red-line isolation guards", () => {
  it("reports invalid fields without serializing their object graphs", () => {
    const field: Record<string, unknown> = { nested: 1n };
    field["cycle"] = field;
    for (const patch of [{ layer: field }, { dimension: field }, { id: field }]) {
      const result = validateLayerIsolation({ ...validElement, ...patch });
      expect(result.valid).toBe(false);
      expect(result.errors[0]).toContain("[object Object]");
    }
  });

  it("RED LINE 1: rejects layer: 'spec' with prompt_injection_allowed: true", () => {
    const poisonedSpecItem = { ...validSpecItem, prompt_injection_allowed: true };
    expect(SpecItemSchema.safeParse(poisonedSpecItem).success).toBe(false);
    expect(SpecSchema.safeParse(poisonedSpecItem).success).toBe(false);
    expect(AssetSchema.safeParse(poisonedSpecItem).success).toBe(false);

    const poisonedMetadata = {
      ...validSpecMetadata,
      layer: "spec",
      prompt_injection_allowed: true,
    };
    expect(SpecMetadataSchema.safeParse(poisonedMetadata).success).toBe(false);

    const guard = validateLayerIsolation(poisonedSpecItem);
    expect(guard.valid).toBe(false);
    expect(guard.errors.some((msg) => msg.includes("prompt_injection_allowed === false"))).toBe(
      true,
    );
  });

  it("RED LINE 2: rejects layer: 'recipe' with prompt_injection_allowed: true", () => {
    const poisonedRecipe = { ...validRecipe, prompt_injection_allowed: true };
    expect(RecipeSchema.safeParse(poisonedRecipe).success).toBe(false);
    expect(AssetSchema.safeParse(poisonedRecipe).success).toBe(false);

    const guard = validateLayerIsolation(poisonedRecipe);
    expect(guard.valid).toBe(false);
    expect(guard.errors.some((msg) => msg.includes("prompt_injection_allowed === false"))).toBe(
      true,
    );
  });

  it("RED LINE 3: rejects layer: 'element' with prompt_injection_allowed: false", () => {
    const brokenElement = { ...validElement, prompt_injection_allowed: false };
    expect(ElementSchema.safeParse(brokenElement).success).toBe(false);
    expect(AssetSchema.safeParse(brokenElement).success).toBe(false);

    const guard = validateLayerIsolation(brokenElement);
    expect(guard.valid).toBe(false);
    expect(guard.errors.some((msg) => msg.includes("prompt_injection_allowed === true"))).toBe(
      true,
    );
  });

  it("RED LINE 4: rejects invalid ID prefix for Element, SpecItem, and Recipe", () => {
    const d1WithD3Prefix = {
      ...validElement,
      dimension: "D1" as const,
      id: "D3.ROLE.cat",
    };
    expect(ElementSchema.safeParse(d1WithD3Prefix).success).toBe(false);
    expect(validateLayerIsolation(d1WithD3Prefix).valid).toBe(false);

    const d1WithLegacyPerPrefix = {
      ...validElement,
      dimension: "D1" as const,
      id: "PER.ROLE.cat",
    };
    expect(ElementSchema.safeParse(d1WithLegacyPerPrefix).success).toBe(false);
    expect(validateLayerIsolation(d1WithLegacyPerPrefix).valid).toBe(false);

    const specWithElementPrefix = { ...validSpecItem, id: "D3.RATIO.16_9" };
    expect(SpecItemSchema.safeParse(specWithElementPrefix).success).toBe(false);

    const recipeWithElementPrefix = { ...validRecipe, id: "D1.squish_it" };
    expect(RecipeSchema.safeParse(recipeWithElementPrefix).success).toBe(false);
  });
});

describe("@zsx/spec 9 core schemas positive & negative coverage", () => {
  it("validates ElementSchema and rejects missing prompt", () => {
    expect(ElementSchema.parse(validElement)).toEqual(validElement);
    expect(AssetSchema.parse(validElement).layer).toBe("element");
    expect(validateLayerIsolation(validElement)).toEqual({
      valid: true,
      layer: "element",
      errors: [],
    });

    const { prompt: _omitted, ...withoutPrompt } = validElement;
    expect(ElementSchema.safeParse(withoutPrompt).success).toBe(false);
  });

  it("validates SpecItemSchema, SpecMetadataSchema, and unified SpecSchema", () => {
    expect(SpecItemSchema.parse(validSpecItem)).toEqual(validSpecItem);
    expect(SpecMetadataSchema.parse(validSpecMetadata)).toEqual(validSpecMetadata);
    expect(validateLayerIsolation(validSpecItem)).toEqual({
      valid: true,
      layer: "spec",
      errors: [],
    });

    // SpecSchema works seamlessly for both @zsx/lexicon SpecItem and @zsx/compiler CompileInput.specs
    const lexiconSpec: Spec = validSpecItem;
    expect(SpecSchema.parse(lexiconSpec).id).toBe("SPC.RATIO.16_9");

    const compilerSpec: Spec = {
      id: "SPC.COMPILE.job_01",
      layer: "spec",
      prompt_injection_allowed: false,
      ...validSpecMetadata,
    };
    expect(SpecSchema.parse(compilerSpec).input_mode).toBe("i2v");

    expect(
      SpecMetadataSchema.safeParse({
        ...validSpecMetadata,
        aspect_ratio: "ultra-wide",
      }).success,
    ).toBe(false);
    expect(
      SpecMetadataSchema.safeParse({
        ...validSpecMetadata,
        duration_and_fps: { duration_sec: -5 },
      }).success,
    ).toBe(false);
  });

  it("validates RecipeSchema with array or slot-map elements", () => {
    expect(RecipeSchema.parse(validRecipe)).toEqual(validRecipe);
    expect(validateLayerIsolation(validRecipe)).toEqual({
      valid: true,
      layer: "recipe",
      errors: [],
    });

    const arrayRecipe: Recipe = {
      ...validRecipe,
      elements: ["D3.SHOT.close_up", "D3.MOVE.STATIC.static"],
    };
    expect(RecipeSchema.parse(arrayRecipe).elements).toHaveLength(2);
    expect(RecipeSchema.safeParse({ ...validRecipe, elements: ["not-an-id"] }).success).toBe(
      false,
    );
  });

  it("validates CharacterPackSchema", () => {
    const pack: CharacterPack = {
      id: "CHR.orange_cat_01",
      name: { zh: "古镇橘猫", en: "Old Town Orange Cat" },
      elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
      refs: [
        {
          id: "REF.cat_front",
          kind: "image",
          uri: "assets/cat_front.png",
          role: "front",
          license_verified: true,
        },
      ],
      vrmParams: {
        ageStage: "adult",
        heightMeters: 1.68,
        shoulderRatio: 1.0,
        bodyMassRatio: 1.0,
      },
      specs: validSpecMetadata,
      safety: { nsfw: false, likeness: false, ip: false },
      version: "0.1.0",
    };

    expect(CharacterPackSchema.parse(pack)).toEqual(pack);
    expect(
      CharacterPackSchema.safeParse({
        ...pack,
        elements: ["SPC.RATIO.16_9"],
      }).success,
    ).toBe(false);
    expect(
      CharacterPackSchema.safeParse({
        ...pack,
        vrmParams: { ageStage: "adult", heightMeters: 5.0 },
      }).success,
    ).toBe(false);
  });

  it("validates ShotSchema", () => {
    const shot: Shot = {
      id: "SHOT.001",
      name: { zh: "雪夜推镜", en: "Snow Night Push-In" },
      elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby", "D3.MOVE.DOLLY.push_in"],
      recipeId: "RCP.squish_it",
      characterPackIds: ["CHR.orange_cat_01"],
      specs: validSpecMetadata,
      durationSec: 5,
      targetModel: "kling",
      keyframes: [
        {
          timeSec: 0,
          position: [0, 1.2, 3.5],
          target: [0, 0.8, 0],
          fovDeg: 35,
        },
        {
          timeSec: 5,
          position: [0, 1.1, 1.8],
          target: [0, 0.8, 0],
          fovDeg: 35,
        },
      ],
      cameraPath: {
        keyframes: [
          {
            timeSec: 0,
            position: [0, 1.2, 3.5],
            target: [0, 0.8, 0],
            fovDeg: 35,
          },
        ],
        interpolation: "catmull_rom",
      },
      dialogue: [{ speaker: "旁白", emotion: "calm", text: "雪夜古镇", language: "zh" }],
    };

    expect(ShotSchema.parse(shot)).toEqual(shot);
    expect(ShotSchema.safeParse({ ...shot, durationSec: 0 }).success).toBe(false);
    expect(ShotSchema.safeParse({ ...shot, recipeId: "D3.MOVE.DOLLY.push_in" }).success).toBe(
      false,
    );
  });

  it("validates ProjectSchema", () => {
    const shot: Shot = {
      id: "SHOT.001",
      elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
      specs: validSpecMetadata,
      durationSec: 5,
      keyframes: [{ timeSec: 0 }],
    };
    const project: Project = {
      id: "PRJ.snow_town",
      name: { zh: "古镇雪夜短剧", en: "Snow Town Short Drama" },
      version: "0.1.0",
      characters: [
        {
          id: "CHR.cat",
          name: { zh: "橘猫", en: "Orange Cat" },
          elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
          refs: [],
        },
      ],
      scenes: [
        {
          id: "SCN.old_town",
          name: "古镇街巷",
          elements: ["D2.SCENE.ARCH.ancient_town", "D2.WEATHER.snow"],
        },
      ],
      shots: [shot],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        tracks: [{ index: 0, kind: "video", label: "主画面" }],
        clips: [{ shotId: "SHOT.001", startSec: 0, durationSec: 5, trackIndex: 0 }],
      },
      defaultSpecs: validSpecMetadata,
    };

    expect(ProjectSchema.parse(project)).toEqual(project);
    expect(ProjectSchema.safeParse({ ...project, version: "bad" }).success).toBe(false);
  });

  it("validates CanonicalPromptSchema", () => {
    const canonical: CanonicalPrompt = {
      version: "0.1.0",
      language: "bilingual",
      slots: {
        subject: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
        world: ["D2.SCENE.ARCH.ancient_town", "D2.WEATHER.snow"],
        camera: ["D3.MOVE.DOLLY.push_in"],
        sound: ["SND.SFX.footsteps_snow"],
      },
      negativeHints: ["no subtitles", "no background music"],
      references: [
        {
          role: "first_frame",
          uri: "assets/first.png",
          keep: "character appearance",
          drop: "background clutter",
        },
      ],
      segments: [
        {
          index: 0,
          startSec: 0,
          endSec: 5,
          elementIds: ["D3.MOVE.DOLLY.push_in"],
        },
      ],
    };

    expect(CanonicalPromptSchema.parse(canonical)).toEqual(canonical);
    expect(
      CanonicalPromptSchema.safeParse({
        ...canonical,
        slots: { camera: ["SPC.RATIO.16_9"] },
      }).success,
    ).toBe(false);
  });

  it("validates ModelProfileSchema for both video and image models", () => {
    const klingProfile: ModelProfile = {
      id: "kling",
      modality: "video",
      vendor: "Kuaishou",
      name: { zh: "可灵", en: "Kling" },
      lifecycle: "active",
      versions: [{ version: "4.0", lifecycle: "active", isDefault: true }],
      language: { preferred: "bilingual", supported: ["zh", "en", "ja", "ko"] },
      maxLength: { unit: "tokens", limit: 8000, negativeLimit: 2500 },
      negativePolicy: {
        mode: "inline_selective",
        notes: "4.0 prefers positive phrasing; only explicit no subtitles / no background music",
      },
      nativeCapabilities: {
        cameraControl: false,
        styleEnum: false,
        audioSync: true,
        multiShot: true,
        firstLastFrame: true,
        referenceAssets: true,
      },
      constraints: {
        minDurationSec: 3,
        maxDurationSec: 30,
        aspectRatios: ["16:9", "9:16", "1:1", "adaptive"],
        resolutions: ["720p", "1080p", "4k"],
        maxRefImages: 10,
        supportsAdaptiveRatio: true,
      },
    };

    const midjourneyProfile: ModelProfile = {
      id: "midjourney",
      modality: "image",
      vendor: "Midjourney",
      lifecycle: "active",
      versions: [{ version: "v7", lifecycle: "active", isDefault: true }],
      language: { preferred: "en", supported: ["en"] },
      maxLength: { unit: "words", limit: 350 },
      negativePolicy: { mode: "cli_flag_no", cliFlag: "--no" },
      nativeCapabilities: { cliParameters: true, seed: true, referenceAssets: true },
    };

    expect(ModelProfileSchema.parse(klingProfile)).toEqual(klingProfile);
    expect(ModelProfileSchema.parse(midjourneyProfile)).toEqual(midjourneyProfile);
    expect(
      ModelProfileSchema.safeParse({
        ...klingProfile,
        id: "unknown_model",
      }).success,
    ).toBe(false);
  });
});

describe("@zsx/spec exported JSON Schema artifacts", () => {
  const expectedFiles = [
    "element.schema.json",
    "spec-item.schema.json",
    "spec-metadata.schema.json",
    "recipe.schema.json",
    "character-pack.schema.json",
    "shot.schema.json",
    "project.schema.json",
    "canonical-prompt.schema.json",
    "model-profile.schema.json",
  ];

  it("contains all 9 valid JSON Schema files with $schema and properties", () => {
    for (const filename of expectedFiles) {
      const fullPath = resolve(SCHEMA_DIR, filename);
      expect(existsSync(fullPath), `Missing schema file: ${fullPath}`).toBe(true);
      const parsed = JSON.parse(readFileSync(fullPath, "utf8")) as Record<string, unknown>;
      expect(typeof parsed["$schema"]).toBe("string");
      expect(parsed["type"]).toBe("object");
      expect(parsed["properties"]).toBeTypeOf("object");
      expect(Object.keys(parsed["properties"] as Record<string, unknown>).length).toBeGreaterThan(
        0,
      );
    }
  });
});

describe("@zsx/spec RFC-0001 closed-loop project schema extensions", () => {
  it("validates ReferenceAssetSchema.angle and CharacterPackSchema.defaultVoiceId", () => {
    const refWithAngle: ReferenceAsset = {
      id: "REF.cat_back",
      kind: "image",
      uri: "assets/cat_back.png",
      angle: "back",
      license_verified: true,
    };
    expect(ReferenceAssetSchema.parse(refWithAngle)).toEqual(refWithAngle);
    expect(
      ReferenceAssetSchema.safeParse({
        ...refWithAngle,
        angle: "top_down",
      }).success,
    ).toBe(false);

    const charWithVoice: CharacterPack = {
      id: "CHR.orange_cat_02",
      name: { zh: "雪夜橘猫", en: "Snow Orange Cat" },
      elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
      refs: [refWithAngle],
      defaultVoiceId: "SND.VOICE.warm_narrator",
    };
    expect(CharacterPackSchema.parse(charWithVoice)).toEqual(charWithVoice);
    expect(
      CharacterPackSchema.safeParse({
        ...charWithVoice,
        defaultVoiceId: "SPC.AUDIO.stereo",
      }).success,
    ).toBe(false);
  });

  it("validates StageBlockingActorSchema, ShotControlPackRefSchema, and ShotRetakeSnapshotSchema", () => {
    const actor: StageBlockingActor = {
      actorId: "ACT.01",
      characterPackId: "CHR.orange_cat_02",
      position: [1.2, 0, -0.5],
      rotationYDeg: 45,
      poseId: "walk",
      vrmUrl: "assets/cat_vrm.vrm",
    };
    expect(StageBlockingActorSchema.parse(actor)).toEqual(actor);
    expect(StageBlockingActorSchema.safeParse({ ...actor, actorId: " " }).success).toBe(false);
    expect(StageBlockingActorSchema.safeParse({ ...actor, position: [1, 2] }).success).toBe(false);

    const controlPack: ShotControlPackRef = {
      firstFrameUri: "data:image/png;base64,abc",
      lastFrameUri: "assets/last.png",
      openPoseUri: "assets/pose.png",
      depthMapUri: "assets/depth.png",
      width: 1920,
      height: 1080,
      aspectRatio: "16:9",
    };
    expect(ShotControlPackRefSchema.parse(controlPack)).toEqual(controlPack);
    expect(ShotControlPackRefSchema.safeParse({ ...controlPack, width: 0 }).success).toBe(false);
    expect(ShotControlPackRefSchema.safeParse({ ...controlPack, height: 1080.5 }).success).toBe(
      false,
    );
    expect(ShotControlPackRefSchema.safeParse({ ...controlPack, aspectRatio: " " }).success).toBe(
      false,
    );

    const retake: ShotRetakeSnapshot = {
      id: "RET.001",
      label: "Take 1 - Kling",
      createdAt: "2026-12-03T04:00:00Z",
      elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby", "D3.MOVE.DOLLY.push_in"],
      targetModel: "kling",
      specs: validSpecMetadata,
      compiledPromptPreview: "camera slowly pushes in toward the orange tabby cat",
    };
    expect(ShotRetakeSnapshotSchema.parse(retake)).toEqual(retake);
    expect(
      ShotRetakeSnapshotSchema.safeParse({
        ...retake,
        elements: ["SPC.RATIO.16_9"],
      }).success,
    ).toBe(false);
    expect(
      ShotRetakeSnapshotSchema.safeParse({
        ...retake,
        specs: { ...validSpecMetadata, layer: "spec", prompt_injection_allowed: true },
      }).success,
    ).toBe(false);

    const shotWithExtensions: Shot = {
      id: "SHOT.closed_loop_01",
      elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
      specs: validSpecMetadata,
      durationSec: 5,
      keyframes: [{ timeSec: 0 }],
      stageBlocking: [actor],
      controlPack,
      retakes: [retake],
    };
    expect(ShotSchema.parse(shotWithExtensions)).toEqual(shotWithExtensions);
  });

  it("validates CanvasAssetSpecSchema, CanvasEdgeSpecSchema, and ProjectSchema extensions", () => {
    const asset: CanvasAssetSpec = {
      id: "CNV.ASSET.01",
      kind: "recipe",
      label: "Squish Recipe",
      elementIds: ["D3.SHOT.close_up"],
      recipeId: "RCP.squish_it",
      imageUri: "assets/ref.png",
      promptText: "soft elastic deformation",
      characterPackId: "CHR.orange_cat_02",
      sceneSpecId: "SCN.old_town",
    };
    expect(CanvasAssetSpecSchema.parse(asset)).toEqual(asset);
    expect(CanvasAssetSpecSchema.safeParse({ ...asset, kind: "video" }).success).toBe(false);
    expect(
      CanvasAssetSpecSchema.safeParse({ ...asset, elementIds: ["SPC.RATIO.16_9"] }).success,
    ).toBe(false);
    expect(
      CanvasAssetSpecSchema.safeParse({ ...asset, recipeId: "D1.ROLE.cat" }).success,
    ).toBe(false);

    const edge: CanvasEdgeSpec = {
      id: "CNV.EDGE.01",
      source: "CNV.ASSET.01",
      target: "SHOT.closed_loop_01",
      portType: "canonical_prompt",
    };
    expect(CanvasEdgeSpecSchema.parse(edge)).toEqual(edge);
    expect(
      CanvasEdgeSpecSchema.safeParse({ ...edge, portType: "invalid_port" }).success,
    ).toBe(false);

    const bindings: CanvasBindings = {
      assets: [asset],
      edges: [edge],
    };
    expect(CanvasBindingsSchema.parse(bindings)).toEqual(bindings);

    const projectWithExtensions: Project = {
      id: "PRJ.closed_loop",
      name: "Closed Loop Project",
      version: "0.1.0",
      characters: [
        {
          id: "CHR.orange_cat_02",
          name: { zh: "橘猫", en: "Orange Cat" },
          elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
          refs: [],
          defaultVoiceId: "SND.VOICE.warm_narrator",
        },
      ],
      scenes: [
        {
          id: "SCN.old_town",
          name: "古镇",
          elements: ["D2.SCENE.ARCH.ancient_town"],
        },
      ],
      shots: [
        {
          id: "SHOT.closed_loop_01",
          elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
          specs: validSpecMetadata,
          durationSec: 5,
          keyframes: [{ timeSec: 0 }],
        },
      ],
      timeline: {
        clips: [{ shotId: "SHOT.closed_loop_01", startSec: 0, durationSec: 5 }],
      },
      styleBibleIds: ["D3.STYLE.ink_wash", "D3.LIGHT.moonlight"],
      canvasBindings: bindings,
    };

    expect(ProjectSchema.parse(projectWithExtensions)).toEqual(projectWithExtensions);
    expect(
      ProjectSchema.safeParse({
        ...projectWithExtensions,
        styleBibleIds: ["SPC.RATIO.16_9"],
      }).success,
    ).toBe(false);
  });

  it("maintains backward compatibility with legacy Project JSON lacking RFC-0001 fields", () => {
    const legacyProjectJson = {
      id: "PRJ.legacy_01",
      name: "Legacy Project",
      version: "0.1.0",
      characters: [
        {
          id: "CHR.legacy",
          name: { zh: "旧角色", en: "Legacy Char" },
          elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
          refs: [
            {
              id: "REF.legacy",
              kind: "image",
              uri: "assets/legacy.png",
              role: "front",
            },
          ],
        },
      ],
      scenes: [],
      shots: [
        {
          id: "SHOT.legacy",
          elements: ["D1.ROLE.ANIMAL.PET_CAT.orange_tabby"],
          specs: validSpecMetadata,
          durationSec: 4,
          keyframes: [{ timeSec: 0 }],
        },
      ],
      timeline: {
        clips: [{ shotId: "SHOT.legacy", startSec: 0, durationSec: 4 }],
      },
    };

    const parsed = ProjectSchema.parse(legacyProjectJson);
    expect(parsed.styleBibleIds).toBeUndefined();
    expect(parsed.canvasBindings).toBeUndefined();
    expect(parsed.characters[0]?.defaultVoiceId).toBeUndefined();
    expect(parsed.characters[0]?.refs[0]?.angle).toBeUndefined();
    expect(parsed.shots[0]?.stageBlocking).toBeUndefined();
    expect(parsed.shots[0]?.controlPack).toBeUndefined();
    expect(parsed.shots[0]?.retakes).toBeUndefined();
  });

  it("enforces RFC-0002 subjectGroups/freeText, blocks SpecItem overrides & SPC in Recipe.elements, and exports native regex patterns to JSON Schema", () => {
    // 1. SpecItem / Spec / validateLayerIsolation reject prompt overrides
    const specWithOverrides = {
      ...validSpecItem,
      overrides: { kling: { prompt: "9:16 portrait framing" } },
    };
    expect(SpecItemSchema.safeParse(specWithOverrides).success).toBe(false);
    expect(SpecSchema.safeParse(specWithOverrides).success).toBe(false);
    expect(validateLayerIsolation(specWithOverrides).valid).toBe(false);

    // 2. Recipe.elements rejects SPC.* IDs
    expect(
      RecipeSchema.safeParse({ ...validRecipe, elements: ["SPC.RATIO.16_9"] }).success,
    ).toBe(false);
    expect(
      RecipeSchema.safeParse({ ...validRecipe, elements: { ratio: "SPC.RATIO.16_9" } }).success,
    ).toBe(false);

    // 3. ShotSchema accepts subjectGroups, freeText, sceneSpecId and rejects SPC.* in subjectGroups
    const multiSubjectShot: Shot = {
      id: "SHOT.multi_01",
      elements: ["D1.ROLE.HUMAN.AGE.young_adult", "D1.LOOK.CLOTH.hanfu"],
      subjectGroups: [
        {
          id: "subject-1",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          lookIds: ["D1.LOOK.CLOTH.hanfu"],
        },
      ],
      freeText: { zh: "少女撑伞走过长街", en: "Young woman walks down the street with an umbrella" },
      sceneSpecId: "SCN.old_town",
      specs: validSpecMetadata,
      durationSec: 5,
      keyframes: [{ timeSec: 0 }],
    };
    expect(ShotSchema.parse(multiSubjectShot)).toEqual(multiSubjectShot);
    expect(
      ShotSchema.safeParse({
        ...multiSubjectShot,
        subjectGroups: [{ id: "subject-1", anchorId: "SPC.RATIO.16_9" }],
      }).success,
    ).toBe(false);

    // 4. Interval & URI guards
    expect(
      ShotSchema.safeParse({
        ...multiSubjectShot,
        dialogue: [{ text: "你好", startSec: 3, endSec: 2 }],
      }).success,
    ).toBe(false);
    expect(
      ReferenceAssetSchema.safeParse({
        id: "REF.xss",
        kind: "image",
        uri: "javascript:alert(1)",
      }).success,
    ).toBe(false);

    // 5. Exported JSON Schemas preserve layer-specific regex patterns & strict spec properties
    const shotJsonSchema = JSON.parse(
      readFileSync(resolve(SCHEMA_DIR, "shot.schema.json"), "utf8"),
    ) as { properties: { elements: { items: { pattern?: string } } } };
    expect(shotJsonSchema.properties.elements.items.pattern).toContain("D1|D2|D3|SND");

    const specItemJsonSchema = JSON.parse(
      readFileSync(resolve(SCHEMA_DIR, "spec-item.schema.json"), "utf8"),
    ) as { additionalProperties?: boolean; properties: Record<string, unknown> };
    expect(specItemJsonSchema.additionalProperties).toBe(false);
    expect(specItemJsonSchema.properties["overrides"]).toBeUndefined();

    const elementJsonSchema = JSON.parse(
      readFileSync(resolve(SCHEMA_DIR, "element.schema.json"), "utf8"),
    ) as { properties: { conflict_rules: { propertyNames?: { pattern?: string } } } };
    expect(elementJsonSchema.properties.conflict_rules.propertyNames?.pattern).toContain(
      "REPLACE_FOR_",
    );
  });

  it("preserves optional actorId/characterPackId on ShotSubjectGroupSchema across roundtrip and validates SpatialSubjectDirectiveSchema", () => {
    const legacyGroup = ShotSubjectGroupSchema.parse({
      id: "subject-legacy",
      anchorId: "D1.ROLE.HUMAN.GENDER.woman",
    });
    expect(legacyGroup.actorId).toBeUndefined();
    expect(legacyGroup.characterPackId).toBeUndefined();

    const boundGroup = ShotSubjectGroupSchema.parse({
      id: "subject-guard-2",
      actorId: "inst-guard-right",
      characterPackId: "pack-guard",
      anchorId: "D1.ROLE.HUMAN.GENDER.man",
      actionIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
    });
    expect(boundGroup.actorId).toBe("inst-guard-right");
    expect(boundGroup.characterPackId).toBe("pack-guard");

    // Roundtrip through ProjectSchema must not strip actorId / characterPackId
    const roundtripped = ProjectSchema.parse({
      id: "proj-roundtrip-binding",
      name: { zh: "绑定键往返测试", en: "Binding Key Roundtrip" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-1",
          elements: ["D1.ROLE.HUMAN.GENDER.man", "D1.ACT.DIALOGUE.lip_sync_off_axis"],
          subjectGroups: [boundGroup],
          freeText: { zh: "保留自由补充文本", en: "Preserve free text" },
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          keyframes: [],
        },
      ],
      timeline: {
        clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }],
      },
    });
    expect(roundtripped.shots[0]?.subjectGroups?.[0]?.actorId).toBe("inst-guard-right");
    expect(roundtripped.shots[0]?.subjectGroups?.[0]?.characterPackId).toBe("pack-guard");
    expect(roundtripped.shots[0]?.freeText?.zh).toBe("保留自由补充文本");

    // SpatialSubjectDirectiveSchema requires non-empty actorId and supports all 8 bodyHeading octants
    expect(
      SpatialSubjectDirectiveSchema.safeParse({
        actorId: "   ",
        screenZone: "left",
        depthLayer: "foreground",
        bodyHeading: "facing_camera",
      }).success,
    ).toBe(false);

    const headings = [
      "facing_camera",
      "three_quarter_left",
      "three_quarter_right",
      "profile_left",
      "profile_right",
      "back_three_quarter_left",
      "back_three_quarter_right",
      "back_to_camera",
    ] as const;
    for (const bodyHeading of headings) {
      const parsed = SpatialSubjectDirectiveSchema.parse({
        actorId: `actor-${bodyHeading}`,
        characterPackId: "pack-shared",
        screenZone: "center",
        depthLayer: "midground",
        bodyHeading,
        gazeIntent: "off_camera",
      });
      expect(parsed.bodyHeading).toBe(bodyHeading);
    }

    // Exported shot.schema.json & project.schema.json expose actorId / characterPackId
    const shotJson = readFileSync(resolve(SCHEMA_DIR, "shot.schema.json"), "utf8");
    const projectJson = readFileSync(resolve(SCHEMA_DIR, "project.schema.json"), "utf8");
    expect(shotJson).toContain('"actorId"');
    expect(shotJson).toContain('"characterPackId"');
    expect(projectJson).toContain('"actorId"');
    expect(projectJson).toContain('"characterPackId"');
  });

  it("documents and verifies shared fixtures across Zod runtime validation and exported JSON Schema structural bounds (WP1.2 E3 boundary)", () => {
    const shotJsonSchema = JSON.parse(
      readFileSync(resolve(SCHEMA_DIR, "shot.schema.json"), "utf8"),
    ) as {
      properties: {
        elements: { items: { pattern: string } };
        subjectGroups: {
          items: {
            properties: Record<string, { items?: { pattern?: string }; anyOf?: Array<{ pattern?: string; type?: string }> }>;
          };
        };
        dialogue: {
          items: {
            properties: {
              startSec?: { type?: string; minimum?: number };
              endSec?: { type?: string; exclusiveMinimum?: number };
            };
          };
        };
      };
    };

    const projectJsonSchema = JSON.parse(
      readFileSync(resolve(SCHEMA_DIR, "project.schema.json"), "utf8"),
    ) as {
      required: string[];
      properties: Record<string, unknown>;
    };

    const specItemJsonSchema = JSON.parse(
      readFileSync(resolve(SCHEMA_DIR, "spec-item.schema.json"), "utf8"),
    ) as {
      additionalProperties?: boolean;
      properties: Record<string, unknown>;
    };

    // 1. Legacy project (missing RFC-0001/0002 optional fields) vs full closed-loop project
    const legacyProject = {
      id: "PRJ.wp12_legacy",
      name: "Legacy",
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "SHOT.legacy_1",
          elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
          specs: validSpecMetadata,
          durationSec: 5,
          keyframes: [{ timeSec: 0 }],
        },
      ],
      timeline: { clips: [{ shotId: "SHOT.legacy_1", startSec: 0, durationSec: 5 }] },
    };
    const modernProject = {
      ...legacyProject,
      id: "PRJ.wp12_modern",
      narrativeScenes: [{ id: "ns-1", name: { zh: "第 1 场", en: "Scene 1" }, order: 0 }],
      shots: [
        {
          ...legacyProject.shots[0]!,
          narrativeSceneId: "ns-1",
          sceneSpecId: "SCN.living_room",
          subjectGroups: [
            {
              id: "sub-1",
              anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
              actionIds: ["D1.ACT.EXPR.BASIC.JOY.smile_soft"],
            },
          ],
          freeText: { zh: "柔和自然光下的镜头", en: "soft natural light shot" },
          stageBlocking: [
            {
              actorId: "actor-1",
              position: [0, 0, 0] as [number, number, number],
              rotationYDeg: 0,
              bodyParams: { ageStage: "teen" as const, heightMeters: 1.58, shoulderRatio: 0.92, bodyMassRatio: 0.88 },
            },
          ],
          dialogue: [{ speaker: "A", text: "你好", startSec: 1, endSec: 2 }],
        },
      ],
    };
    expect(ProjectSchema.safeParse(legacyProject).success).toBe(true);
    expect(ProjectSchema.safeParse(modernProject).success).toBe(true);
    for (const reqKey of projectJsonSchema.required) {
      expect(reqKey in legacyProject).toBe(true);
      expect(reqKey in modernProject).toBe(true);
    }
    expect(projectJsonSchema.properties).toHaveProperty("narrativeScenes");

    // 2. SPC.* in element slots & prompt/overrides on SpecItem blocked by BOTH Zod and JSON Schema patterns
    const elementPattern = new RegExp(shotJsonSchema.properties.elements.items.pattern);
    const actionPattern = new RegExp(
      shotJsonSchema.properties.subjectGroups.items.properties["actionIds"]!.items!.pattern!,
    );
    expect(elementPattern.test("D1.ROLE.HUMAN.AGE.young_adult")).toBe(true);
    expect(elementPattern.test("SPC.RATIO.16_9")).toBe(false);
    expect(actionPattern.test("SPC.RATIO.16_9")).toBe(false);
    expect(
      ShotSchema.safeParse({
        ...modernProject.shots[0]!,
        elements: ["SPC.RATIO.16_9"],
      }).success,
    ).toBe(false);
    expect(
      ShotSchema.safeParse({
        ...modernProject.shots[0]!,
        subjectGroups: [{ id: "sub-1", actionIds: ["SPC.RATIO.16_9"] }],
      }).success,
    ).toBe(false);

    expect(specItemJsonSchema.additionalProperties).toBe(false);
    expect("prompt" in specItemJsonSchema.properties).toBe(false);
    expect("overrides" in specItemJsonSchema.properties).toBe(false);
    expect(SpecItemSchema.safeParse({ ...validSpecItem, prompt: { zh: "x", en: "x" } }).success).toBe(
      false,
    );
    expect(
      SpecItemSchema.safeParse({ ...validSpecItem, overrides: { kling: { prompt: "x" } } }).success,
    ).toBe(false);

    // 3. Verified E3 boundary: reversed dialogue interval (startSec=2, endSec=1)
    //    Exported JSON Schema only checks independent numeric bounds (startSec >= 0, endSec > 0),
    //    whereas Zod runtime DialogueLineSchema.superRefine enforces cross-field endSec > startSec.
    const reversedDialogue = { text: "逆时序对白", startSec: 2, endSec: 1 };
    const startBounds = shotJsonSchema.properties.dialogue.items.properties.startSec;
    const endBounds = shotJsonSchema.properties.dialogue.items.properties.endSec;
    expect(startBounds?.minimum).toBe(0);
    expect(endBounds?.exclusiveMinimum).toBe(0);
    // Satisfies independent JSON Schema numeric bounds:
    expect(reversedDialogue.startSec >= (startBounds?.minimum ?? 0)).toBe(true);
    expect(reversedDialogue.endSec > (endBounds?.exclusiveMinimum ?? 0)).toBe(true);
    // Rejected by Zod runtime domain validation:
    expect(
      ShotSchema.safeParse({
        ...modernProject.shots[0]!,
        dialogue: [reversedDialogue],
      }).success,
    ).toBe(false);
  });
});


describe("D2/T20 local image retake schema", () => {
  it("accepts explicit media lineage and rejects invalid alpha, opacity, and processing authorization", () => {
    const record = {
      id: "retake-1",
      createdAt: "2026-12-26T00:00:00.000Z",
      sourceAssetId: "base-image",
      baseImageAssetId: "base-image",
      overlayAssetId: "overlay-image",
      maskAssetId: "alpha-mask",
      outputAssetId: "composite-image",
      x: -2,
      y: 3,
      opacity: 0.5,
      blendMode: "screen" as const,
      maskChannel: "alpha" as const,
      colorSpace: "srgb-encoded-8bit" as const,
      processingAuthorizationConfirmed: true as const,
    };
    expect(ShotLocalImageRetakeSchema.parse(record)).toEqual(record);
    expect(ShotLocalImageRetakeSchema.safeParse({ ...record, opacity: 1.1 }).success).toBe(false);
    expect(ShotLocalImageRetakeSchema.safeParse({ ...record, maskChannel: "red" }).success).toBe(
      false,
    );
    expect(
      ShotLocalImageRetakeSchema.safeParse({ ...record, processingAuthorizationConfirmed: false })
        .success,
    ).toBe(false);
  });
});

it("locates VRM and reference slots without interpreting prompt text or fetching assets", () => {
  const vrm = { ageStage: "adult", heightMeters: 1.65, vrmUrl: "file:///actor.vrm" };
  const project = ProjectSchema.parse({
    id: "archive", name: "Test", version: "0.1.0", scenes: [], timeline: { clips: [] },
    characters: [{ id: "lead", name: { zh: "主角", en: "Lead" }, elements: [], vrmParams: vrm,
      refs: [{ id: "voice", kind: "audio", uri: "./voice.wav" },
             { id: "ok", kind: "image", uri: "https://example.org/img.png" }] }],
    shots: [{ id: "s", name: "file:///not-a-reference.png", elements: [], specs: { input_mode: "t2v" }, durationSec: 5,
      keyframes: [], stageBlocking: [{ actorId: "a", position: [0, 0, 0], rotationYDeg: 0, vrmUrl: "blob:old", bodyParams: vrm }] }],
  });
  expect(findNonPortableMedia(project).map(({ ownerKind, field, mediaKind }) => [ownerKind, field, mediaKind])).toEqual([
    ["character_ref", "uri", "audio"], ["character_vrm", "vrmUrl", "vrm"],
    ["actor_vrm", "vrmUrl", "vrm"], ["actor_vrm", "bodyParams.vrmUrl", "vrm"],
  ]);
});

describe("project archive compatibility, unknown-field preservation and UTF-8 size boundary", () => {
  const baseProject = {
    id: "compat-proj",
    name: "Compatibility Test",
    version: "0.1.0",
    characters: [],
    scenes: [],
    shots: [{ id: "s1", elements: [], specs: {}, durationSec: 5, keyframes: [] }],
    timeline: { clips: [] },
  };

  it("is idempotent for legacy migration and reports legacy kind", () => {
    const legacy = { ...baseProject, version: "0.0.9" };
    const first = parseProjectArchiveText(JSON.stringify(legacy));
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.value.report.kind).toBe("legacy");
    expect(first.value.report.needsMigration).toBe(true);
    const second = parseProjectArchiveText(JSON.stringify(first.value.project));
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.project).toEqual(first.value.project);
  });

  it("rejects corrupt JSON and future versions without mutating or stripping data", () => {
    const corrupt = parseProjectArchiveText("{broken");
    expect(corrupt.ok).toBe(false);
    if (!corrupt.ok) expect(corrupt.code).toBe("invalid_json");

    const future = parseProjectArchiveText(
      JSON.stringify({ ...baseProject, version: "99.0.0", futureProjectData: { keep: 1 } }),
    );
    expect(future.ok).toBe(false);
    if (!future.ok) expect(future.code).toBe("future_version");
  });

  it("preserves nested unknown fields verbatim for lossless round-trip", () => {
    const raw = {
      ...baseProject,
      futureProjectData: { nested: [1, { keep: "yes" }] },
      shots: [{ ...baseProject.shots[0], futureShotData: { flag: true } }],
    };
    const parsed = parseProjectArchiveText(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.report.unknownPaths).toEqual(
      expect.arrayContaining(["futureProjectData", "shots[0].futureShotData"]),
    );
    expect(parsed.value.report.canEditSafely).toBe(false);
    expect(parsed.value.report.canRoundTripWithoutLoss).toBe(false);
    const merged = reattachPreservedUnknown(parsed.value.project, parsed.value.preservedUnknown) as typeof raw;
    expect(merged.futureProjectData).toEqual(raw.futureProjectData);
    expect(merged.shots[0]!.futureShotData).toEqual({ flag: true });
  });

  it("measures the 25 MiB archive boundary in UTF-8 bytes, not UTF-16 code units", () => {
    const asciiPrefix = JSON.stringify(baseProject);
    // Each 3-byte Chinese character counts as 1 JS code unit but 3 UTF-8 bytes.
    const padChars = Math.floor((MAX_PROJECT_ARCHIVE_BYTES - utf8ByteLength(asciiPrefix) - 100) / 3);
    const under = `${asciiPrefix}${' '.repeat(0)}`;
    const projectWithChinese = {
      ...baseProject,
      notes: "雨".repeat(padChars),
    };
    const rawAt = JSON.stringify(projectWithChinese);
    const bytes = utf8ByteLength(rawAt);
    expect(bytes).toBeLessThanOrEqual(MAX_PROJECT_ARCHIVE_BYTES);
    expect(rawAt.length).toBeLessThan(bytes);
    expect(parseProjectArchiveText(rawAt).ok).toBe(true);

    const over = JSON.stringify({ ...baseProject, notes: "雨".repeat(padChars + 40) });
    expect(utf8ByteLength(over)).toBeGreaterThan(MAX_PROJECT_ARCHIVE_BYTES);
    const res = parseProjectArchiveText(over);
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.code).toBe("too_large");
    expect(under.length).toBeGreaterThan(0);
  }, 30_000);

  it("treats known root archive envelope fields as metadata, not unknown fields", () => {
    const envelope = { ...baseProject, format: "zsx-project", formatVersion: 2, schemaVersion: "0.1.0" };
    const report = inspectProjectCompatibility(envelope);
    expect(report.kind).toBe("current");
    expect(report.unknownPaths).toEqual([]);
    expect(report.canEditSafely).toBe(true);
    expect(report.canRoundTripWithoutLoss).toBe(true);
    expect(parseProjectArchiveText(JSON.stringify(envelope)).ok).toBe(true);

    // Nested unknown keys that happen to share a name are still detected.
    const nested = { ...baseProject, shots: [{ ...baseProject.shots[0], format: "custom" }] };
    expect(inspectProjectCompatibility(nested).unknownPaths).toEqual(["shots[0].format"]);
  });

  it("computes deterministic SHA-256 digests matching known vectors", () => {
    expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256Hex("abc")).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });

  it("R03: treats open params records as known while keeping closed nested objects checked", () => {
    const raw = {
      ...baseProject,
      generationRecords: [
        {
          id: "g1",
          fingerprint: "f",
          createdAt: "2026-01-01T00:00:00Z",
          projectId: "compat-proj",
          shotId: "s1",
          request: {
            projectId: "compat-proj",
            shotId: "s1",
            shotRevision: "1",
            createdAt: "2026-01-01T00:00:00Z",
            targetModel: "kling",
            routedModel: "kling",
            inputMode: "t2v",
            language: "zh",
            prompt: "p",
            params: { model: "kling-4.0", settings: { duration: 5, aspect_ratio: "16:9", resolution: "1080p" } },
          },
          batches: [],
          adoptionHistory: [],
        },
      ],
    };
    const report = inspectProjectCompatibility(raw);
    expect(report.kind).toBe("current");
    expect(report.unknownPaths).toEqual([]);
    expect(report.canEditSafely).toBe(true);
    // A closed nested object with an unknown key is still reported.
    const bad = { ...baseProject, shots: [{ ...baseProject.shots[0], specs: { bogusKey: 1 } }] };
    expect(inspectProjectCompatibility(bad).unknownPaths).toEqual(["shots[0].specs.bogusKey"]);
  });

  it("R03: preserves future envelope metadata across parse and re-serialize", () => {
    const raw = { ...baseProject, format: "zsx-project", formatVersion: 3, schemaVersion: "0.2.0", futureProjectData: { keep: 1 } };
    const parsed = parseProjectArchiveText(JSON.stringify(raw));
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) expect(parsed.code).toBe("future_version");
    const report = inspectProjectCompatibility(raw);
    expect(report.kind).toBe("future");
    expect(report.formatVersion).toBe(3);
    // Envelope metadata is preserved in the parsed report so the caller can re-serialize it verbatim.
    expect(report.format).toBe("zsx-project");
    expect(report.schemaVersion).toBe("0.2.0");
  });

  it("R03: reattaches unknown fields by stable ID after reorder, never resurrecting deleted known fields", () => {
    const raw = {
      ...baseProject,
      futureRootData: { keep: true },
      shots: [
        { id: "s1", elements: [], specs: {}, durationSec: 5, keyframes: [], recipeId: "RCP.001", futureShotData: { forShot: "s1" } },
        { id: "s2", elements: [], specs: {}, durationSec: 5, keyframes: [], futureShotData: { forShot: "s2" } },
      ],
    };
    const parsed = parseProjectArchiveText(JSON.stringify(raw));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.value.report.unknownMapping).toBe("stable");
    // Edit: reorder shots and explicitly clear recipeId on s1 (the original s2 moves to index 0).
    const edited = {
      ...parsed.value.project,
      shots: [
        { ...parsed.value.project.shots[1]! },
        { ...parsed.value.project.shots[0]! },
      ],
    };
    const { recipeId: _removed, ...shotWithoutRecipe } = edited.shots[1]!;
    edited.shots[1] = shotWithoutRecipe as typeof edited.shots[1];
    const merged = reattachPreservedUnknown(edited, parsed.value.preservedUnknown) as {
      futureRootData?: unknown;
      shots: Array<{ id: string; recipeId?: string; futureShotData?: unknown }>;
    };
    // Unknown data follows the stable shot id, not the array index.
    expect(merged.shots[0]!.id).toBe("s2");
    expect(merged.shots[0]!.futureShotData).toEqual({ forShot: "s2" });
    expect(merged.shots[1]!.id).toBe("s1");
    expect(merged.shots[1]!.futureShotData).toEqual({ forShot: "s1" });
    // A known field explicitly deleted by the editor must not come back from the raw snapshot.
    expect(merged.shots[1]!.recipeId).toBeUndefined();
    expect(merged.futureRootData).toEqual({ keep: true });
  });
});

it("validates source frame ranges and the offline video receipt on one placement", () => {
  const digest = "a".repeat(64);
  const receipt = {
    format: "zsx-video-result-v1", jobSha256: digest, baseSha256: digest,
    replacementSha256: digest, outputSha256: digest, fps: 24, ticksPerSecond: 1000,
    width: 320, height: 180, frameCount: 144, startFrame: 143, endFrame: 144,
    changedFrames: 1, audioPcmSha256: null,
  };
  const clip = { shotId: "s", startSec: 0, durationSec: 6 };
  expect(TimelineClipSchema.parse(clip)).toEqual(clip);
  const edit = {
    sourceAssetId: "src", sourceSha256: digest, activeId: "v1",
    versions: [{ id: "v1", createdAt: "2026-12-27", replacementAssetId: "patch", outputAssetId: "out",
      receipt, processingAuthorizationConfirmed: true }],
  };
  expect(TimelineClipSchema.parse({ ...clip, localVideoRetake: edit }).localVideoRetake).toEqual(edit);
  for (const patch of [{ startFrame: 144 }, { endFrame: 145 }, { startFrame: 1.5 },
    { fps: 29.97 }, { changedFrames: 0 }, { jobSha256: "bad" }, { audioPcmSha256: "" }]) {
    expect(VideoRetakeReceiptSchema.safeParse({ ...receipt, ...patch }).success).toBe(false);
  }
});
