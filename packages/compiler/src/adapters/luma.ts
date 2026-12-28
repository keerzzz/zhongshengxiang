import {
  LUMA_DURATIONS,
  clampAspectRatio,
  clampDurationDiscrete,
  collectNormalizedSlots,
  resolvePromptLanguage,
} from "../pipeline/rules.js";
import { resolveMessageLanguage } from "../pipeline/helpers.js";
import type { CompileWarning, ModelAdapter, RoutedContext } from "../types.js";
import {
  collectModelParamBindings,
  finalizePromptSections,
  joinNonEmpty,
  markNativeSupport,
} from "./shared.js";

const LUMA_ASPECT_RATIOS = ["1:1", "16:9", "9:16", "4:3", "3:4", "21:9", "9:21"] as const;

const LUMA_CONCEPT_KEYS = new Set<string>([
  "truck_left",
  "truck_right",
  "pan_left",
  "pan_right",
  "pedestal_down",
  "pedestal_up",
  "low_angle",
  "high_angle",
  "selfie",
  "roll_right",
  "roll_left",
  "zoom_in",
  "zoom_out",
  "over_the_shoulder",
  "orbit_right",
  "orbit_left",
  "static",
  "tiny_planet",
  "bolt_cam",
  "dolly_zoom",
  "overhead",
  "handheld",
  "push_in",
  "pull_out",
  "tilt_up",
  "tilt_down",
]);

function extractLumaConcepts(ctx: RoutedContext): Array<{ readonly key: string }> {
  const keys = new Set<string>();
  const bindings = collectModelParamBindings(ctx.elements, "luma", ctx.recipes);
  for (const b of bindings) {
    if (typeof b === "string") {
      const stripped = b.trim().replace(/^key\s*=\s*/i, "");
      const normalized = stripped.toLowerCase().replace(/\s+/g, "_");
      if (LUMA_CONCEPT_KEYS.has(normalized)) {
        keys.add(normalized);
      }
    }
  }
  for (const el of ctx.elements) {
    const lowerId = el.id.toLowerCase();
    if (lowerId.endsWith(".locked") || lowerId.endsWith(".static")) {
      keys.add("static");
    }
    for (const k of LUMA_CONCEPT_KEYS) {
      if (lowerId.endsWith(`.${k}`)) {
        keys.add(k);
      }
    }
  }
  return Array.from(keys).map((key) => ({ key }));
}

export const lumaAdapter: ModelAdapter = {
  id: "luma",
  modality: "video",
  defaultVersion: "Ray-3.2",
  preferredLanguage: "en",
  maxLengthChars: 6000,
  negativeMode: "positive_rewrite",
  supportsAudio: false,
  supportsMultiShot: false,

  render(ctx: RoutedContext) {
    const warnings: CompileWarning[] = [...ctx.warnings];
    const msgLang = resolveMessageLanguage(ctx.input);
    const lang = resolvePromptLanguage("en", ctx);
    const slots = collectNormalizedSlots(
      ctx,
      lang,
      "positive_rewrite",
      { supportsAudio: false },
      warnings,
    );

    const durationSec = clampDurationDiscrete(
      ctx.specs.duration_and_fps?.duration_sec,
      LUMA_DURATIONS,
      LUMA_DURATIONS[0],
      warnings,
      "luma",
      msgLang,
    );
    const ratioClamp = clampAspectRatio(
      ctx.specs.aspect_ratio,
      LUMA_ASPECT_RATIOS,
      "16:9",
      warnings,
      "luma",
      msgLang,
    );

    // Camera movement + angle placed FIRST at the beginning of the prompt
    const cameraFirst = joinNonEmpty(
      [
        ...slots.cameraMove,
        ...slots.angle,
        ...slots.shot,
        ...slots.speed,
        ...slots.edit,
        ratioClamp.compositionHint ?? "",
      ],
      ", ",
    );
    const scenePart = joinNonEmpty([...slots.scene, ...slots.era, ...slots.timeWeather], ", ");
    const subjectAction = joinNonEmpty(
      [
        joinNonEmpty(slots.referencesText, " "),
        joinNonEmpty([...slots.subject, ...slots.look], " "),
        joinNonEmpty(slots.action, ", "),
      ],
      " ",
    );
    const lookPart = joinNonEmpty(
      [
        ...slots.lighting,
        ...slots.style,
        ...slots.color,
        ...slots.fx,
        ...slots.other,
        ...slots.lens,
        ...slots.texture,
        ...slots.positiveAnchors,
        slots.freeText,
      ],
      ", ",
    );

    const prompt = finalizePromptSections(
      [
        { priority: 1, text: cameraFirst },
        { priority: 2, text: scenePart },
        { priority: 1, text: subjectAction },
        { priority: 3, text: lookPart },
      ],
      ". ",
      6000,
      warnings,
      "luma",
      true,
      msgLang,
    );

    const concepts = extractLumaConcepts(ctx);
    const loopMode = ctx.specs.ai_reusability?.loop_mode;
    const hdr = ctx.specs.resolution_and_quality?.dynamic_range === "hdr";

    const params: Record<string, unknown> = {
      model: "ray-3.2",
      aspect_ratio: ratioClamp.ratio,
      video: {
        duration: `${durationSec}s`,
        ...(loopMode && loopMode !== "none" ? { loop: true } : {}),
        ...(hdr ? { hdr: true } : {}),
      },
      ...(concepts.length > 0 ? { concepts } : {}),
    };

    return {
      prompt,
      params,
      warnings,
      supportSummary: markNativeSupport(ctx, (el) => {
        const lowerId = el.id.toLowerCase();
        return Array.from(LUMA_CONCEPT_KEYS).some((k) => lowerId.endsWith(`.${k}`));
      }),
    };
  },
};
