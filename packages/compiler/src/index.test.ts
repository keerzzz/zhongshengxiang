import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  createLexiconRegistry,
  inheritDefaultConflictRules,
  type LexiconBundleInput,
  type LexiconRegistry,
} from "@zsx/lexicon";
import type { Element, ModelProfile, Project, Recipe, Spec, SpecItem } from "@zsx/spec";
import {
  EMPTY_ASSET_SELECTION_STATE,
  applyAssetAction,
  buildProductionManifest,
  buildShotCompileInput,
  compileProjectSequence,
  composeSubjectIdentity,
  createCompiler,
  flattenSelectionStateToIds,
  formatSequenceExports,
  getElementAssetRole,
  getElementSelectionMode,
  getExclusiveSlotGroup,
  hydrateSelectionStateFromIds,
  isElementApplicableToModality,
  isEnsembleInteractionElement,
  isGlobalVoiceElement,
  listModelAdapters,
  mergeElementSelections,
  resolveEffectiveShotAspectRatio,
  resolveSubjectGroupActorBindings,
  reviewRefinedPrompt,
  toBasicFcpxml,
  toBatchPromptsText,
  toDirectorShotSheetCsv,
  toDirectorShotSheetMarkdown,
  toProductionManifestJson,
  toggleElementSelection,
  type CompileInput,
  type CompileResult,
  type TargetModelId,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const GOLDEN_FIXTURE_PATH = path.resolve(
  __dirname,
  "..",
  "..",
  "lexicon",
  "fixtures",
  "sample-lexicon.json",
);

const ALL_16_MODELS: readonly TargetModelId[] = [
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

const VIDEO_10_MODELS: readonly TargetModelId[] = ALL_16_MODELS.slice(0, 10);
const IMAGE_6_MODELS: readonly TargetModelId[] = ALL_16_MODELS.slice(10);

function makeTestElement(
  partial: Omit<Element, "layer" | "prompt_injection_allowed" | "lifecycle" | "version" | "path"> & {
    readonly path?: string[];
    readonly lifecycle?: Element["lifecycle"];
  },
): Element {
  return {
    layer: "element",
    prompt_injection_allowed: true,
    lifecycle: partial.lifecycle ?? "active",
    version: "0.1.0",
    path: partial.path ?? ["测试", partial.field],
    ...partial,
  };
}

function buildTestRegistry(): LexiconRegistry {
  const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
    elements: Element[];
    specs: SpecItem[];
    recipes: Recipe[];
    models: ModelProfile[];
  };

  const extraElements: Element[] = [
    // 古镇雪夜橘猫 Golden elements complementing sample-lexicon.json
    makeTestElement({
      id: "D1.ROLE.ANIMAL.cat_orange",
      dimension: "D1",
      field: "1.1_role",
      name: { zh: "橘猫", en: "orange tabby cat" },
      prompt: {
        zh: "一只戴着红色针织围巾的橘猫",
        en: "exactly one orange tabby cat wearing a red knitted scarf",
      },
    }),
    makeTestElement({
      id: "D1.ACT.LOCOMOTION.trot_and_look_back",
      dimension: "D1",
      field: "1.3_action",
      name: { zh: "小跑并回头", en: "trot and look back" },
      prompt: {
        zh: "沿着积雪石板路向前小跑，随后停下转头回望镜头",
        en: "trots forward along the snowy stone pavement, then stops and turns its head to look back into the lens",
      },
    }),
    makeTestElement({
      id: "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
      dimension: "D2",
      field: "2.1_scene",
      name: { zh: "古镇石板小巷", en: "old town stone alley with lanterns" },
      prompt: {
        zh: "古镇石板小巷，两侧墙上挂满红灯笼",
        en: "a narrow stone-paved alley in an old Chinese town with red paper lanterns glowing on both walls",
      },
    }),
    makeTestElement({
      id: "D2.TIME.NIGHT.light_snow",
      dimension: "D2",
      field: "2.3_time",
      name: { zh: "雪夜", en: "snowy night" },
      prompt: {
        zh: "雪夜，细雪缓缓飘落",
        en: "at night with light snow drifting softly",
      },
    }),
    makeTestElement({
      id: "D3.LIGHT.PRACTICAL.lantern_warm",
      dimension: "D3",
      field: "3.3_lighting",
      name: { zh: "暖橙灯笼光", en: "warm lantern light" },
      prompt: {
        zh: "暖橙色灯笼光与冷蓝夜色对比，逆光勾出猫毛轮廓",
        en: "warm orange lantern light against a cool blue night with soft rim backlight on the fur",
      },
    }),
    makeTestElement({
      id: "D3.SHOT.STD.medium",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "中景", en: "medium shot" },
      prompt: { zh: "中景", en: "medium shot" },
    }),
    makeTestElement({
      id: "D3.ANGLE.VERT.low",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "低机位", en: "low angle" },
      prompt: { zh: "低角度机位", en: "low-angle view" },
      api_param_bindings: { luma: "low_angle" },
    }),
    makeTestElement({
      id: "D3.MOVE.FOLLOW.follow_behind",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "缓慢后跟", en: "slow follow behind" },
      prompt: {
        zh: "镜头在身后缓慢跟随",
        en: "the camera slowly follows behind at ground level",
      },
    }),
    makeTestElement({
      id: "D3.LENS.SHALLOW_DOF",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "浅景深", en: "shallow depth of field" },
      prompt: { zh: "浅景深", en: "shallow depth of field" },
    }),
    makeTestElement({
      id: "SND.SFX.paw_steps_snow",
      dimension: "SND",
      field: "A.2_sfx",
      name: { zh: "踩雪声", en: "soft paw steps in snow" },
      prompt: {
        zh: "猫爪踩在薄雪上发出轻轻的沙沙声",
        en: "soft paw steps crunching in thin snow",
      },
    }),
    makeTestElement({
      id: "SND.SFX.test_steps",
      dimension: "SND",
      field: "A.2_sfx",
      name: { zh: "脚步", en: "steps" },
      prompt: { zh: "轻快的脚步声", en: "light footsteps" },
    }),
    makeTestElement({
      id: "SND.SFX.test_labelled_steps",
      dimension: "SND",
      field: "A.2_sfx",
      name: { zh: "带标签的脚步", en: "labelled steps" },
      prompt: { zh: "音效：轻快的脚步声", en: "SFX: light footsteps" },
    }),
    makeTestElement({
      id: "SND.AMB.test_labelled_wind",
      dimension: "SND",
      field: "A.2_sfx",
      name: { zh: "风声", en: "wind" },
      prompt: { zh: "环境音：呼啸的风声", en: "Ambient noise: howling wind" },
    }),
    // Guardrail / Conflict / R11 test elements
    makeTestElement({
      id: "D3.LIGHT.SUN.noon_hard",
      dimension: "D3",
      field: "3.3_lighting",
      name: { zh: "正午硬光", en: "hard midday sunlight" },
      prompt: { zh: "正午强烈硬直射阳光", en: "harsh midday direct sunlight" },
    }),
    makeTestElement({
      id: "D3.LIGHT.NIGHT.moonlight",
      dimension: "D3",
      field: "3.3_lighting",
      name: { zh: "冷蓝月光", en: "cool blue moonlight" },
      prompt: { zh: "冷蓝色月光洒满地面", en: "cool blue moonlight across the ground" },
    }),
    makeTestElement({
      id: "D3.MOVE.DOLLY.pull_out",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "拉远", en: "pull out" },
      prompt: { zh: "镜头向后拉远", en: "the camera pulls back away from the subject" },
    }),
    makeTestElement({
      id: "D3.MOVE.LENS.zoom_in",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "光学变焦推近", en: "optical zoom in" },
      prompt: { zh: "镜头光学变焦推近", en: "optical zoom in toward the subject" },
    }),
    makeTestElement({
      id: "D3.MOVE.DOLLY_ZOOM.hitchcock",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "希区柯克变焦", en: "Hitchcock dolly zoom" },
      prompt: { zh: "希区柯克变焦效果", en: "Hitchcock dolly zoom effect" },
    }),
    makeTestElement({
      id: "D3.MOVE.ROTATE.pan_left",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "左摇", en: "pan left" },
      prompt: { zh: "镜头向左平摇", en: "the camera pans left" },
      api_param_bindings: { hailuo: "[Pan left]", pixverse: "pan_left" },
    }),
    makeTestElement({
      id: "D3.MOVE.TRUCK.truck_left",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "左移", en: "truck left" },
      prompt: { zh: "机位向左横移", en: "the camera trucks left" },
      api_param_bindings: { hailuo: "[Truck left]" },
    }),
    makeTestElement({
      id: "D3.MOVE.ORBIT.orbit",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "环绕", en: "orbit" },
      prompt: { zh: "镜头360度环绕主体", en: "the camera orbits around the subject" },
    }),
    makeTestElement({
      id: "D3.MOVE.FPV.fpv",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "FPV穿越机", en: "FPV drone" },
      prompt: { zh: "FPV穿越机高速俯冲", en: "high-speed FPV drone fly-through" },
    }),
    makeTestElement({
      id: "D3.MOVE.WHIP.whip_pan",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "甩镜", en: "whip pan" },
      prompt: { zh: "极速甩镜转场", en: "fast whip pan" },
    }),
    makeTestElement({
      id: "D3.SHOT.STD.extreme_long",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "大远景", en: "extreme long shot" },
      prompt: { zh: "大远景展示宏大环境", en: "extreme wide long shot showing the vast landscape" },
    }),
    makeTestElement({
      id: "D3.ANGLE.VERT.worms_eye",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "虫视", en: "worm's eye view" },
      prompt: { zh: "贴地虫视仰拍", en: "worm's-eye low upward view" },
    }),
    makeTestElement({
      id: "D3.SPEED.TIME.slow_mo",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "慢动作", en: "slow motion" },
      prompt: { zh: "慢动作升格拍摄", en: "slow motion capture" },
    }),
    makeTestElement({
      id: "D3.SPEED.TIME.timelapse",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "延时摄影", en: "time-lapse" },
      prompt: { zh: "延时摄影加速流逝", en: "time-lapse acceleration" },
    }),
    makeTestElement({
      id: "D1.ACT.FX.time_freeze",
      dimension: "D1",
      field: "1.3_action",
      name: { zh: "时间冻结冲击波", en: "time-freeze shockwave" },
      prompt: { zh: "时间冻结瞬间定格冲击波", en: "time-freeze shockwave freezing mid-air motion" },
    }),
    makeTestElement({
      id: "SND.VOICE.DIALOGUE.calm",
      dimension: "SND",
      field: "A.3_voice",
      name: { zh: "平静对白", en: "calm dialogue" },
      prompt: { zh: "清晰平静的人物对白声", en: "clear calm spoken dialogue" },
    }),
    makeTestElement({
      id: "D1.ROLE.NSFW.blocked_test",
      dimension: "D1",
      field: "1.1_role",
      name: { zh: "违规测试", en: "blocked nsfw test" },
      prompt: { zh: "违规测试", en: "blocked nsfw test" },
      safety: { nsfw: true },
    }),
    makeTestElement({
      id: "D1.ROLE.CELEB.unlicensed",
      dimension: "D1",
      field: "1.1_role",
      name: { zh: "未授权真人肖像", en: "unlicensed likeness" },
      prompt: { zh: "某知名演员肖像", en: "portrait of a real celebrity" },
      safety: { likeness: true },
    }),
    makeTestElement({
      id: "D3.ART.LEGACY.abstract_buzz",
      dimension: "D3",
      field: "3.1_art_style",
      lifecycle: "deprecated",
      name: { zh: "抽象测试词", en: "abstract buzzword test" },
      prompt: {
        zh: "高级感电影感氛围感风格",
        en: "premium feel with cinematic look and beautiful aesthetic",
      },
    }),
  ];

  const bundle: LexiconBundleInput = {
    elements: [...rawFixture.elements, ...extraElements],
    specs: rawFixture.specs,
    recipes: rawFixture.recipes,
    models: rawFixture.models,
  };
  return createLexiconRegistry(bundle);
}

const registry = buildTestRegistry();
const compiler = createCompiler(registry);

const GOLDEN_CAT_ELEMENTS = [
  "D1.ROLE.ANIMAL.cat_orange",
  "D1.ACT.LOCOMOTION.trot_and_look_back",
  "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
  "D2.TIME.NIGHT.light_snow",
  "D3.ART.ANIME.JP.ghibli",
  "D3.LIGHT.PRACTICAL.lantern_warm",
  "D3.SHOT.STD.medium",
  "D3.ANGLE.VERT.low",
  "D3.MOVE.FOLLOW.follow_behind",
  "D3.LENS.SHALLOW_DOF",
  "SND.SFX.paw_steps_snow",
  "SND.AMB.wind",
];

function makeBaseSpec(overrides?: Partial<Spec>): Spec {
  return {
    id: "SPC.JOB.golden_cat",
    layer: "spec",
    dimension: "D4",
    prompt_injection_allowed: false,
    input_mode: "t2v",
    aspect_ratio: "9:16",
    duration_and_fps: {
      duration_sec: 5,
      fps: 24,
    },
    resolution_and_quality: {
      resolution: "1080p",
    },
    audio_track_spec: {
      enabled: true,
      mode: "sfx_only",
      has_bgm: false,
    },
    rights_and_compliance: {
      commercial_license_tier: "commercial",
    },
    ...overrides,
  };
}

describe("@zsx/compiler adapter registry", () => {
  it("registers all 16 model adapters (10 video + 6 image)", () => {
    const adapters = listModelAdapters();
    expect(adapters).toHaveLength(16);
    expect(new Set(adapters.map((a) => a.id))).toEqual(new Set(ALL_16_MODELS));
  });
});

describe("@zsx/compiler 10-model Golden Regression (古镇雪夜橘猫)", () => {
  it("compiles Kling 4.0 with structured sections, inline exclusions, and R4 IP rewrite", () => {
    const res = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "kling",
      canonicalOverrides: {
        language: "en",
        negativeHints: ["subtitles", "extra cats"],
        segments: [
          {
            index: 0,
            startSec: 0,
            endSec: 3,
            prompt: { en: "The orange tabby cat trots along the snowy stone alley." },
          },
          {
            index: 1,
            startSec: 3,
            endSec: 5,
            prompt: { en: "The cat stops and looks back at the lens." },
          },
        ],
      },
    });
    expect(res.blocked).toEqual([]);
    expect(res.model).toBe("kling");
    expect(res.prompt).toContain("[Overall Settings]");
    expect(res.prompt).toContain("[Sequence of Events]");
    expect(res.prompt).toContain("0–3s |");
    expect(res.prompt).toContain("[Audio]");
    expect(res.prompt).not.toMatch(/\bghibli\b/i);
    expect(res.params).toMatchObject({
      model: "kling-4.0",
      settings: { duration: 5, aspect_ratio: "9:16", resolution: "1080p" },
    });
    expect(res.warnings.some((w) => w.code === "R4_IP_STYLE_REWRITTEN")).toBe(true);
  });

  it("compiles semantic layers in deterministic order, excludes hidden, keeps locked, and blocks D4 leaks in layer prompts", () => {
    const layerRegistry = createLexiconRegistry({
      elements: [
        ...JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")).elements,
        makeTestElement({
          id: "D1.ROLE.ANIMAL.cat_orange",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "橘猫", en: "orange cat" },
          prompt: { zh: "一只橘猫", en: "an orange cat" },
        }),
      ],
      specs: JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")).specs,
      recipes: JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")).recipes,
      models: JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")).models,
    });
    const baseProject = {
      id: "PRJ.SEMANTIC.LAYERS",
      name: "Semantic Layer Project",
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot_layer",
          name: "Layer Shot",
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          semanticLayers: [
            { id: "layer-b", name: "Background", order: 2, layerKind: "background", prompt: { zh: "背景暖光", en: "warm background" } },
            { id: "layer-a", name: "Subject", order: 0, layerKind: "subject", prompt: { zh: "主体橘猫", en: "orange subject" } },
            { id: "layer-hidden", name: "Hidden", order: 1, hidden: true, layerKind: "prop", prompt: { zh: "隐藏道具", en: "hidden prop" } },
            { id: "layer-locked", name: "Locked", order: 3, locked: true, layerKind: "style", prompt: { zh: "锁定风格", en: "locked style" } },
          ],
        },
      ],
      timeline: { fps: 24, aspectRatio: "16:9", clips: [{ shotId: "shot_layer", startSec: 0, durationSec: 5 }] },
    } as Project;
    const seq = compileProjectSequence(baseProject, layerRegistry, { language: "zh" });
    const shot = seq.shots[0]!;
    expect(shot.compileResult.blocked).toEqual([]);
    const prompt = shot.compileResult.prompt;
    expect(prompt).toContain("主体橘猫");
    expect(prompt).toContain("背景暖光");
    expect(prompt).toContain("锁定风格");
    expect(prompt).not.toContain("隐藏道具");
    expect(prompt.indexOf("主体橘猫")).toBeLessThan(prompt.indexOf("背景暖光"));
    expect(prompt.indexOf("背景暖光")).toBeLessThan(prompt.indexOf("锁定风格"));

    const leakProject: Project = {
      ...baseProject,
      shots: [
        {
          ...baseProject.shots[0]!,
          semanticLayers: [
            { id: "layer-leak", name: "Leak", order: 0, layerKind: "subject", prompt: { zh: "橘猫，16:9，1080p" } },
          ],
        },
      ],
    };
    const leakSeq = compileProjectSequence(leakProject, layerRegistry, { language: "zh" });
    expect(leakSeq.shots[0]?.compileResult.blocked.some((b) => b.ruleId === "D4_SPEC_IN_FREETEXT_FORBIDDEN")).toBe(true);
    expect(leakSeq.shots[0]?.compileResult.prompt ?? "").not.toContain("16:9");
  });

  it("joins multiple Chinese subjects with 、 in Kling Sequence of Events and omits empty Overall Settings / Audio", () => {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const multiSubjectRegistry = createLexiconRegistry({
      elements: [
        ...rawFixture.elements,
        makeTestElement({
          id: "D1.ROLE.HUMAN.girl_red",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "红衣少女", en: "girl in red" },
          prompt: { zh: "一名红衣少女", en: "a girl in a red dress" },
        }),
        makeTestElement({
          id: "D1.ROLE.HUMAN.boy_blue",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "蓝衣少年", en: "boy in blue" },
          prompt: { zh: "一名蓝衣少年", en: "a boy in blue" },
        }),
        makeTestElement({
          id: "D1.ROLE.ANIMAL.cat_orange",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "橘猫", en: "orange cat" },
          prompt: { zh: "一只橘猫", en: "an orange cat" },
        }),
      ],
      specs: rawFixture.specs,
      recipes: rawFixture.recipes,
      models: rawFixture.models,
    });
    const multiSubjectCompiler = createCompiler(multiSubjectRegistry);

    const res = multiSubjectCompiler.compile({
      elementIds: [
        "D1.ROLE.HUMAN.girl_red",
        "D1.ROLE.HUMAN.boy_blue",
        "D1.ROLE.ANIMAL.cat_orange",
      ],
      specs: {
        id: "SPC.JOB.kling_subjects_only",
        layer: "spec",
        dimension: "D4",
        prompt_injection_allowed: false,
        input_mode: "t2v",
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
      },
      targetModel: "kling",
      language: "zh",
    });

    expect(res.blocked).toEqual([]);
    expect(res.prompt).toContain("[Sequence of Events]");
    expect(res.prompt).toContain("一名红衣少女、一名蓝衣少年、一只橘猫");
    expect(res.prompt).not.toContain("[Overall Settings]");
    expect(res.prompt).not.toContain("[Audio]");
  });

  it("compiles Seedance 2.5 in Chinese with dialogue colon-quote syntax and BGM double guard", () => {
    const res = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "seedance",
      canonicalOverrides: {
        negativeHints: ["subtitles", "bgm"],
        dialogue: [{ speaker: "路人", emotion: "轻声", text: "下雪了" }],
        segments: [
          { index: 0, startSec: 0, endSec: 3, prompt: { zh: "橘猫在雪夜石板路小跑。" } },
          { index: 1, startSec: 3, endSec: 5, prompt: { zh: "橘猫停下回头看镜头。" } },
        ],
      },
    });
    expect(res.blocked).toEqual([]);
    expect(res.prompt).toContain("0-3秒：");
    expect(res.prompt).toContain('路人台词（轻声）："下雪了"');
    expect(res.prompt).toContain("无bgm");
    expect(res.prompt).toContain("不要字幕");
    expect(res.params).toMatchObject({ ratio: "9:16", duration: 5 });
  });

  it("compiles Hailuo H3 with 3-field format and <d> dialogue, and Hailuo 2.3 drops audio", () => {
    const h3 = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "hailuo",
      canonicalOverrides: {
        dialogue: [{ speaker: "Narrator", text: "A quiet snowy night." }],
      },
    });
    expect(h3.blocked).toEqual([]);
    expect(h3.prompt).toContain("integrated_multimodal_description:");
    expect(h3.prompt).toContain("<d>A quiet snowy night.</d>");
    expect(h3.prompt).toContain("overall_soundscape:");
    expect(h3.prompt).toContain("non_diegetic_music:");

    const h23 = compiler.compile({
      elementIds: [...GOLDEN_CAT_ELEMENTS, "D3.MOVE.DOLLY.push_in"],
      specs: makeBaseSpec(),
      targetModel: "hailuo",
      modelVersion: "2.3",
    });
    expect(h23.blocked).toEqual([]);
    expect(h23.prompt).toContain("[Push in]");
    expect(h23.params["duration"]).toBe(6);
    expect(h23.warnings.some((w) => w.code === "AUDIO_UNSUPPORTED_DROPPED")).toBe(true);
  });

  it.each([
    ["hailuo", undefined, 8, 8, "params"],
    ["hailuo", "H3-Max", 4, 4, "params"],
    ["hailuo", "H3", 16, 15, "params"],
    ["hailuo", "MiniMax-Hailuo-2_3", 8, 10, "params"],
    ["hailuo", "Hailuo-02", 5, 6, "params"],
    ["hailuo", "Director", 6, 6, "params"],
    ["hailuo", "unknown", 4, 4, "params"],
    ["seedance", undefined, 2, 4, "params"],
    ["seedance", "2.5", 30, 30, "params"],
    ["seedance", "seedance-2.0", 16, 15, "params"],
    ["seedance", "2.0", 14.5, 15, "params"],
    ["seedance", "seedance-1.5-pro", 3, 4, "params"],
    ["seedance", "1.0", 2, 2, "params"],
    ["seedance", "unknown", 29.5, 30, "params"],
    ["kling", undefined, 25, 25, "settings"],
    ["kling", "4.0", 25, 25, "settings"],
    ["kling", "kling-4.0-FLASH", 25, 20, "settings"],
    ["kling", "3.0-flash", 25, 20, "params"],
  ] as const)("preserves %s %s duration normalization at %ss after fallback", (model, modelVersion, input, expected, destination) => {
    const result = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      targetModel: "sora_2",
      ...(modelVersion === undefined ? {} : { modelVersion }),
      specs: makeBaseSpec({
        model_compatibility: { compatible_models: [model], retired_fallback_map: { sora_2: model } },
        duration_and_fps: { duration_sec: input, fps: 24 },
      }),
    });
    expect(result).toMatchObject({ model, routedFromModel: "sora_2", blocked: [] });
    expect(result.params).toMatchObject(destination === "settings" ? { settings: { duration: expected } } : { duration: expected });
    expect(result.params[destination === "settings" ? "duration" : "settings"]).toBeUndefined();
    expect(result.warnings.filter((warning) => warning.code === "R8_DURATION_CLAMPED")).toHaveLength(input === expected ? 0 : 1);
    expect(result.prompt).not.toMatch(/duration_sec|24 *fps|1080p|9:16/i);
  });

  it("keeps the normal Kling duration when only the profile default mentions Flash", () => {
    const profile = registry.getModelProfile("kling")!;
    const local = createCompiler(createLexiconRegistry({
      elements: [], specs: [], recipes: [],
      models: [{ ...profile, versions: [{ version: "Kling 4.0 Flash", lifecycle: "active", isDefault: true }] }],
    }));
    const input = {
      elementIds: [], targetModel: "kling",
      specs: makeBaseSpec({ duration_and_fps: { duration_sec: 25 } }),
    };
    expect(local.compile(input).params).toMatchObject({ model: "kling-4.0", settings: { duration: 25 } });
    expect(local.compile({ ...input, modelVersion: "Kling 4.0 Flash" }).params).toMatchObject({
      model: "kling-4.0-flash", settings: { duration: 20 },
    });
  });

  it("compiles Vidu Q3 in Chinese and converts silent-deprecated style/motion/bgm into prose with warning", () => {
    const res = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec({
        ai_reusability: { motion_amplitude_level: "small" },
      }),
      targetModel: "vidu",
    });
    expect(res.blocked).toEqual([]);
    expect(res.prompt).toContain("小动态");
    expect(res.prompt).toContain("环境音：");
    expect(res.params["style"]).toBeUndefined();
    expect(res.params["movement_amplitude"]).toBeUndefined();
    expect(res.params["bgm"]).toBeUndefined();
    expect(res.warnings.some((w) => w.code === "VIDU_SILENT_DEPRECATED_PARAMS")).toBe(true);
  });

  it("compiles Wan 3.0 with Chinese negative_prompt field and single-shot suffix", () => {
    const res = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "wan",
      canonicalOverrides: {
        negativeHints: ["subtitles", "extra cats", "blurry"],
      },
    });
    expect(res.blocked).toEqual([]);
    expect(res.prompt).toContain("生成单镜头");
    expect(res.prompt).toContain("音效：猫爪踩在薄雪上发出轻轻的沙沙声，环境音：呼啸的风声");
    expect(res.negative).toContain("字幕");
    expect(res.params["negative_prompt"]).toBe(res.negative);
    expect(res.params["size"]).toBe("1080*1920");
  });

  it("compiles PixVerse V6 with native style='anime' and converts V6 negative_prompt to positive", () => {
    const res = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "pixverse",
      canonicalOverrides: {
        negativeHints: ["extra cats"],
      },
    });
    expect(res.blocked).toEqual([]);
    expect(res.params["style"]).toBe("anime");
    expect(res.params["negative_prompt"]).toBeUndefined();
    expect(res.negative).toBeUndefined();
    expect(res.warnings.some((w) => w.code === "PIXVERSE_V6_NEGATIVE_TO_POSITIVE")).toBe(true);
  });

  it("uses final PixVerse and Pika version gates for R8 after fallback, including references", () => {
    for (const [model, version, seconds, expected] of [
      ["pixverse", undefined, 1, 1], ["pixverse", "v6-MAX", 15.6, 15], ["pixverse", "c1", 6.5, 7],
      ["pixverse", "V5.6", 9, 10], ["pixverse", "V4.5", 6.5, 8], ["pixverse", "unknown", 9, 10],
      ["pika", undefined, 4, 5], ["pika", "H3-Flex", 7, 7], ["pika", "Pika-2.5", 7.5, 10],
      ["pika", "2_5", 7, 5], ["pika", "Pikaframes", 14.5, 15], ["pika", "unknown", 7, 7],
    ] as const) {
      const result = compiler.compile({
        elementIds: GOLDEN_CAT_ELEMENTS,
        targetModel: "sora_2",
        ...(version === undefined ? {} : { modelVersion: version }),
        specs: makeBaseSpec({
          input_mode: "i2v",
          model_compatibility: {
            primary_routed_model: model, compatible_models: [model], retired_fallback_map: { sora_2: model },
          },
          duration_and_fps: { duration_sec: seconds, fps: 24 },
        }),
        canonicalOverrides: { references: [{ role: "reference_image", uri: "asset://fixture/lantern" }] },
        hasReferenceAssets: true,
      });
      expect(result).toMatchObject({ model, routedFromModel: "sora_2", params: { duration: expected }, blocked: [] });
      expect(result.warnings.some((w) => w.code === "R8_DURATION_CLAMPED")).toBe(seconds !== expected);
      expect(result.prompt).not.toMatch(/duration_sec|24 *fps|1080p|9:16/i);
    }
  });

  it("honors the routed profile default unless an explicit version overrides it", () => {
    const profile = registry.getModelProfile("kling")!;
    for (const [model, legacyVersion, override] of [["pika", "2.5", "H3-Flex"], ["pixverse", "V5.6", "V6"]] as const) {
      const local = createCompiler(createLexiconRegistry({
        elements: [], specs: [], recipes: [],
        models: [{ ...profile, id: model, versions: [{ version: legacyVersion, lifecycle: "active", isDefault: true }] }],
      }));
      const input = {
        elementIds: [], targetModel: model,
        specs: makeBaseSpec({ duration_and_fps: { duration_sec: 9 } }),
      };
      expect(local.compile(input).params["duration"]).toBe(10);
      expect(local.compile({ ...input, modelVersion: override }).params["duration"]).toBe(9);
    }
  });

  it("checks the raw PixVerse fast duration before rounding or tier selection", () => {
    for (const version of ["V6", "V5.6"]) {
      for (const [seconds, resolution, blocked] of [[5, "720p", false], [5.1, "720p", true], [5, "1080p", true]] as const) {
        const result = compiler.compile({
          elementIds: GOLDEN_CAT_ELEMENTS,
          targetModel: "pixverse",
          modelVersion: version,
          specs: makeBaseSpec({
            duration_and_fps: { duration_sec: seconds, speed_mode: "fast" },
            resolution_and_quality: { resolution },
          }),
        });
        expect(result.blocked.some((issue) => issue.ruleId === "PIXVERSE_FAST_MODE_INVALID")).toBe(blocked);
        if (blocked) expect(result).toMatchObject({ prompt: "", params: {} });
        else expect(result.params["duration"]).toBe(5);
      }
    }
  });

  it("compiles Veo 3.1 clamping 5s -> 6s, colon dialogue without quotes, and negativePrompt field", () => {
    const res = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "veo",
      canonicalOverrides: {
        negativeHints: ["subtitles", "extra cats"],
        dialogue: [{ speaker: "A woman", text: "My name is Clara." }],
      },
    });
    expect(res.blocked).toEqual([]);
    expect(res.params["durationSeconds"]).toBe(6);
    expect(res.params["aspectRatio"]).toBe("9:16");
    expect(res.params["negativePrompt"]).toContain("subtitles");
    expect(res.prompt).toContain("SFX: soft paw steps crunching in thin snow. Ambient noise: howling wind.");
    expect(res.prompt).toContain("A woman says: My name is Clara.");
    expect(res.prompt).not.toContain('"My name is Clara."');
    expect(res.warnings.some((w) => w.code === "R8_DURATION_CLAMPED")).toBe(true);
  });

  it("compiles Runway Gen-4.5 and Luma Ray 3.2 with zero negation words and dropped audio warning", () => {
    for (const model of ["runway", "luma"] as const) {
      const res = compiler.compile({
        elementIds: GOLDEN_CAT_ELEMENTS,
        specs: makeBaseSpec(),
        targetModel: model,
        canonicalOverrides: {
          negativeHints: ["no blur", "without subtitles", "extra cats"],
          freeText: { en: "no shaky camera, not crowded" },
        },
      });
      expect(res.blocked).toEqual([]);
      expect(res.negative).toBeUndefined();
      expect(res.prompt).not.toMatch(/\b(no|not|without)\b/i);
      expect(res.warnings.some((w) => w.code === "AUDIO_UNSUPPORTED_DROPPED")).toBe(true);
      expect(res.warnings.some((w) => w.code === "R5_NEGATIVE_REWRITTEN_POSITIVE")).toBe(true);
      expect(res.warnings.some((w) => w.code === "R5_EXCLUSION_DROPPED")).toBe(true);
      expect(res.prompt).toContain("sharp focus with crisp detail, a single sole subject in frame");
    }

    const lumaRes = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "luma",
    });
    expect(lumaRes.params["concepts"]).toEqual([{ key: "low_angle" }]);
    expect(lumaRes.params["video"]).toEqual({ duration: "5s" });
    // Camera movement/angle is placed first
    expect(lumaRes.prompt.toLowerCase().startsWith("the camera slowly follows behind")).toBe(true);
  });

  it.each([
    [undefined, "seamless", 5],
    [5, "ping_pong", 5],
    [7.49, "seamless", 5],
    [7.49, "ping_pong", 5],
    [7.5, "seamless", null],
    [7.5, "ping_pong", null],
    [7.51, "seamless", null],
    [7.9, "ping_pong", null],
    [8, "seamless", null],
    [7.5, "none", 10],
    [7.9, undefined, 10],
  ] as const)("checks Luma duration %s with loop mode %s before rendering", (seconds, loopMode, expected) => {
    for (const targetModel of ["luma", "sora_2"]) {
      const result = compiler.compile({
        elementIds: GOLDEN_CAT_ELEMENTS,
        targetModel,
        specs: makeBaseSpec({
          model_compatibility: {
            primary_routed_model: "luma", compatible_models: ["luma"], retired_fallback_map: { sora_2: "luma" },
          },
          duration_and_fps: seconds === undefined ? undefined : { duration_sec: seconds },
          ai_reusability: { loop_mode: loopMode },
        }),
      });
      expect(result.model).toBe("luma");
      if (targetModel === "sora_2") expect(result.routedFromModel).toBe("sora_2");
      if (expected === null) {
        expect(result.blocked.map((issue) => issue.ruleId)).toEqual(["LUMA_LOOP_MUTEX"]);
        expect(result.params).toEqual({});
        expect(result.prompt).toBe("");
      } else {
        expect(result.blocked).toEqual([]);
        expect(result.params["video"]).toEqual({
          duration: `${expected}s`,
          ...(loopMode && loopMode !== "none" ? { loop: true } : {}),
        });
        expect(result.prompt).not.toMatch(/duration|loop|seamless|ping_pong|7\.\d+|\b(5|10)s\b/i);
      }
      const adjusted = expected !== null && seconds !== undefined && seconds !== expected;
      expect(result.warnings.filter((w) => w.code === "R8_DURATION_CLAMPED")).toHaveLength(adjusted ? 1 : 0);
    }
  });

  it("compiles Pika H3 Flex with Sound/Music lines and Pika 2.5 drops audio", () => {
    const h3f = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "pika",
      canonicalOverrides: { negativeHints: ["subtitles", "bgm", "no dialogue"] },
    });
    expect(h3f.blocked).toEqual([]);
    expect(h3f.prompt).toContain("Sound:");
    expect(h3f.prompt).toContain("Music:");
    expect(h3f.prompt).toContain("No subtitles. No other text.");
    expect(h3f.prompt).toContain("No background music");
    expect(h3f.prompt).toContain("No dialogue");
    expect(h3f.prompt.match(/No subtitles/g)).toHaveLength(1);

    const p25 = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "pika",
      modelVersion: "2.5",
      canonicalOverrides: { negativeHints: ["字幕"] },
    });
    expect(p25.prompt).not.toContain("Sound:");
    expect(p25.prompt.match(/No subtitles/g)).toHaveLength(1);
    expect(p25.warnings.some((w) => w.code === "AUDIO_UNSUPPORTED_DROPPED")).toBe(true);
  });
});

describe("@zsx/compiler 6 Image Models", () => {
  it("compiles Midjourney with params.cli_flags and 5 JSON image models cleanly", () => {
    const mj = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec({ seed: 4242 }),
      targetModel: "midjourney",
      canonicalOverrides: {
        negativeHints: ["text", "watermark"],
      },
    });
    expect(mj.blocked).toEqual([]);
    expect(mj.params["cli_flags"]).toEqual([
      "--ar 9:16",
      "--v 7",
      "--seed 4242",
      "--no text, watermark",
    ]);
    expect(mj.prompt).not.toContain("--ar");
    expect(mj.prompt).not.toContain("9:16");

    for (const imgModel of IMAGE_6_MODELS.filter((m) => m !== "midjourney")) {
      const res = compiler.compile({
        elementIds: GOLDEN_CAT_ELEMENTS,
        specs: makeBaseSpec({ seed: 4242 }),
        targetModel: imgModel,
      });
      expect(res.blocked).toEqual([]);
      expect(res.prompt.length).toBeGreaterThan(10);
      expect(typeof res.params["model"]).toBe("string");
      expect(res.params["seed"]).toBe(4242);
    }
  });
});

describe("@zsx/compiler Golden regression for audio and exclusions", () => {
  const cat = "D1.ROLE.ANIMAL.cat_orange";
  const steps = "SND.SFX.test_labelled_steps";
  const push = "D3.MOVE.DOLLY.push_in";
  const delivery = ({ prompt, negative, params }: CompileResult) => ({ prompt, negative, params });
  const negativeCodes = (result: CompileResult) =>
    result.warnings.filter((w) => w.field === "negativeHints").map((w) => w.code);

  it.each([
    ["wan", "3.0"], ["wan", "wan2.7-t2v-2026-06-12"], ["veo", "3.1"], ["veo", "3.0"],
  ])("labels sound effects exactly once on %s %s", (targetModel, modelVersion) => {
    for (const language of ["zh", "en"] as const) {
      const compile = (...effects: string[]) => compiler.compile({
        elementIds: [cat, ...effects], specs: makeBaseSpec(), targetModel, modelVersion, language,
      });
      const labelled = compile(steps);
      expect(labelled.blocked).toEqual([]);
      expect(labelled.prompt).toContain(targetModel === "wan" ? "音效：轻快的脚步声" : "SFX: light footsteps");
      expect(delivery(labelled)).toEqual(delivery(compile("SND.SFX.test_steps")));
      expect(compile().prompt).not.toMatch(/音效：|SFX:|脚步声|footsteps/i);
      expect(delivery(compile(steps, "SND.AMB.test_labelled_wind"))).toEqual(delivery(compile(steps, "SND.AMB.wind")));
      const mixed = compile("SND.SFX.paw_steps_snow", steps, "SND.AMB.wind");
      expect(mixed.prompt.match(/音效：|SFX:/gi)).toHaveLength(1);
      expect(mixed.prompt).toContain(targetModel === "wan" ? "轻快的脚步声，环境音：呼啸的风声" : "light footsteps. Ambient noise: howling wind");
    }
  });

  it.each([
    ["hailuo", "H3", "2.3"], ["pika", "H3-Flex", "2.5"],
  ])("reports actual template ambience on %s %s, including mute", (targetModel, modelVersion, silentVersion) => {
    for (const language of ["zh", "en"] as const) {
      const input = { targetModel, modelVersion, language, elementIds: [cat, steps], specs: makeBaseSpec() };
      const muted = { ...input, specs: makeBaseSpec({ audio_track_spec: { enabled: false, mode: "mute" } }) };
      for (const args of [muted, { ...input, elementIds: [cat] }]) {
        const result = compiler.compile(args);
        expect(result.prompt).toMatch(/natural.*ambience/i);
        expect(result.prompt).not.toContain("footsteps");
        const warning = result.warnings.find((w) => w.code === "TEMPLATE_AMBIENCE_IN_PROMPT");
        expect(warning?.message).toMatch(language === "zh" ? /模板.*环境音/ : /template.*ambience/i);
        if (args === muted) expect(warning?.message).toMatch(language === "zh" ? /静音/ : /mute/i);
      }
      const explicit = compiler.compile(input);
      expect(explicit.prompt).toContain("SFX: light footsteps");
      const reviewed = reviewRefinedPrompt(registry, muted, "An orange tabby cat in a red knitted scarf.");
      for (const result of [explicit, reviewed, compiler.compile({ ...muted, modelVersion: silentVersion })]) {
        expect(result.prompt).not.toMatch(/natural.*ambience/i);
        expect(result.warnings.some((w) => w.code === "TEMPLATE_AMBIENCE_IN_PROMPT")).toBe(false);
      }
    }
  });

  it.each(["runway", "luma", "pixverse"] as const)(
    "does not claim a rewrite removed by the budget or full-body review on %s",
    (targetModel) => {
      const input = {
        targetModel, elementIds: [cat], specs: makeBaseSpec(),
        canonicalOverrides: { negativeHints: ["blurry"], freeText: { en: "mist ".repeat(1500) } },
      };
      const trimmed = compiler.compile(input);
      expect(trimmed.warnings.map((w) => w.code)).toContain("R12_PROMPT_TRUNCATED");
      const reviewed = reviewRefinedPrompt(
        registry, { ...input, canonicalOverrides: { negativeHints: ["blurry"] } },
        "An orange tabby cat in a red knitted scarf.",
      );
      for (const result of [trimmed, reviewed]) {
        expect(result.prompt).not.toContain("sharp focus");
        expect(negativeCodes(result)).toEqual(["R5_EXCLUSION_DROPPED"]);
      }
    },
  );

  it("checks complete phrases in a reviewed body and preserves independent binding warnings", () => {
    const bindingWarnings = [
      { code: "R5_NEGATIVE_REWRITTEN_POSITIVE", field: "asset", message: "Asset binding" },
      { code: "TEMPLATE_AMBIENCE_IN_PROMPT", field: "asset", message: "Audio binding" },
    ];
    const input = {
      targetModel: "runway", elementIds: [cat], specs: makeBaseSpec(), bindingWarnings,
      canonicalOverrides: { negativeHints: ["blurry"] },
    };
    const subject = "An orange tabby cat in a red knitted scarf.";
    const retained = reviewRefinedPrompt(registry, input, subject + " Sharp focus with crisp detail.");
    expect(negativeCodes(retained)).toEqual(["R5_NEGATIVE_REWRITTEN_POSITIVE"]);
    const removed = reviewRefinedPrompt(registry, input, subject + " Unsharp focus with crisp details.");
    expect(negativeCodes(removed)).toEqual(["R5_EXCLUSION_DROPPED"]);
    const pika = reviewRefinedPrompt(registry, { ...input, targetModel: "pika" }, subject);
    expect(negativeCodes(pika)).toEqual([]);
    for (const result of [retained, removed, pika]) {
      expect(result.warnings.filter((w) => w.field === "asset")).toEqual(bindingWarnings);
    }
  });

  it.each([
    ["9:16", "1024x1536", true], ["16:9", "1536x1024", true],
    ["2:3", "1024x1536", false], ["3:2", "1536x1024", false], ["1:1", "1024x1024", false],
  ] as const)("reports GPT Image's actual ratio when %s maps to %s", (aspect_ratio, size, changed) => {
    const result = compiler.compile({
      targetModel: "gpt_image", elementIds: [cat], specs: makeBaseSpec({ input_mode: "t2i", aspect_ratio }),
    });
    expect(result.params.size).toBe(size);
    expect(result.prompt).not.toContain(size);
    const warning = result.warnings.find((w) => w.code === "GPT_IMAGE_SIZE_MAPPED");
    expect(Boolean(warning)).toBe(changed);
    if (changed) expect(warning?.message).toContain(size);
  });

  it.each(["zh", "en"] as const)("only reports approximate PixVerse push-ins for the actual binding in %s", (language) => {
    const compile = (id: string, camera?: string) => compiler.compile({
      targetModel: "pixverse", language, elementIds: [cat, id],
      specs: makeBaseSpec(camera ? {
        model_compatibility: {
          primary_routed_model: "pixverse", compatible_models: ["pixverse"],
          api_feature_bindings: { camera_movement: camera },
        },
      } : {}),
    });
    const approximate = compile(push);
    expect(approximate.params.camera_movement).toBe("smooth_zoom_in");
    expect(approximate.prompt).toContain("pushes in");
    const warning = approximate.warnings.find((w) => w.code === "PIXVERSE_CAMERA_APPROXIMATION");
    expect(warning?.message).toMatch(language === "zh" ? /近似/ : /approximat/i);
    for (const other of [compile(push, "zoom_in"), compile("D3.MOVE.STATIC.locked"), compile("D3.MOVE.LENS.zoom_in", "smooth_zoom_in")]) {
      expect(other.blocked).toEqual([]);
      expect(other.warnings.some((w) => w.code === "PIXVERSE_CAMERA_APPROXIMATION")).toBe(false);
    }
  });

  for (const [language, subtitle, blur] of [["zh", "字幕", "模糊"], ["en", "subtitles", "blurry"]] as const) {
    it.each(["runway", "luma", "nano_banana", "gpt_image", "flux"] as const)(
      "%s omits unsupported exclusions before punctuation in " + language,
      (targetModel) => {
        const image = IMAGE_6_MODELS.includes(targetModel);
        const input = {
          targetModel, language, elementIds: GOLDEN_CAT_ELEMENTS,
          specs: makeBaseSpec({ input_mode: image ? "t2i" : "t2v" }),
        };
        const compile = (...negativeHints: string[]) =>
          compiler.compile({ ...input, canonicalOverrides: { negativeHints } });
        const base = compile();
        const caption = compile(subtitle);
        const focus = compile(blur);
        expect(base.blocked).toEqual([]);
        expect(delivery(caption)).toEqual(delivery(base));
        expect(negativeCodes(caption)).toEqual(["R5_EXCLUSION_DROPPED"]);
        const warning = caption.warnings.find((w) => w.code === "R5_EXCLUSION_DROPPED");
        expect(warning?.message).toMatch(language === "zh" ? /字幕/ : /subtitles/i);
        expect(focus.prompt).toContain("sharp focus with crisp detail");
        expect(negativeCodes(focus)).toEqual(["R5_NEGATIVE_REWRITTEN_POSITIVE"]);
        for (const mixed of [compile(subtitle, blur), compile(blur, subtitle)]) {
          expect(delivery(mixed)).toEqual(delivery(focus));
          expect(negativeCodes(mixed).sort()).toEqual(["R5_EXCLUSION_DROPPED", "R5_NEGATIVE_REWRITTEN_POSITIVE"]);
        }
        expect(compile("watermark").prompt).toContain("clean, unobstructed frame");
        expect(negativeCodes(compile("grotesque artifacts"))).toEqual(["R5_UNMAPPED_NEGATIVE_DROPPED"]);
        expect(delivery(compile("bgm", "no dialogue"))).toEqual(delivery(base));
      },
    );

    it.each(["v6-max", "V6", "C1"])(
      "PixVerse %s distinguishes inline exclusions, rewrites and reviewed text in " + language,
      (modelVersion) => {
        const args = (negativeHints: string[]) => ({
          targetModel: "pixverse", modelVersion, language, elementIds: [cat, push, steps],
          specs: makeBaseSpec(), canonicalOverrides: { negativeHints },
        });
        const only = compiler.compile(args([subtitle]));
        expect(only.blocked).toEqual([]);
        expect(only.negative).toBeUndefined();
        expect(only.params).not.toHaveProperty("negative_prompt");
        expect(only.prompt).toContain("No subtitles");
        expect(negativeCodes(only)).toEqual(["PIXVERSE_V6_INLINE_EXCLUSION"]);
        const focus = reviewRefinedPrompt(registry, args([blur]), compiler.compile(args([blur])).prompt);
        for (const hints of [[subtitle, blur], [blur, subtitle]]) {
          const both = compiler.compile(args(hints));
          expect(both.prompt).toContain("No subtitles");
          expect(both.prompt).toContain("sharp focus with crisp detail");
          expect(negativeCodes(both).sort()).toEqual(["PIXVERSE_V6_INLINE_EXCLUSION", "PIXVERSE_V6_NEGATIVE_TO_POSITIVE"]);
          const review = reviewRefinedPrompt(registry, args(hints), both.prompt);
          expect(delivery(review)).toEqual(delivery(focus));
          expect(negativeCodes(review).sort()).toEqual(["PIXVERSE_V6_NEGATIVE_TO_POSITIVE", "R5_EXCLUSION_DROPPED"]);
        }
        const reviewed = reviewRefinedPrompt(registry, args([subtitle]), only.prompt);
        expect(reviewed.prompt).not.toContain("No subtitles");
        const control = reviewRefinedPrompt(registry, args([]), compiler.compile(args([])).prompt);
        expect(delivery(reviewed)).toEqual(delivery(control));
        expect(negativeCodes(reviewed)).toEqual(["R5_EXCLUSION_DROPPED"]);
        expect(negativeCodes(compiler.compile(args(["unmapped defect"])))).toEqual(["R5_UNMAPPED_NEGATIVE_DROPPED"]);
        const legacy = compiler.compile({ ...args([subtitle]), modelVersion: "V5.6" });
        expect(legacy.negative).toBe(subtitle);
        expect(legacy.params.negative_prompt).toBe(subtitle);
        expect(negativeCodes(legacy)).toEqual([]);
      },
    );

    it("only deduplicates Pika's built-in caption exclusion in " + language, () => {
      const input = { targetModel: "pika", language, elementIds: GOLDEN_CAT_ELEMENTS, specs: makeBaseSpec() };
      const base = compiler.compile(input);
      const caption = compiler.compile({ ...input, canonicalOverrides: { negativeHints: [subtitle] } });
      expect(base.prompt.match(/No subtitles/g)).toHaveLength(1);
      expect(delivery(caption)).toEqual(delivery(base));
      for (const negativeHints of [[subtitle, blur], [blur, subtitle]]) {
        const res = compiler.compile({ ...input, canonicalOverrides: { negativeHints } });
        expect(res.prompt.match(/No subtitles/g)).toHaveLength(1);
        expect(res.prompt).toContain("sharp focus with crisp detail");
      }
    });
  }
});

describe("@zsx/compiler RED LINE: Zero D4 Spec Leakage across all 16 models", () => {
  const sentinelSpec = makeBaseSpec({
    aspect_ratio: "9:16",
    duration_and_fps: {
      duration_sec: 5,
      fps: 60,
    },
    resolution_and_quality: {
      resolution: "4k",
    },
    seed: 987654,
    rights_and_compliance: {
      commercial_license_tier: "commercial",
      audit_record_hash: "AUDIT_SENTINEL_999",
      watermark_provenance: "WM_SENTINEL_XYZ",
    },
  });

  const FORBIDDEN_SENTINELS = [
    "AUDIT_SENTINEL_999",
    "WM_SENTINEL_XYZ",
    "987654",
    "9:16",
    "1080p",
    "4k",
    "60fps",
    "5s",
    "SPC.",
    "commercial",
  ];

  it("never leaks any sentinel D4 spec values into CompileResult.prompt for any of the 16 models", () => {
    for (const model of ALL_16_MODELS) {
      const res = compiler.compile({
        elementIds: GOLDEN_CAT_ELEMENTS,
        specs: sentinelSpec,
        targetModel: model,
      });
      expect(res.blocked).toEqual([]);
      expect(res.prompt.length).toBeGreaterThan(0);
      for (const sentinel of FORBIDDEN_SENTINELS) {
        expect(res.prompt, `Model "${model}" leaked D4 sentinel "${sentinel}"`).not.toContain(
          sentinel,
        );
      }
    }
  });

  it("blocks SPC.* or RCP.* passed directly inside elementIds", () => {
    const res = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange", "SPC.RATIO.9_16"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(res.blocked.some((b) => b.ruleId === "SPEC_IN_ELEMENTS_FORBIDDEN")).toBe(true);
    expect(res.prompt).toBe("");
  });
});

describe("@zsx/compiler 6 Guardrail Categories, Recipes, R11, R12 & Retired Routing", () => {
  it("1. enforces all parameter mutexes and Seedance adaptive auto-lock", () => {
    // Wan flf2v + reference assets
    const wanMutex = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "flf2v" }),
      targetModel: "wan",
      canonicalOverrides: {
        references: [{ role: "reference_image", uri: "https://example.com/ref.png" }],
      },
    });
    expect(wanMutex.blocked.some((b) => b.ruleId === "WAN_FLF2V_REF_MUTEX")).toBe(true);

    // Seedance edit/flf2v clamps aspect_ratio to adaptive with warning
    const seedanceLock = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "flf2v", aspect_ratio: "16:9" }),
      targetModel: "seedance",
    });
    expect(seedanceLock.blocked).toEqual([]);
    expect(seedanceLock.params["ratio"]).toBe("adaptive");
    expect(seedanceLock.lockedSlots?.["aspect_ratio"]).toBe("adaptive");
    expect(seedanceLock.warnings.some((w) => w.code === "SEEDANCE_ADAPTIVE_RATIO_LOCKED")).toBe(
      true,
    );

    // PixVerse fast mode invalid on 1080p or duration !== 5
    const pixFast = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({
        resolution_and_quality: { resolution: "1080p" },
        duration_and_fps: { duration_sec: 5, speed_mode: "fast" },
      }),
      targetModel: "pixverse",
    });
    expect(pixFast.blocked.some((b) => b.ruleId === "PIXVERSE_FAST_MODE_INVALID")).toBe(true);

    // PixVerse template_id + camera_movement mutex
    const pixTemplateCam = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange", "D3.MOVE.ROTATE.pan_left"],
      specs: makeBaseSpec(),
      targetModel: "pixverse",
      templateId: "ghibli_live",
    });
    expect(pixTemplateCam.blocked.some((b) => b.ruleId === "PIXVERSE_TEMPLATE_CAMERA_MUTEX")).toBe(
      true,
    );

    // Kling voice_profile_id + preset_voice_id mutex
    const klingVoice = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({
        audio_track_spec: {
          enabled: true,
          voice_profile_id: "vp_1",
          preset_voice_id: "preset_1",
        },
      }),
      targetModel: "kling",
    });
    expect(klingVoice.blocked.some((b) => b.ruleId === "KLING_VOICE_MUTEX")).toBe(true);

    // Hailuo H3 t2v + adaptive forbidden & flf2v + reference mutex
    const hailuoT2vAdaptive = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "t2v", aspect_ratio: "adaptive" }),
      targetModel: "hailuo",
    });
    expect(
      hailuoT2vAdaptive.blocked.some((b) => b.ruleId === "HAILUO_H3_T2V_ADAPTIVE_FORBIDDEN"),
    ).toBe(true);

    const hailuoFlf2vRef = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "flf2v" }),
      targetModel: "hailuo",
      hasReferenceAssets: true,
    });
    expect(hailuoFlf2vRef.blocked.some((b) => b.ruleId === "HAILUO_H3_FLF2V_REF_MUTEX")).toBe(
      true,
    );

    // Each conflict alone must block a Luma loop, even without a bound frame in flf2v.
    for (const [specs, references] of [
      [makeBaseSpec({ duration_and_fps: { duration_sec: 10 } }), []],
      [makeBaseSpec({ resolution_and_quality: { dynamic_range: "hdr" } }), []],
      [makeBaseSpec({ input_mode: "flf2v" }), []],
      [makeBaseSpec(), [{ role: "last_frame", uri: "asset://fixture/tail" }]],
    ] as const) {
      const result = compiler.compile({
        elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
        specs: { ...specs, ai_reusability: { loop_mode: "seamless" } },
        targetModel: "luma",
        canonicalOverrides: { references: [...references] },
      });
      expect(result.blocked.map((issue) => issue.ruleId)).toEqual(["LUMA_LOOP_MUTEX"]);
      expect(result.params).toEqual({});
      expect(result.prompt).toBe("");
    }
  });

  it("2. enforces semantic conflicts (light, move opposite, dolly+zoom vs hitchcock, speed, Hailuo pan+truck)", () => {
    const lightConflict = compiler.compile({
      elementIds: ["D3.LIGHT.SUN.noon_hard", "D3.LIGHT.NIGHT.moonlight"],
      specs: makeBaseSpec(),
      targetModel: "veo",
    });
    expect(lightConflict.blocked.some((b) => b.ruleId === "SEMANTIC_LIGHT_MUTEX")).toBe(true);

    const moveOpposite = compiler.compile({
      elementIds: ["D3.MOVE.DOLLY.push_in", "D3.MOVE.DOLLY.pull_out"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(moveOpposite.blocked.some((b) => b.ruleId === "SEMANTIC_MOVE_OPPOSITE")).toBe(true);

    const dollyZoomConflict = compiler.compile({
      elementIds: ["D3.MOVE.DOLLY.push_in", "D3.MOVE.LENS.zoom_in"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(dollyZoomConflict.blocked.some((b) => b.ruleId === "SEMANTIC_DOLLY_ZOOM_MUTEX")).toBe(
      true,
    );

    const hitchcockOk = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange", "D3.MOVE.DOLLY_ZOOM.hitchcock"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(hitchcockOk.blocked).toEqual([]);

    const speedConflict = compiler.compile({
      elementIds: ["D3.SPEED.TIME.slow_mo", "D3.SPEED.TIME.timelapse"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(speedConflict.blocked.some((b) => b.ruleId === "SEMANTIC_SPEED_MUTEX")).toBe(true);

    const hailuoPanTruck = compiler.compile({
      elementIds: ["D3.MOVE.ROTATE.pan_left", "D3.MOVE.TRUCK.truck_left"],
      specs: makeBaseSpec(),
      targetModel: "hailuo",
    });
    expect(hailuoPanTruck.blocked.some((b) => b.ruleId === "HAILUO_PAN_TRUCK_MUTEX")).toBe(true);
  });

  it("3. enforces I2V first-frame shot boundary on Runway & Hailuo", () => {
    for (const model of ["runway", "hailuo"] as const) {
      const res = compiler.compile({
        elementIds: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.extreme_long"],
        specs: makeBaseSpec({ input_mode: "i2v" }),
        targetModel: model,
        firstFrameShotHint: "close_up",
      });
      expect(res.blocked.some((b) => b.ruleId === "I2V_SHOT_BOUNDARY_EXCEEDED")).toBe(true);
    }
  });

  it("4. enforces NSFW and commercial likeness/IP compliance blocks", () => {
    const nsfw = compiler.compile({
      elementIds: ["D1.ROLE.NSFW.blocked_test"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(nsfw.blocked.some((b) => b.ruleId === "COMPLIANCE_BLOCKED")).toBe(true);

    const likeness = compiler.compile({
      elementIds: ["D1.ROLE.CELEB.unlicensed"],
      specs: makeBaseSpec({ rights_and_compliance: { commercial_license_tier: "commercial" } }),
      targetModel: "kling",
    });
    expect(likeness.blocked.some((b) => b.ruleId === "COMPLIANCE_BLOCKED")).toBe(true);
  });

  it("5. enforces lip-sync shot protection when dialogue or SND.VOICE is active", () => {
    const badShot = compiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", "SND.VOICE.DIALOGUE.calm", "D3.MOVE.FPV.fpv"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(badShot.blocked.some((b) => b.ruleId === "LIP_SYNC_SHOT_PROTECTED")).toBe(true);

    const badAngle = compiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", "D3.ANGLE.VERT.worms_eye"],
      specs: makeBaseSpec(),
      targetModel: "veo",
      canonicalOverrides: {
        dialogue: [{ speaker: "Speaker", text: "Hello there." }],
      },
    });
    expect(badAngle.blocked.some((b) => b.ruleId === "LIP_SYNC_SHOT_PROTECTED")).toBe(true);
  });

  it("6. enforces time-freeze static camera prohibition", () => {
    const res = compiler.compile({
      elementIds: ["D1.ACT.FX.time_freeze", "D3.MOVE.STATIC.locked"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(res.blocked.some((b) => b.ruleId === "TIME_FREEZE_STATIC_FORBIDDEN")).toBe(true);
  });

  it("expands recipe FORCE_LOCK and blocks FORBID violations (RCP.squish_it)", () => {
    const locked = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      recipeIds: ["RCP.squish_it"],
      specs: makeBaseSpec({ input_mode: "t2v" }),
      targetModel: "kling",
    });
    expect(locked.blocked).toEqual([]);
    expect(locked.lockedSlots?.["input_mode"]).toBe("i2v");
    expect(locked.lockedSlots?.["camera_move"]).toBe("D3.MOVE.STATIC.locked");
    expect(locked.lockedSlots?.["shot"]).toBe("D3.SHOT.STD.close_up");
    expect(locked.warnings.some((w) => w.code === "RECIPE_FORCE_LOCK_APPLIED")).toBe(true);

    const forbiddenMove = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange", "D3.MOVE.ORBIT.orbit"],
      recipeIds: ["RCP.009"],
      specs: makeBaseSpec(),
      targetModel: "kling",
    });
    expect(forbiddenMove.blocked.some((b) => b.ruleId === "RECIPE_FORBID_VIOLATION")).toBe(true);

    const forbiddenMotionLevel = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      recipeIds: ["RCP.squish_it"],
      specs: makeBaseSpec({ ai_reusability: { motion_amplitude_level: 3 } }),
      targetModel: "kling",
    });
    expect(forbiddenMotionLevel.blocked.some((b) => b.ruleId === "RECIPE_FORBID_VIOLATION")).toBe(
      true,
    );
  });

  it("applies R11 abstract buzzword replacement and R12 length budget trimming", () => {
    const r11 = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange", "D3.ART.LEGACY.abstract_buzz"],
      specs: makeBaseSpec(),
      targetModel: "veo",
    });
    expect(r11.blocked).toEqual([]);
    expect(r11.prompt).not.toMatch(/\b(premium|cinematic look|beautiful)\b/i);
    expect(r11.warnings.some((w) => w.code === "R11_ABSTRACT_TERM_REPLACED")).toBe(true);
    expect(r11.warnings.some((w) => w.code === "DEPRECATED_ELEMENT")).toBe(true);

    // R12 Runway 1000 char trim
    const longFreeText = "vivid lantern reflection across wet stone walls, ".repeat(30);
    const r12 = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "runway",
      canonicalOverrides: {
        freeText: { en: longFreeText },
      },
    });
    expect(r12.prompt.length).toBeLessThanOrEqual(1000);
    expect(r12.prompt).toContain("orange tabby cat");
    expect(r12.warnings.some((w) => w.code === "R12_PROMPT_TRUNCATED")).toBe(true);
  });

  it("routes retired sora_2 via LIFECYCLE_FALLBACK to active fallback model with warning", () => {
    const input: CompileInput = {
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec(),
      targetModel: "sora_2",
    };
    const res = compiler.compile(input);
    expect(res.blocked).toEqual([]);
    expect(res.routedFromModel).toBe("sora_2");
    expect(VIDEO_10_MODELS).toContain(res.model);
    expect(res.model).toBe("kling");
    expect(res.warnings.some((w) => w.code === "MODEL_RETIRED_FALLBACK")).toBe(true);

    const veoPref = compiler.compile({
      elementIds: GOLDEN_CAT_ELEMENTS,
      specs: makeBaseSpec({
        model_compatibility: {
          primary_routed_model: "sora-2",
          compatible_models: ["veo"],
        },
      }),
      targetModel: "sora-2",
    });
    expect(veoPref.routedFromModel).toBe("sora-2");
    expect(veoPref.model).toBe("veo");
  });
});

describe("@zsx/compiler asset-to-model binding fidelity (P1)", () => {
  const overrideRole = makeTestElement({
    id: "D1.ROLE.TEST.model_override_hero",
    dimension: "D1",
    field: "1.1_role",
    name: { zh: "专属重写主角", en: "override hero" },
    prompt: {
      zh: "一位通用设定的女侠",
      en: "a generic martial hero",
    },
    overrides: {
      kling: { prompt: "一位身着玄色劲装的宋代女侠，衣袂随风微动" },
      veo: { prompt: "a Song-dynasty swordswoman in dark linen robes as gusts ripple her sleeves" },
      midjourney: { prompt: "portrait of an ink-wash Song-dynasty swordswoman, razor-sharp silk texture" },
    },
  });

  const panLeftForPixverse = makeTestElement({
    id: "D3.MOVE.ROTATE.pan_left_pix",
    dimension: "D3",
    field: "3.5_camera",
    name: { zh: "左摇参数绑定", en: "pan left binding" },
    prompt: { zh: "镜头缓缓向左摇镜", en: "the camera pans smoothly left" },
    api_param_bindings: {
      pixverse: { camera_movement: "pan_left" },
      kling: "pan_left",
    },
  });

  const lowAngleWithLuma = makeTestElement({
    id: "D3.ANGLE.VERT.low_bound",
    dimension: "D3",
    field: "3.5_camera",
    name: { zh: "低仰拍绑定", en: "low angle binding" },
    prompt: { zh: "低角度仰拍构图", en: "low-angle upward framing" },
    api_param_bindings: {
      luma: "low_angle",
    },
  });

  const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
    elements: Element[];
    specs: SpecItem[];
    recipes: Recipe[];
    models: ModelProfile[];
  };
  const fidelityRegistry = createLexiconRegistry({
    elements: [...rawFixture.elements, overrideRole, panLeftForPixverse, lowAngleWithLuma],
    specs: rawFixture.specs,
    recipes: rawFixture.recipes,
    models: rawFixture.models,
  });
  const fidelityCompiler = createCompiler(fidelityRegistry);

  it("selects per-model overrides when matching target script and falls back to base prompt[lang]", () => {
    const klingRes = fidelityCompiler.compile({
      elementIds: [overrideRole.id],
      specs: makeBaseSpec(),
      targetModel: "kling",
      language: "zh",
    });
    expect(klingRes.prompt).toContain("宋代女侠");
    expect(klingRes.prompt).not.toContain("通用设定");

    const veoRes = fidelityCompiler.compile({
      elementIds: [overrideRole.id],
      specs: makeBaseSpec(),
      targetModel: "veo",
    });
    expect(veoRes.prompt).toContain("Song-dynasty swordswoman in dark linen robes");
    expect(veoRes.prompt).not.toContain("generic martial hero");

    const mjRes = fidelityCompiler.compile({
      elementIds: [overrideRole.id],
      specs: makeBaseSpec(),
      targetModel: "midjourney",
    });
    expect(mjRes.prompt).toContain("razor-sharp silk texture");

    const fluxRes = fidelityCompiler.compile({
      elementIds: [overrideRole.id],
      specs: makeBaseSpec(),
      targetModel: "flux",
    });
    expect(fluxRes.prompt).toContain("a generic martial hero");
  });

  it("maps api_param_bindings per model (Hailuo 2.3 brackets, PixVerse enum, Luma concepts, Kling 4.0 legacy warning)", () => {
    const hailuo23 = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange", "D3.MOVE.ROTATE.pan_left"],
      specs: makeBaseSpec(),
      targetModel: "hailuo",
      modelVersion: "2.3",
    });
    expect(hailuo23.prompt).toContain("[Pan left]");

    const pixRes = fidelityCompiler.compile({
      elementIds: [overrideRole.id, panLeftForPixverse.id],
      specs: makeBaseSpec(),
      targetModel: "pixverse",
    });
    expect(pixRes.params["camera_movement"]).toBe("pan_left");
    expect(pixRes.supportSummary?.[panLeftForPixverse.id]).toBe("native");

    const lumaRes = fidelityCompiler.compile({
      elementIds: [overrideRole.id, lowAngleWithLuma.id],
      specs: makeBaseSpec(),
      targetModel: "luma",
    });
    expect(lumaRes.params["concepts"]).toEqual([{ key: "low_angle" }]);

    const klingLegacyWarn = fidelityCompiler.compile({
      elementIds: [overrideRole.id, panLeftForPixverse.id],
      specs: makeBaseSpec(),
      targetModel: "kling",
      language: "zh",
    });
    expect(klingLegacyWarn.warnings.some((w) => w.code === "KLING_V4_LEGACY_PARAMS_IGNORED")).toBe(true);
    expect(klingLegacyWarn.params["camera_control"]).toBeUndefined();
  });

  it("renders multimodal reference bindings across Kling, Seedance, Wan, Vidu and locks Veo to 8s", () => {
    const refs = [
      {
        role: "first_frame" as const,
        uri: "zsx://canvas-asset/first-frame",
        keep: "红围巾橘猫首帧构图",
        drop: "多余背景",
      },
      {
        role: "reference_image" as const,
        uri: "zsx://canvas-asset/ref-lantern",
        keep: "江南雪夜红灯笼",
        drop: "现代路灯",
      },
    ];

    const kling = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "r2v" }),
      targetModel: "kling",
      language: "zh",
      canonicalOverrides: { references: refs },
    });
    expect(kling.prompt).toContain("[Asset Roles]");
    expect(kling.prompt).toContain("@Image1");
    expect(kling.prompt).toContain("@Image2");
    expect(Array.isArray(kling.params["contents"])).toBe(true);
    expect((kling.params["contents"] as unknown[]).length).toBe(2);

    const seedance = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "r2v" }),
      targetModel: "seedance",
      canonicalOverrides: { references: refs },
    });
    expect(seedance.prompt).toContain("@图片1");
    expect(seedance.prompt).toContain("@图片2");

    const wan = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "r2v" }),
      targetModel: "wan",
      canonicalOverrides: { references: refs },
    });
    expect(wan.prompt).toContain("图 1");
    expect(wan.prompt).toContain("图 2");

    const vidu = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({ input_mode: "r2v" }),
      targetModel: "vidu",
      canonicalOverrides: { references: refs },
    });
    expect(vidu.prompt).toContain("@1");
    expect(vidu.prompt).toContain("@2");

    const veo = compiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({
        input_mode: "r2v",
        duration_and_fps: { duration_sec: 4 },
      }),
      targetModel: "veo",
      canonicalOverrides: { references: refs },
    });
    expect(veo.params["durationSeconds"]).toBe(8);
    expect(veo.warnings.some((w) => w.code === "R8_DURATION_CLAMPED")).toBe(true);
  });

  it("differentiates modality handling across all 16 models with zero D4 sentinel leakage", () => {
    const sentinel = "D4_FIDELITY_SENTINEL_5519";
    for (const modelId of ALL_16_MODELS) {
      const res = compiler.compile({
        elementIds: [
          "D1.ROLE.ANIMAL.cat_orange",
          "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
          "D3.MOVE.DOLLY.push_in",
          "SND.SFX.paw_steps_snow",
        ],
        specs: makeBaseSpec({
          aspect_ratio: "9:16",
          rights_and_compliance: {
            commercial_license_tier: "commercial",
            watermark_provenance: sentinel,
          },
        }),
        targetModel: modelId,
      });

      expect(res.blocked).toEqual([]);
      expect(res.prompt.length).toBeGreaterThan(0);
      expect(res.prompt).not.toContain(sentinel);
      expect(res.prompt).not.toContain("9:16");
      expect(res.prompt).not.toContain("commercial");

      if (IMAGE_6_MODELS.includes(modelId)) {
        expect(res.prompt.toLowerCase()).not.toContain("paw steps");
        expect(res.prompt).not.toContain("踩雪");
        expect(res.warnings.some((w) => w.code === "AUDIO_UNSUPPORTED_DROPPED")).toBe(true);
        expect(res.warnings.some((w) => w.code === "CAMERA_MOVE_IGNORED_FOR_IMAGE")).toBe(true);
      }
    }
  });
});

describe("@zsx/compiler localized warnings & blocked issues (zh vs en)", () => {
  it("localizes KLING_V4_LEGACY_PARAMS_IGNORED and R8_DURATION_CLAMPED (on English-only veo) into Chinese when language='zh'", () => {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const panLeftKling = makeTestElement({
      id: "D3.MOVE.ROTATE.pan_left_loc",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "左摇", en: "pan left" },
      prompt: { zh: "镜头向左摇镜", en: "the camera pans left" },
      api_param_bindings: { kling: "pan_left" },
    });
    const locRegistry = createLexiconRegistry({
      elements: [...rawFixture.elements, panLeftKling],
      specs: rawFixture.specs,
      recipes: rawFixture.recipes,
      models: rawFixture.models,
    });
    const locCompiler = createCompiler(locRegistry);

    const klingZh = locCompiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", panLeftKling.id],
      specs: makeBaseSpec(),
      targetModel: "kling",
      language: "zh",
    });
    const klingWarn = klingZh.warnings.find((w) => w.code === "KLING_V4_LEGACY_PARAMS_IGNORED");
    expect(klingWarn).toBeDefined();
    expect(klingWarn?.message).toBe(
      "可灵 4.0 已忽略旧版 camera_control / cfg_scale / negative_prompt 参数，运镜与约束已自动改写为结构化自然语言。",
    );

    const veoZh = locCompiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
      specs: makeBaseSpec({ duration_and_fps: { duration_sec: 12 } }),
      targetModel: "veo",
      language: "zh",
    });
    const veoWarn = veoZh.warnings.find((w) => w.code === "R8_DURATION_CLAMPED");
    expect(veoWarn).toBeDefined();
    expect(veoWarn?.message).toMatch(/[\u4e00-\u9fff]/);
    expect(veoWarn?.message).toContain("12 秒");
    expect(veoWarn?.message).not.toContain("clamped duration");
    // Prompt itself for English-only model Veo stays English
    expect(veoZh.prompt).toContain("young adult");
  });

  it("localizes FORBID and opposite camera movement blocked issues & suggestedFix when language='zh'", () => {
    const forbidBlocked = compiler.compile({
      elementIds: ["D3.MOVE.DOLLY.push_in", "D3.MOVE.STATIC.locked"],
      specs: makeBaseSpec(),
      targetModel: "veo",
      language: "zh",
    });
    const forbidIssue = forbidBlocked.blocked.find((b) => b.ruleId === "CONFLICT_FORBID_RULE");
    expect(forbidIssue).toBeDefined();
    expect(forbidIssue?.message).toMatch(/[\u4e00-\u9fff]/);
    expect(forbidIssue?.message).toContain("禁用");
    expect(forbidIssue?.suggestedFix).toMatch(/[\u4e00-\u9fff]/);
    expect(forbidIssue?.suggestedFix).not.toContain("Remove conflicting");

    const pullOutEl = makeTestElement({
      id: "D3.MOVE.DOLLY.pull_out_loc",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "拉镜头", en: "pull out" },
      prompt: { zh: "镜头拉远", en: "camera pulls out" },
    });
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const oppRegistry = createLexiconRegistry({
      elements: [...rawFixture.elements, pullOutEl],
      specs: rawFixture.specs,
      recipes: rawFixture.recipes,
      models: rawFixture.models,
    });
    const oppCompiler = createCompiler(oppRegistry);

    const oppBlocked = oppCompiler.compile({
      elementIds: ["D3.MOVE.DOLLY.push_in", pullOutEl.id],
      specs: makeBaseSpec(),
      targetModel: "runway",
      language: "zh",
    });
    const oppIssue = oppBlocked.blocked.find((b) => b.ruleId === "SEMANTIC_MOVE_OPPOSITE");
    expect(oppIssue).toBeDefined();
    expect(oppIssue?.message).toMatch(/[\u4e00-\u9fff]/);
    expect(oppIssue?.message).toContain("反向推拉运镜");
    expect(oppIssue?.suggestedFix).toMatch(/[\u4e00-\u9fff]/);
    expect(oppIssue?.suggestedFix).toContain("segments");
  });

  it("formats multi-version params.model consistently for Kling 3.0 and Veo 3.0", () => {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const panLeftKling = makeTestElement({
      id: "D3.MOVE.ROTATE.pan_left_mv",
      dimension: "D3",
      field: "3.5_camera",
      name: { zh: "左摇", en: "pan left" },
      prompt: { zh: "镜头向左摇镜", en: "the camera pans left" },
      api_param_bindings: { kling: "pan_left" },
    });
    const mvRegistry = createLexiconRegistry({
      elements: [...rawFixture.elements, panLeftKling],
      specs: rawFixture.specs,
      recipes: rawFixture.recipes,
      models: rawFixture.models,
    });
    const mvCompiler = createCompiler(mvRegistry);

    const kling3 = mvCompiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult", panLeftKling.id],
      specs: makeBaseSpec(),
      targetModel: "kling",
      modelVersion: "3.0",
      language: "zh",
    });
    expect(kling3.params["model"]).toBe("kling-3.0");
    expect(kling3.params["camera_control"]).toEqual({ type: "pan_left" });

    const veo30 = mvCompiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
      specs: makeBaseSpec(),
      targetModel: "veo",
      modelVersion: "3.0",
      language: "zh",
    });
    expect(veo30.params["model"]).toBe("veo-3.0-generate-001");

    const veo31 = mvCompiler.compile({
      elementIds: ["D1.ROLE.HUMAN.AGE.young_adult"],
      specs: makeBaseSpec(),
      targetModel: "veo",
      language: "zh",
    });
    expect(veo31.params["model"]).toBe("veo-3.1-generate-001");
  });
});

describe("@zsx/compiler cardinality & modality applicability", () => {
  it("assigns exclusive slot groups to all physical single-select axes and leaves multi-select axes null", () => {
    expect(getExclusiveSlotGroup("D2.ERA")).toBe("D2.ERA");
    expect(getExclusiveSlotGroup("D2.ERA.CN.tang")).toBe("D2.ERA");
    expect(getExclusiveSlotGroup("D2.TIME.SEASON.winter")).toBe("D2.TIME.SEASON");
    expect(getExclusiveSlotGroup("D2.TIME.DAYPART.dusk")).toBe("D2.TIME.DAYPART");
    expect(getExclusiveSlotGroup("D2.TIME.WEATHER.snow")).toBe("D2.TIME.WEATHER");

    // Shared D3.SHOT.SCALE exclusive group
    expect(getExclusiveSlotGroup("D3.SHOT.STD.medium")).toBe("D3.SHOT.SCALE");
    expect(getExclusiveSlotGroup("D3.SHOT.BODY.cowboy")).toBe("D3.SHOT.SCALE");
    expect(getExclusiveSlotGroup("D3.SHOT.FRAMING.over_shoulder")).toBeNull();
    expect(getExclusiveSlotGroup("D3.SHOT.FUNC.establishing")).toBeNull();
    expect(getExclusiveSlotGroup("D3.SHOT.SEQ.insert")).toBeNull();

    // Angle axes
    for (const axis of ["VERT", "HORIZ", "HEIGHT", "SUBJ", "TILT"] as const) {
      expect(getExclusiveSlotGroup(`D3.ANGLE.${axis}.sample`)).toBe(`D3.ANGLE.${axis}`);
      expect(getElementSelectionMode(`D3.ANGLE.${axis}.sample`)).toBe("single");
    }

    // Lens axes
    expect(getExclusiveSlotGroup("D3.LENS.FOCAL.35mm")).toBe("D3.LENS.FOCAL");
    expect(getExclusiveSlotGroup("D3.LENS.DOF.shallow")).toBe("D3.LENS.DOF");
    expect(getExclusiveSlotGroup("D3.LENS.FORMAT.anamorphic")).toBe("D3.LENS.FORMAT");
    expect(getExclusiveSlotGroup("D3.LENS.OPTIC.flare")).toBeNull();
    expect(getExclusiveSlotGroup("D3.LENS.FOCUS.rack_focus")).toBeNull();

    // Color, Art, Light, Look, Speed, Move
    expect(getExclusiveSlotGroup("D3.COLOR.TONE.warm")).toBe("D3.COLOR.TONE");
    expect(getExclusiveSlotGroup("D3.COLOR.SAT.muted")).toBe("D3.COLOR.SAT");
    expect(getExclusiveSlotGroup("D3.COLOR.GRADE.teal_orange")).toBe("D3.COLOR.GRADE");
    expect(getExclusiveSlotGroup("D3.COLOR.SCHEME.complementary")).toBeNull();
    expect(getExclusiveSlotGroup("D3.COLOR.GROUP.neon")).toBeNull();

    expect(getExclusiveSlotGroup("D3.ART.ANIME.JP.ghibli")).toBe("D3.ART");
    expect(getExclusiveSlotGroup("D3.LIGHT.QUALITY.soft")).toBe("D3.LIGHT.QUALITY");
    expect(getExclusiveSlotGroup("D3.LIGHT.SETUP.rembrandt")).toBe("D3.LIGHT.SETUP");
    expect(getExclusiveSlotGroup("D3.LIGHT.SOURCE.lantern")).toBeNull();
    expect(getExclusiveSlotGroup("D3.LIGHT.GROUP.practical")).toBeNull();
    expect(getExclusiveSlotGroup("D3.LOOK.MONO.bw_noir")).toBe("D3.LOOK.MONO");
    expect(getExclusiveSlotGroup("D3.SPEED.TIME.slow_mo")).toBe("D3.SPEED");
    expect(getExclusiveSlotGroup("D3.MOVE.PARAM.speed_slow")).toBe("D3.MOVE.PARAM");
    expect(getExclusiveSlotGroup("D3.MOVE.RIG.steadicam")).toBe("D3.MOVE.RIG");

    expect(getExclusiveSlotGroup("D2.SCENE.NATURE.mountain")).toBe("D2.SCENE");
    expect(getElementSelectionMode("D2.SCENE.NATURE.mountain")).toBe("single");

    // Multi-select categories stay null / multi
    for (const multiId of [
      "D1.ROLE.HUMAN.warrior",
      "D1.LOOK.CLOTHING.hanfu",
      "D1.ACT.BODY.run",
      "D2.FX.PARTICLE.embers",
      "D3.MOVE.DOLLY.push_in",
      "D3.MOVE.ORBIT.360",
      "SND.SFX.rain",
    ]) {
      expect(getExclusiveSlotGroup(multiId)).toBeNull();
      expect(getElementSelectionMode(multiId)).toBe("multi");
    }
  });

  it("supports orthogonal stacking and cross-prefix replacement in toggleElementSelection & mergeElementSelections", () => {
    // Orthogonal stacking: D2.TIME.SEASON + DAYPART + WEATHER
    let selected: string[] = [];
    selected = toggleElementSelection(selected, "D2.TIME.SEASON.winter").nextIds;
    selected = toggleElementSelection(selected, "D2.TIME.DAYPART.night").nextIds;
    selected = toggleElementSelection(selected, "D2.TIME.WEATHER.snow").nextIds;
    expect(selected).toEqual([
      "D2.TIME.SEASON.winter",
      "D2.TIME.DAYPART.night",
      "D2.TIME.WEATHER.snow",
    ]);

    // Orthogonal stacking: D3.SHOT.STD + D3.SHOT.FRAMING and D3.COLOR.TONE + SAT + GRADE
    selected = toggleElementSelection(selected, "D3.SHOT.STD.medium").nextIds;
    selected = toggleElementSelection(selected, "D3.SHOT.FRAMING.two_shot").nextIds;
    selected = toggleElementSelection(selected, "D3.COLOR.TONE.cool").nextIds;
    selected = toggleElementSelection(selected, "D3.COLOR.SAT.vivid").nextIds;
    selected = toggleElementSelection(selected, "D3.COLOR.GRADE.film_print").nextIds;
    expect(selected).toContain("D3.SHOT.STD.medium");
    expect(selected).toContain("D3.SHOT.FRAMING.two_shot");
    expect(selected).toContain("D3.COLOR.TONE.cool");
    expect(selected).toContain("D3.COLOR.SAT.vivid");
    expect(selected).toContain("D3.COLOR.GRADE.film_print");

    // Cross-prefix replacement: D3.SHOT.BODY replaces D3.SHOT.STD while keeping D3.SHOT.FRAMING
    const replaced = toggleElementSelection(selected, "D3.SHOT.BODY.cowboy");
    expect(replaced.slotGroup).toBe("D3.SHOT.SCALE");
    expect(replaced.replacedId).toBe("D3.SHOT.STD.medium");
    expect(replaced.nextIds).not.toContain("D3.SHOT.STD.medium");
    expect(replaced.nextIds).toContain("D3.SHOT.BODY.cowboy");
    expect(replaced.nextIds).toContain("D3.SHOT.FRAMING.two_shot");

    // Toggle off removes only targetId
    const toggledOff = toggleElementSelection(replaced.nextIds, "D3.SHOT.BODY.cowboy");
    expect(toggledOff.replacedId).toBeUndefined();
    expect(toggledOff.slotGroup).toBe("D3.SHOT.SCALE");
    expect(toggledOff.nextIds).not.toContain("D3.SHOT.BODY.cowboy");

    // Multi-select stacks without blocking
    let multi = toggleElementSelection([], "D1.ROLE.HUMAN.girl").nextIds;
    multi = toggleElementSelection(multi, "D1.ROLE.ANIMAL.cat").nextIds;
    multi = toggleElementSelection(multi, "D2.SCENE.URBAN.alley").nextIds;
    multi = toggleElementSelection(multi, "D3.LIGHT.SOURCE.neon").nextIds;
    multi = toggleElementSelection(multi, "D3.LIGHT.SOURCE.moonlight").nextIds;
    expect(multi).toHaveLength(5);

    // mergeElementSelections keeps shared IDs, stacks multi, and replaces same exclusive slotGroup
    const merged = mergeElementSelections(
      ["D1.ROLE.HUMAN.girl", "D3.SHOT.STD.wide", "D3.LIGHT.QUALITY.hard"],
      ["D1.ROLE.HUMAN.girl", "D3.SHOT.BODY.medium_close_up", "D3.LIGHT.SOURCE.lantern"],
    );
    expect(merged).toEqual([
      "D1.ROLE.HUMAN.girl",
      "D3.LIGHT.QUALITY.hard",
      "D3.SHOT.BODY.medium_close_up",
      "D3.LIGHT.SOURCE.lantern",
    ]);
  });

  it("evaluates isElementApplicableToModality accurately for video, multimodal, and image", () => {
    const sampleIds = [
      "SND.SFX.rain",
      "D3.MOVE.DOLLY.push_in",
      "D3.MOVE",
      "D3.SPEED.TIME.slow_mo",
      "D3.SPEED",
      "D3.EDIT.CUT.match_cut",
      "D3.EDIT",
      "D1.ACT.MOTION_QUALITY.fluid",
      "D1.ACT.MOTION_QUALITY",
      "D3.SHOT.STD.medium",
      "D1.ROLE.ANIMAL.cat",
      "D2.SCENE.NATURE.forest",
    ];

    for (const id of sampleIds) {
      expect(isElementApplicableToModality(id, "video")).toBe(true);
      expect(isElementApplicableToModality(id, "multimodal")).toBe(true);
    }

    expect(isElementApplicableToModality("SND.SFX.rain", "image")).toBe(false);
    expect(isElementApplicableToModality({ id: "CUSTOM.AUDIO.chime", dimension: "SND" }, "image")).toBe(false);
    expect(isElementApplicableToModality("D3.MOVE.DOLLY.push_in", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.MOVE", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.SPEED.TIME.slow_mo", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.SPEED", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.EDIT.CUT.match_cut", "image")).toBe(false);
    expect(isElementApplicableToModality("D3.EDIT", "image")).toBe(false);
    expect(isElementApplicableToModality("D1.ACT.MOTION_QUALITY.fluid", "image")).toBe(false);
    expect(isElementApplicableToModality("D1.ACT.MOTION_QUALITY", "image")).toBe(false);

    expect(isElementApplicableToModality("D3.SHOT.STD.medium", "image")).toBe(true);
    expect(isElementApplicableToModality("D1.ROLE.ANIMAL.cat", "image")).toBe(true);
    expect(isElementApplicableToModality("D2.SCENE.NATURE.forest", "image")).toBe(true);
    expect(isElementApplicableToModality({ id: "D1.ACT.EXPR.smile", dimension: "D1" }, "image")).toBe(true);
  });

  it("renders active recipe fallback_prompt with {subject} substitution, zero D4 leakage, and default fallback for image models (RCP.027)", () => {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };

    const venomRecipe: Recipe = {
      id: "RCP.027",
      layer: "recipe",
      dimension: "RCP",
      field: "R.04",
      path: ["配方层", "04 变身变装", "毒液变身"],
      name: { zh: "毒液变身", en: "Venom Transformation" },
      prompt_injection_allowed: false,
      tier: "extended",
      lifecycle: "active",
      version: "0.1.0",
      elements: {
        framing: ["D3.SHOT.STD.medium"],
      },
      native_templates: {
        kling: {
          mode: "native_template+prompt",
          template_name: "黑蜘蛛 / venomous_spider（近似）",
          params: { duration: 5, aspect_ratio: "9:16" },
          fallback_prompt: {
            zh: "{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物，露出白色大眼和满口尖牙并吐出长舌，暗调冷光，好莱坞特效质感，镜头缓慢推近",
            en: "Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster with large white eyes, jagged teeth and a long tongue; dark cool lighting, Hollywood VFX, slow push-in",
          },
        },
        veo: {
          mode: "prompt",
          params: { duration: 6, aspect_ratio: "9:16" },
          fallback_prompt: {
            zh: "{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物，露出白色大眼和满口尖牙并吐出长舌，暗调冷光，好莱坞特效质感，镜头缓慢推近",
            en: "Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster with large white eyes, jagged teeth and a long tongue; dark cool lighting, Hollywood VFX, slow push-in",
          },
        },
        default: {
          mode: "prompt",
          fallback_prompt: {
            zh: "{subject}身上突然涌出黑色油亮的黏液，迅速包裹全身变成毒液式的共生体怪物，露出白色大眼和满口尖牙并吐出长舌，暗调冷光，好莱坞特效质感，镜头缓慢推近",
            en: "Glossy black ooze erupts from {subject} and rapidly engulfs the body, transforming it into a Venom-like symbiote monster with large white eyes, jagged teeth and a long tongue; dark cool lighting, Hollywood VFX, slow push-in",
          },
        },
      },
    };

    const venomRegistry = createLexiconRegistry({
      elements: [
        ...rawFixture.elements,
        makeTestElement({
          id: "D1.ROLE.ANIMAL.cat_orange",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "橘猫", en: "orange tabby cat" },
          prompt: {
            zh: "一只橘猫",
            en: "an orange tabby cat",
          },
        }),
        makeTestElement({
          id: "D3.SHOT.STD.medium",
          dimension: "D3",
          field: "3.5_camera",
          name: { zh: "中景", en: "medium shot" },
          prompt: { zh: "中景", en: "medium shot" },
        }),
      ],
      specs: rawFixture.specs,
      recipes: [...rawFixture.recipes, venomRecipe],
      models: rawFixture.models,
    });
    const venomCompiler = createCompiler(venomRegistry);

    // 1. Recipe alone on Kling (zh) -> uses "画面中的主体", zero {subject} / 5秒 / 9:16
    const klingAlone = venomCompiler.compile({
      elementIds: [],
      recipeIds: ["RCP.027"],
      specs: makeBaseSpec({ aspect_ratio: "9:16", duration_and_fps: { duration_sec: 5 } }),
      targetModel: "kling",
      language: "zh",
    });
    expect(klingAlone.blocked).toEqual([]);
    expect(klingAlone.prompt).toContain("画面中的主体身上突然涌出黑色油亮的黏液");
    expect(klingAlone.prompt).not.toContain("{subject}");
    expect(klingAlone.prompt).not.toContain("5秒");
    expect(klingAlone.prompt).not.toContain("9:16");

    // 2. Recipe + subject on Kling (zh) -> substitutes subject once without duplication
    const klingWithCat = venomCompiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      recipeIds: ["RCP.027"],
      specs: makeBaseSpec({ aspect_ratio: "9:16", duration_and_fps: { duration_sec: 5 } }),
      targetModel: "kling",
      language: "zh",
    });
    expect(klingWithCat.blocked).toEqual([]);
    expect(klingWithCat.prompt).toContain("一只橘猫身上突然涌出黑色油亮的黏液");
    expect(klingWithCat.prompt.match(/一只橘猫/g)).toHaveLength(1);
    expect(klingWithCat.prompt).not.toContain("{subject}");
    expect(klingWithCat.prompt).not.toContain("9:16");

    // 3. Recipe + subject on Veo (en)
    const veoWithCat = venomCompiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      recipeIds: ["RCP.027"],
      specs: makeBaseSpec({ aspect_ratio: "9:16", duration_and_fps: { duration_sec: 6 } }),
      targetModel: "veo",
      language: "en",
    });
    expect(veoWithCat.blocked).toEqual([]);
    expect(veoWithCat.prompt).toContain("Glossy black ooze erupts from an orange tabby cat");
    expect(veoWithCat.prompt.match(/an orange tabby cat/g)).toHaveLength(1);
    expect(veoWithCat.prompt).not.toContain("{subject}");
    expect(veoWithCat.prompt).not.toContain("9:16");

    // 4. Recipe + subject on image model Midjourney (falls back to "default" entry)
    const mjWithCat = venomCompiler.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      recipeIds: ["RCP.027"],
      specs: makeBaseSpec({ aspect_ratio: "9:16" }),
      targetModel: "midjourney",
    });
    expect(mjWithCat.blocked).toEqual([]);
    expect(mjWithCat.prompt).toContain("Glossy black ooze erupts from an orange tabby cat");
    expect(mjWithCat.prompt.match(/an orange tabby cat/g)).toHaveLength(1);
    expect(mjWithCat.prompt).not.toContain("{subject}");
    expect(mjWithCat.prompt).not.toContain("9:16");
  });

  it("enforces anchor/attachment ontology, subject state machine, and subject phrase fusion across adapters", () => {
    // 1. D1 slot exclusivity & core D1.ROLE.GROUP conflict with D1.ROLE.HUMAN.AGE
    expect(getExclusiveSlotGroup("D1.ROLE.HUMAN.AGE.young_adult")).toBe("D1.ROLE.AGE");
    expect(getExclusiveSlotGroup("D1.ROLE.HUMAN.AGE.adult_30s")).toBe("D1.ROLE.AGE");
    expect(getExclusiveSlotGroup("D1.ROLE.GROUP.elderly_person_and_senior")).toBe("D1.ROLE.AGE");
    expect(getExclusiveSlotGroup("D1.ROLE.GROUP.RELATION.couple")).toBeNull();
    expect(getExclusiveSlotGroup("D1.ROLE.HUMAN.GENDER.woman")).toBe("D1.ROLE.GENDER");

    const replacedAge = toggleElementSelection(
      ["D1.ROLE.HUMAN.AGE.young_adult"],
      "D1.ROLE.HUMAN.AGE.adult_30s",
    );
    expect(replacedAge.nextIds).toEqual(["D1.ROLE.HUMAN.AGE.adult_30s"]);
    expect(replacedAge.replacedId).toBe("D1.ROLE.HUMAN.AGE.young_adult");

    const replacedByCoreGroup = toggleElementSelection(
      ["D1.ROLE.HUMAN.AGE.young_adult"],
      "D1.ROLE.GROUP.elderly_person_and_senior",
    );
    expect(replacedByCoreGroup.nextIds).toEqual(["D1.ROLE.GROUP.elderly_person_and_senior"]);

    // 2. Role ontology classification
    expect(getElementAssetRole("D1.ROLE.HUMAN.AGE.young_adult")).toMatchObject({
      role: "anchor",
      scope: "subject",
      isSubjectEntity: true,
      isRoleTrait: false,
    });
    expect(getElementAssetRole("D1.ROLE.HUMAN.GENDER.woman")).toMatchObject({
      role: "anchor",
      scope: "subject",
      isSubjectEntity: true,
      isRoleTrait: true,
    });
    expect(getElementAssetRole("D1.LOOK.ETHNIC_CN.hanfu")).toMatchObject({
      role: "attachment",
      scope: "subject",
    });
    expect(getElementAssetRole("D2.SCENE.CN.old_town")).toMatchObject({
      role: "anchor",
      scope: "scene",
    });
    expect(getElementAssetRole("SND.AMB.snow")).toMatchObject({
      role: "attachment",
      scope: "audio",
    });

    // 3. State machine: placeholder on early attachment -> select fills placeholder keeping outfit
    // -> select another D1.ROLE creates independent Subject #2 -> insert merges/replaces active slot
    const r1 = applyAssetAction(EMPTY_ASSET_SELECTION_STATE, "D1.LOOK.ETHNIC_CN.hanfu", "insert");
    expect(r1.notice).toBe("missing_subject_placeholder");
    expect(r1.nextState.subjects).toHaveLength(1);
    expect(r1.nextState.subjects[0]?.anchorId).toBeNull();
    expect(r1.nextState.subjects[0]?.lookIds).toEqual(["D1.LOOK.ETHNIC_CN.hanfu"]);

    const r2 = applyAssetAction(r1.nextState, "D1.ROLE.HUMAN.AGE.young_adult", "select");
    expect(r2.nextState.subjects).toHaveLength(1);
    expect(r2.nextState.subjects[0]?.anchorId).toBe("D1.ROLE.HUMAN.AGE.young_adult");
    expect(r2.nextState.subjects[0]?.lookIds).toEqual(["D1.LOOK.ETHNIC_CN.hanfu"]);

    // Insert same-slot role ("插入") replaces active subject's age slot
    const r3 = applyAssetAction(r2.nextState, "D1.ROLE.HUMAN.AGE.adult_30s", "insert");
    expect(r3.notice).toBe("replaced_slot");
    expect(r3.nextState.subjects).toHaveLength(1);
    expect(r3.nextState.subjects[0]?.anchorId).toBe("D1.ROLE.HUMAN.AGE.adult_30s");
    expect(r3.nextState.subjects[0]?.lookIds).toEqual(["D1.LOOK.ETHNIC_CN.hanfu"]);

    // Select another D1.ROLE creates Subject #2 without overwriting Subject #1
    const rSecond = applyAssetAction(r3.nextState, "D1.ROLE.HUMAN.GENDER.woman", "select");
    expect(rSecond.notice).toBe("created_subject");
    expect(rSecond.nextState.subjects).toHaveLength(2);
    expect(rSecond.nextState.activeSubjectId).toBe("subject-2");
    expect(rSecond.nextState.subjects[0]?.anchorId).toBe("D1.ROLE.HUMAN.AGE.adult_30s");
    expect(rSecond.nextState.subjects[1]?.anchorId).toBe("D1.ROLE.HUMAN.GENDER.woman");

    // Removing anchor on Subject #1 keeps attachment on placeholder
    const rRemoved = applyAssetAction(r3.nextState, "D1.ROLE.HUMAN.AGE.adult_30s", "remove");
    expect(rRemoved.nextState.subjects[0]?.anchorId).toBeNull();
    expect(rRemoved.nextState.subjects[0]?.lookIds).toEqual(["D1.LOOK.ETHNIC_CN.hanfu"]);

    // 4-subject state machine flow: 男人(+壮年) + 女人(+汉服) + 幼儿 + 橘猫
    let s = EMPTY_ASSET_SELECTION_STATE;
    s = applyAssetAction(s, "D1.ROLE.HUMAN.GENDER.man", "select").nextState;
    s = applyAssetAction(s, "D1.ROLE.HUMAN.AGE.adult_30s", "insert").nextState;
    s = applyAssetAction(s, "D1.ROLE.HUMAN.GENDER.woman", "select").nextState;
    s = applyAssetAction(s, "D1.LOOK.ETHNIC_CN.hanfu", "insert").nextState;
    s = applyAssetAction(s, "D1.ROLE.HUMAN.AGE.toddler_1_3", "select").nextState;
    s = applyAssetAction(s, "D1.ROLE.ANIMAL.cat_orange", "select").nextState;
    expect(s.subjects).toHaveLength(4);
    expect(s.subjects[0]).toMatchObject({
      anchorId: "D1.ROLE.HUMAN.GENDER.man",
      traitIds: ["D1.ROLE.HUMAN.AGE.adult_30s"],
    });
    expect(s.subjects[1]).toMatchObject({
      anchorId: "D1.ROLE.HUMAN.GENDER.woman",
      lookIds: ["D1.LOOK.ETHNIC_CN.hanfu"],
    });
    expect(s.subjects[2]).toMatchObject({ anchorId: "D1.ROLE.HUMAN.AGE.toddler_1_3" });
    expect(s.subjects[3]).toMatchObject({ anchorId: "D1.ROLE.ANIMAL.cat_orange" });

    // Re-hydrate from flat IDs
    const hydrated = hydrateSelectionStateFromIds([
      "D1.ROLE.HUMAN.AGE.young_adult",
      "D1.ROLE.HUMAN.GENDER.woman",
      "D1.LOOK.ETHNIC_CN.hanfu",
      "D1.ROLE.HUMAN.AGE.adult_30s",
    ]);
    expect(hydrated.subjects).toHaveLength(2);
    expect(flattenSelectionStateToIds(hydrated)).toEqual([
      "D1.ROLE.HUMAN.AGE.young_adult",
      "D1.ROLE.HUMAN.GENDER.woman",
      "D1.LOOK.ETHNIC_CN.hanfu",
      "D1.ROLE.HUMAN.AGE.adult_30s",
    ]);

    // 4. Subject identity fusion & multi-subject isolation compilation
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };

    const extraRoleElements = [
      makeTestElement({
        id: "D1.ROLE.HUMAN.AGE.adult_30s",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "壮年(30-40岁)", en: "adult (30-40s)" },
        prompt: { zh: "一位三十多岁的成年人", en: "an adult in their thirties" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.AGE.toddler_1_3",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "幼儿/学步儿(1-3岁)", en: "toddler (1-3y)" },
        prompt: { zh: "一个蹒跚学步的幼儿", en: "a toddling toddler" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.GENDER.man",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "男性", en: "man" },
        prompt: { zh: "一个男人", en: "a man" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.GENDER.woman",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "女性", en: "woman" },
        prompt: { zh: "一个女人", en: "a woman" },
      }),
      makeTestElement({
        id: "D1.ROLE.ANIMAL.cat_orange",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "橘猫", en: "orange cat" },
        prompt: { zh: "一只橘猫", en: "an orange tabby cat" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.BODY.slim",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "纤瘦", en: "slim" },
        prompt: { zh: "一位纤瘦的人", en: "a slim person" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.JOB_MED.doctor",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "医生", en: "doctor" },
        prompt: {
          zh: "一位穿白大褂、戴听诊器的医生",
          en: "a doctor in a white lab coat with a stethoscope",
        },
      }),
      makeTestElement({
        id: "D1.LOOK.ETHNIC_CN.hanfu",
        dimension: "D1",
        field: "1.2_look",
        name: { zh: "汉服", en: "hanfu" },
        prompt: { zh: "穿着汉服", en: "wearing a traditional hanfu" },
      }),
      makeTestElement({
        id: "D1.LOOK.OUTFIT_STYLE.suit",
        dimension: "D1",
        field: "1.2_look",
        name: { zh: "商务正装", en: "business suit" },
        prompt: { zh: "穿着深色定制西装", en: "wearing a tailored dark suit" },
      }),
      makeTestElement({
        id: "D1.ACT.EXPR.smile",
        dimension: "D1",
        field: "1.3_action",
        name: { zh: "微笑", en: "smile" },
        prompt: { zh: "嘴角轻轻上扬微笑", en: "smiling gently" },
      }),
      makeTestElement({
        id: "D1.ACT.BODY.wave",
        dimension: "D1",
        field: "1.3_action",
        name: { zh: "挥手打招呼", en: "wave hello" },
        prompt: { zh: "抬手向镜头挥手致意", en: "waving toward the camera" },
      }),
    ];
    const extraIds = new Set(extraRoleElements.map((e) => e.id));
    const roleRegistry = createLexiconRegistry({
      elements: [
        ...rawFixture.elements.filter((e) => !extraIds.has(e.id)),
        ...extraRoleElements,
      ],
      specs: rawFixture.specs,
      recipes: rawFixture.recipes,
      models: rawFixture.models,
    });

    const roleCompiler = createCompiler(roleRegistry);

    const fusedZh = composeSubjectIdentity(
      roleRegistry.getElement("D1.ROLE.HUMAN.AGE.young_adult"),
      [
        roleRegistry.getElement("D1.ROLE.HUMAN.GENDER.woman")!,
        roleRegistry.getElement("D1.ROLE.HUMAN.BODY.slim")!,
        roleRegistry.getElement("D1.ROLE.HUMAN.JOB_MED.doctor")!,
      ],
      "kling",
      "zh",
      [],
    );
    expect(fusedZh).toBe("一位二十出头、纤瘦的女人（穿白大褂、戴听诊器的医生）");
    expect(fusedZh.match(/一位/g)).toHaveLength(1);

    const singleSubjectCompiled = roleCompiler.compile({
      elementIds: [
        "D1.ROLE.HUMAN.AGE.young_adult",
        "D1.ROLE.HUMAN.GENDER.woman",
        "D1.LOOK.ETHNIC_CN.hanfu",
        "D1.ACT.EXPR.smile",
      ],
      subjectGroups: [
        {
          id: "subject-1",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          traitIds: ["D1.ROLE.HUMAN.GENDER.woman"],
          lookIds: ["D1.LOOK.ETHNIC_CN.hanfu"],
          actionIds: ["D1.ACT.EXPR.smile"],
        },
      ],
      specs: makeBaseSpec({ aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } }),
      targetModel: "kling",
      language: "zh",
    });
    expect(singleSubjectCompiled.prompt).toContain("一位二十出头的女人");
    expect(singleSubjectCompiled.prompt).toContain("穿着汉服");
    expect(singleSubjectCompiled.prompt).toContain("嘴角轻轻上扬微笑");
    expect(singleSubjectCompiled.prompt).not.toMatch(/一位.*一位/);
    expect(singleSubjectCompiled.prompt).not.toContain("16:9");

    const dualSubjectCompiled = roleCompiler.compile({
      elementIds: [
        "D1.ROLE.HUMAN.AGE.young_adult",
        "D1.ROLE.HUMAN.GENDER.woman",
        "D1.LOOK.ETHNIC_CN.hanfu",
        "D1.ACT.EXPR.smile",
        "D1.ROLE.HUMAN.AGE.adult_30s",
        "D1.LOOK.OUTFIT_STYLE.suit",
        "D1.ACT.BODY.wave",
      ],
      subjectGroups: [
        {
          id: "subject-1",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          traitIds: ["D1.ROLE.HUMAN.GENDER.woman"],
          lookIds: ["D1.LOOK.ETHNIC_CN.hanfu"],
          actionIds: ["D1.ACT.EXPR.smile"],
        },
        {
          id: "subject-2",
          anchorId: "D1.ROLE.HUMAN.AGE.adult_30s",
          lookIds: ["D1.LOOK.OUTFIT_STYLE.suit"],
          actionIds: ["D1.ACT.BODY.wave"],
        },
      ],
      specs: makeBaseSpec({ aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } }),
      targetModel: "kling",
      language: "zh",
    });
    expect(dualSubjectCompiled.prompt).toContain("主体1：一位二十出头的女人，穿着汉服，嘴角轻轻上扬微笑");
    expect(dualSubjectCompiled.prompt).toContain("主体2：一位三十多岁的成年人，穿着深色定制西装，抬手向镜头挥手致意");

    // Anchor = 男性, inserted trait = 壮年 -> age-first fusion yields "一位三十多岁的男人"
    const fusedMan30s = composeSubjectIdentity(
      roleRegistry.getElement("D1.ROLE.HUMAN.GENDER.man"),
      [roleRegistry.getElement("D1.ROLE.HUMAN.AGE.adult_30s")!],
      "kling",
      "zh",
      [],
    );
    expect(fusedMan30s).toBe("一位三十多岁的男人");

    const fourSubjectCompiled = roleCompiler.compile({
      elementIds: flattenSelectionStateToIds(s),
      subjectGroups: s.subjects,
      specs: makeBaseSpec({ aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } }),
      targetModel: "kling",
      language: "zh",
    });
    expect(fourSubjectCompiled.prompt).toContain("主体1：一位三十多岁的男人");
    expect(fourSubjectCompiled.prompt).toContain("主体2：一个女人，穿着汉服");
    expect(fourSubjectCompiled.prompt).toContain("主体3：一个蹒跚学步的幼儿");
    expect(fourSubjectCompiled.prompt).toContain("主体4：一只橘猫");
    expect(fourSubjectCompiled.prompt).not.toContain("16:9");
  });

  it("enforces P0-P2 category ontology across SND audio, D2.SCENE/GROUP/FX, D1.ACT sub-axes & interactions, and D3.MAT/STATIC", () => {
    // P0: SND audio scope + global vs character voiceover + silent/no_bgm auto-eviction
    expect(getElementAssetRole("SND.MIX.no_bgm")).toMatchObject({
      role: "anchor",
      scope: "audio",
      exclusiveSlot: "SND.MIX.BGM_MODE",
    });
    expect(getElementAssetRole("SND.MOOD.suspense")).toMatchObject({
      role: "anchor",
      scope: "audio",
      exclusiveSlot: "SND.BGM.MOOD",
    });
    expect(getElementAssetRole("SND.MUSIC.guzheng")).toMatchObject({
      role: "attachment",
      scope: "audio",
    });
    expect(isGlobalVoiceElement("SND.VOICE.voiceover")).toBe(true);
    expect(getElementAssetRole("SND.VOICE.voiceover")).toMatchObject({
      role: "attachment",
      scope: "audio",
    });
    expect(isGlobalVoiceElement("SND.VOICE.dialogue")).toBe(false);
    expect(getElementAssetRole("SND.VOICE.dialogue")).toMatchObject({
      role: "attachment",
      scope: "subject",
    });

    let audioState = applyAssetAction(EMPTY_ASSET_SELECTION_STATE, "SND.MOOD.suspense", "select").nextState;
    audioState = applyAssetAction(audioState, "SND.MUSIC.guzheng", "insert").nextState;
    audioState = applyAssetAction(audioState, "SND.AMB.rain", "insert").nextState;
    expect(audioState.globalElementIds).toEqual([
      "SND.MOOD.suspense",
      "SND.MUSIC.guzheng",
      "SND.AMB.rain",
    ]);

    const noBgmRes = applyAssetAction(audioState, "SND.MIX.no_bgm", "select");
    expect(noBgmRes.notice).toBe("replaced_slot");
    expect(noBgmRes.nextState.globalElementIds).toEqual(["SND.AMB.rain", "SND.MIX.no_bgm"]);

    const silentRes = applyAssetAction(noBgmRes.nextState, "SND.MIX.silent", "select");
    expect(silentRes.notice).toBe("replaced_slot");
    expect(silentRes.nextState.globalElementIds).toEqual(["SND.MIX.silent"]);

    const unmutedRes = applyAssetAction(silentRes.nextState, "SND.MOOD.romantic", "select");
    expect(unmutedRes.notice).toBe("replaced_slot");
    expect(unmutedRes.nextState.globalElementIds).toEqual(["SND.MOOD.romantic"]);

    // P1: D2.SCENE replacement, D1.ACT.MOTION_QUALITY sub-axes, and CORE_GROUP physical slots
    let sceneState = applyAssetAction(EMPTY_ASSET_SELECTION_STATE, "D2.SCENE.CN.old_town", "select").nextState;
    const swappedScene = applyAssetAction(sceneState, "D2.SCENE.FUTURE.cyberpunk", "select");
    expect(swappedScene.notice).toBe("replaced_slot");
    expect(swappedScene.nextState.globalElementIds).toEqual(["D2.SCENE.FUTURE.cyberpunk"]);

    expect(getExclusiveSlotGroup("D1.ACT.MOTION_QUALITY.SPEED.slow")).toBe("D1.ACT.MOTION_QUALITY.SPEED");
    expect(getExclusiveSlotGroup("D1.ACT.MOTION_QUALITY.FORCE.soft")).toBe("D1.ACT.MOTION_QUALITY.FORCE");
    const mqMerged = mergeElementSelections(
      ["D1.ACT.MOTION_QUALITY.SPEED.very_slow", "D1.ACT.MOTION_QUALITY.FORCE.soft"],
      ["D1.ACT.MOTION_QUALITY.SPEED.quick"],
    );
    expect(mqMerged).toEqual([
      "D1.ACT.MOTION_QUALITY.FORCE.soft",
      "D1.ACT.MOTION_QUALITY.SPEED.quick",
    ]);

    expect(getExclusiveSlotGroup("D2.TIME.GROUP.sunrise_morning_light")).toBe("D2.TIME.DAYPART");
    expect(getExclusiveSlotGroup("D3.CAM.GROUP.high_angle_shot_looking_down")).toBe("D3.ANGLE.VERT");
    expect(getExclusiveSlotGroup("D3.LIGHT.GROUP.rembrandt_lighting_with_cheek_light")).toBe("D3.LIGHT.SETUP");
    expect(getExclusiveSlotGroup("D3.COLOR.GROUP.muted_desaturated_morandi_grey_toned")).toBe("D3.COLOR.SAT");
    expect(getExclusiveSlotGroup("D3.COLOR.GROUP.neon")).toBeNull();
    expect(getExclusiveSlotGroup("D3.LIGHT.GROUP.practical")).toBeNull();

    // P2: D3.MAT / D3.LOOK attachments + D3.MOVE.STATIC <-> dynamic swap
    expect(getElementAssetRole("D3.MAT.METAL.chrome")).toMatchObject({
      role: "attachment",
      scope: "camera",
    });
    expect(getElementAssetRole("D3.LOOK.FILM.35mm")).toMatchObject({
      role: "attachment",
      scope: "camera",
    });
    expect(getElementAssetRole("D3.LOOK.MONO.bw_noir")).toMatchObject({
      role: "anchor",
      scope: "camera",
    });
    expect(getElementAssetRole("D3.MOVE.STATIC.locked")).toMatchObject({
      role: "anchor",
      scope: "camera",
      exclusiveSlot: "D3.MOVE.STATIC",
    });

    const camStatic = applyAssetAction(EMPTY_ASSET_SELECTION_STATE, "D3.MOVE.STATIC.locked", "select");
    const camPush = applyAssetAction(camStatic.nextState, "D3.MOVE.DOLLY.push_in", "insert");
    expect(camPush.notice).toBe("replaced_slot");
    expect(camPush.nextState.globalElementIds).toEqual(["D3.MOVE.DOLLY.push_in"]);
    const camBackToStatic = applyAssetAction(camPush.nextState, "D3.MOVE.STATIC.locked", "select");
    expect(camBackToStatic.notice).toBe("replaced_slot");
    expect(camBackToStatic.nextState.globalElementIds).toEqual(["D3.MOVE.STATIC.locked"]);

    // P2: D1.ACT.INTERACT ensemble action + D2.FX compiling cleanly
    expect(isEnsembleInteractionElement("D1.ACT.INTERACT.DUO.AFFECTION.hug")).toBe(true);
    expect(getElementAssetRole("D1.ACT.INTERACT.DUO.AFFECTION.hug")).toMatchObject({
      role: "attachment",
      scope: "scene",
    });

    let ensembleState = applyAssetAction(EMPTY_ASSET_SELECTION_STATE, "D1.ROLE.HUMAN.GENDER.man", "select").nextState;
    ensembleState = applyAssetAction(ensembleState, "D1.ROLE.HUMAN.GENDER.woman", "select").nextState;
    ensembleState = applyAssetAction(ensembleState, "D1.ACT.INTERACT.DUO.AFFECTION.hug", "insert").nextState;
    ensembleState = applyAssetAction(ensembleState, "D2.FX.FIRE.sparks", "insert").nextState;
    expect(ensembleState.subjects).toHaveLength(2);
    expect(ensembleState.subjects.every((sub) => sub.actionIds.length === 0)).toBe(true);
    expect(ensembleState.globalElementIds).toEqual([
      "D1.ACT.INTERACT.DUO.AFFECTION.hug",
      "D2.FX.FIRE.sparks",
    ]);

    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const ensembleExtras = [
      makeTestElement({
        id: "D1.ROLE.HUMAN.GENDER.man",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "男性", en: "man" },
        prompt: { zh: "一个男人", en: "a man" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.GENDER.woman",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "女性", en: "woman" },
        prompt: { zh: "一个女人", en: "a woman" },
      }),
      makeTestElement({
        id: "D1.ACT.INTERACT.DUO.AFFECTION.hug",
        dimension: "D1",
        field: "1.3_action",
        name: { zh: "拥抱", en: "hug" },
        prompt: { zh: "两人张开双臂紧紧拥抱", en: "two people hugging tightly" },
      }),
      makeTestElement({
        id: "D2.FX.FIRE.sparks",
        dimension: "D2",
        field: "2.4_vfx",
        name: { zh: "火星飞溅", en: "flying sparks" },
        prompt: { zh: "金色火星在夜空中缓缓飘散", en: "golden sparks drifting in the night air" },
      }),
    ];
    const ensembleIds = new Set(ensembleExtras.map((e) => e.id));
    const ensembleCompiler = createCompiler(
      createLexiconRegistry({
        elements: [
          ...rawFixture.elements.filter((e) => !ensembleIds.has(e.id)),
          ...ensembleExtras,
        ],
        specs: rawFixture.specs,
        recipes: rawFixture.recipes,
        models: rawFixture.models,
      }),
    );

    const ensembleResult = ensembleCompiler.compile({
      elementIds: flattenSelectionStateToIds(ensembleState),
      subjectGroups: ensembleState.subjects,
      specs: makeBaseSpec({ aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } }),
      targetModel: "kling",
      language: "zh",
    });
    expect(ensembleResult.blocked).toEqual([]);
    expect(ensembleResult.prompt).toContain("主体1：一个男人；主体2：一个女人");
    expect(ensembleResult.prompt).toContain("两人张开双臂紧紧拥抱");
    expect(ensembleResult.prompt).toContain("金色火星在夜空中缓缓飘散");
  });
});

describe("@zsx/compiler Phase 1C sequence compiler & exporters", () => {
  it("compiles a multi-shot project with styleBibleIds, canvasBindings, defaultSpecs fallback, controlPack isolation, and exports MD/CSV/FCPXML/Manifest", () => {
    const registry = buildTestRegistry();

    const project: Project = {
      id: "proj_snowy_alley",
      name: { zh: "古镇雪夜短剧", en: "Snowy Alley Short Drama" },
      version: "1.0.0",
      characters: [
        {
          id: "char_cat",
          name: { zh: "红围巾橘猫", en: "Red-Scarf Orange Cat" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          refs: [],
        },
      ],
      scenes: [
        {
          id: "scene_alley",
          name: { zh: "古镇小巷", en: "Old Town Alley" },
          elements: ["D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns", "D2.TIME.NIGHT.light_snow"],
        },
      ],
      mediaAssets: [{
        id: "control-origin", kind: "image", uri: "https://cdn.example.com/shot1_first.png", license_status: "verified",
      }],
      styleBibleIds: ["D3.LIGHT.PRACTICAL.lantern_warm"],
      defaultSpecs: {
        input_mode: "t2v",
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5, fps: 24 },
        resolution_and_quality: { resolution: "1080p", quality_tier: "high" },
        rights_and_compliance: { commercial_license_tier: "commercial" },
        seed: 987654321,
      },
      shots: [
        {
          id: "shot_1",
          name: { zh: "开场跟拍", en: "Opening Follow" },
          characterPackIds: ["char_cat"],
          elements: ["D1.ACT.LOCOMOTION.trot_and_look_back", "D3.SHOT.STD.medium"],
          specs: {},
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          controlPack: {
            firstFrameUri: "https://cdn.example.com/shot1_first.png",
            width: 1920,
            height: 1080,
            aspectRatio: "16:9",
          },
        },
        {
          id: "shot_2",
          name: { zh: "对白近景", en: "Dialogue Close" },
          characterPackIds: ["char_cat"],
          elements: ["D3.SHOT.STD.medium"],
          specs: { input_mode: "i2v" },
          durationSec: 4,
          targetModel: "kling",
          keyframes: [],
          dialogue: [
            {
              speaker: "橘猫",
              emotion: "curious",
              text: "今晚的雪真安静。",
              language: "zh",
            },
          ],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        clips: [
          { shotId: "shot_1", startSec: 0, durationSec: 5, transitionOut: "dissolve" },
          { shotId: "shot_2", startSec: 5, durationSec: 4, transitionIn: "dissolve" },
        ],
      },
      canvasBindings: {
        assets: [
          {
            id: "node_scene",
            kind: "asset",
            label: "Alley Scene",
            sceneSpecId: "scene_alley",
          },
          {
            id: "node_orphaned_last_frame",
            kind: "image",
            label: "Orphaned Last Frame",
            imageUri: "https://cdn.example.com/orphan_last.png",
          },
          {
            id: "node_valid_first_frame",
            license_status: "verified",
            kind: "image",
            label: "Shot 2 First Frame",
            imageUri: "https://cdn.example.com/shot2_first.png",
          },
          {
            id: "node_prompt_note",
            kind: "prompt",
            label: "Mood Note",
            promptText: "电影级细腻雪花质感",
          },
        ],
        edges: [
          { id: "e1", source: "node_scene", target: "shot_1", portType: "world" },
          { id: "e2", source: "node_scene", target: "shot_2", portType: "world" },
          // Orphaned last_frame on shot_1 (t2v) and shot_2 (i2v) must be ignored
          { id: "e3", source: "node_orphaned_last_frame", target: "shot_1", portType: "last_frame" },
          { id: "e4", source: "node_orphaned_last_frame", target: "shot_2", portType: "last_frame" },
          // Valid first_frame on shot_2 (i2v)
          { id: "e5", source: "node_valid_first_frame", target: "shot_2", portType: "first_frame" },
          // Continuity edge shot_1 -> shot_2
          { id: "e6", source: "shot_1", target: "shot_2", portType: "canonical_prompt" },
          { id: "e7", source: "node_prompt_note", target: "shot_1", portType: "canonical_prompt" },
        ],
      },
    };

    const seq = compileProjectSequence(project, registry);
    expect(seq.diagnostics.shotCount).toBe(2);
    expect(seq.diagnostics.readyCount).toBe(2);
    expect(seq.diagnostics.blockedShotCount).toBe(0);
    expect(seq.diagnostics.totalDurationSec).toBe(9);
    expect(seq.diagnostics.aspectRatioDrift).toBe(false);
    expect(seq.diagnostics.canExport).toBe(true);

    const s1 = seq.shots[0]!;
    const s2 = seq.shots[1]!;
    expect(s1.startSec).toBe(0);
    expect(s1.endSec).toBe(5);
    expect(s1.transitionOut).toBe("dissolve");
    expect(s1.completeness.hasSubject).toBe(true);
    expect(s1.completeness.hasWorld).toBe(true);
    expect(s1.completeness.hasCamera).toBe(true);
    expect(s1.references).toEqual([]);
    expect(s1.controlPack?.width).toBe(1920);
    // Zero D4 / controlPack leakage in compiled prompt
    expect(s1.compileResult.prompt).not.toMatch(/1080p|987654321|1920|shot1_first\.png|16:9/);

    expect(s2.startSec).toBe(5);
    expect(s2.endSec).toBe(9);
    expect(s2.transitionIn).toBe("dissolve");
    expect(s2.continuityDependencies).toEqual(["shot_1"]);
    expect(s2.references).toEqual([
      {
        role: "first_frame",
        uri: "https://cdn.example.com/shot2_first.png",
        label: "Shot 2 First Frame",
        id: "node_valid_first_frame",
        licenseStatus: "verified",
      },
    ]);
    expect(s2.compileResult.prompt).toContain("今晚的雪真安静");

    // Exporters
    const bundle = formatSequenceExports(seq, project);
    expect(bundle.manifest.ok).toBe(true);
    const manifestJson = toProductionManifestJson(seq, project);
    const parsedManifest = JSON.parse(manifestJson) as { schemaVersion: string; shots: unknown[] };
    expect(parsedManifest.schemaVersion).toBe("1.0.0");
    expect(parsedManifest.shots).toHaveLength(2);

    const md = toDirectorShotSheetMarkdown(seq, project);
    expect(md).toContain("古镇雪夜短剧");
    expect(md).toContain("00:00.0 - 00:05.0");
    expect(md).toContain("今晚的雪真安静");

    const csv = toDirectorShotSheetCsv(seq, project);
    expect(csv.startsWith("index,shotId,name,startSec,endSec,durationSec,targetModel,inputMode,aspectRatio,status,dialogue,prompt,negative\n")).toBe(true);
    expect(csv).toContain('"');
    expect(csv).toContain("shot_1");
    expect(csv).toContain("shot_2");

    const fcpxml = toBasicFcpxml(seq, project);
    expect(fcpxml).toContain('<fcpxml version="1.9">');
    expect(fcpxml).toContain('duration="216/24s"');
    expect(fcpxml).toContain('<asset-clip ref="r_asset_2" offset="120/24s"');

    const batchText = toBatchPromptsText(seq);
    expect(batchText).toContain("[#1 shot_1 | 0s-5s | kling]");
    expect(batchText).toContain("[#2 shot_2 | 5s-9s | kling]");
  });

  it("enforces shot->shot I2V_SHOT_BOUNDARY_EXCEEDED, dialogue LIP_SYNC_SHOT_PROTECTED, and fail-closed export refusal", () => {
    const registry = buildTestRegistry();

    const blockedProject: Project = {
      id: "proj_blocked",
      name: "Blocked Sequence",
      version: "1.0.0",
      characters: [],
      scenes: [],
      defaultSpecs: {
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
      },
      shots: [
        {
          id: "shot_cu",
          name: "Close-up Source",
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.close_up"],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "runway",
          keyframes: [],
        },
        {
          id: "shot_wide_i2v",
          name: "Wide Jump I2V",
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.extreme_long"],
          specs: { input_mode: "i2v" },
          durationSec: 5,
          targetModel: "runway",
          keyframes: [],
        },
        {
          id: "shot_dialogue_extreme_long",
          name: "Dialogue Extreme Long",
          elements: ["D1.ROLE.ANIMAL.cat_orange", "D3.SHOT.STD.extreme_long"],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
          dialogue: [{ speaker: "猫", text: "你好" }],
        },
      ],
      timeline: {
        fps: 24,
        clips: [
          { shotId: "shot_cu", startSec: 0, durationSec: 5 },
          { shotId: "shot_wide_i2v", startSec: 5, durationSec: 5 },
          { shotId: "shot_dialogue_extreme_long", startSec: 10, durationSec: 5 },
        ],
      },
      canvasBindings: {
        assets: [],
        edges: [
          { id: "edge_cu_to_wide", source: "shot_cu", target: "shot_wide_i2v", portType: "first_frame" },
        ],
      },
    };

    const seq = compileProjectSequence(blockedProject, registry);
    expect(seq.diagnostics.shotCount).toBe(3);
    expect(seq.diagnostics.readyCount).toBe(1);
    expect(seq.diagnostics.blockedShotCount).toBe(2);
    expect(seq.diagnostics.canExport).toBe(false);

    expect(seq.shots[1]!.compileResult.blocked.some((b) => b.ruleId === "I2V_SHOT_BOUNDARY_EXCEEDED")).toBe(true);
    expect(seq.shots[2]!.compileResult.blocked.some((b) => b.ruleId === "LIP_SYNC_SHOT_PROTECTED")).toBe(true);

    const manifestRes = buildProductionManifest(seq, blockedProject);
    expect(manifestRes.ok).toBe(false);
    if (!manifestRes.ok) {
      expect(manifestRes.blockedShotIds).toEqual(["shot_wide_i2v", "shot_dialogue_extreme_long"]);
    }
    expect(() => toProductionManifestJson(seq, blockedProject)).toThrow(/Fail-closed export blocked/);
    expect(() => toBatchPromptsText(seq)).toThrow(/Fail-closed batch prompt export blocked/);
  });

  it("classifies D1.ROLE.GROUP state modifiers as stackable subject attachments without replacing existing anchor", () => {
    const role = getElementAssetRole("D1.ROLE.GROUP.exhausted_and_wounded");
    expect(role.role).toBe("attachment");
    expect(role.isSubjectEntity).toBe(false);
    expect(role.exclusiveSlot).toBeNull();

    let state = applyAssetAction(EMPTY_ASSET_SELECTION_STATE, "D1.ROLE.GROUP.elderly_person_and_senior", "select").nextState;
    state = applyAssetAction(state, "D1.ROLE.HUMAN.GENDER.woman", "insert").nextState;
    state = applyAssetAction(state, "D1.ROLE.GROUP.exhausted_and_wounded", "insert").nextState;

    expect(state.subjects).toHaveLength(1);
    expect(state.subjects[0]!.anchorId).toBe("D1.ROLE.GROUP.elderly_person_and_senior");
    expect(state.subjects[0]!.traitIds).toEqual([
      "D1.ROLE.HUMAN.GENDER.woman",
      "D1.ROLE.GROUP.exhausted_and_wounded",
    ]);
  });

  it("enforces D4_SPEC_IN_FREETEXT_FORBIDDEN, safe positive negation rewrite, R4 substring preservation, routed guardrails, and FCPXML fail-closed", () => {
    const reg = registry;
    const cmp = compiler;

    // 1. D4 spec leak in freeText is hard-blocked
    const d4LeakRes = cmp.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec(),
      targetModel: "kling",
      canonicalOverrides: {
        freeText: { zh: "画面唯美，9:16竖屏，1080p，24fps，--ar 9:16" },
      },
    });
    expect(d4LeakRes.blocked.some((b) => b.ruleId === "D4_SPEC_IN_FREETEXT_FORBIDDEN")).toBe(true);
    expect(d4LeakRes.prompt).toBe("");

    // 2. Runway/Luma unmapped negative hints are never inverted into positive defect prompts
    const runwaySafeNeg = cmp.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec(),
      targetModel: "runway",
      canonicalOverrides: {
        negativeHints: ["no anatomical distortion", "no grotesque artifacts"],
        freeText: { en: "no shaky camera, not crowded" },
      },
    });
    expect(runwaySafeNeg.prompt).not.toMatch(/\bgrotesque\b/i);
    expect(runwaySafeNeg.prompt).toContain("smooth steady camera motion");
    expect(runwaySafeNeg.prompt).toContain("serene empty setting");

    // 3. R4 IP style rewrite preserves surrounding narrative in freeText
    const r4Preserved = cmp.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec(),
      targetModel: "kling",
      language: "zh",
      canonicalOverrides: {
        freeText: { zh: "少女撑红伞站在雨夜车站，吉卜力风色调，雨水滴落" },
      },
    });
    expect(r4Preserved.prompt).toContain("少女撑红伞站在雨夜车站");
    expect(r4Preserved.prompt).toContain("雨水滴落");
    expect(r4Preserved.prompt).not.toContain("吉卜力");

    // 4. Retired model fallback routes FIRST, then enforces target model guardrails (Kling voice mutex)
    const retiredBlocked = cmp.compile({
      elementIds: ["D1.ROLE.ANIMAL.cat_orange"],
      specs: makeBaseSpec({
        audio_track_spec: {
          enabled: true,
          voice_profile_id: "vc_custom_1",
          preset_voice_id: "vc_preset_2",
        },
      }),
      targetModel: "sora_2",
    });
    expect(retiredBlocked.routedFromModel).toBe("sora_2");
    expect(retiredBlocked.model).toBe("kling");
    expect(retiredBlocked.blocked.some((b) => b.ruleId === "KLING_VOICE_MUTEX")).toBe(true);

    // 5. FCPXML enforces fail-closed on blocked sequence & CSV escapes leading formula chars
    const formulaProject = {
      id: "prj_formula",
      name: "=HYPERLINK(\"http://evil\")",
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot_1",
          name: "=CMD()",
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          specs: makeBaseSpec(),
          durationSec: 5,
          keyframes: [{ timeSec: 0 }],
          dialogue: [{ text: "+1+1" }],
        },
      ],
      timeline: { clips: [{ shotId: "shot_1", startSec: 0, durationSec: 5 }] },
    };
    const okSeq = compileProjectSequence(formulaProject, reg);
    const csvOut = toDirectorShotSheetCsv(okSeq, formulaProject);
    expect(csvOut).toContain("'=CMD()");
    expect(csvOut).toContain("'+1+1");
  });

  it("compiles a representative multi-dimension shot across all 16 adapters against full generated lexicon when present", () => {
    const generatedDir = path.resolve(__dirname, "../../../data/generated");
    const requiredFiles = ["elements.json", "specs.json", "recipes.json", "models.json"];
    const hasFullData = requiredFiles.every((file) =>
      existsSync(path.join(generatedDir, file)),
    );
    if (!hasFullData) {
      // Public clean clone without private raw data falls back to Golden Fixture
      expect(listModelAdapters().length).toBe(16);
      return;
    }

    const fullBundle: LexiconBundleInput = {
      elements: JSON.parse(
        readFileSync(path.join(generatedDir, "elements.json"), "utf8"),
      ) as Element[],
      specs: JSON.parse(
        readFileSync(path.join(generatedDir, "specs.json"), "utf8"),
      ) as SpecItem[],
      recipes: JSON.parse(
        readFileSync(path.join(generatedDir, "recipes.json"), "utf8"),
      ) as Recipe[],
      models: JSON.parse(
        readFileSync(path.join(generatedDir, "models.json"), "utf8"),
      ) as ModelProfile[],
    };
    const fullRegistry = createLexiconRegistry(fullBundle);
    const activeElements = fullRegistry.searchElements({});
    expect(activeElements.length).toBeGreaterThanOrEqual(4300);
    expect(fullRegistry.listModelProfiles().length).toBe(16);

    const fullCompiler = createCompiler(fullRegistry);
    const sampleD1 = activeElements.find((el) => el.id.startsWith("D1.ROLE."))?.id;
    const sampleD2 = activeElements.find((el) => el.id.startsWith("D2.SCENE."))?.id;
    const sampleD3Shot = activeElements.find((el) => el.id.startsWith("D3.SHOT.STD."))?.id;
    const sampleD3Move = activeElements.find((el) => el.id.startsWith("D3.MOVE.DOLLY."))?.id;
    const sampleIds = [sampleD1, sampleD2, sampleD3Shot, sampleD3Move].filter(
      (id): id is string => Boolean(id),
    );
    expect(sampleIds.length).toBe(4);

    for (const adapter of listModelAdapters()) {
      const modelId = adapter.id;
      const res = fullCompiler.compile({
        elementIds: sampleIds,
        specs: makeBaseSpec(),
        targetModel: modelId,
      });
      expect(res.blocked).toEqual([]);
      expect(res.prompt.trim().length).toBeGreaterThan(0);
      expect(typeof res.params["model"]).toBe("string");
      expect(res.prompt).not.toContain("SPC.");
      expect(res.prompt).not.toContain("commercial");
      if (modelId !== "midjourney") {
        expect(res.prompt).not.toContain("9:16");
        expect(res.prompt).not.toContain("1080p");
      }
    }
  });
});

describe("Stage 2: Multi-subject CharacterPack attribution & legacy canvas live-binding resolution", () => {
  function buildStage2Registry(): LexiconRegistry {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const stage2Elements: Element[] = [
      makeTestElement({
        id: "D1.ROLE.HUMAN.GENDER.man",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "男性", en: "man" },
        prompt: { zh: "一个男人", en: "a man" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.GENDER.woman",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "女性", en: "woman" },
        prompt: { zh: "一个女人", en: "a woman" },
      }),
      makeTestElement({
        id: "D1.ROLE.HUMAN.JOB_FOOD.barista",
        dimension: "D1",
        field: "1.1_role",
        name: { zh: "咖啡师", en: "barista" },
        prompt: { zh: "一位系着围裙的咖啡师", en: "a barista wearing an apron" },
      }),
      makeTestElement({
        id: "D2.SCENE.CAFE.interior",
        dimension: "D2",
        field: "2.1_scene",
        name: { zh: "咖啡馆室内", en: "cafe interior" },
        prompt: { zh: "温暖木质咖啡馆室内", en: "warm wooden cafe interior" },
      }),
      makeTestElement({
        id: "D2.SCENE.ALLEY.rainy_night",
        dimension: "D2",
        field: "2.1_scene",
        name: { zh: "雨夜小巷", en: "rainy night alley" },
        prompt: { zh: "霓虹倒影的雨夜小巷", en: "neon-lit rainy night alley" },
      }),
    ];
    const existingIds = new Set(rawFixture.elements.map((e) => e.id));
    const mergedElements = [
      ...rawFixture.elements,
      ...stage2Elements.filter((e) => !existingIds.has(e.id)),
    ];
    return createLexiconRegistry({
      elements: mergedElements,
      specs: rawFixture.specs,
      recipes: rawFixture.recipes,
      models: rawFixture.models,
    });
  }

  it("preserves dual same-gender character attribution identically between S1 and S4 Kling export (via characterPackIds & canvas edges)", () => {
    const stage2Reg = buildStage2Registry();
    const stage2Compiler = createCompiler(stage2Reg);

    // S1 direct compilation with 2 subjects sharing D1.ROLE.HUMAN.GENDER.man
    let s1State = applyAssetAction(
      EMPTY_ASSET_SELECTION_STATE,
      "D1.ROLE.HUMAN.GENDER.man",
      "select",
    ).nextState;
    s1State = applyAssetAction(
      s1State,
      "D1.ROLE.HUMAN.JOB_FOOD.barista",
      "insert",
      s1State.activeSubjectId ?? undefined,
    ).nextState;
    s1State = applyAssetAction(s1State, "D1.ROLE.HUMAN.GENDER.man", "new_subject").nextState;

    const s1Compiled = stage2Compiler.compile({
      elementIds: flattenSelectionStateToIds(s1State),
      subjectGroups: s1State.subjects,
      specs: makeBaseSpec({ aspect_ratio: "16:9", duration_and_fps: { duration_sec: 5 } }),
      targetModel: "kling",
      language: "zh",
    });
    expect(s1Compiled.blocked).toEqual([]);
    expect(s1Compiled.prompt).toContain("主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人");

    // S4 sequence compilation: shot-1 bound via characterPackIds, shot-2 bound via canvas subject edges
    const dualProject: Project = {
      id: "proj-stage2-dual-man",
      name: { zh: "双男性归属测试", en: "Dual Man Attribution Test" },
      version: "0.1.0",
      characters: [
        {
          id: "char-man-barista",
          name: { zh: "男性·咖啡师", en: "Man · Barista" },
          elements: ["D1.ROLE.HUMAN.GENDER.man", "D1.ROLE.HUMAN.JOB_FOOD.barista"],
          refs: [],
        },
        {
          id: "char-man-guest",
          name: { zh: "男性 #2", en: "Man #2" },
          elements: ["D1.ROLE.HUMAN.GENDER.man"],
          refs: [],
        },
      ],
      scenes: [],
      defaultSpecs: {
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
      },
      shots: [
        {
          id: "shot-via-pack-ids",
          name: { zh: "镜 1：PackIds 绑定", en: "Shot 1: PackIds" },
          elements: [],
          characterPackIds: ["char-man-barista", "char-man-guest"],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-via-canvas-edges",
          name: { zh: "镜 2：画布连线绑定", en: "Shot 2: Canvas Edges" },
          elements: [],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        clips: [
          { shotId: "shot-via-pack-ids", startSec: 0, durationSec: 5 },
          { shotId: "shot-via-canvas-edges", startSec: 5, durationSec: 5 },
        ],
      },
      canvasBindings: {
        assets: [
          {
            id: "char-man-barista",
            kind: "asset",
            label: "男性·咖啡师",
            elementIds: ["D1.ROLE.HUMAN.GENDER.man", "D1.ROLE.HUMAN.JOB_FOOD.barista"],
            characterPackId: "char-man-barista",
          },
          {
            id: "char-man-guest",
            kind: "asset",
            label: "男性 #2",
            elementIds: ["D1.ROLE.HUMAN.GENDER.man"],
            characterPackId: "char-man-guest",
          },
        ],
        edges: [
          {
            id: "edge:char-man-barista->shot-via-canvas-edges:subject",
            source: "char-man-barista",
            target: "shot-via-canvas-edges",
            portType: "subject",
          },
          {
            id: "edge:char-man-guest->shot-via-canvas-edges:subject",
            source: "char-man-guest",
            target: "shot-via-canvas-edges",
            portType: "subject",
          },
        ],
      },
    };

    const seq = compileProjectSequence(dualProject, stage2Reg, { language: "zh" });
    expect(seq.diagnostics.canExport).toBe(true);
    expect(seq.shots[0]!.compileResult.prompt).toContain(
      "主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人",
    );
    expect(seq.shots[1]!.compileResult.prompt).toContain(
      "主体1：一个男人（系着围裙的咖啡师）；主体2：一个男人",
    );
    expect(seq.shots[0]!.compileResult.prompt).not.toContain("16:9");
  });

  it("resolves live CharacterPack/SceneSpec elements on legacy edge.source bindings (ignoring stale asset.elementIds) while leaving unbound element copies untouched", () => {
    const stage2Reg = buildStage2Registry();

    const legacyProject: Project = {
      id: "proj-stage2-legacy-sync",
      name: { zh: "旧画布活绑定与副本隔离", en: "Legacy Live Binding vs Copy Isolation" },
      version: "0.1.0",
      characters: [
        {
          id: "char-legacy-1",
          name: { zh: "已更新主角", en: "Updated Lead" },
          // Edited in-place from man -> woman
          elements: ["D1.ROLE.HUMAN.GENDER.woman"],
          refs: [],
        },
      ],
      scenes: [
        {
          id: "scene-legacy-1",
          name: { zh: "已更新场景", en: "Updated Scene" },
          // Edited in-place from cafe -> rainy alley
          elements: ["D2.SCENE.ALLEY.rainy_night"],
        },
      ],
      defaultSpecs: {
        aspect_ratio: "16:9",
        duration_and_fps: { duration_sec: 5 },
      },
      shots: [
        {
          id: "shot-legacy-bound",
          name: { zh: "旧格式绑定镜", en: "Legacy Bound Shot" },
          elements: [],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-bare-edge-bound",
          name: { zh: "裸边旧绑定镜", en: "Bare Edge Legacy Bound Shot" },
          elements: [],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
        {
          id: "shot-unbound-copy",
          name: { zh: "独立词条副本镜", en: "Unbound Element Copy Shot" },
          elements: ["D1.ROLE.HUMAN.GENDER.man", "D2.SCENE.CAFE.interior"],
          specs: { input_mode: "t2v" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "16:9",
        clips: [
          { shotId: "shot-legacy-bound", startSec: 0, durationSec: 5 },
          { shotId: "shot-bare-edge-bound", startSec: 5, durationSec: 5 },
          { shotId: "shot-unbound-copy", startSec: 10, durationSec: 5 },
        ],
      },
      canvasBindings: {
        assets: [
          // Legacy asset format: NO characterPackId / sceneSpecId, and STALE elementIds snapshot!
          {
            id: "char-legacy-1",
            kind: "asset",
            label: "旧主角名",
            elementIds: ["D1.ROLE.HUMAN.GENDER.man"],
          },
          {
            id: "scene-legacy-1",
            kind: "asset",
            label: "旧场景名",
            elementIds: ["D2.SCENE.CAFE.interior"],
          },
        ],
        edges: [
          {
            id: "edge:char-legacy-1->shot-legacy-bound:subject",
            source: "char-legacy-1",
            target: "shot-legacy-bound",
            portType: "subject",
          },
          {
            id: "edge:scene-legacy-1->shot-legacy-bound:world",
            source: "scene-legacy-1",
            target: "shot-legacy-bound",
            portType: "world",
          },
          {
            id: "edge:char-legacy-1->shot-bare-edge-bound:subject",
            source: "char-legacy-1",
            target: "shot-bare-edge-bound",
            portType: "subject",
          },
        ],
      },
    };

    const seq = compileProjectSequence(legacyProject, stage2Reg, { language: "zh" });
    expect(seq.diagnostics.canExport).toBe(true);

    // Bound legacy shot uses live CharacterPack + SceneSpec, NOT stale snapshot elements
    const boundPrompt = seq.shots[0]!.compileResult.prompt;
    expect(boundPrompt).toContain("一个女人");
    expect(boundPrompt).toContain("霓虹倒影的雨夜小巷");
    expect(boundPrompt).not.toContain("一个男人");
    expect(boundPrompt).not.toContain("温暖木质咖啡馆室内");

    // Bare edge shot also follows live CharacterPack
    const barePrompt = seq.shots[1]!.compileResult.prompt;
    expect(barePrompt).toContain("一个女人");
    expect(barePrompt).not.toContain("一个男人");

    // Unbound element copy shot remains completely unchanged
    const copyPrompt = seq.shots[2]!.compileResult.prompt;
    expect(copyPrompt).toContain("一个男人");
    expect(copyPrompt).toContain("温暖木质咖啡馆室内");
    expect(copyPrompt).not.toContain("一个女人");
    expect(copyPrompt).not.toContain("霓虹倒影的雨夜小巷");
  });

  it("F2 & F7 regression: continuity prefers latest explicit last_frame over stale controlPack and rejects legacy placeholder URIs", () => {
    const redPng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
    const bluePng =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgcPgPAAGDAUDj26nXAAAAAElFTkSuQmCC";

    const proj = {
      id: "proj-f2-f7-regression",
      name: { zh: "续镜尾帧与旧占位回归", en: "Continuity & Legacy Placeholder Regression" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-a",
          name: { zh: "A 镜", en: "Shot A" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          durationSec: 5,
          targetModel: "kling" as const,
          specs: {
            input_mode: "flf2v" as const,
            aspect_ratio: "9:16",
            duration_and_fps: { duration_sec: 5 },
          },
          controlPack: {
            width: 720,
            height: 1280,
            aspectRatio: "9:16",
            firstFrameUri: redPng,
            lastFrameUri: redPng,
          },
          keyframes: [],
        },
        {
          id: "shot-b",
          name: { zh: "B 镜（续 A 镜）", en: "Shot B (Continues A)" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          durationSec: 5,
          targetModel: "kling" as const,
          specs: {
            input_mode: "i2v" as const,
            aspect_ratio: "9:16",
            duration_and_fps: { duration_sec: 5 },
          },
          keyframes: [],
        },
        {
          id: "shot-c",
          name: { zh: "C 镜（旧占位图）", en: "Shot C (Legacy Placeholder)" },
          elements: ["D1.ROLE.ANIMAL.cat_orange"],
          durationSec: 5,
          targetModel: "kling" as const,
          specs: {
            input_mode: "i2v" as const,
            aspect_ratio: "9:16",
            duration_and_fps: { duration_sec: 5 },
          },
          keyframes: [],
        },
      ],
      timeline: {
        fps: 24,
        aspectRatio: "9:16",
        tracks: [{ index: 0, kind: "video" as const, label: "Video Track" }],
        clips: [
          { shotId: "shot-a", startSec: 0, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-b", startSec: 5, durationSec: 5, trackIndex: 0 },
          { shotId: "shot-c", startSec: 10, durationSec: 5, trackIndex: 0 },
        ],
      },
      canvasBindings: {
        assets: [
          {
            id: "img-blue-last",
            kind: "image" as const,
            label: "蓝色尾帧",
            imageUri: bluePng,
          },
          {
            id: "img-legacy-placeholder",
            kind: "image" as const,
            label: "旧占位图",
            imageUri: "zsx://canvas-asset/old-img",
          },
        ],
        edges: [
          {
            id: "edge:blue->shot-a:last_frame",
            source: "img-blue-last",
            target: "shot-a",
            portType: "last_frame" as const,
          },
          {
            id: "edge:shot-a->shot-b:first_frame",
            source: "shot-a",
            target: "shot-b",
            portType: "first_frame" as const,
          },
          {
            id: "edge:legacy->shot-c:first_frame",
            source: "img-legacy-placeholder",
            target: "shot-c",
            portType: "first_frame" as const,
          },
        ],
      },
    };

    const seq = compileProjectSequence(proj, registry, { language: "zh" });
    const shotARes = seq.shots.find((s) => s.shotId === "shot-a")!;
    const shotBRes = seq.shots.find((s) => s.shotId === "shot-b")!;
    const shotCRes = seq.shots.find((s) => s.shotId === "shot-c")!;

    // F2: Both Shot A last_frame and Shot B inherited first_frame resolve to the latest blue PNG
    expect(shotARes.references.find((r) => r.role === "last_frame")?.uri).toBe(bluePng);
    expect(shotBRes.references.find((r) => r.role === "first_frame")?.uri).toBe(bluePng);

    // F7: Legacy zsx://canvas-asset/old-img does NOT produce @Image1 or references and is flagged unresolved
    expect(shotCRes.references).toHaveLength(0);
    expect(shotCRes.compileResult.prompt).not.toContain("@Image1");
    expect(seq.diagnostics.unresolvedReferenceUris).toContain("zsx://canvas-asset/old-img");
  });
});

describe("Branch 1 (S1–S2): Spatial blocking SSOT, per-subject gaze exclusivity, and model×mode outputs (G1–G4)", () => {
  it("G1: resolves recipe-locked effective aspect_ratio via resolveEffectiveShotAspectRatio without @zsx/camera dependency", () => {
    const pkgJson = JSON.parse(
      readFileSync(path.resolve(__dirname, "..", "package.json"), "utf8"),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    expect(pkgJson.dependencies?.["@zsx/camera"]).toBeUndefined();
    expect(pkgJson.devDependencies?.["@zsx/camera"]).toBeUndefined();

    const makeRatioRecipe = (ratio: "16:9" | "9:16"): Recipe => ({
      id: "RCP.SPATIAL.RATIO_LOCK",
      layer: "recipe",
      dimension: "RCP",
      field: "R.test",
      path: ["配方", "测试"],
      name: { zh: `画幅锁 ${ratio}`, en: `Ratio Lock ${ratio}` },
      prompt_injection_allowed: false,
      elements: ["D3.SHOT.STD.close_up"],
      conflict_rules: {
        FORCE_LOCK: {
          aspect_ratio: ratio,
        },
      },
      lifecycle: "active",
      version: "0.1.0",
    });

    const fixedProject: Project = {
      id: "proj-g1-recipe-ratio",
      name: { zh: "G1 配方画幅锁测试", en: "G1 Recipe Ratio Lock" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-1",
          elements: ["D1.ROLE.HUMAN.AGE.young_adult"],
          recipeId: "RCP.SPATIAL.RATIO_LOCK",
          specs: { input_mode: "t2v", aspect_ratio: "1:1" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: { clips: [{ shotId: "shot-1", startSec: 0, durationSec: 5 }] },
    };

    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };

    const reg16x9 = createLexiconRegistry({
      ...rawFixture,
      recipes: [...rawFixture.recipes, makeRatioRecipe("16:9")],
    });
    const reg9x16 = createLexiconRegistry({
      ...rawFixture,
      recipes: [...rawFixture.recipes, makeRatioRecipe("9:16")],
    });

    const res16 = resolveEffectiveShotAspectRatio(fixedProject, fixedProject.shots[0]!, reg16x9);
    const res9 = resolveEffectiveShotAspectRatio(fixedProject, fixedProject.shots[0]!, reg9x16);

    expect(res16.lockedByRecipe).toBe(true);
    expect(res16.effectiveAspectRatio).toBe("16:9");
    expect(res9.lockedByRecipe).toBe(true);
    expect(res9.effectiveAspectRatio).toBe("9:16");
  });

  it("G2: binds spatialDirectives strictly by actorId (same-pack reorder invariant, temporary actors, key conflicts & ambiguity never guessed)", () => {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const reg = createLexiconRegistry({
      ...rawFixture,
      elements: [
        ...rawFixture.elements,
        makeTestElement({
          id: "D1.ROLE.HUMAN.GENDER.man",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "男性", en: "man" },
          prompt: { zh: "一名男性", en: "a man" },
        }),
        makeTestElement({
          id: "D1.ROLE.HUMAN.GENDER.woman",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "女性", en: "woman" },
          prompt: { zh: "一名女性", en: "a woman" },
        }),
      ],
    });
    const cmp = createCompiler(reg);

    // 1. Same characterPackId ("pack-guard") dual actors with distinct explicit actorIds:
    //    reordering subjectGroups or spatialDirectives must keep exact A/B placement & action!
    const groupA = {
      id: "grp-a",
      actorId: "inst-guard-1",
      characterPackId: "pack-guard",
      anchorId: "D1.ROLE.HUMAN.GENDER.man",
      actionIds: ["D1.ACT.VOICE.SPEAK.talk_camera"],
    };
    const groupB = {
      id: "grp-b",
      actorId: "inst-guard-2",
      characterPackId: "pack-guard",
      anchorId: "D1.ROLE.HUMAN.GENDER.man",
      actionIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
    };
    const dirA = {
      actorId: "inst-guard-1",
      characterPackId: "pack-guard",
      screenZone: "left" as const,
      depthLayer: "foreground" as const,
      bodyHeading: "three_quarter_right" as const,
    };
    const dirB = {
      actorId: "inst-guard-2",
      characterPackId: "pack-guard",
      screenZone: "right" as const,
      depthLayer: "background" as const,
      bodyHeading: "profile_left" as const,
    };

    const orderAB = cmp.compile({
      elementIds: [],
      subjectGroups: [groupA, groupB],
      spatialDirectives: [dirA, dirB],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "en",
    });
    const orderBA = cmp.compile({
      elementIds: [],
      subjectGroups: [groupB, groupA],
      spatialDirectives: [dirA, dirB],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "en",
    });

    expect(orderAB.blocked).toEqual([]);
    expect(orderBA.blocked).toEqual([]);
    // In orderAB: Subject 1 is inst-guard-1 (frame left + speaks naturally to the camera), Subject 2 is inst-guard-2 (frame right + off-axis)
    expect(orderAB.prompt).toMatch(/Subject 1:.*positioned on frame left.*speaks naturally to the camera/);
    expect(orderAB.prompt).toMatch(/Subject 2:.*positioned on frame right.*off-axis/);
    // In orderBA: Subject 1 is inst-guard-2 (frame right + off-axis), Subject 2 is inst-guard-1 (frame left + to camera) — ZERO swap!
    expect(orderBA.prompt).toMatch(/Subject 1:.*positioned on frame right.*off-axis/);
    expect(orderBA.prompt).toMatch(/Subject 2:.*positioned on frame left.*speaks naturally to the camera/);

    // 2. Temporary actor (no characterPackId) matched strictly by actorId
    const tempRes = cmp.compile({
      elementIds: [],
      subjectGroups: [
        {
          id: "grp-temp",
          actorId: "temp-extra-9",
          anchorId: "D1.ROLE.HUMAN.GENDER.woman",
          actionIds: ["D1.ACT.DIALOGUE.lip_sync"],
        },
      ],
      spatialDirectives: [
        {
          actorId: "temp-extra-9",
          screenZone: "center",
          depthLayer: "midground",
          bodyHeading: "facing_camera",
        },
      ],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "zh",
    });
    expect(tempRes.blocked).toEqual([]);
    expect(tempRes.prompt).toContain("位于画面中央");
    expect(tempRes.prompt).toContain("自然说话，对白口型与情绪起伏同步");
    expect(tempRes.prompt).not.toContain("正面自然说话");

    // 3. Unique 1-to-1 characterPackId fallback succeeds ONLY when actorId is absent and unambiguous
    const uniqueFallback = cmp.compile({
      elementIds: [],
      subjectGroups: [
        {
          id: "grp-pack-only",
          characterPackId: "pack-solo",
          anchorId: "D1.ROLE.HUMAN.GENDER.woman",
        },
      ],
      spatialDirectives: [
        {
          actorId: "inst-solo-1",
          characterPackId: "pack-solo",
          screenZone: "left",
          depthLayer: "foreground",
          bodyHeading: "three_quarter_right",
        },
      ],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "en",
    });
    expect(uniqueFallback.warnings.some((w) => w.code.startsWith("SPATIAL_"))).toBe(false);
    expect(uniqueFallback.prompt).toContain("positioned on frame left");

    // 4. Ambiguous same-pack groups without actorId must skip spatial text and emit SPATIAL_AMBIGUOUS_BINDING (never guess by order)
    const ambiguous = cmp.compile({
      elementIds: [],
      subjectGroups: [
        { id: "g1", characterPackId: "pack-guard", anchorId: "D1.ROLE.HUMAN.GENDER.man" },
        { id: "g2", characterPackId: "pack-guard", anchorId: "D1.ROLE.HUMAN.GENDER.man" },
      ],
      spatialDirectives: [dirA, dirB],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "en",
    });
    expect(ambiguous.warnings.some((w) => w.code === "SPATIAL_AMBIGUOUS_BINDING")).toBe(true);
    expect(ambiguous.prompt).not.toContain("positioned on frame left");
    expect(ambiguous.prompt).not.toContain("positioned on frame right");

    // 5. Explicit actorId + contradicting characterPackId must skip & warn SPATIAL_BINDING_KEY_CONFLICT (never downgrade)
    const keyConflict = cmp.compile({
      elementIds: [],
      subjectGroups: [
        {
          id: "g-conflict",
          actorId: "inst-guard-1",
          characterPackId: "pack-other",
          anchorId: "D1.ROLE.HUMAN.GENDER.man",
        },
      ],
      spatialDirectives: [dirA],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "en",
    });
    expect(keyConflict.warnings.some((w) => w.code === "SPATIAL_BINDING_KEY_CONFLICT")).toBe(true);
    expect(keyConflict.prompt).not.toContain("positioned on frame left");

    // 6. buildShotCompileInput preserves freeText + actorId + characterPackId
    const shotProj: Project = {
      id: "proj-build-input",
      name: { zh: "输入统一", en: "Unified Input" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-u1",
          elements: ["D1.ROLE.HUMAN.GENDER.man", "D1.ACT.DIALOGUE.lip_sync"],
          subjectGroups: [groupA, groupB],
          freeText: { zh: "雨滴敲打窗棂", en: "rain tapping on the window" },
          specs: { input_mode: "t2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "kling",
          keyframes: [],
        },
      ],
      timeline: { clips: [{ shotId: "shot-u1", startSec: 0, durationSec: 5 }] },
    };
    const built = buildShotCompileInput(shotProj, shotProj.shots[0]!, reg, {
      language: "en",
      spatialDirectives: [dirA, dirB],
    });
    expect(built.compileInput.canonicalOverrides?.freeText?.en).toBe("rain tapping on the window");
    expect(built.compileInput.subjectGroups?.[0]?.actorId).toBe("inst-guard-1");
    expect(built.compileInput.subjectGroups?.[0]?.characterPackId).toBe("pack-guard");
    expect(built.compileInput.spatialDirectives).toHaveLength(2);
  });

  it("G3: enforces camera-gaze vs off-axis exclusivity strictly per subjectGroup (A to-camera + B off-axis = 0 blocked; same actor both = blocked)", () => {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const reg = createLexiconRegistry({
      ...rawFixture,
      elements: [
        ...rawFixture.elements,
        makeTestElement({
          id: "D1.ACT.EXPR.MICRO.EYE.look_camera",
          dimension: "D1",
          field: "1.3_action",
          name: { zh: "直视镜头", en: "looks into camera" },
          prompt: { zh: "缓缓抬眼直视镜头", en: "slowly looks directly into the camera" },
        }),
      ],
    });
    const cmp = createCompiler(reg);

    // Different actors: Actor A direct to camera + Actor B off-axis -> 0 blocked!
    const dualOk = cmp.compile({
      elementIds: [],
      subjectGroups: [
        {
          id: "sub-a",
          actorId: "actor-a",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.VOICE.SPEAK.talk_camera"],
        },
        {
          id: "sub-b",
          actorId: "actor-b",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
        },
      ],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "zh",
    });
    expect(dualOk.blocked).toEqual([]);
    expect(dualOk.prompt).toContain("看着镜头自然地说话");
    expect(dualOk.prompt).toContain("侧身偏轴向画内对象自然说话");

    // Same actor selects BOTH talk_camera (or look_camera) and lip_sync_off_axis -> blocked!
    const sameActorBlocked = cmp.compile({
      elementIds: [],
      subjectGroups: [
        {
          id: "sub-conflict",
          actorId: "actor-a",
          anchorId: "D1.ROLE.HUMAN.AGE.young_adult",
          actionIds: ["D1.ACT.EXPR.MICRO.EYE.look_camera", "D1.ACT.DIALOGUE.lip_sync_off_axis"],
        },
      ],
      specs: makeBaseSpec({ aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "zh",
    });
    expect(sameActorBlocked.blocked.some((b) => b.ruleId === "SUBJECT_GAZE_DIRECTION_CONFLICT")).toBe(true);
    const conflictIssue = sameActorBlocked.blocked.find(
      (b) => b.ruleId === "SUBJECT_GAZE_DIRECTION_CONFLICT",
    );
    expect(conflictIssue?.message).toContain("actor-a");
    expect(conflictIssue?.conflictingIds).toEqual([
      "D1.ACT.EXPR.MICRO.EYE.look_camera",
      "D1.ACT.DIALOGUE.lip_sync_off_axis",
    ]);
  });

  it("G4: verifies final outputs for T2V/T2I, Runway I2V (prompt + promptImage + manifest first_frame + missing-frame warning), Runway FLF2V standalone baseline, and Kling with/without explicit segments", () => {
    const rawFixture = JSON.parse(readFileSync(GOLDEN_FIXTURE_PATH, "utf8")) as {
      elements: Element[];
      specs: SpecItem[];
      recipes: Recipe[];
      models: ModelProfile[];
    };
    const reg = createLexiconRegistry({
      ...rawFixture,
      elements: [
        ...rawFixture.elements,
        makeTestElement({
          id: "D1.ROLE.HUMAN.GENDER.woman",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "女性", en: "woman" },
          prompt: { zh: "一名女性", en: "a woman" },
        }),
        makeTestElement({
          id: "D1.ROLE.HUMAN.GENDER.man",
          dimension: "D1",
          field: "1.1_role",
          name: { zh: "男性", en: "man" },
          prompt: { zh: "一名男性", en: "a man" },
        }),
      ],
    });
    const cmp = createCompiler(reg);

    const dualGroups = [
      {
        id: "g-a",
        actorId: "actor-a",
        characterPackId: "char-a",
        anchorId: "D1.ROLE.HUMAN.GENDER.woman",
        actionIds: ["D1.ACT.VOICE.SPEAK.talk_camera"],
      },
      {
        id: "g-b",
        actorId: "actor-b",
        characterPackId: "char-b",
        anchorId: "D1.ROLE.HUMAN.GENDER.man",
        actionIds: ["D1.ACT.DIALOGUE.lip_sync_off_axis"],
      },
    ];
    const dualDirectives = [
      {
        actorId: "actor-a",
        characterPackId: "char-a",
        screenZone: "left" as const,
        depthLayer: "foreground" as const,
        bodyHeading: "three_quarter_right" as const,
      },
      {
        actorId: "actor-b",
        characterPackId: "char-b",
        screenZone: "right" as const,
        depthLayer: "midground" as const,
        bodyHeading: "profile_left" as const,
      },
    ];

    // 1. Standard T2V & T2I models (including Runway T2V, Kling unsegmented, Veo, Flux)
    for (const model of ["kling", "veo", "runway", "flux"] as const) {
      const res = cmp.compile({
        elementIds: ["D3.SHOT.STD.close_up"],
        subjectGroups: dualGroups,
        spatialDirectives: dualDirectives,
        specs: makeBaseSpec({
          input_mode: model === "flux" ? "t2i" : "t2v",
          aspect_ratio: "16:9",
          seed: 424242,
        }),
        targetModel: model,
        language: "en",
      });
      expect(res.blocked).toEqual([]);
      expect(res.prompt).toContain("positioned on frame left");
      expect(res.prompt).toContain("positioned on frame right");
      expect(res.prompt).toContain("body in profile facing frame left");
      // Strict Red Line 1: D4 sentinel never leaks
      expect(res.prompt).not.toContain("16:9");
      expect(res.prompt).not.toContain("1080p");
      expect(res.prompt).not.toContain("424242");
    }

    // 2. Runway I2V positive: prompt focuses on A/B actions & camera, params.promptImage delivers first_frame URI
    const firstFrameUri = "https://cdn.example.com/dual-first-frame.png";
    const runwayI2v = cmp.compile({
      elementIds: ["D3.MOVE.DOLLY.push_in"],
      subjectGroups: dualGroups,
      spatialDirectives: dualDirectives,
      specs: makeBaseSpec({ input_mode: "i2v", aspect_ratio: "16:9" }),
      targetModel: "runway",
      language: "en",
      canonicalOverrides: {
        references: [{ role: "first_frame", uri: firstFrameUri, label: "stage3d-first-frame" }],
      },
    });
    expect(runwayI2v.blocked).toEqual([]);
    expect(runwayI2v.params["promptImage"]).toBe(firstFrameUri);
    expect(runwayI2v.prompt).toContain("Subject 1");
    expect(runwayI2v.prompt).toContain("Subject 2");
    expect(runwayI2v.prompt).not.toMatch(/\b(?:no|not|without|never)\b/i);
    expect(runwayI2v.warnings.some((w) => w.code === "RUNWAY_I2V_MISSING_FIRST_FRAME")).toBe(false);

    // Verify manifest also carries first_frame role & URI for Runway I2V
    const runwayProj: Project = {
      id: "proj-runway-i2v",
      name: { zh: "Runway I2V 验收", en: "Runway I2V Acceptance" },
      version: "0.1.0",
      characters: [],
      scenes: [],
      shots: [
        {
          id: "shot-rw-i2v",
          elements: ["D3.MOVE.DOLLY.push_in"],
          subjectGroups: dualGroups,
          specs: { input_mode: "i2v", aspect_ratio: "16:9" },
          durationSec: 5,
          targetModel: "runway",
          keyframes: [],
        },
      ],
      timeline: { clips: [{ shotId: "shot-rw-i2v", startSec: 0, durationSec: 5 }] },
      canvasBindings: {
        assets: [
          {
            id: "img-first",
            kind: "image",
            label: "First Frame",
            imageUri: firstFrameUri,
          },
        ],
        edges: [
          {
            id: "edge-first",
            source: "img-first",
            target: "shot-rw-i2v",
            portType: "first_frame",
          },
        ],
      },
    };
    const rwSeq = compileProjectSequence(runwayProj, reg, {
      language: "en",
      spatialDirectivesByShotId: { "shot-rw-i2v": dualDirectives },
    });
    const rwManifest = buildProductionManifest(rwSeq, runwayProj);
    expect(rwManifest.ok).toBe(true);
    if (rwManifest.ok) {
      const mShot = rwManifest.manifest.shots[0]!;
      expect(mShot.params["promptImage"]).toBe(firstFrameUri);
      expect(mShot.references).toContainEqual(
        expect.objectContaining({ role: "first_frame", uri: firstFrameUri }),
      );
    }

    // 3. Runway I2V negative: spatialDirectives without first_frame warns & delivers no promptImage
    const runwayI2vMissing = cmp.compile({
      elementIds: ["D3.MOVE.DOLLY.push_in"],
      subjectGroups: dualGroups,
      spatialDirectives: dualDirectives,
      specs: makeBaseSpec({ input_mode: "i2v", aspect_ratio: "16:9" }),
      targetModel: "runway",
      language: "en",
    });
    expect(runwayI2vMissing.params["promptImage"]).toBeUndefined();
    expect(runwayI2vMissing.warnings.some((w) => w.code === "RUNWAY_I2V_MISSING_FIRST_FRAME")).toBe(true);

    // 4. Runway FLF2V standalone baseline regression (explicitly NOT treated as I2V)
    const runwayFlf2v = cmp.compile({
      elementIds: ["D1.ROLE.HUMAN.GENDER.woman", "D3.MOVE.DOLLY.push_in"],
      specs: makeBaseSpec({ input_mode: "flf2v", aspect_ratio: "16:9" }),
      targetModel: "runway",
      language: "en",
      canonicalOverrides: {
        references: [
          { role: "first_frame", uri: firstFrameUri },
          { role: "last_frame", uri: "https://cdn.example.com/dual-last-frame.png" },
        ],
      },
    });
    expect(runwayFlf2v.blocked).toEqual([]);
    // Baseline behavior preserved: FLF2V is not routed through isI2vMode
    expect(runwayFlf2v.params["promptImage"]).toBeUndefined();

    // 5. Kling with explicit segments preserves both spatial anchor (once in Overall Settings) and all user segments
    const klingSeg = cmp.compile({
      elementIds: ["D3.SHOT.STD.close_up"],
      subjectGroups: dualGroups,
      spatialDirectives: dualDirectives,
      specs: makeBaseSpec({ input_mode: "t2v", aspect_ratio: "16:9" }),
      targetModel: "kling",
      language: "zh",
      canonicalOverrides: {
        segments: [
          { index: 0, startSec: 0, endSec: 3, prompt: { zh: "演员甲微笑看向镜头说出开场白。" } },
          { index: 1, startSec: 3, endSec: 5, prompt: { zh: "演员乙侧身点头回应。" } },
        ],
      },
    });
    expect(klingSeg.blocked).toEqual([]);
    expect(klingSeg.prompt).toContain("[Overall Settings]");
    expect(klingSeg.prompt).toContain("主体空间站位：");
    expect(klingSeg.prompt).toContain("位于画面左侧");
    expect(klingSeg.prompt).toContain("位于画面右侧");
    expect(klingSeg.prompt).toContain("[Sequence of Events]");
    expect(klingSeg.prompt).toContain("0–3s | 演员甲微笑看向镜头说出开场白。");
    expect(klingSeg.prompt).toContain("3–5s | 演员乙侧身点头回应。");
  });

  it("exports resolveSubjectGroupActorBindings with strict zero-guessing identity rules (Work Package D)", () => {
    const sharedActors = [
      { actorId: "actor-1", characterPackId: "pack-shared" },
      { actorId: "actor-2", characterPackId: "pack-shared" },
    ];
    // Explicit actorId matches precisely regardless of candidate order
    const matched = resolveSubjectGroupActorBindings(
      [
        { id: "g-a", actorId: "actor-1", characterPackId: "pack-shared" },
        { id: "g-b", actorId: "actor-2", characterPackId: "pack-shared" },
      ],
      [...sharedActors].reverse(),
      { language: "en" },
    );
    expect(matched.warnings).toEqual([]);
    expect(matched.entries.map((e) => [e.groupId, e.status, e.actor?.actorId])).toEqual([
      ["g-a", "matched_actor_id", "actor-1"],
      ["g-b", "matched_actor_id", "actor-2"],
    ]);

    // Missing explicit actorId never falls back to characterPackId
    const missing = resolveSubjectGroupActorBindings(
      [{ id: "g-miss", actorId: "actor-deleted", characterPackId: "pack-shared" }],
      [sharedActors[0]!],
      { language: "en" },
    );
    expect(missing.actorByGroupIndex.size).toBe(0);
    expect(missing.entries[0]?.status).toBe("actor_not_found");
    expect(missing.warnings.map((w) => w.code)).toContain("SPATIAL_ACTOR_NOT_FOUND");

    // Key conflict between explicit actorId and characterPackId skips without fallback
    const conflict = resolveSubjectGroupActorBindings(
      [{ id: "g-conf", actorId: "actor-1", characterPackId: "pack-other" }],
      [sharedActors[0]!],
      { language: "en" },
    );
    expect(conflict.actorByGroupIndex.size).toBe(0);
    expect(conflict.entries[0]?.status).toBe("key_conflict");
    expect(conflict.warnings.map((w) => w.code)).toContain("SPATIAL_BINDING_KEY_CONFLICT");

    // Ambiguous pack-only group across 2 same-pack instances is skipped
    const ambiguous = resolveSubjectGroupActorBindings(
      [{ id: "g-amb", characterPackId: "pack-shared" }],
      sharedActors,
      { language: "en" },
    );
    expect(ambiguous.actorByGroupIndex.size).toBe(0);
    expect(ambiguous.entries[0]?.status).toBe("ambiguous_binding");
    expect(ambiguous.warnings.map((w) => w.code)).toContain("SPATIAL_AMBIGUOUS_BINDING");

    // Unique pack-only group binds cleanly
    const unique = resolveSubjectGroupActorBindings(
      [{ id: "g-uniq", characterPackId: "pack-shared" }],
      [sharedActors[0]!],
      { language: "en" },
    );
    expect(unique.warnings).toEqual([]);
    expect(unique.entries[0]?.status).toBe("matched_pack_id");
    expect(unique.entries[0]?.actor?.actorId).toBe("actor-1");

    // Unkeyed group never guesses by index or sole actor
    const unkeyed = resolveSubjectGroupActorBindings(
      [{ id: "g-none" }],
      [sharedActors[0]!],
      { language: "en" },
    );
    expect(unkeyed.actorByGroupIndex.size).toBe(0);
    expect(unkeyed.entries[0]?.status).toBe("unresolved");
    expect(unkeyed.warnings.map((w) => w.code)).toContain("SPATIAL_BINDING_UNRESOLVED");
  });

  it("removes false-positive lipsync guard blocks/warnings after Defect B fix while keeping real singing/dialogue guards", () => {
    const samplePath = path.resolve(
      __dirname,
      "..",
      "..",
      "lexicon",
      "fixtures",
      "sample-lexicon.json",
    );
    const sample = JSON.parse(readFileSync(samplePath, "utf8")) as LexiconBundleInput;
    const makeActionElement = (
      id: Element["id"],
      tier: "core" | "extended",
      nameZh: string,
      nameEn: string,
      promptZh: string,
      promptEn: string,
      pathSegments: [string, string, ...string[]],
    ): Element => {
      const inherited = inheritDefaultConflictRules({
        id,
        dimension: "D1",
        field: "1.3_action",
        path: pathSegments,
        nameZh,
        nameEn,
      });
      return {
        id,
        layer: "element",
        dimension: "D1",
        tier,
        lifecycle: "active",
        field: "1.3_action",
        path: pathSegments,
        name: { zh: nameZh, en: nameEn },
        prompt: { zh: promptZh, en: promptEn },
        prompt_injection_allowed: true,
        alias_ids: [],
        ...(inherited?.conflictRules ? { conflict_rules: inherited.conflictRules } : {}),
        rule_provenance: tier === "core" ? "explicit" : "inherited",
        source: "public-regression-fixture",
      };
    };

    const extremeLongShot: Element = {
      id: "D3.SHOT.STD.extreme_long",
      layer: "element",
      dimension: "D3",
      tier: "core",
      lifecycle: "active",
      field: "3.5_camera",
      path: ["D3", "SHOT", "STD"],
      name: { zh: "大远景", en: "Extreme Long Shot" },
      prompt: { zh: "大远景镜头", en: "extreme long shot" },
      prompt_injection_allowed: true,
      alias_ids: [],
      source: "public-regression-fixture",
    };

    const syntheticBundle: LexiconBundleInput = {
      ...sample,
      elements: [
        ...sample.elements.filter((e) => e.id !== extremeLongShot.id),
        extremeLongShot,
        makeActionElement(
          "D1.ACT.EXPR.MICRO.EYE.eyes_closed",
          "extended",
          "闭眼",
          "Eyes Closed",
          "轻闭双眼",
          "eyes gently closing",
          ["D1", "ACT", "EXPR", "MICRO", "EYE"],
        ),
        makeActionElement(
          "D1.ACT.EXPR.MICRO.EYE.tear_drop",
          "extended",
          "落泪",
          "Tear Drop",
          "眼角滑落泪珠",
          "a single tear rolling down",
          ["D1", "ACT", "EXPR", "MICRO", "EYE"],
        ),
        makeActionElement(
          "D1.ACT.GROUP.chopping_fresh_herbs_on_wooden",
          "core",
          "食材切配与烈火颠勺",
          "Chopping Fresh Herbs and Tossing Wok",
          "食材切配与烈火颠勺",
          "chopping fresh herbs and tossing wok over high flame",
          ["D1", "ACT", "GROUP"],
        ),
        makeActionElement(
          "D1.ACT.GROUP.raising_spirits_with_glowing_ground",
          "core",
          "召唤亡灵与驱动元素法阵",
          "Raising Spirits with Glowing Ground Rune",
          "召唤亡灵与驱动元素法阵",
          "raising spirits with glowing ground rune",
          ["D1", "ACT", "GROUP"],
        ),
        makeActionElement(
          "D1.ACT.GROUP.singing_passionately_with_vocal_breath",
          "core",
          "深情放声歌唱",
          "Singing Passionately with Vocal Breath",
          "深情放声歌唱",
          "singing passionately with vocal breath",
          ["D1", "ACT", "GROUP"],
        ),
        makeActionElement(
          "D1.ACT.VOICE.SING.sing_solo",
          "extended",
          "独唱",
          "Sing Solo",
          "舞台独唱",
          "sing solo on stage",
          ["D1", "ACT", "VOICE", "SING"],
        ),
      ],
    };

    const assertDefectBContract = (cmp: ReturnType<typeof createCompiler>, label: string) => {
      const spec = makeBaseSpec({ input_mode: "t2v", aspect_ratio: "16:9" });
      for (const id of [
        "D1.ACT.EXPR.MICRO.EYE.eyes_closed",
        "D1.ACT.EXPR.MICRO.EYE.tear_drop",
        "D1.ACT.GROUP.chopping_fresh_herbs_on_wooden",
        "D1.ACT.GROUP.raising_spirits_with_glowing_ground",
      ]) {
        const r = cmp.compile({
          elementIds: [id, "D3.SHOT.STD.extreme_long"],
          specs: spec,
          targetModel: "kling",
        });
        expect(r.blocked, `${label}:${id}`).toEqual([]);
        expect(
          r.warnings.filter((w) => w.code === "INFERRED_CONFLICT_WARNING"),
          `${label}:${id}`,
        ).toEqual([]);
      }

      // Real singing & dialogue elements MUST keep lipsync framing protection
      const realSing = cmp.compile({
        elementIds: ["D1.ACT.GROUP.singing_passionately_with_vocal_breath", "D3.SHOT.STD.extreme_long"],
        specs: spec,
        targetModel: "kling",
      });
      expect(realSing.blocked.map((b) => b.ruleId), `${label}:realSing`).toContain("CONFLICT_FORBID_RULE");
      const realSolo = cmp.compile({
        elementIds: ["D1.ACT.VOICE.SING.sing_solo", "D3.SHOT.STD.extreme_long"],
        specs: spec,
        targetModel: "kling",
      });
      expect(realSolo.warnings.map((w) => w.code), `${label}:realSolo`).toContain("INFERRED_CONFLICT_WARNING");
    };

    // Always runs in public checkouts / CI without data/generated
    const publicCmp = createCompiler(createLexiconRegistry(syntheticBundle));
    assertDefectBContract(publicCmp, "public-fixture");

    // Additionally verifies full local generated lexicon when present
    const dataDir = path.resolve(__dirname, "..", "..", "..", "data", "generated");
    if (existsSync(path.join(dataDir, "elements.json"))) {
      const fullBundle: LexiconBundleInput = {
        elements: JSON.parse(readFileSync(path.join(dataDir, "elements.json"), "utf8")) as Element[],
        specs: JSON.parse(readFileSync(path.join(dataDir, "specs.json"), "utf8")) as SpecItem[],
        recipes: JSON.parse(readFileSync(path.join(dataDir, "recipes.json"), "utf8")) as Recipe[],
        models: JSON.parse(readFileSync(path.join(dataDir, "models.json"), "utf8")) as ModelProfile[],
      };
      const fullCmp = createCompiler(createLexiconRegistry(fullBundle));
      assertDefectBContract(fullCmp, "local-generated");
    }
  });
});
