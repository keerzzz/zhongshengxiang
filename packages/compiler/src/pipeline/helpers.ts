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

interface SynonymGroupDef {
  readonly tokens: readonly string[];
  readonly allowedDimensions?: readonly Element["dimension"][];
}

const TOKEN_SYNONYM_GROUPS: readonly SynonymGroupDef[] = [
  {
    tokens: ["extreme_wide_shot", "extreme_long", "ews", "els", "大远景", "极端全景"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["wide_shot", "long_shot", "full_shot", "panoramic", "远景", "全景", "大全景", "广角"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["close_up", "cu", "ecu", "extreme_close_up", "特写", "大特写", "近景"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["orbit", "orbit_360", "360度环绕", "环绕运镜", "环绕镜头"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["fpv", "fpv_drone", "穿越机", "第一人称视角"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["whip_pan", "whip", "甩镜"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["handheld_shake", "handheld", "camera_shake", "剧烈晃动", "手持晃动"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["static", "locked_off", "locked", "fix_bg", "固定镜头", "固定机位"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["push_in", "dolly_in", "dolly_push_in", "推镜头", "推进"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["pull_out", "dolly_out", "dolly_pull_out", "拉镜头", "拉远"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["zoom_in", "变焦推近", "光学变焦"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["zoom_out", "变焦拉远"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["hitchcock", "dolly_zoom", "希区柯克", "希区柯克变焦"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["pan_left", "左摇"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["pan_right", "右摇"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["truck_left", "左移"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["truck_right", "右移"],
    allowedDimensions: ["D3"],
  },
  {
    tokens: ["slow_mo", "slowmo", "slow_motion", "super_slow", "慢动作", "升格"],
    allowedDimensions: ["D3", "D1"],
  },
  {
    tokens: ["timelapse", "hyperlapse", "fast_forward", "延时", "延时摄影", "快放"],
    allowedDimensions: ["D3", "D1"],
  },
  {
    tokens: ["time_freeze", "时间冻结", "冲击波"],
    allowedDimensions: ["D1", "D2", "D3"],
  },
  {
    tokens: ["noon_hard", "midday", "hard_midday_direct_sunlight", "正午", "正午硬光", "烈日"],
    allowedDimensions: ["D2", "D3"],
  },
  {
    tokens: ["moonlight", "cool_blue_moonlight", "月光", "冷蓝月光"],
    allowedDimensions: ["D2", "D3"],
  },
];

function expandTokenSynonymsForElement(
  normalized: string,
  el: Element,
): { readonly candidates: string[]; readonly dimensionBlocked: boolean } {
  const result = new Set<string>();
  let matchedAnyGroup = false;
  let allowedInAnyMatchedGroup = false;

  for (const group of TOKEN_SYNONYM_GROUPS) {
    const hit = group.tokens.some(
      (item) =>
        normalized === item ||
        (item.length >= 4 && normalized.includes(item)),
    );
    if (hit) {
      matchedAnyGroup = true;
      if (!group.allowedDimensions || group.allowedDimensions.includes(el.dimension)) {
        allowedInAnyMatchedGroup = true;
        for (const item of group.tokens) {
          result.add(item);
        }
      }
    }
  }

  if (matchedAnyGroup && !allowedInAnyMatchedGroup) {
    return { candidates: [], dimensionBlocked: true };
  }

  result.add(normalized);
  return { candidates: Array.from(result), dimensionBlocked: false };
}

/**
 * Checks whether an Element matches a conflict/FORBID token by primary ID,
 * alias ID, wildcard prefix, leaf segment, or dimension-scoped synonym group.
 */
export function elementMatchesToken(el: Element, rawToken: string): boolean {
  const trimmed = rawToken.trim();
  if (!trimmed) {
    return false;
  }
  if (el.id === trimmed || el.alias_ids?.includes(trimmed)) {
    return true;
  }
  if (trimmed.endsWith(".*")) {
    const prefix = trimmed.slice(0, -1);
    if (el.id.startsWith(prefix) || el.alias_ids?.some((a) => a.startsWith(prefix))) {
      return true;
    }
  }

  // If rawToken looks like an explicit semantic ID prefix (e.g. D3.MOVE.*), enforce same dimension
  const explicitDimMatch = /^(D1|D2|D3|SND)\./.exec(trimmed);
  if (explicitDimMatch && explicitDimMatch[1] !== el.dimension) {
    return false;
  }

  const parenMatch = /^([A-Za-z0-9_.-]+)\(([^)]+)\)$/.exec(trimmed);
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

  const normToken = normalizeToken(trimmed);
  if (!normToken || normToken.length < 2) {
    return false;
  }

  const normId = normalizeToken(el.id);
  const idParts = el.id.toLowerCase().split(".");
  const leaf = idParts[idParts.length - 1] ?? "";

  if (normId === normToken) {
    return true;
  }

  const { candidates, dimensionBlocked } = expandTokenSynonymsForElement(normToken, el);
  if (dimensionBlocked) {
    return false;
  }

  if (leaf === normToken) {
    return true;
  }

  const bag = buildElementTextBag(el);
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
    if (candidate.length >= 3 && /^[a-z0-9_]+$/.test(candidate)) {
      const phrase = candidate.replace(/_/g, "\\s+");
      const wordRe = new RegExp(`\\b${phrase}\\b`, "i");
      if (wordRe.test(bag)) {
        return true;
      }
    } else if (candidate.length >= 2 && /[\u4e00-\u9fff]/.test(candidate)) {
      if (bag.includes(candidate)) {
        return true;
      }
    }
  }

  return false;
}

const D4_FREETEXT_LEAK_PATTERNS: ReadonlyArray<{ readonly label: string; readonly re: RegExp }> = [
  {
    label: "CLI parameter flag",
    re: /(?:^|\s)--(?:ar|aspect|seed|fps|duration|cw|cref|sref|niji|quality|stylize)\b/i,
  },
  {
    label: "D4 semantic spec ID",
    re: /\bSPC\.[A-Za-z0-9_.]+\b/,
  },
  {
    label: "D4 numeric parameter assignment",
    re: /\b(?:seed|fps|duration(?:_?sec)?|(?:source_(?:in|out)|timeline_(?:start|end))_(?:frame|sec))['"]?\s*[:：=]\s*['"]?[-+]?\d+(?:\.\d+)?/i,
  },
  {
    label: "D4 pixel size assignment",
    re: /\b(?:size|resolution)['"]?\s*[:：=]\s*['"]?\d+\s*[x×*]\s*\d+/i,
  },
  {
    label: "D4 resolution token",
    re: /\b(?:360p|480p|540p|720p|1080p|1440p|2160p|2k|4k)\b/i,
  },
  {
    label: "D4 frame-rate token",
    re: /(?:\b\d{2,3}\s*fps\b|\b\d{2,3}\s*帧(?:每秒|\/s))/i,
  },
  {
    label: "D4 aspect-ratio token",
    re: /\b(?:16:9|9:16|21:9|9:21|4:3|3:4|1:1)(?!\d)|aspect[_\s-]*ratio\s*[:=]\s*\S+/i,
  },
  {
    // Other pairs can be scores or times. Require an explicit aspect-ratio label.
    label: "D4 labeled aspect ratio",
    re: /(?:画幅|宽高比|纵横比|aspect[_\s-]*ratio)\s*[为:：=]?\s*\d+:\d+|\b\d+:\d+\s*(?:画幅|宽高比|纵横比|aspect[_\s-]*ratio)/i,
  },
];

/**
 * Scans user-supplied free text or segment prompts for D4 specification leaks
 * (Red Line 1: D4 specs must never enter prompt text).
 */
export function detectD4LeakInFreeText(text: string | undefined): string | undefined {
  if (!text || !text.trim()) {
    return undefined;
  }
  // Normalize numeric separators for detection only. Keep the author's text intact.
  const scan = text.replace(/(\d)\s*[:：∶]\s*(?=\d)/g, "$1:");
  for (const entry of D4_FREETEXT_LEAK_PATTERNS) {
    const m = entry.re.exec(scan);
    if (m?.[0]) {
      return m[0].trim();
    }
  }
  return undefined;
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
