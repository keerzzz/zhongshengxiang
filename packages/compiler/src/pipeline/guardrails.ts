import { containsPrivateDeliveryData, type Element } from "@zsx/spec";
import type { ExpandedContext } from "../types.js";
import { RECIPE_INPUT_SLOTS } from "./recipe-inputs.js";
import {
  buildElementTextBag,
  detectD4LeakInFreeText,
  elementMatchesToken,
  pickMsg,
  pushUniqueBlocked,
  pushUniqueWarning,
  resolveMessageLanguage,
} from "./helpers.js";
import { LUMA_DURATIONS, nearestDiscreteDuration } from "./rules.js";
import {
  isDirectCameraGazeElement,
  isOffAxisDialogueElement,
  resolveSpatialDirectiveBindings,
} from "./spatial.js";

const CLOSE_UP_SUBSTRINGS = [
  "close_up",
  "closeup",
  "close-up",
  "extreme_close_up",
  "特写",
  "大特写",
  "近景",
];

const CLOSE_UP_ABBREV_RE = /(?:^|[^a-z0-9])e?cu(?:$|[^a-z0-9])/i;

function isCloseUpHintText(rawHint: string | undefined): boolean {
  if (!rawHint) return false;
  const lower = rawHint.toLowerCase();
  if (CLOSE_UP_SUBSTRINGS.some((token) => lower.includes(token))) {
    return true;
  }
  return CLOSE_UP_ABBREV_RE.test(lower);
}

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
export function validateGuardrails<T extends ExpandedContext>(
  ctx: T,
  targetOverride?: { readonly model?: string; readonly modelVersion?: string },
): T {
  const { input, specs, elements, recipes, lockedSlots, warnings, blocked } = ctx;
  const msgLang = resolveMessageLanguage(input);
  const effectiveModelName = targetOverride?.model ?? input.targetModel;
  const effectiveModelVersion = targetOverride?.modelVersion ?? input.modelVersion;
  const target = effectiveModelName.toLowerCase();

  // Some adapters report omitted negatives in warnings. Do not echo private input there.
  if (containsPrivateDeliveryData(input.canonicalOverrides?.negativeHints)) {
    pushUniqueBlocked(blocked, {
      ruleId: "SENSITIVE_MEDIA_IN_TEXT",
      message: pickMsg(msgLang, "负向提示含私密信息，请先移除。", "Remove private details from negative instructions."),
    });
  }

  // --- 0. Red Line 1: D4 Spec Leak Check in FreeText & Segments ---
  const freeTextSources: Array<{ readonly field: string; readonly value: string | undefined }> = [
    { field: "canonicalOverrides.freeText.zh", value: input.canonicalOverrides?.freeText?.zh },
    { field: "canonicalOverrides.freeText.en", value: input.canonicalOverrides?.freeText?.en },
  ];
  for (const seg of input.canonicalOverrides?.segments ?? []) {
    freeTextSources.push({
      field: `canonicalOverrides.segments[${seg.index}].prompt.zh`,
      value: seg.prompt?.zh,
    });
    freeTextSources.push({
      field: `canonicalOverrides.segments[${seg.index}].prompt.en`,
      value: seg.prompt?.en,
    });
  }
  for (const src of freeTextSources) {
    const leakedToken = detectD4LeakInFreeText(src.value);
    if (leakedToken) {
      pushUniqueBlocked(blocked, {
        ruleId: "D4_SPEC_IN_FREETEXT_FORBIDDEN",
        message: pickMsg(
          msgLang,
          `红线拦截：自由补充文本（${src.field}）包含 D4 技术规格标记「${leakedToken}」，规格参数严禁进入提示词正文。`,
          `Red-line block: free text (${src.field}) contains D4 specification token "${leakedToken}"; specs must never enter prompt text.`,
        ),
        suggestedFix: pickMsg(
          msgLang,
          `请从自由文本中移除「${leakedToken}」，改由右侧 D4 规格配置（specs）承载画幅、分辨率、帧率或种子。`,
          `Remove "${leakedToken}" from free text and configure ratio/resolution/fps/seed in structured D4 specs.`,
        ),
      });
    }
  }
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
      message: pickMsg(
        msgLang,
        `目标模型「${effectiveModelName}」被当前选中的元素或配方禁用。`,
        `Target model "${effectiveModelName}" is forbidden by a selected element or recipe.`,
      ),
      conflictingIds: [effectiveModelName],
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
        message: pickMsg(
          msgLang,
          "通义万相 Wan 3.0 首尾帧模式（flf2v）禁止同时传入 reference_images 或 video_list。",
          "Wan 3.0 first-last-frame mode (flf2v) forbids passing reference_images or video_list.",
        ),
        suggestedFix: pickMsg(
          msgLang,
          "请将 input_mode 切换为 r2v，或移除参考图/参考视频素材。",
          "Switch input_mode to r2v or remove reference_image/reference_video assets.",
        ),
      });
    }
  }

  // Seedance edit / flf2v auto-locks aspect_ratio = "adaptive"
  if (target === "seedance" && (specs.input_mode === "edit" || specs.input_mode === "flf2v")) {
    if (specs.aspect_ratio !== undefined && specs.aspect_ratio !== "adaptive") {
      pushUniqueWarning(warnings, {
        code: "SEEDANCE_ADAPTIVE_RATIO_LOCKED",
        message: pickMsg(
          msgLang,
          `即梦 Seedance 在「${specs.input_mode}」模式下强制锁定 aspect_ratio="adaptive"（已由「${specs.aspect_ratio}」自动收口）。`,
          `Seedance "${specs.input_mode}" mode forces aspect_ratio="adaptive" (clamped from "${specs.aspect_ratio}").`,
        ),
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
        message: pickMsg(
          msgLang,
          `PixVerse 在分辨率为 1080p 或时长 duration_sec（${String(dur)}）不等于 5 秒时，禁止开启极速模式（speed_mode="fast"）。`,
          `PixVerse fast mode is prohibited when resolution is 1080p or duration_sec (${String(dur)}) !== 5.`,
        ),
        suggestedFix: pickMsg(
          msgLang,
          '请改用 speed_mode="std"（标准模式），或将分辨率降至 720p 及以下且 duration_sec 设为 5。',
          'Use speed_mode="std" (normal), or set resolution <= 720p and duration_sec = 5.',
        ),
      });
    }
  }

  // PixVerse template_id + camera_movement mutex
  if (target === "pixverse") {
    const hasRecipePixverseTemplate = recipes.some((r) => {
      if (r.api_param_bindings?.["pixverse"] !== undefined) return true;
      const tpl = r.native_templates?.["pixverse"];
      if (typeof tpl === "string") return true;
      if (tpl && typeof tpl === "object" && (tpl.template_id || tpl.params?.["template_id"])) {
        return true;
      }
      return false;
    });
    const hasTemplate =
      Boolean(input.templateId) ||
      Boolean(featureBindings?.["template_id"]) ||
      Boolean(featureBindings?.["template"]) ||
      hasRecipePixverseTemplate;
    const hasCameraMove =
      Boolean(featureBindings?.["camera_movement"]) ||
      elements.some((el) => el.id.startsWith("D3.MOVE."));
    if (hasTemplate && hasCameraMove) {
      pushUniqueBlocked(blocked, {
        ruleId: "PIXVERSE_TEMPLATE_CAMERA_MUTEX",
        message: pickMsg(
          msgLang,
          "PixVerse 禁止同时传入 template_id 特效模板与 camera_movement 运镜控制。",
          "PixVerse forbids passing template_id together with camera_movement.",
        ),
        suggestedFix: pickMsg(
          msgLang,
          "请移除 template_id 模板或取消运镜控制元素。",
          "Remove either template_id or camera movement control.",
        ),
      });
    }
  }

  // Kling voice_profile_id + preset_voice_id mutex
  if (target === "kling") {
    const audio = specs.audio_track_spec;
    if (audio?.voice_profile_id && audio?.preset_voice_id) {
      pushUniqueBlocked(blocked, {
        ruleId: "KLING_VOICE_MUTEX",
        message: pickMsg(
          msgLang,
          "可灵 Kling 禁止同时传入自定义音色 voice_profile_id 与预设音色 preset_voice_id。",
          "Kling forbids passing custom voice_profile_id and preset_voice_id simultaneously.",
        ),
        suggestedFix: pickMsg(
          msgLang,
          "请二选一，仅保留 voice_profile_id 或 preset_voice_id。",
          "Provide either voice_profile_id or preset_voice_id, not both.",
        ),
      });
    }
  }

  // Hailuo H3 t2v + aspect_ratio === "adaptive" forbidden
  if (target === "hailuo" && isHailuoH3Version(effectiveModelVersion)) {
    const mode = specs.input_mode ?? "t2v";
    if (mode === "t2v" && specs.aspect_ratio === "adaptive") {
      pushUniqueBlocked(blocked, {
        ruleId: "HAILUO_H3_T2V_ADAPTIVE_FORBIDDEN",
        message: pickMsg(
          msgLang,
          '海螺 Hailuo H3 文生视频（T2V）模式必须指定明确画幅比例，禁止使用 "adaptive"。',
          'Hailuo H3 T2V mode requires an explicit aspect ratio; "adaptive" is forbidden.',
        ),
        suggestedFix: pickMsg(
          msgLang,
          '请指定具体画幅比例，例如 "16:9" 或 "9:16"。',
          'Specify a concrete aspect_ratio such as "16:9" or "9:16".',
        ),
      });
    }
    if (mode === "flf2v" && hasNonFrameRefs) {
      pushUniqueBlocked(blocked, {
        ruleId: "HAILUO_H3_FLF2V_REF_MUTEX",
        message: pickMsg(
          msgLang,
          "海螺 Hailuo H3 首尾帧模式（flf2v）不可与参考图/参考视频素材混用。",
          "Hailuo H3 first-last-frame mode (flf2v) cannot be mixed with reference assets.",
        ),
        suggestedFix: pickMsg(
          msgLang,
          "请移除 reference_image / reference_video 素材，或切换为 r2v 模式。",
          "Remove reference_image/reference_video assets or switch to r2v.",
        ),
      });
    }
  }

  // Luma Ray3.2 loop_mode !== "none" mutex with 10s / HDR / last_frame
  if (target === "luma") {
    const loopMode = specs.ai_reusability?.loop_mode;
    if (loopMode !== undefined && loopMode !== "none") {
      const dur = specs.duration_and_fps?.duration_sec;
      const is10s = dur !== undefined && nearestDiscreteDuration(dur, LUMA_DURATIONS, LUMA_DURATIONS[0]) === 10;
      const isHdr = specs.resolution_and_quality?.dynamic_range === "hdr";
      const hasLastFrame =
        specs.input_mode === "flf2v" || refs.some((r) => r.role === "last_frame");
      if (is10s || isHdr || hasLastFrame) {
        pushUniqueBlocked(blocked, {
          ruleId: "LUMA_LOOP_MUTEX",
          message: pickMsg(
            msgLang,
            "Luma Ray 3.2 循环模式（loop_mode）不可与 10 秒时长、HDR 动态范围或尾帧（last_frame）同时使用。",
            "Luma Ray 3.2 loop mode cannot be combined with 10s duration, HDR dynamic_range, or last_frame.",
          ),
          suggestedFix: pickMsg(
            msgLang,
            '请将 loop_mode 设为 "none"，或改用 5 秒 SDR 且不传入尾帧。',
            'Set loop_mode="none", or use 5s SDR without last_frame.',
          ),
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
      message: pickMsg(
        msgLang,
        `光影极性冲突：「${noonHard.id}」（正午强日光）不能与「${coolMoon.id}」（冷蓝月光）同时使用。`,
        `Conflicting lighting polarity: "${noonHard.id}" (hard midday sunlight) cannot be combined with "${coolMoon.id}" (cool blue moonlight).`,
      ),
      conflictingIds: [noonHard.id, coolMoon.id],
      suggestedFix: pickMsg(
        msgLang,
        "请保持单一且一致的光影极性。",
        "Keep a single consistent lighting polarity.",
      ),
    });
  }

  const pushIn = hasAnyMatchingElement(elements, ["push_in", "dolly_in"]);
  const pullOut = hasAnyMatchingElement(elements, ["pull_out", "dolly_out"]);
  if (pushIn && pullOut && pushIn.id !== pullOut.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_MOVE_OPPOSITE",
      message: pickMsg(
        msgLang,
        `反向推拉运镜「${pushIn.id}」与「${pullOut.id}」不可在同一镜头中同时选择。`,
        `Opposite camera movements "${pushIn.id}" and "${pullOut.id}" cannot be selected together.`,
      ),
      conflictingIds: [pushIn.id, pullOut.id],
      suggestedFix: pickMsg(
        msgLang,
        "请使用多镜头分段（segments）将推近与拉远拆分到不同镜头中。",
        "Use segments to separate push-in and pull-out across shots.",
      ),
    });
  }

  const panLeft = hasAnyMatchingElement(elements, ["pan_left"]);
  const panRight = hasAnyMatchingElement(elements, ["pan_right"]);
  if (panLeft && panRight && panLeft.id !== panRight.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_MOVE_OPPOSITE",
      message: pickMsg(
        msgLang,
        `反向摇镜「${panLeft.id}」与「${panRight.id}」不可同时选择。`,
        `Opposite pan movements "${panLeft.id}" and "${panRight.id}" cannot be selected together.`,
      ),
      conflictingIds: [panLeft.id, panRight.id],
      suggestedFix: pickMsg(
        msgLang,
        "请只保留一个摇镜方向，或拆分为多镜头分段。",
        "Keep only one pan direction or split across segments.",
      ),
    });
  }

  const truckLeft = hasAnyMatchingElement(elements, ["truck_left"]);
  const truckRight = hasAnyMatchingElement(elements, ["truck_right"]);
  if (truckLeft && truckRight && truckLeft.id !== truckRight.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_MOVE_OPPOSITE",
      message: pickMsg(
        msgLang,
        `反向横移「${truckLeft.id}」与「${truckRight.id}」不可同时选择。`,
        `Opposite truck movements "${truckLeft.id}" and "${truckRight.id}" cannot be selected together.`,
      ),
      conflictingIds: [truckLeft.id, truckRight.id],
      suggestedFix: pickMsg(
        msgLang,
        "请只保留一个横移方向，或拆分为多镜头分段。",
        "Keep only one truck direction or split across segments.",
      ),
    });
  }

  const dollyEl = elements.find(isDollyMove);
  const zoomEl = elements.find(isOpticalZoom);
  const hitchcockEl = elements.find(isHitchcockMove);
  if (dollyEl && zoomEl && !hitchcockEl) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_DOLLY_ZOOM_MUTEX",
      message: pickMsg(
        msgLang,
        `物理推拉「${dollyEl.id}」与光学变焦「${zoomEl.id}」不可在未指定希区柯克变焦元素时同时组合。`,
        `Physical dolly "${dollyEl.id}" and optical zoom "${zoomEl.id}" cannot be combined without a Hitchcock/dolly-zoom element.`,
      ),
      conflictingIds: [dollyEl.id, zoomEl.id],
      suggestedFix: pickMsg(
        msgLang,
        "请只保留推拉或变焦其一，或改用希区柯克（Dolly Zoom）专属元素。",
        "Select either dolly or zoom, or explicitly use a dolly-zoom (Hitchcock) element.",
      ),
    });
  }

  const slowMo = hasAnyMatchingElement(elements, ["slow_mo", "super_slow"]);
  const timelapse = hasAnyMatchingElement(elements, ["timelapse", "hyperlapse", "fast_forward"]);
  if (slowMo && timelapse && slowMo.id !== timelapse.id) {
    pushUniqueBlocked(blocked, {
      ruleId: "SEMANTIC_SPEED_MUTEX",
      message: pickMsg(
        msgLang,
        `时间流速冲突：「${slowMo.id}」（慢动作）与「${timelapse.id}」（延时摄影）不可同时选择。`,
        `Conflicting temporal speeds "${slowMo.id}" (slow motion) and "${timelapse.id}" (time-lapse) cannot be selected together.`,
      ),
      conflictingIds: [slowMo.id, timelapse.id],
    });
  }

  if (target === "hailuo") {
    const panEl = elements.find(isPanMove);
    const truckEl = elements.find(isTruckMove);
    if (panEl && truckEl && panEl.id !== truckEl.id) {
      pushUniqueBlocked(blocked, {
        ruleId: "HAILUO_PAN_TRUCK_MUTEX",
        message: pickMsg(
          msgLang,
          `海螺 Hailuo 禁止在同一镜头中混用摇镜（「${panEl.id}」）与横移（「${truckEl.id}」）。`,
          `Hailuo forbids mixing Pan ("${panEl.id}") and Truck ("${truckEl.id}") in the same shot.`,
        ),
        conflictingIds: [panEl.id, truckEl.id],
        suggestedFix: pickMsg(
          msgLang,
          "请在本镜头中仅保留摇镜（Pan）或横移（Truck）其中之一。",
          "Choose either Pan or Truck for this shot.",
        ),
      });
    }
  }

  // --- 3. I2V First-Frame Shot Boundary ---
  if (specs.input_mode === "i2v" && (target === "runway" || target === "hailuo")) {
    const isCloseUpFirstFrame = isCloseUpHintText(input.firstFrameShotHint);
    if (isCloseUpFirstFrame) {
      const wideShot = hasAnyMatchingElement(elements, WIDE_SHOT_TOKENS);
      if (wideShot) {
        pushUniqueBlocked(blocked, {
          ruleId: "I2V_SHOT_BOUNDARY_EXCEEDED",
          message: pickMsg(
            msgLang,
            `图生视频（I2V）首帧景别为「${input.firstFrameShotHint}」，在 ${target} 模型下无法直接跨跳至更宽的景别「${wideShot.id}」。`,
            `I2V first frame is "${input.firstFrameShotHint}", which cannot jump to wider framing "${wideShot.id}" on ${target}.`,
          ),
          conflictingIds: [wideShot.id],
          suggestedFix: pickMsg(
            msgLang,
            "请将景别维持在特写/近景范围内，或切换为文生视频（t2v）模式。",
            "Keep framing within close-up/medium-close-up bounds or switch to t2v.",
          ),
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
      message: pickMsg(
        msgLang,
        "根据项目安全合规红线，严禁编译包含 NSFW / 18+ 的内容。",
        "NSFW / 18+ content is strictly prohibited by project safety policy.",
      ),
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
        message: pickMsg(
          msgLang,
          "商业授权档位为 commercial 时，严禁编译非商用或未获明确授权的真人肖像/IP 资产。",
          "Non-commercial or unverified likeness/IP asset cannot be compiled under commercial_license_tier='commercial'.",
        ),
        ...(badId ? { conflictingIds: [badId] } : {}),
        suggestedFix: pickMsg(
          msgLang,
          "请替换为具备商业授权的资产，或调整 specs.rights_and_compliance.commercial_license_tier。",
          "Replace restricted assets with commercially cleared alternatives or change commercial_license_tier.",
        ),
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

  const requiresLipSync = recipes.some(recipe => RECIPE_INPUT_SLOTS[recipe.id]?.includes("audio"));
  if (hasDialogue || hasVoiceElement || requiresLipSync) {
    const unsafeFraming = hasAnyMatchingElement(elements, [
      "D3.SHOT.STD.extreme_long",
      "extreme_long",
      "extreme_wide",
      "大远景",
      "D3.MOVE.AERIAL.fpv",
      "fpv",
      "穿越机",
      "D3.MOVE.ROTATE.whip_pan",
      "whip_pan",
      "甩镜",
      "D3.ANGLE.VERT.worms_eye",
      "worms_eye",
      "虫视",
    ]);
    if (unsafeFraming) {
      pushUniqueBlocked(blocked, {
        ruleId: "LIP_SYNC_SHOT_PROTECTED",
        message: pickMsg(
          msgLang,
          `含对白/口型同步的镜头禁止使用「${unsafeFraming.id}」（大远景 / 穿越机 / 甩镜 / 虫视视角）。`,
          `Dialogue/lip-sync shot forbids "${unsafeFraming.id}" (extreme long / FPV / whip pan / worm's eye).`,
        ),
        conflictingIds: [unsafeFraming.id],
        suggestedFix: pickMsg(
          msgLang,
          "请将景别锁定为中景或近景，以保证人物口型清晰稳定。",
          "Lock framing to medium shot or close-up (中景至近景) for clear lip-sync.",
        ),
      });
    }
  }

  // --- 5b. Per-Subject Camera-Gaze vs Off-Axis Dialogue Exclusivity ---
  // Exclusivity is scoped strictly to a single subject (subjectGroup), so
  // "Actor A talks to camera + Actor B speaks off-axis" yields 0 blocked.
  const elementByIdOrAlias = new Map<string, Element>();
  for (const el of elements) {
    elementByIdOrAlias.set(el.id, el);
    for (const alias of el.alias_ids ?? []) {
      elementByIdOrAlias.set(alias, el);
    }
  }

  const subjectGroups = input.subjectGroups ?? [];
  if (subjectGroups.length > 0) {
    const tempWarnings: typeof warnings = [];
    const bindingRes = resolveSpatialDirectiveBindings(
      subjectGroups,
      input.spatialDirectives,
      tempWarnings,
      msgLang,
    );

    for (let i = 0; i < subjectGroups.length; i += 1) {
      const group = subjectGroups[i]!;
      const groupIds = [
        ...(group.anchorId ? [group.anchorId] : []),
        ...(group.traitIds ?? []),
        ...(group.lookIds ?? []),
        ...(group.actionIds ?? []),
        ...(group.voiceIds ?? []),
      ];
      let directEl: Element | undefined;
      let offAxisEl: Element | undefined;
      for (const rawId of groupIds) {
        const el = elementByIdOrAlias.get(rawId);
        if (!el) continue;
        if (!directEl && isDirectCameraGazeElement(el)) {
          directEl = el;
        }
        if (!offAxisEl && isOffAxisDialogueElement(el)) {
          offAxisEl = el;
        }
      }
      const subjectLabel = group.actorId ?? group.id;
      if (directEl && offAxisEl) {
        pushUniqueBlocked(blocked, {
          ruleId: "SUBJECT_GAZE_DIRECTION_CONFLICT",
          message: pickMsg(
            msgLang,
            `同一主体「${subjectLabel}」同时选择了直视镜头元素「${directEl.id}」与偏轴对白元素「${offAxisEl.id}」，朝向互斥仅在同一演员内生效。`,
            `Subject "${subjectLabel}" selects both direct-to-camera "${directEl.id}" and off-axis "${offAxisEl.id}"; conflicting gaze directions are forbidden on the same actor.`,
          ),
          conflictingIds: [directEl.id, offAxisEl.id],
          suggestedFix: pickMsg(
            msgLang,
            `请在主体「${subjectLabel}」中仅保留直视镜头或偏轴对白其中之一，或改用中性对白 D1.ACT.DIALOGUE.lip_sync。`,
            `Keep only direct-to-camera or off-axis on subject "${subjectLabel}", or use neutral D1.ACT.DIALOGUE.lip_sync.`,
          ),
        });
      }

      const matchedDirective = bindingRes.directiveByGroupIndex.get(i);
      if (matchedDirective?.gazeIntent === "to_camera" && offAxisEl) {
        pushUniqueBlocked(blocked, {
          ruleId: "SUBJECT_GAZE_DIRECTION_CONFLICT",
          message: pickMsg(
            msgLang,
            `同一主体「${subjectLabel}」的显式视线意图为直视镜头（to_camera），与偏轴对白元素「${offAxisEl.id}」冲突。`,
            `Subject "${subjectLabel}" has explicit gazeIntent="to_camera", which conflicts with off-axis element "${offAxisEl.id}".`,
          ),
          conflictingIds: [offAxisEl.id],
        });
      } else if (matchedDirective?.gazeIntent === "off_camera" && directEl) {
        pushUniqueBlocked(blocked, {
          ruleId: "SUBJECT_GAZE_DIRECTION_CONFLICT",
          message: pickMsg(
            msgLang,
            `同一主体「${subjectLabel}」的显式视线意图为偏轴（off_camera），与直视镜头元素「${directEl.id}」冲突。`,
            `Subject "${subjectLabel}" has explicit gazeIntent="off_camera", which conflicts with direct-to-camera element "${directEl.id}".`,
          ),
          conflictingIds: [directEl.id],
        });
      }
    }
  } else {
    const directEl = elements.find(isDirectCameraGazeElement);
    const offAxisEl = elements.find(isOffAxisDialogueElement);
    if (directEl && offAxisEl) {
      pushUniqueBlocked(blocked, {
        ruleId: "SUBJECT_GAZE_DIRECTION_CONFLICT",
        message: pickMsg(
          msgLang,
          `单主体镜头同时选择了直视镜头元素「${directEl.id}」与偏轴对白元素「${offAxisEl.id}」。`,
          `Single-subject shot selects both direct-to-camera "${directEl.id}" and off-axis "${offAxisEl.id}".`,
        ),
        conflictingIds: [directEl.id, offAxisEl.id],
        suggestedFix: pickMsg(
          msgLang,
          "请将不同角色拆分为独立的 subjectGroups，或仅保留一个朝向动作。",
          "Split characters into distinct subjectGroups, or keep a single gaze direction.",
        ),
      });
    }
  }

  // --- 6. Time Freeze Static Camera Prohibition ---
  const timeFreezeEl = hasAnyMatchingElement(elements, ["time_freeze", "时间冻结", "冲击波"]);
  const staticCamEl = hasAnyMatchingElement(elements, ["static", "locked_off", "固定镜头", "固定机位"]);
  if (timeFreezeEl && staticCamEl) {
    pushUniqueBlocked(blocked, {
      ruleId: "TIME_FREEZE_STATIC_FORBIDDEN",
      message: pickMsg(
        msgLang,
        `时间冻结特效「${timeFreezeEl.id}」禁止搭配固定机位「${staticCamEl.id}」。`,
        `Time-freeze element "${timeFreezeEl.id}" forbids static camera "${staticCamEl.id}".`,
      ),
      conflictingIds: [timeFreezeEl.id, staticCamEl.id],
      suggestedFix: pickMsg(
        msgLang,
        "请改用子弹时间环绕或推镜头（Dolly Push-in），避免使用固定机位。",
        "Use bullet-time (子弹时间) or dolly push-in (推镜头) instead of static camera.",
      ),
    });
  }

  return ctx;
}
