import type { Element, Spec } from "@zsx/spec";
import type { CompileBlockedIssue, CompileWarning, PromptLanguage } from "../types.js";

export function resolveMessageLanguage(input: {
  readonly language?: string | undefined;
}): PromptLanguage {
  return input.language === "zh" ? "zh" : "en";
}

export function pickMsg(lang: PromptLanguage, zh: string, en: string): string {
  return lang === "zh" ? zh : en;
}

function deepCloneValue<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => deepCloneValue(item)) as unknown as T;
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = deepCloneValue(v);
      }
    }
    return out as T;
  }
  return value;
}

/**
 * Deep-clones a Spec object so pipeline stages can clamp or lock D4 fields
 * without mutating the caller's input.
 */
export function cloneSpec(specs: Spec): Spec {
  return deepCloneValue(specs);
}

/**
 * Normalizes a semantic token or ID fragment for conflict/token matching.
 */
export function normalizeToken(value: string): string {
  return value
    .toLowerCase()
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

/**
 * Builds a lowercase searchable text bag for an Element across ID, aliases, path, name, and prompt.
 */
export function buildElementTextBag(el: Element): string {
  return [
    el.id,
    ...(el.alias_ids ?? []),
    el.field,
    ...el.path,
    el.name.zh,
    el.name.en,
    el.prompt.zh,
    el.prompt.en,
  ]
    .join(" ")
    .toLowerCase();
}

const TOKEN_SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["extreme_wide_shot", "extreme_long", "ews", "els", "大远景", "极端全景"],
  ["wide_shot", "long_shot", "full_shot", "panoramic", "远景", "全景", "大全景", "广角"],
  ["close_up", "cu", "ecu", "extreme_close_up", "特写", "大特写", "近景"],
  ["orbit", "360", "环绕"],
  ["fpv", "fpv_drone", "穿越机", "第一人称视角"],
  ["whip_pan", "whip", "甩镜"],
  ["handheld_shake", "handheld", "shake", "剧烈晃动", "晃动"],
  ["static", "locked_off", "locked", "fix_bg", "固定镜头", "固定机位"],
  ["push_in", "dolly_in", "dolly_push_in", "推镜头", "推进"],
  ["pull_out", "dolly_out", "dolly_pull_out", "拉镜头", "拉远"],
  ["zoom_in", "变焦推近", "光学变焦"],
  ["zoom_out", "变焦拉远"],
  ["hitchcock", "dolly_zoom", "希区柯克", "希区柯克变焦"],
  ["pan_left", "左摇"],
  ["pan_right", "右摇"],
  ["truck_left", "左移"],
  ["truck_right", "右移"],
  ["slow_mo", "slow_motion", "super_slow", "慢动作", "升格"],
  ["timelapse", "hyperlapse", "fast_forward", "延时", "延时摄影", "快放"],
  ["time_freeze", "时间冻结", "冲击波"],
  ["noon_hard", "midday", "正午", "正午硬光", "烈日"],
  ["moonlight", "cool_blue_moonlight", "月光", "冷蓝月光"],
];

function expandTokenSynonyms(normalized: string): string[] {
  const result = new Set<string>([normalized]);
  for (const group of TOKEN_SYNONYM_GROUPS) {
    if (group.some((item) => normalized === item || normalized.includes(item))) {
      for (const item of group) {
        result.add(item);
      }
    }
  }
  return Array.from(result);
}

/**
 * Checks whether an Element matches a conflict/FORBID token by primary ID,
 * alias ID, leaf segment, or synonym group.
 */
export function elementMatchesToken(el: Element, rawToken: string): boolean {
  if (el.id === rawToken || el.alias_ids?.includes(rawToken)) {
    return true;
  }

  const parenMatch = /^([A-Za-z0-9_.-]+)\(([^)]+)\)$/.exec(rawToken.trim());
  if (parenMatch) {
    const prefix = parenMatch[1];
    const inner = parenMatch[2];
    if (prefix && (el.id === prefix || el.alias_ids?.includes(prefix))) {
      return true;
    }
    if (inner && elementMatchesToken(el, inner)) {
      return true;
    }
  }

  const normToken = normalizeToken(rawToken);
  if (!normToken || normToken.length < 2) {
    return false;
  }

  const bag = buildElementTextBag(el);
  const normId = normalizeToken(el.id);
  const idParts = el.id.toLowerCase().split(".");
  const leaf = idParts[idParts.length - 1] ?? "";

  if (normId === normToken || leaf === normToken) {
    return true;
  }

  const candidates = expandTokenSynonyms(normToken);
  for (const candidate of candidates) {
    if (candidate.length < 2) {
      continue;
    }
    if (
      leaf === candidate ||
      idParts.includes(candidate) ||
      normalizeToken(el.name.en) === candidate ||
      normalizeToken(el.name.zh) === candidate
    ) {
      return true;
    }
    if (candidate.length >= 3 && bag.includes(candidate.replace(/_/g, " "))) {
      return true;
    }
    if (candidate.length >= 3 && /[\u4e00-\u9fff]/.test(candidate) && bag.includes(candidate)) {
      return true;
    }
  }

  return false;
}

export function pushUniqueWarning(
  warnings: CompileWarning[],
  warning: CompileWarning,
): void {
  const exists = warnings.some(
    (w) =>
      w.code === warning.code &&
      w.field === warning.field &&
      w.message === warning.message,
  );
  if (!exists) {
    warnings.push(warning);
  }
}

export function pushUniqueBlocked(
  blocked: CompileBlockedIssue[],
  issue: CompileBlockedIssue,
): void {
  const exists = blocked.some(
    (b) => b.ruleId === issue.ruleId && b.message === issue.message,
  );
  if (!exists) {
    blocked.push(issue);
  }
}
