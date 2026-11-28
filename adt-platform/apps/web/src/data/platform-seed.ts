import type { AdtCardEnvelope, StagePayload } from "@adt/schema";

const COMMERCIAL_LICENSE: AdtCardEnvelope["license"] = {
  spdx: "CC-BY-4.0",
  license_url: "https://creativecommons.org/licenses/by/4.0/",
  source_url: "https://adt.zhongshengxiang.cn/library",
  authors: ["ADT Commercial Studio"],
  commercial: "allowed",
  conditions: ["attribution"],
  redistribute: true,
  modification: "allowed",
  credit: "required",
  credit_text: "参考模板来自 众生相 ADT 模板库",
  ai_use: { as_reference: true, train: false },
  verified_by: "usr_legal_01",
  verified_at: "2026-11-28",
};

const COMMERCIAL_PROVENANCE: AdtCardEnvelope["provenance"] = {
  origin: "ai_generated",
  ai_generated: true,
  generator: { model: "Qwen-Image-Edit-2511", license: "Apache-2.0" },
  content_id: "ADT-20261128-000201",
  gb45438: {
    label_explicit: true,
    producer: "001101110000000000000000001",
    content_id: "ADT-20261128-000201",
  },
};

export interface GridHeatmapCell {
  age_band: string;
  gender: string;
  body_type: string;
  passed_poses: number;
  target_poses: number;
}

const ALL_AGES = ["infant", "child", "teen", "young", "middle", "elder"] as const;
const ALL_GENDERS = ["female", "male"] as const;
const ALL_BODIES = ["slim", "standard", "plus", "strong"] as const;

export const GRID_HEATMAP_SAMPLE: GridHeatmapCell[] = ALL_AGES.flatMap((age, ai) =>
  ALL_GENDERS.flatMap((gender, gi) =>
    ALL_BODIES.filter((b) => !((age === "infant" || age === "child") && b === "strong")).map((body, bi) => ({
      age_band: age,
      gender,
      body_type: body,
      passed_poses: 10 + ((ai * 5 + gi * 3 + bi * 7) % 16),
      target_poses: 25,
    })),
  ),
);

export interface SeedPackSummary {
  sku: string;
  title: string;
  subtitle: string;
  price_cny: { personal: number; commercial: number; enterprise: number };
  asset_count: number;
  hit_rate_seedance: number;
}

export const W8_SEED_PACKS: SeedPackSummary[] = [
  {
    sku: "PK-GUFENG-FAMILY-01",
    title: "古风宫廷全家福",
    subtitle: "宋明汉服家族 + 4/75岁全年龄比例控制图 + 庭院昼夜双场景",
    price_cny: { personal: 49, commercial: 199, enterprise: 999 },
    asset_count: 140,
    hit_rate_seedance: 0.88,
  },
  {
    sku: "PK-GRAND-WARM-01",
    title: "祖孙同框 · 温情日常",
    subtitle: "4岁女童×75岁拄拐老人双人机位预设 + 暖光客厅 + 通用/可灵/即梦词表",
    price_cny: { personal: 49, commercial: 199, enterprise: 999 },
    asset_count: 110,
    hit_rate_seedance: 0.86,
  },
  {
    sku: "PK-CAMPUS-YOUTH-01",
    title: "校园青春群像（全年龄合规）",
    subtitle: "严格 RSK-MIN-01 零冲突青春对话动作 + 校园走廊昼夜双光",
    price_cny: { personal: 49, commercial: 199, enterprise: 999 },
    asset_count: 95,
    hit_rate_seedance: 0.85,
  },
];

export const CHARACTER_BODY_MAP: Record<string, string> = {
  "adt:character:xiaoman:1": "adt:body:child-f-standard:1",
  "adt:character:palace-lady-01:1": "adt:body:young-f-slim:1",
  "adt:character:elder-lin:1": "adt:body:elder-m-slim:1",
};

export const COMMERCIAL_CARDS: AdtCardEnvelope[] = [
  {
    adt_version: "0.2",
    id: "adt:character:xiaoman:1",
    short_code: "C7K2Q9A",
    type: "character",
    tier: "free",
    title: { zh: "小满 · 4岁女童（开源基础）", en: "Xiaoman - 4yo Girl" },
    tags: ["儿童", "日常"],
    subject: {
      species: "human",
      age_band: "child",
      gender: "female",
      body_type: "standard",
      skeleton_family: "human_child",
      head_to_body: 5.2,
    },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/xiaoman.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    character: {
      name: "小满",
      anchors: {
        lock_phrase_zh: "4岁东亚小女孩，齐刘海双马尾，圆脸，无妆感",
        lock_phrase_en: "4-year-old East Asian girl, blunt bangs, twin ponytails, no makeup",
      },
      views: ["front", "three_quarter", "side", "back"],
    },
  },
  {
    adt_version: "0.2",
    id: "adt:character:elder-lin:1",
    short_code: "C9M4K2P",
    type: "character",
    tier: "free",
    title: { zh: "林伯 · 75岁拄拐老人（开源基础）", en: "Elder Lin - 75yo Man" },
    tags: ["老年", "男性", "日常"],
    subject: {
      species: "human",
      age_band: "elder",
      gender: "male",
      body_type: "slim",
      skeleton_family: "human_adult",
      head_to_body: 7.2,
    },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/elder-lin.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    character: {
      name: "林伯",
      anchors: {
        lock_phrase_zh: "75岁东亚老年男性，花白短发，清瘦温和，手持木质拐杖",
        lock_phrase_en: "75-year-old East Asian elderly man, silver-gray short hair, slender, wooden cane",
      },
      views: ["front", "three_quarter", "side", "back"],
    },
  },
  {
    adt_version: "0.2",
    id: "adt:character:palace-lady-01:1",
    short_code: "C4G8W1P",
    type: "character",
    tier: "pro",
    title: { zh: "沈清弦 · 宋制古风仕女（Pro 精模）", en: "Shen Qingxian - Song Dynasty Lady (Pro)" },
    tags: ["古风", "青年", "汉服"],
    subject: {
      species: "human",
      age_band: "young",
      gender: "female",
      body_type: "slim",
      skeleton_family: "human_adult",
      head_to_body: 7.5,
    },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "web_proxy_glb", format: "glb", uri: "https://cdn.adt.local/proxy/lady.glb" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    character: {
      name: "沈清弦",
      anchors: {
        lock_phrase_zh: "24岁东亚古典女子，低髻玉簪，端庄宋制眉眼",
        lock_phrase_en: "24-year-old East Asian noblewoman, jade hairpin updo, Song elegance",
      },
      views: ["front", "three_quarter", "side", "back"],
    },
  },
  {
    adt_version: "0.2",
    id: "adt:outfit:song-ruqun-01:1",
    short_code: "O2F7N3Q",
    type: "outfit",
    tier: "pack",
    title: { zh: "宋制清雅褙子长裙（全年龄安全）", en: "Song Dynasty Beizi Dress" },
    tags: ["古风", "汉服", "端庄"],
    subject: { species: "human", age_band: "na", gender: "female", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/outfit-song.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    outfit: { prompt_zh: "浅青色宋制褙子配百迭裙", prompt_en: "pale celadon Song dynasty beizi skirt" },
  },
  {
    adt_version: "0.2",
    id: "adt:outfit:daily-knit-01:1",
    short_code: "O1K9D2M",
    type: "outfit",
    tier: "free",
    title: { zh: "素色针织家居常服（开源全年龄）", en: "Warm Knitwear Daily Outfit" },
    tags: ["日常", "现代", "温暖"],
    subject: { species: "human", age_band: "na", gender: "na", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/outfit-daily.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    outfit: { prompt_zh: "米白色柔软针织毛衣与休闲长裤", prompt_en: "cream knit sweater and casual trousers" },
  },
  {
    adt_version: "0.2",
    id: "adt:pose:stand-greeting:1",
    short_code: "P5G3H1N",
    type: "pose",
    tier: "free",
    title: { zh: "拱手垂立回眸", en: "Standing Turn & Gaze" },
    tags: ["站姿", "情绪", "古风"],
    subject: { species: "human", age_band: "na", gender: "na", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/pose-greet.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
  },
  {
    adt_version: "0.2",
    id: "adt:pose:walk-cane:1",
    short_code: "P8W2C4L",
    type: "pose",
    tier: "free",
    title: { zh: "缓步同行 / 拄杖微倾", en: "Gentle Walk" },
    tags: ["步行", "日常", "温情"],
    subject: { species: "human", age_band: "na", gender: "na", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/pose-walk.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
  },
  {
    adt_version: "0.2",
    id: "adt:scene:courtyard:1",
    short_code: "S4V9X2B",
    type: "scene",
    tier: "free",
    title: { zh: "青砖古风四合院", en: "Chinese Courtyard" },
    tags: ["古风", "室外"],
    subject: { species: "na", age_band: "na", gender: "na", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/courtyard.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    scene: {
      genre: "historical_courtyard",
      era_style: "ming_qing",
      indoor: false,
      variants: [{ key: "day_clear", prompt_zh: "晴天日光庭院", prompt_en: "sunny courtyard" }],
    },
  },
  {
    adt_version: "0.2",
    id: "adt:scene:warm-living:1",
    short_code: "S7L3M8K",
    type: "scene",
    tier: "free",
    title: { zh: "暖光现代客厅", en: "Warm Modern Living Room" },
    tags: ["现代", "室内", "家庭"],
    subject: { species: "na", age_band: "na", gender: "na", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/living.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    scene: {
      genre: "modern_living",
      era_style: "contemporary",
      indoor: true,
      variants: [{ key: "day_clear", prompt_zh: "午后窗边暖光客厅", prompt_en: "sunlit living room" }],
    },
  },
  {
    adt_version: "0.2",
    id: "adt:style:guofeng:1",
    short_code: "Y8B4C6D",
    type: "style",
    tier: "free",
    title: { zh: "电影级国风写实", en: "Cinematic Period Realism" },
    tags: ["国风", "写实"],
    subject: { species: "na", age_band: "na", gender: "na", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/style.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    style: {
      key: "guofeng",
      prompt_template: { zh: "电影级古装摄影光影", en: "cinematic Chinese period film lighting" },
      negative: "lowres, blurry",
    },
  },
  {
    adt_version: "0.2",
    id: "adt:style:anime-cel:1",
    short_code: "Y2A6F9T",
    type: "style",
    tier: "free",
    title: { zh: "二次元漫剧厚涂", en: "Anime Cel-Shaded" },
    tags: ["二次元", "漫剧"],
    subject: { species: "na", age_band: "na", gender: "na", body_type: "na", skeleton_family: "na" },
    rating: { content_rating: "general", minor_safe: true, violence: "none" },
    files: [{ role: "image", format: "png", uri: "https://cdn.adt.local/preview/style-anime.png" }],
    license: COMMERCIAL_LICENSE,
    provenance: COMMERCIAL_PROVENANCE,
    qc: { status: "pass", reject_reason: null },
    style: {
      key: "anime",
      prompt_template: { zh: "精致二次元赛璐璐漫剧光影", en: "clean anime cel-shaded dramatic lighting" },
      negative: "lowres, blurry",
    },
  },
];

export const COMMERCIAL_ASSETS_BY_ID: Record<string, AdtCardEnvelope> = Object.fromEntries(
  COMMERCIAL_CARDS.map((c) => [c.id, c]),
);

export function createCommercialStage(characterId = "adt:character:palace-lady-01:1"): StagePayload {
  const isChild = characterId === "adt:character:xiaoman:1";
  const body = CHARACTER_BODY_MAP[characterId] ?? "adt:body:young-f-slim:1";
  const outfit = isChild ? "adt:outfit:daily-knit-01:1" : "adt:outfit:song-ruqun-01:1";
  return {
    canvas_node_id: "web_shot_01",
    scene: { id: isChild ? "adt:scene:warm-living:1" : "adt:scene:courtyard:1", variant: "day_clear" },
    style: "adt:style:guofeng:1",
    subject_slot: "A",
    actors: [
      {
        slot: "A",
        character: characterId,
        body,
        outfit,
        pose: "adt:pose:stand-greeting:1",
        transform: { pos: [0, 0, -2.0], rot_y_deg: 0, scale: 1 },
      },
    ],
    camera: {
      gate: { sensor_mm: [36, 24], fit: "vertical_crop_9x16", effective_mm: [13.5, 24] },
      fps: 16,
      frames: 81,
      duration_s: 5.0,
      keyframes: [
        { frame: 0, t_s: 0, focal_mm: 35, pos: [0, 1.35, 0.2], look_at: [0, 1.0, -2.0], roll_deg: 0, easing: "easeInOutCubic" },
        { frame: 80, t_s: 5.0, focal_mm: 35, pos: [0, 1.35, -0.6], look_at: [0, 1.05, -2.0], roll_deg: 0, easing: "linear" },
      ],
    },
    safe_area: { subtitle_bottom: 0.18, ui_top: 0.08 },
  };
}
