import {
  classifyProjectMediaUri,
  type CanonicalReference,
  type RecipeInputs,
} from "@zsx/spec";
import type { CompileResult, CompileWarning, PromptLanguage, RoutedContext } from "../types.js";
import { pickMsg, resolveMessageLanguage } from "./helpers.js";

export const RECIPE_MEDIA_ROLES = {
  reference_image: "reference_image",
  first_frame: "first_frame",
  frame_a: "first_frame",
  frame_b: "last_frame",
  ref_video: "reference_video",
  audio: "reference_audio",
} as const satisfies Record<string, CanonicalReference["role"]>;

type MediaSlot = keyof typeof RECIPE_MEDIA_ROLES;
export type RecipeInputSlot = keyof RecipeInputs | MediaSlot;

// A recipe can require more than its template says. In particular, a photo of the
// subject is not a description of the new outfit, and i2v does not retain frame_b.
export const RECIPE_INPUT_SLOTS: Readonly<Record<string, readonly RecipeInputSlot[]>> = {
  "RCP.034": ["reference_image", "outfit"],
  "RCP.052": ["first_frame", "ref_video"],
  "RCP.060": ["first_frame", "ref_video"],
  "RCP.061": ["first_frame", "scene"],
  "RCP.062": ["first_frame", "audio"],
  "RCP.063": ["first_frame", "audio"],
  "RCP.076": ["first_frame", "world"],
  "RCP.096": ["frame_a", "frame_b"],
  "RCP.097": ["first_frame", "new_form"],
  "RCP.098": ["reference_image", "scene_b"],
};

function isMediaSlot(slot: RecipeInputSlot): slot is MediaSlot {
  return Object.hasOwn(RECIPE_MEDIA_ROLES, slot);
}

function confirmedText(ctx: RoutedContext, slot: keyof RecipeInputs) {
  const value = ctx.input.recipeInputs?.[slot]?.trim();
  if (!value || /[{}]|(?:https?:\/\/|blob:|data:|file:|zsx:\/\/|unresolved:\/\/)/i.test(value)) {
    return undefined;
  }
  return value;
}

function referenceIndex(ctx: RoutedContext, slot: MediaSlot) {
  const role = RECIPE_MEDIA_ROLES[slot];
  const mode = ctx.specs.input_mode;
  if (role === "last_frame" && mode !== "flf2v") return -1;
  if (role === "first_frame" && mode !== "flf2v" && mode !== "i2v" && mode !== "i2i" && mode !== "edit") return -1;
  if (role === "reference_image" && (!mode || mode === "t2v" || mode === "t2i")) return -1;
  const refs = ctx.input.canonicalOverrides?.references ?? [];
  return refs.findIndex(ref => {
    if (ref.role !== role || classifyProjectMediaUri(ref.uri).category !== "portable") return false;
    const kind = slot === "audio" ? "audio" : slot === "ref_video" ? "video" : "image";
    const uri = ref.uri.trim();
    if (!/^data:/i.test(uri)) return true;
    const comma = uri.indexOf(",");
    return comma > 0 && comma < uri.length - 1 && uri.slice(0, comma).toLowerCase().startsWith("data:" + kind + "/");
  });
}

function slotValue(ctx: RoutedContext, slot: RecipeInputSlot) {
  if (!isMediaSlot(slot)) return confirmedText(ctx, slot);
  const index = referenceIndex(ctx, slot);
  return index < 0 ? undefined : index;
}

function mediaLabel(index: number, lang: PromptLanguage) {
  return pickMsg(lang, `（素材 ${index + 1}）`, `(asset ${index + 1})`);
}

/** R9 numbers assets by their position in the actual reference array. Never interpolate a URI. */
export function bindRecipeInputs(
  template: string, id: string, ctx: RoutedContext, lang: PromptLanguage,
): string | null {
  for (const slot of RECIPE_INPUT_SLOTS[id] ?? []) {
    const token = "{" + slot + "}";
    if (!template.includes(token)) continue;
    const value = slotValue(ctx, slot);
    if (value === undefined) return null;
    template = template.replaceAll(token, () => typeof value === "string" ? value : mediaLabel(value, lang));
  }
  return template;
}

/** Missing bindings are repairable draft issues. Check the routed model and retained roles. */
export function recipeProductionIssues(ctx: RoutedContext, result?: CompileResult): CompileWarning[] {
  const lang = resolveMessageLanguage(ctx.input);
  const issues = result?.warnings.filter(warning =>
    warning.code === "RECIPE_INPUT_MISSING" || warning.code === "RECIPE_INPUT_UNSUPPORTED",
  ) ?? [];
  const caps = ctx.profile?.nativeCapabilities;
  const limits = ctx.profile?.constraints;
  for (const recipe of ctx.recipes) {
    const id = recipe.id;
    const slots = RECIPE_INPUT_SLOTS[id] ?? [];
    const audio = ctx.specs.audio_track_spec;
    const unsupported = recipe.support?.[ctx.model] === "unsupported" ||
      (recipe.conflict_rules?.FORCE_LOCK?.input_mode !== undefined && ctx.lockedSlots.input_mode !== ctx.specs.input_mode) ||
      (slots.includes("audio") && (ctx.ignoredParams.includes("audio") || caps?.audioSync === false ||
        limits?.maxRefAudio === 0 || audio?.enabled === false || audio?.mode === "mute")) ||
      (slots.includes("ref_video") && (caps?.referenceAssets === false || limits?.maxRefVideos === 0)) ||
      (slots.includes("reference_image") && (caps?.referenceAssets === false || limits?.maxRefImages === 0)) ||
      (slots.includes("frame_b") && caps?.firstLastFrame === false);
    if (unsupported && !issues.some(issue => issue.field === id && issue.code === "RECIPE_INPUT_UNSUPPORTED")) {
      issues.push({
        code: "RECIPE_INPUT_UNSUPPORTED", field: id,
        message: id + " · " + ctx.model + " " + ctx.modelVersion + pickMsg(lang,
          " 当前配置不支持所需的配方输入。", " cannot use the required inputs with these settings."),
      });
    }
    const bindings = slots.map(slot => ({ slot, value: slotValue(ctx, slot) }));
    const incomplete = bindings.some(binding => binding.value === undefined);
    for (const { slot, value } of bindings) {
      if (value !== undefined) {
        // The base photo is structural only. Check rendered slots only after
        // the whole template can be expanded without placeholders.
        if (incomplete || !result || slot === "first_frame" || slot === "reference_image") continue;
        const retained = typeof value === "string"
          ? result.prompt.includes(value)
          : result.prompt.includes(mediaLabel(value, "zh")) || result.prompt.includes(mediaLabel(value, "en"));
        if (retained) continue;
      }
      issues.push({
        code: incomplete ? "RECIPE_INPUT_MISSING" : "RECIPE_INPUT_DROPPED",
        field: isMediaSlot(slot) ? slot : "recipeInputs." + slot,
        message: id + " · " + slot + pickMsg(lang,
          incomplete ? " 缺少有效输入，请补齐对应槽位。" : " 未保留在最终提示词中。",
          incomplete ? " needs a valid binding." : " was lost in the rendered prompt."),
      });
    }
  }
  return issues;
}
