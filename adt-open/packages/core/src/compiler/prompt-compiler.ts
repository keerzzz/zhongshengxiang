import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import type { CameraAngleEnum, CameraDerived, ShotSizeEnum } from "../shot-rules/index.js";
import { PlatformAdapterRegistry } from "./platform-adapter.js";
import type { PlatformVocabularyMap } from "./general-map.js";

export interface PromptCompileSegments {
  camera: { zh: string; en: string };
  subject: { zh: string; en: string };
  scene: { zh: string; en: string };
  style: { zh: string; en: string };
}

export interface CompiledPromptOutput {
  platform: string;
  map_version: string;
  zh: string;
  en: string;
  segments: PromptCompileSegments;
}

export function compileStagePrompt(
  stage: StagePayload,
  derived: CameraDerived,
  assetsById: Record<string, AdtCardEnvelope>,
  options?: {
    platform?: string;
    vocabularyMap?: PlatformVocabularyMap;
    lockedSegments?: Partial<PromptCompileSegments>;
  },
): CompiledPromptOutput {
  const platform = options?.platform ?? "general";
  const registry = new PlatformAdapterRegistry(options?.vocabularyMap);
  const profile = registry.getProfile(platform);

  // Respect explicit camera.override over derived values without mutating derived
  let shotStart: ShotSizeEnum = derived.shot_size_start;
  let shotEnd: ShotSizeEnum = derived.shot_size_end;
  let angleStart: CameraAngleEnum = derived.angle_start;
  if (stage.camera.override) {
    const { field, value } = stage.camera.override;
    if (field === "shot_size_start" && typeof value === "string") shotStart = value as ShotSizeEnum;
    if (field === "shot_size_end" && typeof value === "string") shotEnd = value as ShotSizeEnum;
    if (field === "angle_start" && typeof value === "string") angleStart = value as CameraAngleEnum;
  }

  const shotZh =
    shotStart === shotEnd
      ? profile.shotSizeMap[shotStart].zh
      : `${profile.shotSizeMap[shotStart].zh}至${profile.shotSizeMap[shotEnd].zh}`;
  const shotEn =
    shotStart === shotEnd
      ? profile.shotSizeMap[shotStart].en
      : `${profile.shotSizeMap[shotStart].en} to ${profile.shotSizeMap[shotEnd].en}`;

  const angleZh = profile.angleMap[angleStart].zh + (derived.dutch ? "，荷兰角" : "");
  const angleEn = profile.angleMap[angleStart].en + (derived.dutch ? ", dutch angle" : "");
  const lensZh = profile.lensMap[derived.lens_band].zh;
  const lensEn = profile.lensMap[derived.lens_band].en;

  const selectedMoves = derived.moves.slice(0, profile.maxMovesPerShot);
  const moveZh = selectedMoves
    .map((m) => (m.primitive === "static" ? profile.moveMap.static.zh : `${profile.speedMap[m.speed].zh}${profile.moveMap[m.primitive].zh}`))
    .join("并");
  const moveEn = selectedMoves
    .map((m) => (m.primitive === "static" ? profile.moveMap.static.en : `${profile.speedMap[m.speed].en} ${profile.moveMap[m.primitive].en}`))
    .join(" and ");

  const aspectZh = stage.camera.gate.fit === "vertical_crop_9x16" ? "竖屏9:16" : "横屏16:9";
  const aspectEn = stage.camera.gate.fit === "vertical_crop_9x16" ? "Vertical 9:16" : "Horizontal 16:9";

  const locks = stage.prompt_locks ?? {};
  const locked = options?.lockedSegments ?? {};

  const camSeg =
    locks.camera && locked.camera
      ? locked.camera
      : {
          zh: `${aspectZh}，${shotZh}，${angleZh}，${lensZh}，${moveZh}`,
          en: `${aspectEn}, ${shotEn}, ${angleEn}, ${lensEn}, ${moveEn}`,
        };

  const subjPartsZh: string[] = [];
  const subjPartsEn: string[] = [];
  for (const actor of stage.actors) {
    const charCard = actor.character ? assetsById[actor.character] : undefined;
    const outfitCard = actor.outfit ? assetsById[actor.outfit] : undefined;
    const charAnchors = (charCard?.character as { anchors?: { lock_phrase_zh?: string; lock_phrase_en?: string } } | undefined)?.anchors;
    const zhDesc = charAnchors?.lock_phrase_zh ?? charCard?.title.zh ?? actor.body;
    const enDesc = charAnchors?.lock_phrase_en ?? charCard?.title.en ?? actor.body;
    const outfitPrompt = (outfitCard?.outfit as { prompt?: { zh?: string; en?: string } } | undefined)?.prompt;
    subjPartsZh.push(outfitPrompt?.zh ? `${zhDesc}，身穿${outfitPrompt.zh}` : zhDesc);
    subjPartsEn.push(outfitPrompt?.en ? `${enDesc}, wearing ${outfitPrompt.en}` : enDesc);
  }
  const subjSeg =
    locks.subject && locked.subject
      ? locked.subject
      : { zh: subjPartsZh.join("；"), en: subjPartsEn.join("; ") };

  const sceneCard = assetsById[stage.scene.id];
  const sceneSeg =
    locks.scene && locked.scene
      ? locked.scene
      : {
          zh: sceneCard ? `${sceneCard.title.zh}（${stage.scene.variant}）` : stage.scene.id,
          en: sceneCard ? `${sceneCard.title.en} (${stage.scene.variant})` : stage.scene.id,
        };

  const styleCard = stage.style ? assetsById[stage.style] : undefined;
  const styleTpl = (styleCard?.style as { prompt_template?: { zh?: string; en?: string } } | undefined)?.prompt_template;
  const styleSeg =
    locks.style && locked.style
      ? locked.style
      : {
          zh: styleTpl?.zh ? styleTpl.zh.replace("{prompt}", "").replace(/^，|，$/g, "") : (styleCard?.title.zh ?? ""),
          en: styleTpl?.en ? styleTpl.en.replace("{prompt}", "").replace(/^,\s*|,\s*$/g, "") : (styleCard?.title.en ?? ""),
        };

  const segments: PromptCompileSegments = {
    camera: camSeg,
    subject: subjSeg,
    scene: sceneSeg,
    style: styleSeg,
  };

  const zh = profile.templateOrder
    .map((k) => segments[k].zh)
    .filter(Boolean)
    .join("。");
  const en = profile.templateOrder
    .map((k) => segments[k].en)
    .filter(Boolean)
    .join(". ");

  return {
    platform,
    map_version: registry.getVersion(),
    zh: zh + "。",
    en: en + ".",
    segments,
  };
}
