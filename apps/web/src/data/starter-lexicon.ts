import {
  SPATIAL_DIALOGUE_BASE_ELEMENTS,
  validateLexiconIntegrity,
  type LexiconBundleInput,
} from "@zsx/lexicon";
import sampleLexiconFixture from "@zsx/lexicon/fixtures/sample-lexicon.json" with { type: "json" };
import {
  ElementSchema,
  ModelProfileSchema,
  RecipeSchema,
  SpecItemSchema,
  type Element,
  type ModelProfile,
  type Recipe,
  type SpecItem,
  type TargetModelId,
} from "@zsx/spec";
import {
  buildLexiconMetadataWithReference,
  createLexiconReference,
  type BuildLexiconMetadataOptions,
  type LexiconMetadata,
  type LexiconReferenceIds,
  type LexiconSourceKind as SharedLexiconSourceKind,
} from "../utils/lexicon-info.js";

export interface ModelCatalogEntry {
  readonly id: TargetModelId;
  readonly group: "video" | "image";
  readonly labelZh: string;
  readonly labelEn: string;
  readonly brandZh: string;
  readonly brandEn: string;
}

export const MODEL_CATALOG: readonly ModelCatalogEntry[] = [
  // 10 Video Models
  { id: "kling", group: "video", labelZh: "可灵 4.0", labelEn: "Kling 4.0", brandZh: "可灵", brandEn: "Kling" },
  { id: "seedance", group: "video", labelZh: "即梦 2.5", labelEn: "Seedance 2.5", brandZh: "即梦", brandEn: "Seedance" },
  { id: "hailuo", group: "video", labelZh: "海螺 H3", labelEn: "Hailuo H3", brandZh: "海螺", brandEn: "Hailuo" },
  { id: "vidu", group: "video", labelZh: "Vidu Q3", labelEn: "Vidu Q3", brandZh: "Vidu", brandEn: "Vidu" },
  { id: "wan", group: "video", labelZh: "通义万相 3.0", labelEn: "Wan 3.0", brandZh: "通义万相", brandEn: "Wan" },
  { id: "pixverse", group: "video", labelZh: "PixVerse V6-max", labelEn: "PixVerse V6-max", brandZh: "PixVerse", brandEn: "PixVerse" },
  { id: "veo", group: "video", labelZh: "Veo 3.1", labelEn: "Veo 3.1", brandZh: "Veo", brandEn: "Veo" },
  { id: "runway", group: "video", labelZh: "Runway Gen-4.5", labelEn: "Runway Gen-4.5", brandZh: "Runway", brandEn: "Runway" },
  { id: "luma", group: "video", labelZh: "Luma Ray-3.2", labelEn: "Luma Ray-3.2", brandZh: "Luma", brandEn: "Luma" },
  { id: "pika", group: "video", labelZh: "Pika H3", labelEn: "Pika H3", brandZh: "Pika", brandEn: "Pika" },
  // 6 Image Models
  { id: "midjourney", group: "image", labelZh: "Midjourney v7", labelEn: "Midjourney v7", brandZh: "Midjourney", brandEn: "Midjourney" },
  { id: "seedream", group: "image", labelZh: "即梦图片 4.0", labelEn: "Seedream 4.0", brandZh: "即梦图片", brandEn: "Seedream" },
  { id: "nano_banana", group: "image", labelZh: "Nano Banana 2.0", labelEn: "Nano Banana 2.0", brandZh: "Nano Banana", brandEn: "Nano Banana" },
  { id: "gpt_image", group: "image", labelZh: "GPT Image 1.5", labelEn: "GPT Image 1.5", brandZh: "GPT Image", brandEn: "GPT Image" },
  { id: "flux", group: "image", labelZh: "Flux Pro 1.1", labelEn: "Flux Pro 1.1", brandZh: "Flux Pro", brandEn: "Flux Pro" },
  { id: "qwen_image", group: "image", labelZh: "千问图像", labelEn: "Qwen Image", brandZh: "千问图像", brandEn: "Qwen Image" },
];

export const CAT_SNOW_NIGHT_PRESET_ELEMENTS: readonly string[] = [
  "D1.ROLE.ANIMAL.cat_orange",
  "D1.ACT.LOCOMOTION.trot_and_look_back",
  "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
  "D2.TIME.NIGHT.light_snow",
  "D3.ANGLE.VERT.low",
  "D3.MOVE.DOLLY.push_in",
  "D3.LIGHT.PRACTICAL.lantern_warm",
  "SND.AMB.SNOW_CHIME",
];

const ALL_MODEL_SUPPORT_PROMPT: Record<string, "native" | "prompt" | "prompt-weak" | "unsupported"> = {
  kling: "prompt",
  seedance: "prompt",
  hailuo: "prompt",
  vidu: "prompt",
  wan: "prompt",
  pixverse: "prompt",
  veo: "prompt",
  runway: "prompt",
  luma: "prompt",
  pika: "prompt",
  midjourney: "prompt",
  seedream: "prompt",
  nano_banana: "prompt",
  gpt_image: "prompt",
  flux: "prompt",
  qwen_image: "prompt",
};

function inferElementDimension(id: string): Element["dimension"] {
  if (id.startsWith("D1.")) return "D1";
  if (id.startsWith("D2.")) return "D2";
  if (id.startsWith("D3.")) return "D3";
  return "SND";
}

function makeElement(
  el: Omit<Element, "layer" | "dimension" | "prompt_injection_allowed" | "lifecycle" | "version"> & {
    readonly dimension?: Element["dimension"];
    readonly lifecycle?: Element["lifecycle"];
  },
): Element {
  return {
    layer: "element",
    dimension: el.dimension ?? inferElementDimension(el.id),
    prompt_injection_allowed: true,
    lifecycle: el.lifecycle ?? "active",
    version: "0.1.0",
    ...el,
  };
}

function makeSpec(
  spec: Omit<SpecItem, "layer" | "dimension" | "prompt_injection_allowed" | "lifecycle" | "version">,
): SpecItem {
  return {
    layer: "spec",
    dimension: "D4",
    prompt_injection_allowed: false,
    lifecycle: "active",
    version: "0.1.0",
    ...spec,
  };
}

function makeModel(
  model: Omit<ModelProfile, "lifecycle" | "versions" | "negativePolicy" | "nativeCapabilities"> & {
    readonly defaultVersion: string;
    readonly negativePolicy?: ModelProfile["negativePolicy"];
    readonly nativeCapabilities?: ModelProfile["nativeCapabilities"];
  },
): ModelProfile {
  return {
    id: model.id,
    modality: model.modality,
    vendor: model.vendor,
    name: model.name,
    lifecycle: "active",
    versions: [{ version: model.defaultVersion, lifecycle: "active", isDefault: true }],
    language: model.language,
    maxLength: model.maxLength,
    negativePolicy: model.negativePolicy ?? {
      mode: "dedicated_field",
      fieldName: "negative_prompt",
    },
    nativeCapabilities: model.nativeCapabilities ?? {
      cameraControl: true,
      audioSync: model.modality !== "image",
      referenceAssets: true,
    },
    ...(model.constraints ? { constraints: model.constraints } : {}),
    ...(model.promptStructure ? { promptStructure: model.promptStructure } : {}),
  };
}

const STARTER_ELEMENTS: Element[] = [
  // 古镇雪夜橘猫核心 8 要素
  makeElement({
    id: "D1.ROLE.ANIMAL.cat_orange",
    alias_ids: ["ELM_CAT_ORANGE"],
    field: "1.1_role",
    path: ["人物和表演", "角色", "动物", "猫"],
    name: { zh: "橘猫（红围巾）", en: "Orange tabby cat (red scarf)" },
    prompt: {
      zh: "一只戴着红色针织围巾的橘猫",
      en: "exactly one orange tabby cat wearing a red knitted scarf",
    },
    support: { ...ALL_MODEL_SUPPORT_PROMPT, kling: "native", veo: "prompt" },
    overrides: {
      kling: { prompt: "一只戴着红色针织围巾的橘猫，毛发蓬松清晰" },
      midjourney: { prompt: "an orange tabby cat wearing a cozy red knitted scarf" },
    },
    tier: "core",
  }),
  makeElement({
    id: "D1.ACT.LOCOMOTION.trot_and_look_back",
    field: "1.3_action",
    path: ["人物和表演", "动作", "位移", "小跑回头"],
    name: { zh: "小跑并回头", en: "Trot and look back" },
    prompt: {
      zh: "沿着积雪石板路向前小跑，随后停下转头回望镜头",
      en: "trots forward along the snowy stone pavement, then stops and turns its head to look back into the lens",
    },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      midjourney: "prompt-weak",
      flux: "prompt-weak",
    },
    tier: "core",
  }),
  makeElement({
    id: "D2.SCENE.CN_OLD_TOWN.stone_alley_lanterns",
    field: "2.1_scene",
    path: ["世界和时空", "场景", "古镇", "石板小巷"],
    name: { zh: "江南古镇石板巷", en: "Old town stone alley with lanterns" },
    prompt: {
      zh: "江南古镇窄石板小巷，两侧白墙黛瓦挂满红灯笼",
      en: "a narrow stone-paved alley in an old Chinese Jiangnan town with glowing red paper lanterns along both walls",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D2.TIME.NIGHT.light_snow",
    field: "2.3_time",
    path: ["世界和时空", "时空与天气", "雪夜"],
    name: { zh: "雪夜飘雪", en: "Snowy night" },
    prompt: {
      zh: "静谧雪夜，大雪纷飞缓缓飘落",
      en: "on a quiet snowy night with soft snowflakes drifting down",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D3.ANGLE.VERT.low",
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "机位高度", "低机位"],
    name: { zh: "低机位", en: "Low angle" },
    prompt: { zh: "低机位贴地视角", en: "low-angle eye-level to the ground" },
    support: { ...ALL_MODEL_SUPPORT_PROMPT, luma: "native", kling: "native" },
    api_param_bindings: { luma: "low_angle", kling: "pitch_down" },
    tier: "core",
  }),
  makeElement({
    id: "D3.ANGLE.VERT.eye_level",
    alias_ids: ["AV.ANGLE.VERT.eye_level"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "机位高度", "平视"],
    name: { zh: "平视", en: "Eye-level shot" },
    prompt: { zh: "平视机位，与人物视线齐平", en: "eye-level shot, camera level with the subject's eyes" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D3.ANGLE.VERT.high",
    alias_ids: ["AV.ANGLE.VERT.high"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "机位高度", "俯拍"],
    name: { zh: "俯拍", en: "High angle" },
    prompt: { zh: "俯拍，镜头从上往下看人物，显得渺小", en: "high-angle shot looking down on the subject, making them feel small" },
    support: { ...ALL_MODEL_SUPPORT_PROMPT, luma: "native" },
    api_param_bindings: { luma: "high_angle" },
    tier: "extended",
  }),
  makeElement({
    id: "D3.MOVE.DOLLY.push_in",
    alias_ids: ["ELM_3_5_001"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "推镜头"],
    name: { zh: "缓推镜头", en: "Slow dolly push-in" },
    prompt: { zh: "极缓慢推镜头接近主体", en: "very slow dolly push-in toward the subject" },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      kling: "native",
      hailuo: "native",
      runway: "native",
      luma: "native",
      midjourney: "unsupported",
      flux: "unsupported",
      seedream: "unsupported",
      nano_banana: "unsupported",
      gpt_image: "unsupported",
      qwen_image: "unsupported",
    },
    api_param_bindings: { kling: "forward_up", hailuo: "[Push in]", runway: "dolly_in", luma: "push_in" },
    overrides: { kling: { prompt: "镜头极缓慢向前推进" } },
    tier: "core",
  }),
  makeElement({
    id: "D3.LIGHT.PRACTICAL.lantern_warm",
    field: "3.3_lighting",
    path: ["美学与视听", "光线", "实景光源", "暖橙灯笼光"],
    name: { zh: "暖橙灯笼冷暖对比光", en: "Warm lantern vs cool night light" },
    prompt: {
      zh: "暖橙灯笼光与冷蓝夜色形成冷暖对比，柔焦逆光勾出猫毛轮廓",
      en: "warm orange lantern glow contrasting with cool blue night ambient light, soft rim backlight outlining the fur",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "SND.AMB.SNOW_CHIME",
    field: "A.1_ambience",
    path: ["声音", "环境音", "雪夜风铃"],
    name: { zh: "雪落脚步与风铃声", en: "Snow footsteps & wind chime" },
    prompt: {
      zh: "轻柔踩雪脚步声、微风拂过铜风铃清脆余响，无背景音乐",
      en: "soft footsteps crunching on fresh snow and a gentle distant brass wind chime, no background music",
    },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      kling: "native",
      veo: "native",
      seedance: "native",
      vidu: "native",
      runway: "unsupported",
      luma: "unsupported",
      midjourney: "unsupported",
      flux: "unsupported",
      seedream: "unsupported",
      nano_banana: "unsupported",
      gpt_image: "unsupported",
      qwen_image: "unsupported",
    },
    tier: "core",
  }),
  // 额外精选要素（覆盖人物、口型、景别、运镜互斥与光影互斥）
  makeElement({
    id: "D1.ROLE.HUMAN.GENDER.man",
    field: "1.1_role",
    path: ["人物和表演", "角色", "人类", "性别"],
    name: { zh: "男性", en: "man" },
    prompt: { zh: "一个男人", en: "a man" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D1.ROLE.HUMAN.GENDER.woman",
    field: "1.1_role",
    path: ["人物和表演", "角色", "人类", "性别"],
    name: { zh: "女性", en: "woman" },
    prompt: { zh: "一个女人", en: "a woman" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D1.ROLE.HUMAN.JOB_FOOD.barista",
    field: "1.1_role",
    path: ["人物和表演", "角色", "人类", "职业·餐饮"],
    name: { zh: "咖啡师", en: "barista" },
    prompt: { zh: "一位系着围裙的咖啡师", en: "a barista in an apron" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D1.ROLE.HUMAN.AGE.young_adult",
    alias_ids: ["ELM_1_1_005"],
    field: "1.1_role",
    path: ["人物和表演", "角色", "人类", "年龄段"],
    name: { zh: "青年角色 (18-25岁)", en: "Young adult (18-25)" },
    prompt: {
      zh: "一位二十出头的东亚青年",
      en: "a young East Asian adult in their early twenties",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  ...SPATIAL_DIALOGUE_BASE_ELEMENTS,
  makeElement({
    id: "D1.ACT.FX.time_freeze",
    field: "1.3_action",
    path: ["人物和表演", "动作", "特效动作", "时间冻结"],
    name: { zh: "时间冻结", en: "Time freeze" },
    prompt: {
      zh: "周遭飞雪与水滴在空中时间冻结静止",
      en: "surrounding snowflakes and droplets suspended in a time-freeze state",
    },
    support: { ...ALL_MODEL_SUPPORT_PROMPT, kling: "native", pika: "native" },
    tier: "extended",
  }),
  makeElement({
    id: "D3.SHOT.STD.close_up",
    alias_ids: ["ELM_3_5_007"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "景别", "特写"],
    name: { zh: "特写镜头", en: "Close-up shot" },
    prompt: { zh: "面部特写景别", en: "intimate close-up framing" },
    support: { ...ALL_MODEL_SUPPORT_PROMPT, kling: "native", veo: "native" },
    tier: "core",
  }),
  makeElement({
    id: "D3.SHOT.STD.medium",
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "景别", "中景"],
    name: { zh: "中景镜头", en: "Medium shot" },
    prompt: { zh: "中景构图", en: "medium shot framing" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D3.SHOT.FRAMING.two_shot",
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "构图", "双人镜头"],
    name: { zh: "双人镜头", en: "two shot" },
    prompt: {
      zh: "双人镜头，两人同框面对面",
      en: "two-shot, both characters sharing the frame facing each other",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "extended",
  }),
  makeElement({
    id: "D3.SHOT.STD.full",
    alias_ids: ["AV.SHOT.STD.full"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "景别", "全景"],
    name: { zh: "全景", en: "Full shot (FS)" },
    prompt: {
      zh: "全景，人物从头到脚完整入画，可见周围环境",
      en: "full shot, the character framed head to toe with the setting visible",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D3.SHOT.STD.long",
    alias_ids: ["AV.SHOT.STD.long"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "景别", "远景"],
    name: { zh: "远景", en: "Long shot / wide shot (LS/WS)" },
    prompt: {
      zh: "远景，人物只占画面很小位置，环境为主",
      en: "wide shot, subject small in frame, surroundings dominate",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D3.SHOT.STD.extreme_long",
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "景别", "大远景"],
    name: { zh: "大远景", en: "Extreme long shot" },
    prompt: { zh: "大远景宏阔构图", en: "extreme long wide establishing shot" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "extended",
  }),
  makeElement({
    id: "D3.MOVE.STATIC.locked",
    alias_ids: ["ELM_3_5_013"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "固定机位"],
    name: { zh: "固定镜头", en: "Static locked camera" },
    prompt: { zh: "三脚架完全固定机位", en: "completely static locked-off tripod camera" },
    support: { ...ALL_MODEL_SUPPORT_PROMPT, kling: "native", seedance: "native" },
    tier: "core",
  }),
  makeElement({
    id: "D3.MOVE.DOLLY.pull_out",
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "拉镜头"],
    name: { zh: "缓拉镜头", en: "Slow dolly pull-out" },
    prompt: { zh: "镜头平稳向后拉远", en: "smooth slow dolly pull-out revealing surroundings" },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      kling: "native",
      midjourney: "unsupported",
      flux: "unsupported",
    },
    tier: "core",
  }),
  makeElement({
    id: "D3.MOVE.ORBIT.arc_left",
    alias_ids: ["AV.MOVE.ORBIT.arc_left"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "左弧绕"],
    name: { zh: "左弧绕", en: "Arc left" },
    prompt: {
      zh: "镜头以人物为中心向左弧形移动约九十度",
      en: "the camera arcs left about 90 degrees around the subject",
    },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      kling: "native",
      pixverse: "native",
      luma: "native",
      midjourney: "unsupported",
      flux: "unsupported",
      seedream: "unsupported",
      nano_banana: "unsupported",
      gpt_image: "unsupported",
      qwen_image: "unsupported",
    },
    api_param_bindings: { luma: "orbit_left", pixverse: "pan_left" },
    conflict_rules: { FORBID: ["D3.MOVE.STATIC.locked"] },
    tier: "core",
  }),
  makeElement({
    id: "D3.MOVE.VERT.crane_up",
    alias_ids: ["AV.MOVE.VERT.crane_up"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "摇臂升"],
    name: { zh: "摇臂升", en: "Crane up / boom up" },
    prompt: {
      zh: "摇臂镜头从低处升起，越过人物头顶看到远方",
      en: "crane shot rising from low, sweeping over the character to the vista beyond",
    },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      kling: "native",
      pixverse: "native",
      luma: "native",
      midjourney: "unsupported",
      flux: "unsupported",
      seedream: "unsupported",
      nano_banana: "unsupported",
      gpt_image: "unsupported",
      qwen_image: "unsupported",
    },
    api_param_bindings: { pixverse: "crane_up", luma: "crane_up" },
    conflict_rules: { FORBID: ["D3.MOVE.STATIC.locked"] },
    tier: "core",
  }),
  makeElement({
    id: "D3.MOVE.ZOOM.dolly_zoom_in",
    alias_ids: ["AV.MOVE.ZOOM.dolly_zoom_in"],
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "希区柯克变焦(推)"],
    name: { zh: "希区柯克变焦(推)", en: "Dolly zoom / vertigo effect (in)" },
    prompt: {
      zh: "希区柯克变焦：人物大小不变，背景向后急剧拉伸",
      en: "dolly zoom vertigo effect: the subject stays the same size while the background stretches away",
    },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      pixverse: "native",
      luma: "native",
      midjourney: "unsupported",
      flux: "unsupported",
      seedream: "unsupported",
      nano_banana: "unsupported",
      gpt_image: "unsupported",
      qwen_image: "unsupported",
    },
    api_param_bindings: { pixverse: "hitchcock", luma: "dolly_zoom" },
    conflict_rules: { FORBID: ["D3.MOVE.STATIC.locked"] },
    tier: "core",
  }),
  makeElement({
    id: "D3.MOVE.ORBIT.360",
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "360度环绕"],
    name: { zh: "360度环绕运镜", en: "360 orbit camera" },
    prompt: { zh: "镜头围绕主体平稳360度环绕", en: "smooth 360-degree orbital camera around subject" },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      luma: "native",
      hailuo: "native",
      midjourney: "unsupported",
    },
    tier: "extended",
  }),
  makeElement({
    id: "D3.MOVE.FPV.fpv",
    field: "3.5_camera",
    path: ["美学与视听", "镜头", "运镜", "穿越机FPV"],
    name: { zh: "FPV 穿越机俯冲", en: "FPV drone flythrough" },
    prompt: { zh: "高速FPV穿越机视角穿行", en: "fast dynamic FPV drone flythrough camera" },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      veo: "prompt-weak",
      midjourney: "unsupported",
    },
    tier: "extended",
  }),
  makeElement({
    id: "D3.LIGHT.QUALITY.soft",
    field: "3.3_lighting",
    path: ["美学与视听", "光线", "光质", "柔光"],
    name: { zh: "柔焦漫射光", en: "Soft diffused light" },
    prompt: { zh: "柔和漫射自然光", en: "soft diffused studio-grade light" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "D3.LIGHT.SUN.noon_hard",
    field: "3.3_lighting",
    path: ["美学与视听", "光线", "日光", "正午硬光"],
    name: { zh: "正午烈日硬光", en: "Noon hard sunlight" },
    prompt: { zh: "正午直射烈日硬光与锐利阴影", en: "harsh midday sunlight casting crisp hard shadows" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "extended",
  }),
  makeElement({
    id: "D3.LIGHT.NIGHT.cool_moonlight",
    field: "3.3_lighting",
    path: ["美学与视听", "光线", "夜光", "冷蓝月光"],
    name: { zh: "冷蓝月光", en: "Cool blue moonlight" },
    prompt: { zh: "清冷月光倾洒青石路面", en: "cool blue moonlight washing over stone pavement" },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "extended",
  }),
  makeElement({
    id: "D3.STYLE.CINEMA.film_35mm",
    field: "3.1_style",
    path: ["美学与视听", "风格", "胶片质感"],
    name: { zh: "35mm 实拍胶片质感", en: "35mm live-action film grain" },
    prompt: {
      zh: "35毫米电影胶片实拍质感，细腻颗粒与自然宽容度",
      en: "shot on 35mm live-action film with subtle organic grain and rich tonal latitude",
    },
    support: ALL_MODEL_SUPPORT_PROMPT,
    tier: "core",
  }),
  makeElement({
    id: "SND.VOICE.WARM_NARRATOR",
    field: "A.3_voice",
    path: ["声音", "人声", "旁白对白"],
    name: { zh: "温和中文人声", en: "Warm Mandarin voice" },
    prompt: { zh: "温和沉稳中文对白人声", en: "warm, grounded Mandarin voice dialogue" },
    support: {
      ...ALL_MODEL_SUPPORT_PROMPT,
      kling: "native",
      seedance: "native",
      veo: "native",
      hailuo: "prompt-weak",
      midjourney: "unsupported",
    },
    tier: "extended",
  }),
];

const STARTER_SPECS: SpecItem[] = [
  makeSpec({
    id: "SPC.RATIO.WIDE.16_9",
    alias_ids: ["AV.RATIO.WIDE.16_9"],
    field: "4.3_aspect_ratio",
    path: ["规格层", "画幅", "16:9 横屏"],
    name: { zh: "16:9 横屏", en: "16:9 Widescreen" },
    metadata: { aspect_ratio: "16:9" },
  }),
  makeSpec({
    id: "SPC.RATIO.VERT.9_16",
    alias_ids: ["AV.RATIO.VERT.9_16"],
    field: "4.3_aspect_ratio",
    path: ["规格层", "画幅", "9:16 竖屏"],
    name: { zh: "9:16 竖屏", en: "9:16 Vertical" },
    metadata: { aspect_ratio: "9:16" },
  }),
  makeSpec({
    id: "SPC.RATIO.SQ.1_1",
    alias_ids: ["AV.RATIO.SQ.1_1"],
    field: "4.3_aspect_ratio",
    path: ["规格层", "画幅", "1:1 方画幅"],
    name: { zh: "1:1 方形", en: "1:1 Square" },
    metadata: { aspect_ratio: "1:1" },
  }),
  makeSpec({
    id: "SPC.RATIO.CINEMA.21_9",
    alias_ids: ["AV.RATIO.CINEMA.21_9"],
    field: "4.3_aspect_ratio",
    path: ["规格层", "画幅", "21:9 宽银幕"],
    name: { zh: "21:9 电影宽银幕", en: "21:9 Anamorphic" },
    metadata: { aspect_ratio: "21:9" },
  }),
  makeSpec({
    id: "SPC.MODE.T2V",
    field: "4.1_input_mode",
    path: ["规格层", "输入模式", "文生视频"],
    name: { zh: "文生视频 (T2V)", en: "Text-to-Video (T2V)" },
    metadata: { input_mode: "t2v" },
  }),
  makeSpec({
    id: "SPC.MODE.I2V",
    field: "4.1_input_mode",
    path: ["规格层", "输入模式", "图生视频"],
    name: { zh: "图生视频 (I2V)", en: "Image-to-Video (I2V)" },
    metadata: { input_mode: "i2v" },
  }),
  makeSpec({
    id: "SPC.MODE.FLF2V",
    field: "4.1_input_mode",
    path: ["规格层", "输入模式", "首尾帧"],
    name: { zh: "首尾帧 (FLF2V)", en: "First-Last Frame (FLF2V)" },
    metadata: { input_mode: "flf2v" },
  }),
  makeSpec({
    id: "SPC.MODE.T2I",
    field: "4.1_input_mode",
    path: ["规格层", "输入模式", "文生图"],
    name: { zh: "文生图 (T2I)", en: "Text-to-Image (T2I)" },
    metadata: { input_mode: "t2i" },
  }),
  makeSpec({
    id: "SPC.DUR.5S",
    field: "4.4_duration",
    path: ["规格层", "时长", "5秒"],
    name: { zh: "5 秒", en: "5s" },
    metadata: { duration_and_fps: { duration_sec: 5 } },
  }),
  makeSpec({
    id: "SPC.DUR.8S",
    field: "4.4_duration",
    path: ["规格层", "时长", "8秒"],
    name: { zh: "8 秒", en: "8s" },
    metadata: { duration_and_fps: { duration_sec: 8 } },
  }),
  makeSpec({
    id: "SPC.DUR.10S",
    field: "4.4_duration",
    path: ["规格层", "时长", "10秒"],
    name: { zh: "10 秒", en: "10s" },
    metadata: { duration_and_fps: { duration_sec: 10 } },
  }),
  makeSpec({
    id: "SPC.RIGHTS.COMMERCIAL",
    field: "4.8_rights",
    path: ["规格层", "合规", "商用授权"],
    name: { zh: "商用级授权", en: "Commercial License" },
    metadata: {
      rights_and_compliance: { commercial_license_tier: "commercial" },
    },
  }),
];

const STARTER_RECIPES: Recipe[] = [
  {
    id: "RCP.DEMO.CAT_SNOW_NIGHT",
    field: "R.00",
    path: ["配方层", "演示预设", "古镇雪夜橘猫"],
    name: { zh: "古镇雪夜橘猫", en: "Snowy Alley Orange Cat" },
    layer: "recipe",
    dimension: "RCP",
    prompt_injection_allowed: false,
    lifecycle: "active",
    tier: "core",
    version: "0.1.0",
    elements: [...CAT_SNOW_NIGHT_PRESET_ELEMENTS],
    specs: {
      input_mode: "t2v",
      aspect_ratio: "9:16",
      duration_and_fps: { duration_sec: 5 },
    },
    conflict_rules: {
      FORCE_LOCK: {
        aspect_ratio: "9:16",
        input_mode: "t2v",
      },
    },
  },
  {
    id: "RCP.001",
    field: "R.01",
    path: ["配方层", "01 双人互动", "AI拥抱"],
    name: { zh: "AI 拥抱", en: "AI Hug" },
    layer: "recipe",
    dimension: "RCP",
    prompt_injection_allowed: false,
    lifecycle: "active",
    tier: "core",
    version: "0.1.0",
    elements: {
      subject: ["D1.ROLE.HUMAN.AGE.young_adult"],
      lighting: ["D3.LIGHT.QUALITY.soft"],
    },
    conflict_rules: {
      FORCE_LOCK: {
        aspect_ratio: "9:16",
        input_mode: "i2v",
      },
      FORBID: ["orbit", "fpv_drone"],
    },
    specs: {
      input_mode: "i2v",
      aspect_ratio: "9:16",
    },
    native_templates: {
      default: {
        mode: "prompt",
        fallback_prompt: {
          zh: "{subject}与{subject2}从原地相互走近，张开双臂紧紧拥抱，一人轻拍对方后背，两人闭眼微笑，镜头缓慢推近，暖色柔光，写实质感，人物外貌与服装保持不变",
          en: "{subject} and {subject2} step toward each other and share a tight, warm embrace, one gently patting the other's back, both smiling with eyes closed; slow push-in, warm soft light, photorealistic, faces and outfits unchanged",
        },
      },
    },
  },
  {
    id: "RCP.009",
    alias_ids: ["RCP.squish_it"],
    field: "R.02",
    path: ["配方层", "02 趣味物理", "捏捏"],
    name: { zh: "捏捏 (Squish)", en: "Squish Physics" },
    layer: "recipe",
    dimension: "RCP",
    prompt_injection_allowed: false,
    lifecycle: "active",
    tier: "core",
    version: "0.1.0",
    elements: {
      lighting: ["D3.LIGHT.QUALITY.soft"],
      framing: ["D3.SHOT.STD.close_up"],
    },
    conflict_rules: {
      FORCE_LOCK: {
        "SPC_4_1_002(i2v)": true,
        "ELM_3_5_013(static)": true,
        "ELM_3_5_007(close_up)": true,
      },
      FORBID: ["orbit", "fpv_drone", "extreme_long"],
    },
    specs: {
      input_mode: "i2v",
    },
    native_templates: {
      default: {
        mode: "prompt",
        fallback_prompt: {
          zh: "一双手从画面外伸入，轻轻按压揉捏{subject}，{subject}像软胶面团一样被压扁、变形，松手后Q弹回弹，主体外观保持不变，固定特写镜头，柔光，写实",
          en: "A pair of hands enters the frame and squeezes {subject}, which squishes and deforms like soft dough, then bounces back when released; appearance preserved, static close-up, soft light, photorealistic",
        },
      },
    },
  },
  {
    id: "RCP.LIPSYNC.CLOSEUP",
    field: "R.03",
    path: ["配方层", "03 口型对白", "特写对白保护"],
    name: { zh: "口型对白特写", en: "Lip-Sync Close-up" },
    layer: "recipe",
    dimension: "RCP",
    prompt_injection_allowed: false,
    lifecycle: "active",
    tier: "core",
    version: "0.1.0",
    elements: [
      "D1.ACT.DIALOGUE.lip_sync",
      "D3.SHOT.STD.close_up",
      "SND.VOICE.WARM_NARRATOR",
    ],
    conflict_rules: {
      FORCE_LOCK: {
        input_mode: "t2v",
      },
      FORBID: ["extreme_long", "fpv"],
    },
  },
];

const STARTER_MODELS: ModelProfile[] = [
  makeModel({
    id: "kling",
    modality: "multimodal",
    vendor: "Kuaishou",
    name: { zh: "可灵 Kling", en: "Kling" },
    defaultVersion: "4.0",
    language: { preferred: "bilingual", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2500 },
    constraints: {
      minDurationSec: 3,
      maxDurationSec: 30,
      aspectRatios: ["21:9", "16:9", "9:16", "1:1", "4:3", "3:4", "adaptive"],
      resolutions: ["720p", "1080p", "4k"],
      supportsAdaptiveRatio: true,
    },
  }),
  makeModel({
    id: "seedance",
    modality: "video",
    vendor: "ByteDance",
    name: { zh: "即梦 Seedance", en: "Seedance" },
    defaultVersion: "2.5",
    language: { preferred: "zh", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2000 },
    constraints: {
      minDurationSec: 4,
      maxDurationSec: 15,
      aspectRatios: ["21:9", "16:9", "9:16", "1:1", "4:3", "3:4", "adaptive"],
      supportsAdaptiveRatio: true,
    },
  }),
  makeModel({
    id: "hailuo",
    modality: "video",
    vendor: "MiniMax",
    name: { zh: "海螺 Hailuo", en: "Hailuo" },
    defaultVersion: "H3",
    language: { preferred: "en", supported: ["en", "zh"] },
    maxLength: { unit: "chars", limit: 2000 },
    constraints: { durationsSec: [6, 10], aspectRatios: ["16:9", "9:16", "1:1"] },
  }),
  makeModel({
    id: "vidu",
    modality: "video",
    vendor: "ShengShu",
    name: { zh: "Vidu", en: "Vidu" },
    defaultVersion: "Q3",
    language: { preferred: "bilingual", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2000 },
    constraints: { minDurationSec: 1, maxDurationSec: 16, aspectRatios: ["16:9", "9:16", "1:1"] },
  }),
  makeModel({
    id: "wan",
    modality: "video",
    vendor: "Alibaba",
    name: { zh: "通义万相 Wan", en: "Wan" },
    defaultVersion: "3.0",
    language: { preferred: "zh", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2000 },
    constraints: { minDurationSec: 3, maxDurationSec: 15, aspectRatios: ["16:9", "9:16", "1:1"] },
  }),
  makeModel({
    id: "pixverse",
    modality: "video",
    vendor: "PixVerse",
    name: { zh: "PixVerse", en: "PixVerse" },
    defaultVersion: "v6-max",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 1500 },
    negativePolicy: { mode: "positive_rewrite" },
    constraints: { durationsSec: [5, 8], aspectRatios: ["16:9", "9:16", "1:1", "4:3", "3:4"] },
  }),
  makeModel({
    id: "veo",
    modality: "video",
    vendor: "Google",
    name: { zh: "Google Veo", en: "Google Veo" },
    defaultVersion: "3.1",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 2000 },
    negativePolicy: { mode: "dedicated_field", fieldName: "negativePrompt" },
    constraints: { durationsSec: [4, 6, 8], aspectRatios: ["16:9", "9:16"] },
  }),
  makeModel({
    id: "runway",
    modality: "video",
    vendor: "Runway",
    name: { zh: "Runway Gen-4.5", en: "Runway Gen-4.5" },
    defaultVersion: "Gen-4.5",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 1000 },
    negativePolicy: { mode: "positive_rewrite" },
    constraints: { minDurationSec: 2, maxDurationSec: 10, aspectRatios: ["16:9", "9:16", "1:1"] },
  }),
  makeModel({
    id: "luma",
    modality: "video",
    vendor: "Luma",
    name: { zh: "Luma Ray-3.2", en: "Luma Ray-3.2" },
    defaultVersion: "Ray-3.2",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 2000 },
    negativePolicy: { mode: "positive_rewrite" },
    constraints: { durationsSec: [5, 10], aspectRatios: ["16:9", "9:16", "1:1", "21:9"] },
  }),
  makeModel({
    id: "pika",
    modality: "video",
    vendor: "Pika",
    name: { zh: "Pika", en: "Pika" },
    defaultVersion: "H3-Flex",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 1500 },
    negativePolicy: { mode: "inline_selective" },
    constraints: { durationsSec: [5, 10], aspectRatios: ["16:9", "9:16", "1:1"] },
  }),
  // 6 Image Models
  makeModel({
    id: "midjourney",
    modality: "image",
    vendor: "Midjourney",
    name: { zh: "Midjourney v7", en: "Midjourney v7" },
    defaultVersion: "v7",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 4000 },
    negativePolicy: { mode: "cli_flag_no", cliFlag: "--no" },
    nativeCapabilities: { cliParameters: true, seed: true },
    constraints: { aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "3:2", "2:3"] },
  }),
  makeModel({
    id: "seedream",
    modality: "image",
    vendor: "ByteDance",
    name: { zh: "即梦图片 Seedream", en: "Seedream 4.0" },
    defaultVersion: "4.0",
    language: { preferred: "zh", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2000 },
    constraints: { aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9"] },
  }),
  makeModel({
    id: "nano_banana",
    modality: "image",
    vendor: "Google",
    name: { zh: "Nano Banana 2.0", en: "Nano Banana 2.0" },
    defaultVersion: "2.0",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 2000 },
    constraints: { aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"] },
  }),
  makeModel({
    id: "gpt_image",
    modality: "image",
    vendor: "OpenAI",
    name: { zh: "GPT Image 1.5", en: "GPT Image 1.5" },
    defaultVersion: "1.5",
    language: { preferred: "en", supported: ["en", "zh"] },
    maxLength: { unit: "chars", limit: 4000 },
    constraints: { aspectRatios: ["1:1", "16:9", "9:16", "3:2", "2:3"] },
  }),
  makeModel({
    id: "flux",
    modality: "image",
    vendor: "Black Forest Labs",
    name: { zh: "Flux Pro 1.1", en: "Flux Pro 1.1" },
    defaultVersion: "pro-1.1",
    language: { preferred: "en", supported: ["en"] },
    maxLength: { unit: "chars", limit: 2500 },
    constraints: { aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9"] },
  }),
  makeModel({
    id: "qwen_image",
    modality: "image",
    vendor: "Alibaba",
    name: { zh: "千问图像", en: "Qwen Image" },
    defaultVersion: "max",
    language: { preferred: "zh", supported: ["zh", "en"] },
    maxLength: { unit: "chars", limit: 2000 },
    constraints: { aspectRatios: ["1:1", "16:9", "9:16", "4:3", "3:4"] },
  }),
];

const SAMPLE_EXPRESSION_IDS = new Set(["D1.ACT.EXPR.BASIC.JOY.smile_soft"]);
const SAMPLE_STARTER_EXPRESSIONS: Element[] = (sampleLexiconFixture.elements as unknown[])
  .filter(
    (item): item is Element =>
      typeof item === "object" &&
      item !== null &&
      "id" in item &&
      typeof (item as { id: unknown }).id === "string" &&
      SAMPLE_EXPRESSION_IDS.has((item as { id: string }).id),
  )
  .map((item) => ElementSchema.parse(item));

export const STARTER_LEXICON_BUNDLE: LexiconBundleInput = {
  elements: [
    ...STARTER_ELEMENTS,
    ...SAMPLE_STARTER_EXPRESSIONS.filter(
      (el) => !STARTER_ELEMENTS.some((existing) => existing.id === el.id),
    ),
  ],
  specs: STARTER_SPECS,
  recipes: STARTER_RECIPES,
  models: STARTER_MODELS,
};

const STARTER_LEXICON_REFERENCE: LexiconReferenceIds = createLexiconReference(STARTER_LEXICON_BUNDLE);

/** Builds provenance/digest/completeness metadata for a lexicon bundle. */
export function buildLexiconMetadata(
  bundle: LexiconBundleInput,
  source: SharedLexiconSourceKind,
  options: BuildLexiconMetadataOptions = {},
): LexiconMetadata {
  return buildLexiconMetadataWithReference(bundle, source, STARTER_LEXICON_REFERENCE, options);
}

export interface ParsedLexiconResult {
  readonly ok: true;
  readonly bundle: LexiconBundleInput;
  readonly version?: string;
  readonly digest?: string;
}

export interface ParsedLexiconError {
  readonly ok: false;
  readonly error: string;
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function collectUsedKeys(
  items: ReadonlyArray<{ readonly id: string; readonly alias_ids?: readonly string[] | undefined }>,
): Set<string> {
  const keys = new Set<string>();
  for (const item of items) {
    keys.add(item.id);
    if (item.alias_ids) {
      for (const alias of item.alias_ids) {
        keys.add(alias);
      }
    }
  }
  return keys;
}

/**
 * Merges a loaded local lexicon bundle with missing starter demo elements, specs,
 * recipes, and image model profiles while preserving global ID and alias uniqueness.
 */
export function mergeLocalWithStarterBundle(local: LexiconBundleInput): LexiconBundleInput {
  const usedIds = new Set<string>([
    ...collectUsedKeys(local.elements),
    ...collectUsedKeys(local.specs),
    ...collectUsedKeys(local.recipes),
  ]);

  const filterAliases = <T extends { readonly id: string; readonly alias_ids?: readonly string[] | undefined }>(
    item: T,
  ): T => {
    if (!item.alias_ids) {
      return item;
    }
    const cleanAliases = item.alias_ids.filter((a) => !usedIds.has(a) && a !== item.id);
    for (const a of cleanAliases) {
      usedIds.add(a);
    }
    return {
      ...item,
      alias_ids: cleanAliases,
    };
  };

  const mergedElements = [...local.elements];
  for (const el of STARTER_LEXICON_BUNDLE.elements) {
    if (!usedIds.has(el.id)) {
      usedIds.add(el.id);
      mergedElements.push(filterAliases(el));
    }
  }

  const mergedSpecs = [...local.specs];
  for (const sp of STARTER_SPECS) {
    if (!usedIds.has(sp.id)) {
      usedIds.add(sp.id);
      mergedSpecs.push(filterAliases(sp));
    }
  }

  const mergedRecipes = [...local.recipes];
  const mergedElIds = new Set(mergedElements.map((e) => e.id));
  for (const rcp of STARTER_RECIPES) {
    if (!usedIds.has(rcp.id)) {
      const refs = Array.isArray(rcp.elements) ? rcp.elements : [];
      if (refs.every((refId) => mergedElIds.has(refId))) {
        usedIds.add(rcp.id);
        mergedRecipes.push(filterAliases(rcp));
      }
    }
  }

  return {
    elements: mergedElements,
    specs: mergedSpecs,
    recipes: mergedRecipes,
    models: mergeMissingImageModels(local.models),
  };
}

/**
 * Validates an external JSON lexicon bundle (local dev middleware or user-uploaded file)
 * against `@zsx/spec` & `validateLexiconIntegrity`.
 */
export function validateAndParseLexiconBundle(
  raw: unknown,
): ParsedLexiconResult | ParsedLexiconError {
  const wrapped =
    isRecord(raw) && !Array.isArray(raw["elements"]) && isRecord(raw["bundle"])
      ? raw
      : undefined;
  const payload = wrapped ? (wrapped["bundle"] as Record<string, unknown>) : raw;
  if (!isRecord(payload) || !Array.isArray(payload["elements"])) {
    return {
      ok: false,
      error: "JSON must be an object containing an `elements` array.",
    };
  }

  const candidate: LexiconBundleInput = {
    elements: payload["elements"] as Element[],
    specs: Array.isArray(payload["specs"]) ? (payload["specs"] as SpecItem[]) : STARTER_SPECS,
    recipes: Array.isArray(payload["recipes"]) ? (payload["recipes"] as Recipe[]) : STARTER_RECIPES,
    models: Array.isArray(payload["models"]) && payload["models"].length > 0
      ? mergeMissingImageModels(payload["models"] as ModelProfile[])
      : STARTER_MODELS,
  };

  const integrity = validateLexiconIntegrity(candidate);
  if (!integrity.valid) {
    return {
      ok: false,
      error: integrity.errors.slice(0, 3).join("; "),
    };
  }

  try {
    const sanitizedBundle: LexiconBundleInput = {
      elements: candidate.elements.map((el) => ElementSchema.parse(el)),
      specs: candidate.specs.map((sp) => SpecItemSchema.parse(sp)),
      recipes: candidate.recipes.map((rcp) => RecipeSchema.parse(rcp)),
      models: candidate.models.map((mod) => ModelProfileSchema.parse(mod)),
    };
    const version =
      wrapped && typeof wrapped["version"] === "string" && wrapped["version"].trim()
        ? wrapped["version"].trim()
        : undefined;
    const digest =
      wrapped && typeof wrapped["digest"] === "string" && wrapped["digest"].trim()
        ? wrapped["digest"].trim()
        : undefined;
    return {
      ok: true,
      bundle: sanitizedBundle,
      ...(version !== undefined ? { version } : {}),
      ...(digest !== undefined ? { digest } : {}),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

function mergeMissingImageModels(models: readonly ModelProfile[]): ModelProfile[] {
  const existing = new Set(models.map((m) => m.id));
  const merged = [...models];
  for (const fallback of STARTER_MODELS) {
    if (!existing.has(fallback.id)) {
      merged.push(fallback);
    }
  }
  return merged;
}

export type LexiconSourceKind = SharedLexiconSourceKind;

export interface LoadedWebLexicon {
  readonly bundle: LexiconBundleInput;
  readonly source: LexiconSourceKind;
  readonly metadata: LexiconMetadata;
  readonly missingReason?: string;
}

/**
 * Fetches `/__zsx_local_lexicon.json` (Vite dev middleware or the static artifact
 * emitted into the production build). Falls back cleanly to `STARTER_LEXICON_BUNDLE`
 * when the artifact is absent or invalid.
 */
export async function loadWebLexicon(): Promise<LoadedWebLexicon> {
  const starterResult = (missingReason?: string): LoadedWebLexicon => ({
    bundle: STARTER_LEXICON_BUNDLE,
    source: "starter",
    metadata: buildLexiconMetadata(STARTER_LEXICON_BUNDLE, "starter"),
    ...(missingReason !== undefined ? { missingReason } : {}),
  });
  if (typeof fetch !== "function" || globalThis.location?.protocol === "file:") {
    return starterResult("lexicon fetch unavailable in this environment");
  }

  try {
    const response = await fetch("/__zsx_local_lexicon.json", {
      headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      return starterResult(`lexicon artifact HTTP ${response.status}`);
    }
    const raw: unknown = await response.json();
    const parsed = validateAndParseLexiconBundle(raw);
    if (!parsed.ok) {
      return starterResult(parsed.error);
    }
    const merged = mergeLocalWithStarterBundle(parsed.bundle);
    const recheck = validateLexiconIntegrity(merged);
    const bundle = recheck.valid ? merged : parsed.bundle;
    const starterFallbackAdded =
      recheck.valid && merged.elements.length > parsed.bundle.elements.length;
    const metadata = buildLexiconMetadata(bundle, "local", {
      ...(parsed.version !== undefined ? { version: parsed.version } : {}),
      ...(starterFallbackAdded ? { starterFallbackAdded: true } : {}),
    });
    return {
      bundle,
      source: "local",
      metadata,
    };
  } catch {
    return starterResult("lexicon artifact fetch failed");
  }
}
