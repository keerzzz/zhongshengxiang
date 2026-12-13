import { ElementSchema, type Element, type SupportLevel } from "@zsx/spec";

const DIALOGUE_VIDEO_SUPPORT: Record<string, SupportLevel> = {
  kling: "native",
  seedance: "native",
  hailuo: "prompt-weak",
  vidu: "prompt",
  wan: "prompt",
  pixverse: "prompt",
  veo: "native",
  runway: "prompt",
  luma: "prompt",
  pika: "prompt",
  midjourney: "unsupported",
  seedream: "prompt",
  nano_banana: "prompt",
  gpt_image: "prompt",
  flux: "unsupported",
  qwen_image: "prompt",
};

const TALK_CAMERA_SUPPORT: Record<string, SupportLevel> = {
  kling: "prompt",
  seedance: "prompt",
  hailuo: "prompt",
  vidu: "prompt",
  wan: "prompt",
  pixverse: "prompt",
  veo: "prompt",
  runway: "unsupported",
  luma: "unsupported",
  pika: "prompt",
  midjourney: "unsupported",
  seedream: "prompt",
  nano_banana: "prompt",
  gpt_image: "prompt",
  flux: "unsupported",
  qwen_image: "prompt",
};

/**
 * Shared public dialogue & gaze base elements distributed consistently across
 * Web starter lexicon, generated lexicon builds, and public MCP fixtures:
 * 1. `D1.ACT.DIALOGUE.lip_sync` — neutralized natural dialogue (does not force facing camera)
 * 2. `D1.ACT.VOICE.SPEAK.talk_camera` — explicit direct-to-camera speech (reuses canonical ID/alias)
 * 3. `D1.ACT.DIALOGUE.lip_sync_off_axis` — explicit off-axis natural dialogue
 *
 * Notice: No shot-wide element FORBID is placed between `talk_camera` and `lip_sync_off_axis`
 * because exclusivity is enforced strictly per subject group in `@zsx/compiler`.
 */
export const SPATIAL_DIALOGUE_BASE_ELEMENTS: readonly Element[] = [
  ElementSchema.parse({
    id: "D1.ACT.DIALOGUE.lip_sync",
    layer: "element",
    dimension: "D1",
    field: "1.3_action",
    path: ["人物和表演", "表演", "对白口型"],
    name: { zh: "清晰对白口型", en: "Clear lip-sync dialogue" },
    prompt: {
      zh: "自然说话，对白口型与情绪起伏同步",
      en: "speaking naturally with clear lip-sync articulation",
    },
    prompt_injection_allowed: true,
    support: DIALOGUE_VIDEO_SUPPORT,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  }),
  ElementSchema.parse({
    id: "D1.ACT.VOICE.SPEAK.talk_camera",
    alias_ids: ["PER.ACT.VOICE.SPEAK.talk_camera"],
    layer: "element",
    dimension: "D1",
    field: "1.3_action",
    path: ["表演", "对白与声音表演", "说话与对白"],
    name: { zh: "对镜说话", en: "talking to camera" },
    prompt: {
      zh: "看着镜头自然地说话",
      en: "speaks naturally to the camera",
    },
    prompt_injection_allowed: true,
    support: TALK_CAMERA_SUPPORT,
    conflict_rules: {
      FORBID: [
        "D3.SHOT.STD.extreme_long",
        "D3.MOVE.AERIAL.fpv",
        "D3.MOVE.ROTATE.whip_pan",
        "D3.ANGLE.VERT.worms_eye",
      ],
      RECOMMEND_LOCK: {
        framing_range: ["medium_shot", "close_up"],
      },
    },
    tier: "extended",
    lifecycle: "active",
    version: "0.1.0",
  }),
  ElementSchema.parse({
    id: "D1.ACT.DIALOGUE.lip_sync_off_axis",
    layer: "element",
    dimension: "D1",
    field: "1.3_action",
    path: ["人物和表演", "表演", "对白口型"],
    name: { zh: "偏轴自然对白", en: "Off-axis natural lip-sync dialogue" },
    prompt: {
      zh: "侧身偏轴向画内对象自然说话，目光朝向镜头外侧，对白口型清晰同步",
      en: "speaking naturally off-axis away from the camera with clear lip-sync articulation",
    },
    prompt_injection_allowed: true,
    support: DIALOGUE_VIDEO_SUPPORT,
    tier: "core",
    lifecycle: "active",
    version: "0.1.0",
  }),
];

/**
 * Appends any missing public spatial-dialogue base elements to an element list,
 * deduplicating by primary `id` and `alias_ids` without overwriting existing entries
 * or removing duplicate caller entries (so downstream integrity checks still detect errors).
 */
export function mergeBuiltinDialogueElements(elements: readonly Element[]): Element[] {
  const knownKeys = new Set<string>();
  for (const el of elements) {
    if (typeof el?.id === "string") {
      knownKeys.add(el.id);
    }
    for (const alias of el?.alias_ids ?? []) {
      knownKeys.add(alias);
    }
  }

  const additions: Element[] = [];
  for (const base of SPATIAL_DIALOGUE_BASE_ELEMENTS) {
    const alreadyPresent =
      knownKeys.has(base.id) || (base.alias_ids ?? []).some((alias) => knownKeys.has(alias));
    if (alreadyPresent) {
      continue;
    }
    additions.push({
      ...base,
      path: [...base.path],
      name: { ...base.name },
      prompt: { ...base.prompt },
      ...(base.alias_ids ? { alias_ids: [...base.alias_ids] } : {}),
      ...(base.support ? { support: { ...base.support } } : {}),
      ...(base.conflict_rules ? { conflict_rules: { ...base.conflict_rules } } : {}),
    });
    knownKeys.add(base.id);
    for (const alias of base.alias_ids ?? []) {
      knownKeys.add(alias);
    }
  }

  if (additions.length === 0) {
    return [...elements];
  }
  return [...elements, ...additions];
}
