import type { Element } from "@zsx/spec";
import type { ExpandedContext } from "../types.js";
import {
  buildElementTextBag,
  elementMatchesToken,
  pushUniqueBlocked,
  pushUniqueWarning,
} from "./helpers.js";

const CLOSE_UP_HINTS = [
  "close_up",
  "closeup",
  "close-up",
  "extreme_close_up",
  "ecu",
  "cu",
  "特写",
  "大特写",
  "近景",
];

const WIDE_SHOT_TOKENS = [
  "extreme_long",
  "extreme_wide",
  "long_shot",
  "wide_shot",
  "full_shot",
  "establishing",
  "panoramic",
  "大远景",
  "远景",
  "全景",
  "大全景",
];

function isHailuoH3Version(version?: string): boolean {
  if (!version) {
    return true;
  }
  const lower = version.toLowerCase();
  return !lower.includes("2.3") && !lower.includes("02") && !lower.includes("director");
}

function hasAnyMatchingElement(
  elements: readonly Element[],
  tokens: readonly string[],
): Element | undefined {
  for (const el of elements) {
    for (const token of tokens) {
      if (elementMatchesToken(el, token)) {
        return el;
      }
    }
  }
  return undefined;
}

function isNoonHardLight(el: Element): boolean {
  const isLightOrTime =
    el.field === "3.3_lighting" ||
    el.field === "2.3_time" ||
    el.id.startsWith("D3.LIGHT.") ||
    el.id.startsWith("D2.TIME.");
  if (!isLightOrTime) {
    return false;
  }
  const bag = buildElementTextBag(el);
  return (
    bag.includes("noon_hard") ||
    bag.includes("midday") ||
    bag.includes("正午") ||
    bag.includes("烈日") ||
    (bag.includes("日光") && bag.includes("硬光")) ||
    (bag.includes("sunlight") && bag.includes("hard"))
  );
}

function isCoolBlueMoonlight(el: Element): boolean {
  const isLightOrTime =
    el.field === "3.3_lighting" ||
    el.field === "2.3_time" ||
    el.id.startsWith("D3.LIGHT.") ||
    el.id.startsWith("D2.TIME.");
  if (!isLightOrTime) {
    return false;
  }
  const bag = buildElementTextBag(el);
  return (
    bag.includes("moonlight") ||
    bag.includes("月光") ||
    bag.includes("冷蓝月") ||
    bag.includes("cool_blue_moon")
  );
}

function isDollyMove(el: Element): boolean {
  return (
    elementMatchesToken(el, "push_in") ||
    elementMatchesToken(el, "pull_out") ||
    el.id.startsWith("D3.MOVE.DOLLY.")
  );
}

function isOpticalZoom(el: Element): boolean {
  const bag = buildElementTextBag(el);
  if (bag.includes("hitchcock") || bag.includes("dolly_zoom") || bag.includes("希区柯克")) {
    return false;
  }
  return (
    elementMatchesToken(el, "zoom_in") ||
    elementMatchesToken(el, "zoom_out") ||
    el.id.startsWith("D3.MOVE.LENS.zoom") ||
    el.id.startsWith("D3.MOVE.ZOOM.")
  );
}

function isHitchcockMove(el: Element): boolean {
  const bag = buildElementTextBag(el);
  return (
    bag.includes("hitchcock") ||
    bag.includes("dolly_zoom") ||
    bag.includes("dolly zoom") ||
    bag.includes("希区柯克")
  );
}

function isPanMove(el: Element): boolean {
  return (
    elementMatchesToken(el, "pan_left") ||
    elementMatchesToken(el, "pan_right") ||
    el.id.toLowerCase().includes(".pan_") ||
    el.id.toLowerCase().endsWith(".pan")
  );
}

function isTruckMove(el: Element): boolean {
  return (
    elementMatchesToken(el, "truck_left") ||
    elementMatchesToken(el, "truck_right") ||
    el.id.startsWith("D3.MOVE.TRUCK.")
  );
}

/**
 * Stage ②: Validates all 6 guardrail categories from `docs/STANDARD.md` §5:
 * 1. Parameter mutex & lifecycle
 * 2. Semantic conflicts (lighting, move opposites, dolly+zoom, speed, Hailuo pan+truck)
 * 3. I2V first-frame shot boundary (Runway & Hailuo)
 * 4. Rights, compliance & NSFW sanitization
 * 5. Dialogue lip-sync shot protection
 * 6. Time-freeze static camera prohibition
 */
export function validateGuardrails(ctx: ExpandedContext): ExpandedContext {
  const { input, specs, elements, recipes, lockedSlots, warnings, blocked } = ctx;
  const target = input.targetModel.toLowerCase();
  const refs = input.canonicalOverrides?.references ?? [];
  const hasNonFrameRefs =
    input.hasReferenceAssets === true ||
    refs.some(
      (r) =>
        r.role === "reference_image" ||
        r.role === "reference_video" ||
        r.role === "feature_video" ||
        r.role === "base_video" ||
        r.role === "element",
    );
  const featureBindings = specs.model_compatibility?.api_feature_bindings;

  // --- 1. Parameter Mutex & Lifecycle ---
  if (ctx.forbidModels.some((m) => m.toLowerCase() === target)) {
    pushUniqueBlocked(blocked, {
      ruleId: "FORBID_MODEL_CONFLICT",
      message: `Target model "${input.targetModel}" is forbidden by a selected element or recipe.`,
      conflictingIds: [input.targetModel],
    });
  }

  // Wan flf2v + reference images/videos
  if (target === "wan" && specs.input_mode === "flf2v") {
    const hasWanRefBindings =
      featureBindings?.["reference_images"] !== undefined ||
      featureBindings?.["video_list"] !== undefined;
    if (hasNonFrameRefs || hasWanRefBindings) {
      pushUniqueBlocked(blocked, {
        ruleId: "WAN_FLF2V_REF_MUTEX",
        message:
          "Wan 3.0 first-last-frame mode (flf2v) forbids passing reference_images or video_list.",
        suggestedFix:
          "Switch input_mode to r2v or remove reference_image/reference_video assets.",
      });
    }
  }

  // Seedance edit / flf2v auto-locks aspect_ratio = "adaptive"
  if (target === "seedance" && (specs.input_mode === "edit" || specs.input_mode === "flf2v")) {
    if (specs.aspect_ratio !== undefined && specs.aspect_ratio !== "adaptive") {
      pushUniqueWarning(warnings, {
        code: "SEEDANCE_ADAPTIVE_RATIO_LOCKED",
        message: `Seedance "${specs.input_mode}" mode forces aspect_ratio="adaptive" (clamped from "${specs.aspect_ratio}").`,
        field: "specs.aspect_ratio",
      });
    }
    (specs as Record<string, unknown>)["aspect_ratio"] = "adaptive";
    lockedSlots["aspect_ratio"] = "adaptive";
  }

  // PixVerse 1080p or duration_sec !== 5 disables speed_mode === "fast"
  if (target === "pixverse" && specs.duration_and_fps?.speed_mode === "fast") {
    const res = specs.resolution_and_quality?.resolution;
    const dur = specs.duration_and_fps.duration_sec;
    if (res === "1080p" || (dur !== undefined && dur !== 5)) {
      pushUniqueBlocked(blocked, {
        ruleId: "PIXVERSE_FAST_MODE_INVALID",
        message: `PixVerse fast mode is prohibited when resolution is 1080p or duration_sec (${String(dur)}) !== 5.`,
        suggestedFix: 'Use speed_mode="std" (normal), or set resolution <= 720p and duration_sec = 5.',
      });
    }
  }

  // PixVerse template_id + camera_movement mutex
  if (target === "pixverse") {
    const hasTemplate =
      Boolean(input.templateId) ||
      Boolean(featureBindings?.["template_id"]) ||
      Boolean(featureBindings?.["template"]);
    const hasCameraMove =
      Boolean(featureBindings?.["camera_movement"]) ||
      elements.some((el) => el.id.startsWith("D3.MOVE."));
    if (hasTemplate && hasCameraMove) {
      pushUniqueBlocked(blocked, {
        ruleId: "PIXVERSE_TEMPLATE_CAMERA_MUTEX",
        message: "PixVerse forbids passing template_id together with camera_movement.",
        suggestedFix: "Remove either template_id or camera movement control.",
      });
    }
  }

  // Kling voice_profile_id + preset_voice_id mutex
  if (target === "kling") {
    const audio = specs.audio_track_spec;
    if (audio?.voice_profile_id && audio?.preset_voice_id) {
      pushUniqueBlocked(blocked, {
        ruleId: "KLING_VOICE_MUTEX",
        message: "Kling forbids passing custom voice_profile_id and preset_voice_id simultaneously.",
        suggestedFix: "Provide either voice_profile_id or preset_voice_id, not both.",
      });
    }
  }

  // Hailuo H3 t2v + aspect_ratio === "adaptive" forbidden
  if (target === "hailuo" && isHailuoH3Version(input.modelVersion)) {
    const mode = specs.input_mode ?? "t2v";
    if (mode === "t2v" && specs.aspect_ratio === "adaptive") {
      pushUniqueBlocked(blocked, {
        ruleId: "HAILUO_H3_T2V_ADAPTIVE_FORBIDDEN",
        message: 'Hailuo H3 T2V mode requires an explicit aspect ratio; "adaptive" is forbidden.',
        suggestedFix: 'Specify a concrete aspect_ratio such as "16:9" or "9:16".',
      });
    }
    if (mode === "flf2v" && hasNonFrameRefs) {
      pushUniqueBlocked(blocked, {
        ruleId: "HAILUO_H3_FLF2V_REF_MUTEX",
        message: "Hailuo H3 first-last-frame mode (flf2v) cannot be mixed with reference assets.",
        suggestedFix: "Remove reference_image/reference_video assets or switch to r2v.",
      });
    }
  }

  // Luma Ray3.2 loop_mode !== "none" mutex with 10s / HDR / last_frame
  if (target === "luma") {
    const loopMode = specs.ai_reusability?.loop_mode;
    if (loopMode !== undefined && loopMode !== "none") {
      const dur = specs.duration_and_fps?.duration_sec;
      const is10s = dur !== undefined && dur >= 8;
      const isHdr = specs.resolution_and_quality?.dynamic_range === "hdr";
      const hasLastFrame =
        specs.input_mode === "flf2v" || refs.some((r) => r.role === "last_frame");
      if (is10s || isHdr || hasLastFrame) {
        pushUniqueBlocked(blocked, {
          ruleId: "LUMA_LOOP_MUTEX",
          message:
            "Luma Ray 3.2 loop mode cannot be combined with 10s duration, HDR dynamic_range, or last_frame.",
          suggestedFix: 'Set loop_mode="none", or use 5s SDR without last_frame.',
        });
      }
    }
  }

  // --- 2. Semantic Conflicts ---
  const noonHard = elements.find(isNoonHardLight);
  const coolMoon = elements.find(isCoolBlueMoonlight);
  if (noonHard && coolMoon && noonHard.id !== coolMoon.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_LIGHT_MUTEX",
      message: `Conflicting lighting polarity: "${noonHard.id}" (hard midday sunlight) cannot be combined with "${coolMoon.id}" (cool blue moonlight).`,
      conflictingIds: [noonHard.id, coolMoon.id],
      suggestedFix: "Keep a single consistent lighting polarity.",
    });
  }

  const pushIn = hasAnyMatchingElement(elements, ["push_in", "dolly_in"]);
  const pullOut = hasAnyMatchingElement(elements, ["pull_out", "dolly_out"]);
  if (pushIn && pullOut && pushIn.id !== pullOut.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_MOVE_OPPOSITE",
      message: `Opposite camera movements "${pushIn.id}" and "${pullOut.id}" cannot be selected together.`,
      conflictingIds: [pushIn.id, pullOut.id],
      suggestedFix: "Use segments to separate push-in and pull-out across shots.",
    });
  }

  const panLeft = hasAnyMatchingElement(elements, ["pan_left"]);
  const panRight = hasAnyMatchingElement(elements, ["pan_right"]);
  if (panLeft && panRight && panLeft.id !== panRight.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_MOVE_OPPOSITE",
      message: `Opposite pan movements "${panLeft.id}" and "${panRight.id}" cannot be selected together.`,
      conflictingIds: [panLeft.id, panRight.id],
    });
  }

  const truckLeft = hasAnyMatchingElement(elements, ["truck_left"]);
  const truckRight = hasAnyMatchingElement(elements, ["truck_right"]);
  if (truckLeft && truckRight && truckLeft.id !== truckRight.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_MOVE_OPPOSITE",
      message: `Opposite truck movements "${truckLeft.id}" and "${truckRight.id}" cannot be selected together.`,
      conflictingIds: [truckLeft.id, truckRight.id],
    });
  }

  const dollyEl = elements.find(isDollyMove);
  const zoomEl = elements.find(isOpticalZoom);
  const hitchcockEl = elements.find(isHitchcockMove);
  if (dollyEl && zoomEl && !hitchcockEl) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_DOLLY_ZOOM_MUTEX",
      message: `Physical dolly "${dollyEl.id}" and optical zoom "${zoomEl.id}" cannot be combined without a Hitchcock/dolly-zoom element.`,
      conflictingIds: [dollyEl.id, zoomEl.id],
      suggestedFix: "Select either dolly or zoom, or explicitly use a dolly-zoom (Hitchcock) element.",
    });
  }

  const slowMo = hasAnyMatchingElement(elements, ["slow_mo", "super_slow"]);
  const timelapse = hasAnyMatchingElement(elements, ["timelapse", "hyperlapse", "fast_forward"]);
  if (slowMo && timelapse && slowMo.id !== timelapse.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_SPEED_MUTEX",
      message: `Conflicting temporal speeds "${slowMo.id}" (slow motion) and "${timelapse.id}" (time-lapse) cannot be selected together.`,
      conflictingIds: [slowMo.id, timelapse.id],
    });
  }

  if (target === "hailuo") {
    const panEl = elements.find(isPanMove);
    const truckEl = elements.find(isTruckMove);
    if (panEl && truckEl && panEl.id !== truckEl.id) {
      pushUniqueBlocked(blocked, {
        ruleId: "HAILUO_PAN_TRUCK_MUTEX",
        message: `Hailuo forbids mixing Pan ("${panEl.id}") and Truck ("${truckEl.id}") in the same shot.`,
        conflictingIds: [panEl.id, truckEl.id],
        suggestedFix: "Choose either Pan or Truck for this shot.",
      });
    }
  }

  // --- 3. I2V First-Frame Shot Boundary ---
  if (specs.input_mode === "i2v" && (target === "runway" || target === "hailuo")) {
    const hint = (input.firstFrameShotHint ?? "").toLowerCase();
    const isCloseUpFirstFrame = CLOSE_UP_HINTS.some((token) => hint.includes(token));
    if (isCloseUpFirstFrame) {
      const wideShot = hasAnyMatchingElement(elements, WIDE_SHOT_TOKENS);
      if (wideShot) {
        pushUniqueBlocked(blocked, {
          ruleId: "I2V_SHOT_BOUNDARY_EXCEEDED",
          message: `I2V first frame is "${input.firstFrameShotHint}", which cannot jump to wider framing "${wideShot.id}" on ${target}.`,
          conflictingIds: [wideShot.id],
          suggestedFix: "Keep framing within close-up/medium-close-up bounds or switch to t2v.",
        });
      }
    }
  }

  // --- 4. Rights, Compliance & NSFW ---
  const auditTags = (specs.rights_and_compliance?.compliance_audit_tags ?? []).map((t) =>
    t.toLowerCase(),
  );
  const nsfwElement = elements.find((el) => el.safety?.nsfw === true);
  const nsfwRecipe = recipes.find((r) => r.safety?.nsfw === true);
  if (
    nsfwElement ||
    nsfwRecipe ||
    specs.safety?.nsfw === true ||
    auditTags.includes("nsfw") ||
    auditTags.includes("18+")
  ) {
    pushUniqueBlocked(blocked, {
      ruleId: "COMPLIANCE_BLOCKED",
      message: "NSFW / 18+ content is strictly prohibited by project safety policy.",
      ...(nsfwElement ? { conflictingIds: [nsfwElement.id] } : nsfwRecipe ? { conflictingIds: [nsfwRecipe.id] } : {}),
    });
  }

  if (specs.rights_and_compliance?.commercial_license_tier === "commercial") {
    const restrictedEl = elements.find(
      (el) => el.safety?.likeness === true || el.safety?.ip === true,
    );
    const restrictedRecipe = recipes.find(
      (r) =>
        r.safety?.likeness === true ||
        r.safety?.ip === true ||
        r.specs?.rights_and_compliance?.commercial_license_tier === "non_commercial" ||
        r.specs?.rights_and_compliance?.commercial_license_tier === "internal_only",
    );
    const hasNonCommercialTag =
      auditTags.includes("non_commercial") ||
      auditTags.includes("personal_only") ||
      auditTags.includes("unlicensed_likeness");

    if (restrictedEl || restrictedRecipe || hasNonCommercialTag) {
      const badId = restrictedEl?.id ?? restrictedRecipe?.id;
      pushUniqueBlocked(blocked, {
        ruleId: "COMPLIANCE_BLOCKED",
        message:
          "Non-commercial or unverified likeness/IP asset cannot be compiled under commercial_license_tier='commercial'.",
        ...(badId ? { conflictingIds: [badId] } : {}),
        suggestedFix:
          "Replace restricted assets with commercially cleared alternatives or change commercial_license_tier.",
      });
    }
  }

  // --- 5. Lip-Sync Shot Protection ---
  const hasDialogue = (input.canonicalOverrides?.dialogue?.length ?? 0) > 0;
  const hasVoiceElement = elements.some((el) => {
    if (el.id.startsWith("SND.VOICE.") || el.field === "A.3_voice") {
      return true;
    }
    const bag = buildElementTextBag(el);
    return (
      el.field === "1.3_action" &&
      (bag.includes("lip-sync") || bag.includes("lipsync") || bag.includes("对白") || bag.includes("口型"))
    );
  });

  if (hasDialogue || hasVoiceElement) {
    const unsafeFraming = hasAnyMatchingElement(elements, [
      "D3.SHOT.STD.extreme_long",
      "extreme_long",
      "extreme_wide",
      "大远景",
      "D3.MOVE.FPV.fpv",
      "fpv",
      "穿越机",
      "D3.MOVE.WHIP.whip_pan",
      "whip_pan",
      "甩镜",
      "D3.ANGLE.VERT.worms_eye",
      "worms_eye",
      "虫视",
    ]);
    if (unsafeFraming) {
      pushUniqueBlocked(blocked, {
        ruleId: "LIP_SYNC_SHOT_PROTECTED",
        message: `Dialogue/lip-sync shot forbids "${unsafeFraming.id}" (extreme long / FPV / whip pan / worm's eye).`,
        conflictingIds: [unsafeFraming.id],
        suggestedFix: "Lock framing to medium shot or close-up (中景至近景) for clear lip-sync.",
      });
    }
  }

  // --- 6. Time Freeze Static Camera Prohibition ---
  const timeFreezeEl = hasAnyMatchingElement(elements, ["time_freeze", "时间冻结", "冲击波"]);
  const staticCamEl = hasAnyMatchingElement(elements, ["static", "locked_off", "固定镜头", "固定机位"]);
  if (timeFreezeEl && staticCamEl) {
    pushUniqueBlocked(blocked, {
      ruleId: "TIME_FREEZE_STATIC_FORBIDDEN",
      message: `Time-freeze element "${timeFreezeEl.id}" forbids static camera "${staticCamEl.id}".`,
      conflictingIds: [timeFreezeEl.id, staticCamEl.id],
      suggestedFix: "Use bullet-time (子弹时间) or dolly push-in (推镜头) instead of static camera.",
    });
  }

  return ctx;
}
