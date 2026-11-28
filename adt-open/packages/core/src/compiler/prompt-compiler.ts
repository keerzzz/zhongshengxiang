import type { AdtCardEnvelope, StagePayload } from "@adt/schema";
import { buildCameraBasis, type CameraBasis, dot, projectPointToNDC, sub } from "../math/mat4.js";
import { type CameraAngleEnum, type CameraDerived, resolveEffectiveGateMm, type ShotSizeEnum } from "../shot-rules/index.js";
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

function classifyHorizontalViewpoint(
  camPos: [number, number, number],
  actor: StagePayload["actors"][number] | undefined,
): { key: string; zh: string; en: string } {
  if (!actor) return { key: "front", zh: "正面视角", en: "front view" };
  const dx = camPos[0] - actor.transform.pos[0];
  const dz = camPos[2] - actor.transform.pos[2];
  const len = Math.hypot(dx, dz);
  if (len < 1e-4) return { key: "front", zh: "正面视角", en: "front view" };
  const rad = ((actor.transform.rot_y_deg ?? 0) * Math.PI) / 180;
  const fwdX = Math.sin(rad);
  const fwdZ = Math.cos(rad);
  const cosFacing = Math.max(-1, Math.min(1, (dx / len) * fwdX + (dz / len) * fwdZ));
  const deg = (Math.acos(cosFacing) * 180) / Math.PI;
  if (deg <= 22.5) return { key: "front", zh: "正面视角", en: "front view" };
  if (deg <= 67.5) return { key: "three_quarter_front", zh: "四分之三侧面视角", en: "three-quarter front view" };
  if (deg <= 112.5) return { key: "profile", zh: "正侧面视角", en: "side profile view" };
  if (deg <= 157.5) return { key: "three_quarter_back", zh: "四分之三背影视角", en: "three-quarter back view" };
  return { key: "back", zh: "背面视角", en: "back view" };
}

/**
 * Computes screen-space horizontal placement and camera-relative facing for multi-actor scenes,
 * so orbited cameras still describe left/right and facing-toward/away accurately.
 */
function classifyActorScreenPlacement(
  actor: StagePayload["actors"][number],
  basis: CameraBasis,
  focalMm: number,
  effectiveMm: [number, number],
): { sideZh: string; sideEn: string; facingZh: string; facingEn: string } {
  const projected = projectPointToNDC(actor.transform.pos, basis, focalMm, effectiveMm);
  const xCam = dot(sub(actor.transform.pos, basis.pos), basis.right);
  const isLeft = projected.zCam > 0.05 ? projected.nx <= -0.12 : xCam <= -0.15;
  const isRight = projected.zCam > 0.05 ? projected.nx >= 0.12 : xCam >= 0.15;
  const sideZh = isLeft ? "画面左侧" : isRight ? "画面右侧" : "画面中央";
  const sideEn = isLeft ? "on the left" : isRight ? "on the right" : "at the center";

  const rad = ((actor.transform.rot_y_deg ?? 0) * Math.PI) / 180;
  const actorFwdX = Math.sin(rad);
  const actorFwdZ = Math.cos(rad);
  const toCamX = basis.pos[0] - actor.transform.pos[0];
  const toCamZ = basis.pos[2] - actor.transform.pos[2];
  const toCamLen = Math.hypot(toCamX, toCamZ);
  const dirX = toCamLen > 1e-4 ? toCamX / toCamLen : -basis.fwd[0];
  const dirZ = toCamLen > 1e-4 ? toCamZ / toCamLen : -basis.fwd[2];

  const cosToCam = Math.max(-1, Math.min(1, actorFwdX * dirX + actorFwdZ * dirZ));
  const angleToCamDeg = (Math.acos(cosToCam) * 180) / Math.PI;
  const cosRight = actorFwdX * basis.right[0] + actorFwdZ * basis.right[2];

  let facingZh = "正面朝向";
  let facingEn = "facing camera";
  if (angleToCamDeg >= 135) {
    facingZh = "背向镜头";
    facingEn = "facing away";
  } else if (angleToCamDeg > 15 && cosRight > 0) {
    facingZh = "向右微侧";
    facingEn = "angled right";
  } else if (angleToCamDeg > 15 && cosRight < 0) {
    facingZh = "向左微侧";
    facingEn = "angled left";
  }
  return { sideZh, sideEn, facingZh, facingEn };
}

export function compileStagePrompt(
  stage: StagePayload,
  derived: CameraDerived,
  assetsById: Record<string, AdtCardEnvelope>,
  options?: {
    platform?: string;
    vocabularyMap?: PlatformVocabularyMap;
    lockedSegments?: Partial<PromptCompileSegments>;
    capsuleMode?: boolean;
    note?: string;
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

  const angleEnd: CameraAngleEnum = derived.angle_end;
  const angleZhBase =
    angleStart === angleEnd
      ? profile.angleMap[angleStart].zh
      : `${profile.angleMap[angleStart].zh}至${profile.angleMap[angleEnd].zh}`;
  const angleEnBase =
    angleStart === angleEnd
      ? profile.angleMap[angleStart].en
      : `${profile.angleMap[angleStart].en} to ${profile.angleMap[angleEnd].en}`;

  const angleZh = angleZhBase + (derived.dutch ? "，荷兰角" : "");
  const angleEn = angleEnBase + (derived.dutch ? ", dutch angle" : "");

  const subjectActor = stage.actors.find((a) => a.slot === stage.subject_slot) ?? stage.actors[0];
  const k0 = stage.camera.keyframes[0];
  const k1 = stage.camera.keyframes[stage.camera.keyframes.length - 1];
  const vpStart = classifyHorizontalViewpoint(k0.pos, subjectActor);
  const vpEnd = classifyHorizontalViewpoint(k1.pos, subjectActor);
  const viewpointZh = vpStart.key === vpEnd.key ? vpStart.zh : `${vpStart.zh}转${vpEnd.zh}`;
  const viewpointEn = vpStart.key === vpEnd.key ? vpStart.en : `${vpStart.en} to ${vpEnd.en}`;

  const framingZh =
    derived.framing === "ots"
      ? "，过肩镜头构图"
      : derived.framing === "two_shot"
        ? "，双人同框构图"
        : derived.framing === "three_shot" || derived.framing === "group"
          ? "，多人同框构图"
          : "";
  const framingEn =
    derived.framing === "ots"
      ? ", over-the-shoulder composition"
      : derived.framing === "two_shot"
        ? ", two-shot framing"
        : derived.framing === "three_shot" || derived.framing === "group"
          ? ", group shot framing"
          : "";

  const lensZh = profile.lensMap[derived.lens_band].zh;
  const lensEn = profile.lensMap[derived.lens_band].en;

  const selectedMoves = derived.moves.slice(0, profile.maxMovesPerShot);
  const moveZhBase = selectedMoves
    .map((m) => {
      if (m.primitive === "static") return profile.moveMap.static.zh;
      const speedZh = profile.speedMap[m.speed].zh;
      const moveTxtZh = profile.moveMap[m.primitive].zh;
      return moveTxtZh.startsWith(speedZh) ? moveTxtZh : `${speedZh}${moveTxtZh}`;
    })
    .join("并");
  const moveEnBase = selectedMoves
    .map((m) => {
      if (m.primitive === "static") return profile.moveMap.static.en;
      const speedEn = profile.speedMap[m.speed].en;
      const moveTxtEn = profile.moveMap[m.primitive].en;
      return moveTxtEn.toLowerCase().startsWith(speedEn.toLowerCase()) ? moveTxtEn : `${speedEn} ${moveTxtEn}`;
    })
    .join(" and ");
  const capsuleSuffixZh = platform === "seedance" && options?.capsuleMode ? "，参照胶囊白模控制图运镜" : "";
  const capsuleSuffixEn =
    platform === "seedance" && options?.capsuleMode ? ", following capsule whitebox control reference" : "";

  const aspectZh = stage.camera.gate.fit === "vertical_crop_9x16" ? "竖屏9:16" : "横屏16:9";
  const aspectEn = stage.camera.gate.fit === "vertical_crop_9x16" ? "Vertical 9:16" : "Horizontal 16:9";

  const locks = stage.prompt_locks ?? {};
  const locked = options?.lockedSegments ?? {};

  const camSeg =
    locks.camera && locked.camera
      ? locked.camera
      : {
          zh: `${aspectZh}，${shotZh}${framingZh}，${angleZh}，${viewpointZh}，${lensZh}，${moveZhBase}${capsuleSuffixZh}`,
          en: `${aspectEn}, ${shotEn}${framingEn}, ${angleEn}, ${viewpointEn}, ${lensEn}, ${moveEnBase}${capsuleSuffixEn}`,
        };

  const isMultiActor = stage.actors.length > 1;
  const basis0 = buildCameraBasis(k0.pos, k0.look_at, k0.roll_deg);
  const effectiveMm0 = resolveEffectiveGateMm(
    stage.camera.gate.sensor_mm,
    stage.camera.gate.fit,
    stage.camera.gate.effective_mm,
  );
  const subjPartsZh: string[] = [];
  const subjPartsEn: string[] = [];
  for (const actor of stage.actors) {
    const charCard = actor.character ? assetsById[actor.character] : undefined;
    const outfitCard = actor.outfit ? assetsById[actor.outfit] : undefined;
    const poseCard = actor.pose ? assetsById[actor.pose] : undefined;
    const motionCard = actor.motion?.id ? assetsById[actor.motion.id] : undefined;
    const exprCard = actor.expression ? assetsById[actor.expression] : undefined;

    const charAnchors = (charCard?.character as { anchors?: { lock_phrase_zh?: string; lock_phrase_en?: string } } | undefined)?.anchors;
    const zhDesc = charAnchors?.lock_phrase_zh ?? charCard?.title.zh ?? actor.body;
    const enDesc = charAnchors?.lock_phrase_en ?? charCard?.title.en ?? actor.body;

    // Support both open-source nested `outfit.prompt.{zh,en}` and commercial flat `outfit.prompt_{zh,en}`
    const outfitRaw = outfitCard?.outfit as
      | { prompt?: { zh?: string; en?: string }; prompt_zh?: string; prompt_en?: string }
      | undefined;
    const outfitZh = outfitRaw?.prompt?.zh ?? outfitRaw?.prompt_zh ?? outfitCard?.title.zh;
    const outfitEn = outfitRaw?.prompt?.en ?? outfitRaw?.prompt_en ?? outfitCard?.title.en;

    const exprPrompt = (exprCard?.expression as { prompt?: { zh?: string; en?: string } } | undefined)?.prompt;
    const exprZh = exprPrompt?.zh ?? exprCard?.title.zh;
    const exprEn = exprPrompt?.en ?? exprCard?.title.en;
    const motionTimeZh =
      actor.motion?.time_offset_s && actor.motion.time_offset_s > 0
        ? `${motionCard?.title.zh ?? actor.motion.id}（${actor.motion.time_offset_s.toFixed(1)}s切入）`
        : motionCard?.title.zh;
    const motionTimeEn =
      actor.motion?.time_offset_s && actor.motion.time_offset_s > 0
        ? `${motionCard?.title.en ?? actor.motion.id} (at ${actor.motion.time_offset_s.toFixed(1)}s)`
        : motionCard?.title.en;

    const actionZhList = [poseCard?.title.zh, motionTimeZh, exprZh].filter(Boolean);
    const actionEnList = [poseCard?.title.en, motionTimeEn, exprEn].filter(Boolean);

    let spatialZh = "";
    let spatialEn = "";
    if (isMultiActor) {
      const { sideZh, sideEn, facingZh, facingEn } = classifyActorScreenPlacement(
        actor,
        basis0,
        k0.focal_mm,
        effectiveMm0,
      );
      spatialZh = `${sideZh}${facingZh}的`;
      spatialEn = `positioned ${sideEn} (${facingEn}), `;
    }

    const actorZhTokens = [`${spatialZh}${zhDesc}`];
    if (outfitZh) actorZhTokens.push(`身穿${outfitZh}`);
    if (actionZhList.length > 0) actorZhTokens.push(`姿态与动作：${actionZhList.join("，")}`);
    subjPartsZh.push(actorZhTokens.join("，"));

    const actorEnTokens = [`${spatialEn}${enDesc}`];
    if (outfitEn) actorEnTokens.push(`wearing ${outfitEn}`);
    if (actionEnList.length > 0) actorEnTokens.push(`pose & action: ${actionEnList.join(", ")}`);
    subjPartsEn.push(actorEnTokens.join(", "));
  }
  const propTokensZh: string[] = [];
  const propTokensEn: string[] = [];
  for (const propItem of stage.props ?? []) {
    const propCard = assetsById[propItem.id];
    const states = (propCard?.prop as { states?: Array<{ key?: string; prompt_zh?: string; prompt_en?: string }> } | undefined)?.states;
    const matchedState = states?.find((s) => s.key === propItem.state);
    propTokensZh.push(matchedState?.prompt_zh ?? propCard?.title.zh ?? propItem.id);
    propTokensEn.push(matchedState?.prompt_en ?? propCard?.title.en ?? propItem.id);
  }
  if (propTokensZh.length > 0) {
    subjPartsZh.push(`道具交互：${propTokensZh.join("、")}`);
    subjPartsEn.push(`props: ${propTokensEn.join(", ")}`);
  }
  const subjSeg =
    locks.subject && locked.subject
      ? locked.subject
      : { zh: subjPartsZh.join("；"), en: subjPartsEn.join("; ") };

  const sceneCard = assetsById[stage.scene.id];
  const sceneVariants = (
    sceneCard?.scene as { variants?: Array<{ key?: string; prompt_zh?: string; prompt_en?: string }> } | undefined
  )?.variants;
  const matchedVariant = sceneVariants?.find((v) => v.key === stage.scene.variant);
  const sceneSeg =
    locks.scene && locked.scene
      ? locked.scene
      : {
          zh: matchedVariant?.prompt_zh ?? sceneCard?.title.zh ?? stage.scene.id,
          en: matchedVariant?.prompt_en ?? sceneCard?.title.en ?? stage.scene.id,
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

  const noteTrimmed = options?.note?.trim();
  const zhSegments = profile.templateOrder.map((k) => segments[k].zh).filter(Boolean);
  const enSegments = profile.templateOrder.map((k) => segments[k].en).filter(Boolean);
  if (noteTrimmed) {
    zhSegments.push(`剧情备注：${noteTrimmed}`);
    enSegments.push(`Director note: ${noteTrimmed}`);
  }

  const zh = zhSegments.join("。");
  const en = enSegments.join(". ");

  return {
    platform,
    map_version: registry.getVersion(),
    zh: zh + "。",
    en: en + ".",
    segments,
  };
}
